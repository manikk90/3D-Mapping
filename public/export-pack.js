import * as THREE from "three";
import { ASPECTS, poseCamera, lookTarget } from "./cameras.js";
import { renderShot, renderPass, sizeFor, shotSheet } from "./render.js";
import { headPosition } from "./characters.js";
import { presetSun, sunDirection } from "./world.js";

// "Shot pack": everything an image / video model needs to turn a blocked-out shot into
// a finished frame — the render, control maps (depth, normal, segmentation, OpenPose),
// the camera and blocking as data, and a ready prompt.

const R2D = THREE.MathUtils.radToDeg;
const r2 = (v) => Math.round(v * 100) / 100;
const POSE_WORDS = { stand: "standing", sit: "seated", walk: "walking", talk: "talking and gesturing", wave: "waving", point: "pointing", crouch: "crouching", lie: "lying down" };
const TYPE_WORDS = { man: "a man", woman: "a woman", youth: "a teenager", child: "a child" };
const SKY_WORDS = { day: "daylight", dawn: "soft dawn light", sunset: "golden-hour sunset light", overcast: "soft overcast daylight", night: "night, moonlight", alien: "otherworldly alien-planet light" };

// ---------- passes ----------
const depthMat = new THREE.ShaderMaterial({
  uniforms: { near: { value: 0.1 }, far: { value: 50 } },
  vertexShader: "varying float vz; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vz = -mv.z; gl_Position = projectionMatrix * mv; }",
  fragmentShader: "uniform float near; uniform float far; varying float vz; void main(){ float d = clamp((vz - near) / (far - near), 0.0, 1.0); gl_FragColor = vec4(vec3(1.0 - d), 1.0); }",
});
const normalMat = new THREE.MeshNormalMaterial();

// Run fn with the sky, fog and editor-only things out of the way.
function plain(scene, envRoot, fn) {
  const saved = { bg: scene.background, fog: scene.fog, hidden: [] };
  scene.background = new THREE.Color(0x000000);
  scene.fog = null;
  envRoot.traverse((o) => { if ((o.isMesh && o.material?.isShaderMaterial) || o.isPoints) { if (o.visible) saved.hidden.push(o); o.visible = false; } });
  try { return fn(); } finally {
    scene.background = saved.bg; scene.fog = saved.fog;
    for (const o of saved.hidden) o.visible = true;
  }
}

function hashColor(str, sat = 0.65, light = 0.55) {
  let h = 0;
  for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return new THREE.Color().setHSL((h % 360) / 360, sat, light);
}

function maskPass(scene, envRoot, items, cam, w, h) {
  const legend = {};
  const swaps = [];
  const paint = (root, color, label) => {
    const mat = new THREE.MeshBasicMaterial({ color });
    legend["#" + color.getHexString()] = label;
    root.traverse((o) => { if (o.isMesh && o.layers.isEnabled(0)) { swaps.push([o, o.material]); o.material = mat; } });
  };
  for (const c of envRoot.children) {
    if (!c.isMesh && !c.isGroup) continue;
    if (c.name === "terrain") paint(c, new THREE.Color("#404040"), "ground / floor");
    else if (c.isMesh && c.material?.transparent && c.material?.color) paint(c, new THREE.Color("#1e4fa0"), "water");
    else if (c.userData.kind) paint(c, hashColor(c.userData.kind), c.userData.kind);
  }
  const chars = items.filter((i) => i.list === "characters");
  chars.forEach((it, i) => paint(it.obj, new THREE.Color().setHSL((i * 0.17 + 0.02) % 1, 0.9, 0.5), `character: ${it.entry.name}`));
  for (const it of items) if (it.list === "objects") paint(it.obj, it.entry.kind === "room" ? new THREE.Color("#8a8a8a") : hashColor(it.entry.kind), it.entry.kind === "room" ? "walls" : it.entry.kind);
  try {
    return { canvas: plain(scene, envRoot, () => renderPass(scene, cam, w, h)), legend };
  } finally {
    for (const [o, m] of swaps) o.material = m;
  }
}

// ---------- OpenPose (COCO-18) ----------
const KP = ["nose", "neck", "rsh", "rel", "rwr", "lsh", "lel", "lwr", "rhip", "rkn", "rank", "lhip", "lkn", "lank", "reye", "leye", "rear", "lear"];
const PAIRS = [[1, 2], [1, 5], [2, 3], [3, 4], [5, 6], [6, 7], [1, 8], [8, 9], [9, 10], [1, 11], [11, 12], [12, 13], [1, 0], [0, 14], [14, 16], [0, 15], [15, 17]];
const COLORS = [[255, 0, 0], [255, 85, 0], [255, 170, 0], [255, 255, 0], [170, 255, 0], [85, 255, 0], [0, 255, 0], [0, 255, 85], [0, 255, 170], [0, 255, 255], [0, 170, 255], [0, 85, 255], [0, 0, 255], [85, 0, 255], [170, 0, 255], [255, 0, 255], [255, 0, 170], [255, 0, 85]];

