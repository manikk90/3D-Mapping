// Single source for the world format's vocabularies, shared by the server (zod schema),
// the browser renderer and the offline generator. Plus a forgiving sanitizer used for
// agent replies that had no schema enforcement and for hand-loaded JSON files.
export const COMPOSITE_KINDS = [
  "tree", "pine", "palm", "bush", "rock", "mountain", "cloud",
  "house", "hut", "tower", "skyscraper", "lamp", "car", "water", "crystal",
  "table", "chair", "sofa", "bed", "shelf", "cabinet", "door", "window",
  "candle", "plate", "bottle", "rug", "plant", "floor_lamp", "tv",
];
export const SIZED_KINDS = ["room", "bridge", "wall", "fence", "road", "box", "sphere", "cylinder", "cone", "torus"];
export const KINDS = [...COMPOSITE_KINDS, ...SIZED_KINDS];
export const CHARACTER_TYPES = ["man", "woman", "youth", "child"];
export const POSES = ["stand", "sit", "walk", "talk", "wave", "point", "crouch", "lie"];
const CHAR_COLORS = ["#5fd35f", "#e0905a", "#5aa0e0", "#b07ae0", "#e0d05a", "#e07aa8", "#5ad0c8", "#c8c8c8"]; // same as characters.js PALETTE
export const ASPECT_KEYS = ["16:9", "2.39:1", "4:3", "1:1", "9:16"];
export const CAMERA_MOVES = ["static", "push_in", "dolly_in", "dolly_out", "truck_left", "truck_right", "pan_left", "pan_right", "tilt_up", "tilt_down", "crane_up", "crane_down", "orbit_left", "orbit_right", "zoom_in", "zoom_out", "crash_zoom", "dolly_zoom", "whip_pan", "handheld"];
export const CROWD_TYPES = ["standing", "walking", "seated", "conversation", "rally", "queue", "mixed"];
export const ACTION_TYPES = ["walk_to", "run_to", "turn_to", "face", "sit_down", "stand_up", "wave", "talk", "point", "crouch", "idle"];
export const PART_SHAPE_NAMES = ["box", "sphere", "cylinder", "cone", "torus", "wedge"];
// set = the location (rooms, walls, buildings); env = sky, sun and ambient light
export const LOCK_GROUPS = ["set", "props", "characters", "crowds", "lights", "cameras", "env"];
export const SKIES = ["day", "sunset", "night", "overcast", "dawn", "alien"];
export const GROUNDS = ["grass", "sand", "snow", "rock", "dirt", "asphalt", "lava", "studio", "none"];

const num = (v, d = 0) => (Number.isFinite(+v) && v !== null && v !== "" ? +v : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const oneOf = (v, list, d) => (list.includes(v) ? v : d);
const hex = (v) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : null);
const str = (v, d = "") => (typeof v === "string" ? v.slice(0, 200) : d);
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);

// Fields only the editor writes (the agent may leave them out): full 3D rotation and
// per-part edits on objects, height and hand-posed joints on characters.
const vec = (v, d) => (Array.isArray(v) && v.length === 3 ? v.map((x) => num(x, 0)) : d);
function manualObjectEdits(o) {
  const out = {};
  if (num(o.rot_x)) out.rot_x = num(o.rot_x);
  if (num(o.rot_z)) out.rot_z = num(o.rot_z);
  if (o.parts && typeof o.parts === "object") {
    const parts = {};
    for (const [k, e] of Object.entries(o.parts)) {
      if (!/^\d+$/.test(k) || !e || typeof e !== "object") continue;
      parts[k] = e.hidden ? { hidden: true } : { ...(e.p ? { p: vec(e.p) } : {}), ...(e.r ? { r: vec(e.r) } : {}), ...(e.s ? { s: vec(e.s) } : {}), ...(hex(e.color) ? { color: hex(e.color) } : {}) };
    }
    if (Object.keys(parts).length) out.parts = parts;
  }
  const extra = arr(o.extra_parts, 200).filter((x) => x && typeof x === "object").map((x) => ({
    shape: oneOf(x.shape, PART_SHAPE_NAMES, "box"),
    p: vec(x.p, [0, 0.5, 0]), r: vec(x.r, [0, 0, 0]), s: vec(x.s, [1, 1, 1]), color: hex(x.color) || "#b8b4ac",
  }));
  if (extra.length) out.extra_parts = extra;
  if (o.locked) out.locked = true;
  return out;
}
function cleanActions(list) {
  return arr(list, 60).filter((a) => a && ACTION_TYPES.includes(a.type)).map((a) => ({
    type: a.type, start: Math.max(0, num(a.start, 0)), dur: clamp(num(a.dur, 2), 0.2, 120),
    ...(a.x !== null && a.x !== undefined ? { x: num(a.x) } : {}), ...(a.z !== null && a.z !== undefined ? { z: num(a.z) } : {}),
    ...(a.target ? { target: str(a.target) } : {}), ...(a.angle !== null && a.angle !== undefined ? { angle: num(a.angle) } : {}),
  })).sort((a, b) => a.start - b.start);
}
function cleanKeys(list) {
  return arr(list, 60).filter(Boolean).map((k) => ({
    t: Math.max(0, num(k.t)), x: num(k.x), y: num(k.y, 1.6), z: num(k.z), tx: num(k.tx), ty: num(k.ty, 1), tz: num(k.tz), focal: clamp(num(k.focal, 35), 8, 300),
  })).sort((a, b) => a.t - b.t);
}
function cleanJoints(j) {
  const out = {};
  for (const [k, v] of Object.entries(j)) if (/^[a-z]+$/.test(k) && Array.isArray(v)) out[k] = vec(v, [0, 0, 0]);
  return out;
}