function posePass(items, cam, w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext("2d");
  g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
  const people = [];
  const v = new THREE.Vector3();
  for (const it of items.filter((i) => i.list === "characters")) {
    it.obj.updateWorldMatrix(true, true);
    const pts = KP.map((name) => {
      const m = it.obj.userData.keypoints[name];
      m.getWorldPosition(v);
      const p = v.clone().project(cam);
      const inFront = p.z > -1 && p.z < 1;
      const x = (p.x * 0.5 + 0.5) * w, y = (-p.y * 0.5 + 0.5) * h;
      const ok = inFront && x >= 0 && x <= w && y >= 0 && y <= h;
      return [x, y, ok ? 1 : 0];
    });
    if (!pts.some((p) => p[2])) continue;
    people.push({ name: it.entry.name, pose_keypoints_2d: pts.flatMap(([x, y, c]) => [r2(x), r2(y), c]) });
    const lw = Math.max(2, h / 160);
    g.globalAlpha = 0.6;
    PAIRS.forEach(([a, b], i) => {
      if (!pts[a][2] || !pts[b][2]) return;
      g.strokeStyle = `rgb(${COLORS[i].join(",")})`;
      g.lineWidth = lw * 1.6;
      g.lineCap = "round";
      g.beginPath(); g.moveTo(pts[a][0], pts[a][1]); g.lineTo(pts[b][0], pts[b][1]); g.stroke();
    });
    g.globalAlpha = 1;
    pts.forEach(([x, y, c], i) => { if (!c) return; g.fillStyle = `rgb(${COLORS[i].join(",")})`; g.beginPath(); g.arc(x, y, lw * 1.3, 0, Math.PI * 2); g.fill(); });
  }
  return { canvas, json: { version: 1.3, canvas_width: w, canvas_height: h, people } };
}

// ---------- shot description ----------
function screenBox(obj, cam) {
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty()) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, front = false;
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam);
    if (p.z < 1) front = true;
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  if (!front) return null;
  // normalized 0-1, origin top-left
  const raw = { x: (x0 + 1) / 2, y: (1 - y1) / 2, w: (x1 - x0) / 2, h: (y1 - y0) / 2 };
  const vis = { x: Math.max(0, raw.x), y: Math.max(0, raw.y) };
  vis.w = Math.min(1, raw.x + raw.w) - vis.x;
  vis.h = Math.min(1, raw.y + raw.h) - vis.y;
  if (vis.w <= 0 || vis.h <= 0) return null;
  return { raw, vis };
}

function relativeDirection(dirWorld, cam) {
  // dirWorld points from the subject toward the light
  const d = dirWorld.clone().transformDirection(cam.matrixWorldInverse);
  const horiz = d.x > 0.35 ? "camera-right" : d.x < -0.35 ? "camera-left" : "";
  const depth = d.z > 0.35 ? "front" : d.z < -0.35 ? "behind the subject (backlight / rim)" : "the side";
  const vert = d.y > 0.55 ? "high above" : d.y > 0.2 ? "slightly above" : d.y < -0.2 ? "below (uplight)" : "at eye level";
  return [horiz ? `from ${horiz}` : "", depth === "front" ? (horiz ? "and front" : "from the front") : depth === "the side" ? (horiz ? "" : "from the side") : depth, vert].filter(Boolean).join(", ");
}
function warmth(hex) {
  const c = new THREE.Color(hex), hsl = {};
  c.getHSL(hsl);
  if (hsl.s < 0.12) return "neutral white";
  if (hsl.h < 0.14 || hsl.h > 0.92) return "warm";
  if (hsl.h > 0.5 && hsl.h < 0.72) return "cool blue";
  return "tinted";
}

export function describeShot({ world, entry, index, items, ctx, envRoot, w, h }) {
  const cam = poseCamera(new THREE.PerspectiveCamera(), entry, ctx);
  cam.updateMatrixWorld();
  const fwd = cam.getWorldDirection(new THREE.Vector3());
  const pitch = R2D(Math.asin(fwd.y));
  const angle = pitch < -40 ? "top-down high angle" : pitch < -12 ? "high angle, looking down" : pitch > 12 ? "low angle, looking up" : "eye-level";
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));

  // characters in frame
  const people = [];
  for (const it of items.filter((i) => i.list === "characters")) {
    const sb = screenBox(it.obj, cam);
    if (!sb) continue;
    const head = headPosition(it.obj);
    const toCam = cam.position.clone().sub(head).setY(0).normalize();
    const facing = new THREE.Vector3(Math.sin(THREE.MathUtils.degToRad(it.entry.rot_y)), 0, Math.cos(THREE.MathUtils.degToRad(it.entry.rot_y)));
    const dot = facing.dot(toCam);
    const crossY = facing.x * toCam.z - facing.z * toCam.x;
    const facingText = dot > 0.55 ? "facing the camera" : dot < -0.55 ? "seen from behind" : `in profile, facing screen-${crossY > 0 ? "right" : "left"}`;
    const cx = sb.vis.x + sb.vis.w / 2;
    people.push({
      name: it.entry.name, type: it.entry.type, pose: it.entry.pose, facing: facingText,
      frame_position: cx < 0.36 ? "left third" : cx > 0.64 ? "right third" : "center",
      screen_box: Object.fromEntries(Object.entries(sb.vis).map(([k, v]) => [k, r2(v)])),
      height_in_frame: r2(sb.raw.h), distance_m: r2(cam.position.distanceTo(head)),
      partially_cropped: sb.raw.x < 0 || sb.raw.y < 0 || sb.raw.x + sb.raw.w > 1 || sb.raw.y + sb.raw.h > 1,
    });
  }
  // the subject: who the camera aims at, else the most central person
  const subject = people.find((p) => p.name === entry.look_at) || [...people].sort((a, b) => Math.abs(a.screen_box.x + a.screen_box.w / 2 - 0.5) - Math.abs(b.screen_box.x + b.screen_box.w / 2 - 0.5))[0];
  let shotType = "wide shot";
  if (subject) {
    const f = subject.height_in_frame;
    shotType = f > 2.4 ? "extreme close-up" : f > 1.4 ? "close-up" : f > 0.95 ? "medium close-up" : f > 0.6 ? "medium shot" : f > 0.32 ? "full shot" : "wide shot";
    const over = people.find((p) => p !== subject && p.distance_m < 1.3 && p.facing === "seen from behind");
    if (over) shotType = `over-the-shoulder ${shotType === "wide shot" || shotType === "full shot" ? "medium shot" : shotType}, over ${over.name}'s shoulder`;
  } else if (!people.length) shotType = entry.focal_mm >= 70 ? "detail shot" : "establishing wide shot";

  // set dressing in frame
  const dressing = {};
  for (const it of items.filter((i) => i.list === "objects")) {
    if (it.entry.kind === "room") continue;
    const box = new THREE.Box3().setFromObject(it.obj);
    if (!box.isEmpty() && frustum.intersectsBox(box)) dressing[it.entry.label || it.entry.kind] = (dressing[it.entry.label || it.entry.kind] || 0) + 1;
  }

  // lighting: estimate which source dominates at the subject
  const env = world.environment;
  const sun = env.sun || presetSun(env.sky);
  const at = subject ? ctx.heads.get(subject.name) : lookTarget(entry, ctx);
  const sources = [];
  if (sun.elevation > 0 && env.sky !== "night") sources.push({ label: `the sun (${SKY_WORDS[env.sky] || env.sky})`, dir: sunDirection(sun.azimuth, sun.elevation), score: sun.intensity, color: sun.color });
  else sources.push({ label: "moonlight", dir: sunDirection(sun.azimuth, Math.max(10, sun.elevation)), score: sun.intensity * 0.6, color: sun.color });
  for (const L of world.lights) {
    const p = new THREE.Vector3(L.x, ctx.heightAt(L.x, L.z) + L.y, L.z);
    const d = Math.max(0.5, p.distanceTo(at));
    sources.push({ label: `${L.name} (${L.type} light)`, dir: p.clone().sub(at).normalize(), score: (L.intensity * 3) / (d * d) * (L.type === "spot" ? 1.5 : 1), color: L.color });
  }
  sources.sort((a, b) => b.score - a.score);
  // a light the user aimed at this subject (e.g. three-point "Key") is the key light by intent
  const aimed = subject && world.lights.filter((L) => L.look_at === subject.name).sort((a, b) => b.intensity - a.intensity)[0];
  if (aimed) { const i = sources.findIndex((s) => s.label.startsWith(aimed.name + " (")); if (i > 0) sources.unshift(...sources.splice(i, 1)); }
  const key = sources[0];
  const practicals = {};
  for (const it of items.filter((i) => i.list === "objects")) if (["candle", "floor_lamp", "lamp", "tv", "window"].includes(it.entry.kind)) practicals[it.entry.kind.replace("_", " ")] = (practicals[it.entry.kind.replace("_", " ")] || 0) + 1;
  const keyText = `${warmth(key.color)} key light from ${key.label}, ${relativeDirection(key.dir, cam)}`;
  const fillText = sources[1] ? `${warmth(sources[1].color)} secondary light from ${sources[1].label}, ${relativeDirection(sources[1].dir, cam)}` : "";

  // prompt
  const peopleText = people.length
    ? people.map((p) => `${p.name} (${TYPE_WORDS[p.type] || p.type}) ${POSE_WORDS[p.pose] || p.pose}, ${p.facing}, ${p.frame_position} of frame`).join("; ")
    : "No people in frame";
  const dressingText = Object.entries(dressing).slice(0, 14).map(([k, n]) => (n > 1 ? `${n} ${k}s` : k)).join(", ");
  const practicalText = Object.keys(practicals).length ? `, practical lights: ${Object.entries(practicals).map(([k, n]) => (n > 1 ? `${n} ${k}s` : k)).join(", ")}` : "";
  const moveText = entry.move !== "static" ? ` Camera move: ${entry.move.replace(/_/g, " ")} over ${entry.move_seconds} s.` : "";
  const rollText = entry.roll ? ` Dutch angle, horizon tilted ${Math.abs(entry.roll)}°.` : "";
  const prompt = `Cinematic film still. ${shotType[0].toUpperCase() + shotType.slice(1)} in ${world.title || "the scene"}. ${peopleText}. Shot on a ${entry.focal_mm}mm lens, ${angle}, ${entry.aspect} frame.${rollText} Lighting: ${SKY_WORDS[env.sky] || env.sky}; ${keyText}${fillText ? "; " + fillText : ""}${practicalText}. Visible set: ${dressingText || "open space"}.${moveText} Photorealistic, natural skin texture, keep the exact composition, character positions and camera angle of the reference.`;
  const negative = "extra people, duplicated characters, extra limbs, deformed hands, distorted faces, mannequin look, grey placeholder materials, text, watermark, logo, blurry, low detail";

  const hfov = R2D(2 * Math.atan(18 / entry.focal_mm));
  const info = {
    shot: index + 1, name: entry.name, shot_type: shotType,
    camera: {
      focal_length_mm: entry.focal_mm, sensor: "full frame 36 x 24 mm", horizontal_fov_deg: r2(hfov), vertical_fov_deg: r2(cam.fov),
      aspect: entry.aspect, resolution: [w, h], position_m: cam.position.toArray().map(r2), look_at: entry.look_at || lookTarget(entry, ctx).toArray().map(r2),
      height_above_ground_m: r2(entry.y), tilt_deg: r2(pitch), heading_deg: r2((R2D(Math.atan2(fwd.x, fwd.z)) + 360) % 360), angle,
      move: entry.move, move_seconds: entry.move_seconds,
    },
    subject: subject?.name || null,
    characters_in_frame: people,
    lighting: {
      time_of_day: env.sky, key: keyText, secondary: fillText || null,
      sun: { azimuth_deg: sun.azimuth, elevation_deg: sun.elevation, intensity: sun.intensity, color: sun.color },
      lights: world.lights.map((L) => ({ name: L.name, type: L.type, color: L.color, intensity: L.intensity })),
      practicals,
    },
    set_dressing_in_frame: dressing,
    environment: { title: world.title, ground: env.ground, background: env.background, fog: env.fog },
    prompt, negative_prompt: negative,
  };
  return { cam, info };
}