// Limits are generous on purpose: the editor itself can make hundreds of characters (crowd → individuals),
// editable scatter and many lights, and every undo / reload passes through here.
export function sanitizeWorld(raw) {
  const w = raw && typeof raw === "object" ? raw : {};
  const e = w.environment || {};
  const env = {
    sky: oneOf(e.sky, SKIES, "day"),
    background: hex(e.background),
    fog: clamp(num(e.fog, 0.1), 0, 1),
    ground: oneOf(e.ground, GROUNDS, "grass"),
    ground_color: hex(e.ground_color),
    size: clamp(num(e.size, 200), 20, 1000),
    hilliness: clamp(num(e.hilliness, 0.2), 0, 1),
    terrain_shape: oneOf(e.terrain_shape, ["open", "island", "valley"], "open"),
    seed: Math.round(num(e.seed, 7)),
    water_level: e.water_level === null || e.water_level === undefined ? null : num(e.water_level, 0),
    detail: oneOf(e.detail, ["quick", "detailed"], "quick"),
    sun: e.sun && typeof e.sun === "object" ? {
      azimuth: num(e.sun.azimuth, 45), elevation: clamp(num(e.sun.elevation, 45), -10, 90),
      intensity: clamp(num(e.sun.intensity, 2), 0, 20), color: hex(e.sun.color) || "#fff6e0", shadows: e.sun.shadows !== false,
    } : null,
    ambient: e.ambient && typeof e.ambient === "object" ? {
      intensity: clamp(num(e.ambient.intensity, 1), 0, 10), sky: hex(e.ambient.sky) || "#8fb4e8", ground: hex(e.ambient.ground) || "#5a4a3a",
    } : null,
  };
  const objects = arr(w.objects, 3000).filter((o) => o && KINDS.includes(o.kind)).map((o) => ({
    kind: o.kind, x: num(o.x), y: num(o.y), z: num(o.z),
    sx: num(o.sx, 1) || 1, sy: num(o.sy, 1) || 1, sz: num(o.sz, 1) || 1,
    rot_y: num(o.rot_y), color: hex(o.color), label: o.label ? str(o.label) : null,
    ...manualObjectEdits(o),
  }));
  const scatter = arr(w.scatter, 30).filter((s) => s && KINDS.includes(s.kind)).map((s) => ({
    kind: s.kind, count: clamp(Math.round(num(s.count, 10)), 0, 300), cx: num(s.cx), cz: num(s.cz),
    radius: Math.max(1, num(s.radius, 20)), min_scale: num(s.min_scale, 0.8) || 0.8, max_scale: num(s.max_scale, 1.2) || 1.2, color: hex(s.color),
  }));
  const names = new Set();
  const characters = arr(w.characters, 400).filter(Boolean).map((c, i) => {
    let name = str(c.name).trim() || `Character_${i + 1}`;
    while (names.has(name)) name += "_2";
    names.add(name);
    return {
      name, type: oneOf(c.type, CHARACTER_TYPES, "man"), x: num(c.x), z: num(c.z), rot_y: num(c.rot_y),
      pose: oneOf(c.pose, POSES, "stand"), color: hex(c.color) || CHAR_COLORS[i % CHAR_COLORS.length], show_label: c.show_label !== false,
      ...(num(c.y) ? { y: num(c.y) } : {}),
      ...(c.joints && typeof c.joints === "object" ? { joints: cleanJoints(c.joints) } : {}),
      ...(Array.isArray(c.actions) && c.actions.length ? { actions: cleanActions(c.actions) } : {}),
      ...(c.locked ? { locked: true } : {}),
    };
  });
  const cameras = arr(w.cameras, 200).filter(Boolean).map((c, i) => ({
    name: str(c.name).trim() || `Camera_${i + 1}`, x: num(c.x), y: num(c.y, 1.6), z: num(c.z, 5),
    look_at: names.has(c.look_at) ? c.look_at : null, tx: num(c.tx), ty: num(c.ty, 1), tz: num(c.tz),
    focal_mm: clamp(num(c.focal_mm, 35), 8, 300), aspect: oneOf(c.aspect, ASPECT_KEYS, "16:9"),
    move: oneOf(c.move, CAMERA_MOVES, "static"), move_seconds: clamp(num(c.move_seconds, 4), 1, 30),
    ...(num(c.roll) ? { roll: clamp(num(c.roll), -45, 45) } : {}),
    ...(Array.isArray(c.keys) && c.keys.length ? { keys: cleanKeys(c.keys) } : {}),
    ...(c.locked ? { locked: true } : {}),
  }));
  const lights = arr(w.lights, 64).filter(Boolean).map((l, i) => ({
    name: str(l.name).trim() || `Light_${i + 1}`,
    type: oneOf(l.type, ["point", "spot"], "point"),
    x: num(l.x), y: num(l.y, 2), z: num(l.z), color: hex(l.color) || "#ffcf8a",
    intensity: clamp(num(l.intensity, 1), 0, 50), distance: clamp(num(l.distance, 20), 0, 500),
    look_at: names.has(l.look_at) ? l.look_at : null,
    tx: num(l.tx, num(l.x)), ty: num(l.ty, 0), tz: num(l.tz, num(l.z)),
    angle: clamp(num(l.angle, 35), 2, 89), penumbra: clamp(num(l.penumbra, 0.4), 0, 1),
    cast_shadow: Boolean(l.cast_shadow),
    ...(l.locked ? { locked: true } : {}),
  }));
  const crowds = arr(w.crowds, 60).filter(Boolean).map((c, i) => ({
    name: str(c.name).trim() || `Crowd_${i + 1}`, type: oneOf(c.type, CROWD_TYPES, "standing"),
    count: clamp(Math.round(num(c.count, 20)), 1, 300), cx: num(c.cx), cz: num(c.cz), radius: clamp(num(c.radius, 6), 0.5, 200),
    face_x: c.face_x === null || c.face_x === undefined ? null : num(c.face_x), face_z: c.face_z === null || c.face_z === undefined ? null : num(c.face_z),
    seed: Math.round(num(c.seed, 1 + i)), palette: oneOf(c.palette, ["muted", "vivid", "mono"], "muted"), with_seats: c.with_seats !== false,
    ...(c.locked ? { locked: true } : {}),
  }));
  const tl = w.timeline && typeof w.timeline === "object" ? w.timeline : {};
  const timeline = {
    duration: tl.duration === null || tl.duration === undefined ? null : clamp(num(tl.duration, 8), 1, 600),
    cuts: arr(tl.cuts, 100).filter((c) => c && typeof c.camera === "string").map((c) => ({ t: Math.max(0, num(c.t)), camera: str(c.camera) })).sort((a, b) => a.t - b.t),
  };
  const L = w.locks && typeof w.locks === "object" ? w.locks : {};
  const locks = Object.fromEntries(LOCK_GROUPS.map((g) => [g, Boolean(L[g])]));
  locks.set = L.set === undefined ? Boolean(L.world) : Boolean(L.set);
  locks.env = L.env === undefined ? Boolean(L.world) : Boolean(L.env); // older saves: the whole-world lock also held the sky
  locks.init = Boolean(L.init); // the app locks the initial location in place once (see app.js lockInitialSet)
  const cam = w.camera || {};
  const s = env.size;
  const camera = { x: num(cam.x, s * 0.4), y: num(cam.y, s * 0.3), z: num(cam.z, s * 0.4), tx: num(cam.tx), ty: num(cam.ty), tz: num(cam.tz) };
  // an empty title is the app's blank starting canvas; keep it empty
  return { title: typeof w.title === "string" ? w.title.slice(0, 200) : "Untitled world", summary: str(w.summary, ""), environment: env, objects, scatter, characters, crowds, cameras, lights, camera, timeline, locks };
}