// ---------- the pack ----------
const toBytes = (canvas) => new Promise((res) => canvas.toBlob((b) => b.arrayBuffer().then((a) => res(new Uint8Array(a))), "image/png"));
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "shot";

export async function buildShotPack({ scene, envRoot, world, items, ctx, cameras, height = 1080, passes, exposure, labels, prompts = {}, onProgress }) {
  const enc = new TextEncoder();
  const files = {};
  const all = [];
  for (const [i, entry] of cameras.entries()) {
    const [w, h] = sizeFor(entry.aspect, height);
    const dir = `shot-${String(i + 1).padStart(2, "0")}-${slug(entry.name)}/`;
    onProgress?.(`Shot ${i + 1}/${cameras.length}: ${entry.name}`);
    const { cam, info } = describeShot({ world, entry, index: i, items, ctx, envRoot, w, h });
    if (prompts[entry.name]) info.prompt = prompts[entry.name];
    cam.layers.set(0);
    if (passes.beauty) {
      files[dir + "beauty.png"] = await toBytes(renderShot({ scene, entry, ctx, height, labels: [], exposure }));
      if (labels.length) files[dir + "beauty_labeled.png"] = await toBytes(renderShot({ scene, entry, ctx, height, labels, exposure }));
    }
    if (passes.depth) {
      // linear depth across the subject's space: white = near
      let far = 5;
      for (const it of items) if (it.list !== "cameras" && it.list !== "lights") {
        const b = new THREE.Box3().setFromObject(it.obj);
        if (!b.isEmpty()) for (let k = 0; k < 8; k++) far = Math.max(far, cam.position.distanceTo(new THREE.Vector3(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z)));
      }
      depthMat.uniforms.near.value = 0.1;
      depthMat.uniforms.far.value = Math.min(far + 2, 300);
      info.depth_range_m = [0.1, r2(depthMat.uniforms.far.value)];
      files[dir + "depth.png"] = await toBytes(plain(scene, envRoot, () => { scene.overrideMaterial = depthMat; try { return renderPass(scene, cam, w, h); } finally { scene.overrideMaterial = null; } }));
    }
    if (passes.normal) files[dir + "normal.png"] = await toBytes(plain(scene, envRoot, () => { scene.overrideMaterial = normalMat; try { return renderPass(scene, cam, w, h); } finally { scene.overrideMaterial = null; } }));
    if (passes.mask) {
      const { canvas, legend } = maskPass(scene, envRoot, items, cam, w, h);
      files[dir + "segmentation.png"] = await toBytes(canvas);
      info.segmentation_legend = legend;
    }
    if (passes.pose) {
      const { canvas, json } = posePass(items, cam, w, h);
      files[dir + "openpose.png"] = await toBytes(canvas);
      files[dir + "openpose.json"] = enc.encode(JSON.stringify(json, null, 1));
    }
    info.files = Object.keys(files).filter((f) => f.startsWith(dir)).map((f) => f.slice(dir.length));
    files[dir + "shot.json"] = enc.encode(JSON.stringify(info, null, 2));
    files[dir + "prompt.txt"] = enc.encode(`PROMPT\n${info.prompt}\n\nNEGATIVE PROMPT\n${info.negative_prompt}\n`);
    all.push(info);
    await new Promise((r) => setTimeout(r, 0)); // let the UI breathe between shots
  }
  onProgress?.("Shot sheet and scene data");
  files["shot-sheet.png"] = await toBytes(shotSheet({ scene, cameras, ctx, getLabels: () => labels, exposure }));
  files["scene.json"] = enc.encode(JSON.stringify(world, null, 2));
  files["prompts.txt"] = enc.encode(all.map((s) => `SHOT ${s.shot} — ${s.name} (${s.shot_type})\n${s.prompt}\n`).join("\n") + `\nNEGATIVE PROMPT (all shots)\n${all[0]?.negative_prompt || ""}\n`);
  files["README.txt"] = enc.encode(README);
  const { zipSync } = await import("fflate");
  return new Blob([zipSync(files, { level: 0 })], { type: "application/zip" });
}

const README = `WORLD BUILDER — SHOT PACK

One folder per shot camera. Use the files with any image or video model that takes
reference images / control maps (ControlNet, Flux / SDXL control, Runway, Kling, etc.).

beauty.png          The blocked-out render. Use as the init image (image-to-image),
                    composition reference, or first frame for image-to-video.
beauty_labeled.png  Same frame with character names burnt in (for you, not the model).
depth.png           Linear depth, white = near, black = far (ControlNet depth).
                    The metric range is in shot.json -> depth_range_m.
normal.png          View-space surface normals (ControlNet normal).
segmentation.png    Flat colors per character / object type. Colors are listed in
                    shot.json -> segmentation_legend (regional prompting, masks).
openpose.png/.json  COCO-18 skeletons of every character in frame (ControlNet OpenPose).
shot.json           Camera (focal length, FOV, sensor, height, tilt, heading, move),
                    who is in frame (screen box, facing, pose, distance), lighting
                    (key light direction relative to camera, practicals, sun angles),
                    visible set dressing, prompt and negative prompt.
prompt.txt          Ready-to-paste prompt + negative prompt for this shot.

At the top level:
shot-sheet.png      All shots side by side (keep framing consistent across a scene).
prompts.txt         Every shot's prompt in order.
scene.json          The full 3D scene; load it back into World Builder.

Tips: describe each character's real look (age, wardrobe, hair) in the prompt in
place of the mannequin, keep the same seed/style across shots, and feed beauty.png
plus one control map rather than all of them at once.
`;
