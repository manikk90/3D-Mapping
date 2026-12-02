// 🎯 Auto-framing: turns a frame spec (shot size, angle, viewpoint, composition, lens) into a real
// camera placed around the characters, and lighting setups into real lights and sky changes.
import * as THREE from "three";
import { ASPECTS, vfovFor, focalFromVfov } from "./cameras.js";
import { entry as lib } from "./shotlib.js";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const D2R = Math.PI / 180;
const flat = (v) => V(v.x, 0, v.z);
const rotY = (v, deg) => v.clone().applyAxisAngle(UP, deg * D2R);
const r2 = (v) => Math.round(v * 100) / 100;
const STAND = { man: 1.8, woman: 1.68, youth: 1.52, child: 1.15 };
const STRUCTURE = new Set(["room", "road", "mountain", "cloud", "water", "bridge", "rug", "wall", "fence", "skyscraper", "house", "tower", "hut"]);
const PROPS = ["plate", "bottle", "candle", "plant", "tv", "lamp", "floor_lamp", "box", "sphere", "cylinder"];
export const RIG = "✦ "; // prefix of lights made by lighting setups (replaced on the next setup)

// Everything the solver needs to know about the current set.
export function frameContext(app) {
  const ctx = app.camCtx();
  const chars = app.items.filter((i) => i.list === "characters" && i.obj).map((it) => {
    const box = new THREE.Box3().setFromObject(it.obj);
    const pos = it.obj.position.clone();
    const a = (it.entry.rot_y || 0) * D2R;
    const head = (ctx.heads.get(it.entry.name) || V(pos.x, box.max.y - 0.1, pos.z)).clone();
    return { name: it.entry.name, type: it.entry.type, entry: it.entry, head, top: Math.max(box.max.y, head.y + 0.1), ground: ctx.heightAt(pos.x, pos.z), standH: STAND[it.entry.type] || 1.75, pos, fwd: V(Math.sin(a), 0, Math.cos(a)) };
  });
  const objects = app.items.filter((i) => i.list === "objects" && i.obj).map((it) => {
    const box = new THREE.Box3().setFromObject(it.obj);
    return { entry: it.entry, kind: it.entry.kind, box, center: box.getCenter(V()), size: box.getSize(V()) };
  });
  const crowds = app.items.filter((i) => i.list === "crowds" && i.obj).map((it) => { const box = new THREE.Box3().setFromObject(it.obj); return { entry: it.entry, box, center: box.getCenter(V()), size: box.getSize(V()) }; });
  // the set: union of props/furniture (not sky, mountains, huge terrain pieces) near the action
  const size = ctx.size || 100;
  const set = new THREE.Box3();
  const focus = chars.length ? chars.reduce((a, c) => a.add(c.pos), V()).multiplyScalar(1 / chars.length) : app.orbit?.target?.clone() || V();
  for (const o of objects) if (!["cloud", "mountain"].includes(o.kind) && flat(o.center).distanceTo(flat(focus)) < size * 0.35) set.union(o.box);
  for (const c of chars) set.expandByPoint(c.pos).expandByPoint(V(c.pos.x, c.top, c.pos.z));
  for (const c of crowds) set.union(c.box);
  if (set.isEmpty()) set.setFromCenterAndSize(focus, V(8, 2, 8));
  return { chars, objects, crowds, set, heightAt: ctx.heightAt, size, view: app.viewCam?.position?.clone() || V(0, 3, 10), cameras: app.world.cameras };
}

const fitLens = (cover, dist, aspect) => THREE.MathUtils.clamp(focalFromVfov(2 * Math.atan(cover / 2 / Math.max(0.05, dist)) / D2R, aspect), 10, 200);
const halfV = (lens, aspect) => (vfovFor(lens, aspect) * D2R) / 2;
const halfH = (lens, aspect) => Math.atan(Math.tan(halfV(lens, aspect)) * aspect);

// Side of the A–B action line every camera should stay on (180° rule).
function lineSide(A, B, fc, skip) {
  const u = flat(B.head.clone().sub(A.head)).normalize();
  const n = V(-u.z, 0, u.x);
  const mid = A.head.clone().add(B.head).multiplyScalar(0.5);
  for (const c of fc.cameras || []) {
    if (c.name === skip) continue;
    const d = V(c.x - mid.x, 0, c.z - mid.z).dot(n);
    if (Math.abs(d) > 0.25) return n.multiplyScalar(Math.sign(d));
  }
  // prefer the side the characters roughly face, else the viewport's side
  const facing = A.fwd.clone().add(B.fwd).dot(n);
  if (Math.abs(facing) > 0.3) return n.multiplyScalar(Math.sign(facing));
  return n.multiplyScalar(Math.sign(flat(fc.view.clone().sub(mid)).dot(n)) || 1);
}

// spec: { size, angle, view, comp, lens_mm, subject, other, aspect, az, move, seconds, name }
// → { entry (camera), notes[] }
export function solveFrame(spec, fc) {
  const notes = [];
  const size = lib("size", spec.size) || lib("size", "ms");
  const angle = lib("angle", spec.angle) || lib("angle", "eye");
  let view = lib("view", spec.view) || lib("view", "three_q");
  const comp = lib("comp", spec.comp) || lib("comp", "auto");
  const aspectKey = ASPECTS[spec.aspect] ? spec.aspect : "16:9";
  const aspect = ASPECTS[aspectKey];
  const byName = (n) => (n ? fc.chars.find((c) => c.name === n) : null);
  let A = byName(spec.subject) || fc.chars[0] || null;
  let B = byName(spec.other);
  if (!B || B === A) B = A ? fc.chars.filter((c) => c !== A).sort((p, q) => p.pos.distanceTo(A.pos) - q.pos.distanceTo(A.pos))[0] || null : null;
  if (view.rel && view.rel !== "group" && !(A && B)) {
    if (A) notes.push(`${view.name} needs two characters, so this is a ¾ single.`);
    view = lib("view", "three_q");
  }
  if (view.rel === "group" && fc.chars.length < 2) view = lib("view", "three_q");
  const wideNoSubject = !A || ((size.id === "ews" || size.id === "ws") && (spec.view === "group" || !spec.subject) && fc.chars.length > 2);

  // ---------- what we frame: aim point + vertical coverage ----------
  const k = A ? A.standH : 1.75;
  let cover = size.cover * k, aim, gY, faceDir;
  const setSize = fc.set.getSize(V()), setCenter = fc.set.getCenter(V());
  if (!A || wideNoSubject) {
    // the set itself (no characters, or a crowd-wide establishing)
    gY = fc.heightAt(setCenter.x, setCenter.z);
    const extent = Math.max(setSize.x, setSize.z, 4);
    if (["ews", "ws", "fs"].includes(size.id)) {
      cover = extent * { ews: 0.95, ws: 0.55, fs: 0.38 }[size.id];
      aim = V(setCenter.x, gY + cover * 0.3, setCenter.z);
    } else {
      const props = fc.objects.filter((o) => !STRUCTURE.has(o.kind)).sort((p, q) => flat(p.center).distanceTo(flat(setCenter)) - flat(q.center).distanceTo(flat(setCenter)));
      const o = props.find((p) => PROPS.includes(p.kind)) || props[0];
      if (o) { aim = o.center.clone(); cover = Math.max(o.size.y, o.size.x * 0.6, 0.2) * { mws: 1.6, ms: 1.3, mcu: 1.1, cu: 0.9, ecu: 0.45, insert: 1.1 }[size.id] || 1.2; }
      else { aim = V(setCenter.x, gY + 1, setCenter.z); }
      if (!o && A) aim = A.head.clone();
    }
    faceDir = flat(fc.view.clone().sub(aim)).normalize();
    if (faceDir.lengthSq() < 0.01) faceDir = V(0, 0, 1);
  } else if (view.rel === "two" || view.rel === "group") {
    const people = view.rel === "two" ? [A, B] : fc.chars;
    const mid = people.reduce((a, c) => a.add(c.head), V()).multiplyScalar(1 / people.length);
    gY = Math.min(...people.map((c) => c.ground));
    const top = Math.max(...people.map((c) => c.top));
    aim = mid.clone();
    if (size.id === "fs" || size.id === "ws" || size.id === "ews") { cover = Math.max(cover, (top - gY) * 1.2); aim.y = gY + (top - gY) / 2 + cover * 0.05; }
    else aim.y = mid.y - cover / 6;
    faceDir = null;
  } else if (size.id === "insert") {
    // hands, or a prop within reach
    const near = fc.objects.filter((o) => PROPS.includes(o.kind) && flat(o.center).distanceTo(flat(A.pos)) < 1.3).sort((p, q) => p.center.distanceTo(A.head) - q.center.distanceTo(A.head))[0];
    aim = near ? near.center.clone() : A.pos.clone().addScaledVector(A.fwd, 0.32).setY(A.ground + (A.top - A.ground) * 0.52);
    gY = A.ground; cover = size.cover; faceDir = A.fwd.clone();
  } else {
    const eyeY = A.head.y - 0.02;
    gY = A.ground;
    aim = A.head.clone();
    switch (size.id) {
      case "ecu": aim.y = eyeY; break;
      case "cu": case "mcu": case "ms": aim.y = eyeY - cover / 6; break; // eyes on the upper third line
      case "mws": aim.y = A.top + 0.08 * cover - cover / 2; break;
      case "fs": cover = Math.max(cover, (A.top - gY) * 1.18); aim.y = (gY + A.top) / 2 + 0.03 * cover; break;
      case "ws": aim.y = gY + cover * 0.42; break;
      case "ews": aim.y = gY + cover * 0.3; break;
    }
    aim.x = A.pos.x; aim.z = A.pos.z;
    if (size.id === "ecu" || size.id === "cu" || size.id === "mcu") { aim.x = A.head.x; aim.z = A.head.z; }
    faceDir = A.fwd.clone();
  }
  if (comp.widen) cover *= comp.widen;

  // ---------- direction from the aim toward the camera ----------
  let n = A && B ? lineSide(A, B, fc, spec.name) : null;
  const towardView = (v) => (flat(fc.view.clone().sub(aim)).dot(v) >= 0 ? 1 : -1);
  let dirH;
  if (view.rel === "two") dirH = n.clone();
  else if (view.rel === "group") {
    const avg = fc.chars.reduce((a, c) => a.add(c.fwd), V());
    if (avg.length() > 0.35 * fc.chars.length) dirH = avg.normalize();
    else { const far = [...fc.chars].sort((p, q) => q.pos.distanceTo(A.pos) - p.pos.distanceTo(A.pos))[0]; const u = flat(far.pos.clone().sub(A.pos)).normalize(); dirH = V(-u.z, 0, u.x); dirH.multiplyScalar(towardView(dirH)); }
  } else if (view.rel === "clean") {
    const u = flat(B.head.clone().sub(A.head)).normalize();
    dirH = rotY(u, 20); if (dirH.dot(n) < 0) dirH = rotY(u, -20);
  } else if (faceDir) {
    const az = spec.az != null ? spec.az : view.az || 0;
    if (spec.az != null) dirH = rotY(faceDir, az);
    else {
      const a = rotY(faceDir, az), b = rotY(faceDir, -az);
      const ref = n || flat(fc.view.clone().sub(aim)).normalize();
      dirH = a.dot(ref) >= b.dot(ref) ? a : b;
    }
  } else dirH = flat(fc.view.clone().sub(aim)).normalize();
  if (dirH.lengthSq() < 0.01) dirH = V(0, 0, 1);
  dirH.normalize();

  // composition that re-orients the camera to the set
  const room = fc.objects.find((o) => o.kind === "room" && insideRoom(o, aim, 0));
  if (comp.snap) {
    const base = room ? room.entry.rot_y || 0 : 0;
    const yaw = Math.atan2(dirH.x, dirH.z) / D2R - base - (comp.offset || 0);
    const snapped = Math.round(yaw / comp.snap) * comp.snap + base + (comp.offset || 0);
    dirH = V(Math.sin(snapped * D2R), 0, Math.cos(snapped * D2R));
  }

  // ---------- distance and camera position ----------
  let lens = spec.lens_mm || size.lens;
  let d = cover / 2 / Math.tan(halfV(lens, aspect));
  if (view.rel === "two" || view.rel === "group") {
    const people = view.rel === "two" ? [A, B] : fc.chars;
    let span = 0;
    for (const p of people) for (const q of people) span = Math.max(span, flat(p.head.clone().sub(q.head)).length());
    d = Math.max(d, (span / 2 + 0.5) / Math.tan(halfH(lens, aspect)));
  }
  let P, T;
  let fixedLens = Boolean(spec.lens_mm);
  if (view.rel === "ots" || view.rel === "dirty" || view.rel === "pov") {
    const back = flat(B.head.clone().sub(A.head)).normalize();
    const dy = angle.elev > 10 ? 0.3 : angle.elev < -10 ? -0.22 : -0.04;
    if (view.rel === "pov") {
      P = B.head.clone().addScaledVector(back.clone().negate(), 0.12).add(V(0, -0.04, 0));
      if (!fixedLens) lens = fitLens(cover, P.distanceTo(aim), aspect);
    } else {
      // slide sideways until the near person's head sits at the frame edge: OTS ≈ 60% out, dirty ≈ a sliver
      // sample the near person's head, shoulders and chest; the closest one to the frame center decides
      const want = view.rel === "ots" ? 0.42 : 0.82, behind = view.rel === "ots" ? 0.6 : 0.75;
      const side = V(-back.z, 0, back.x);
      const body = [];
      for (let y = B.top - 0.05; y > B.ground + 0.45; y -= 0.15) for (const w of [-0.22, 0, 0.22]) body.push(V(B.pos.x, y, B.pos.z).addScaledVector(side, y > B.top - 0.3 ? w * 0.5 : w));
      for (let lat = 0.18; lat <= 1.6; lat += 0.04) {
        P = B.head.clone().addScaledVector(back, behind).addScaledVector(n, lat).add(V(0, dy, 0));
        if (!fixedLens) lens = fitLens(cover, P.distanceTo(aim), aspect);
        const axis = aim.clone().sub(P).normalize(), right = V().crossVectors(axis, UP).normalize(), up = V().crossVectors(right, axis);
        const th = Math.tan(halfH(lens, aspect)), tv = Math.tan(halfV(lens, aspect));
        let nearest = 2;
        for (const q of body) {
          const d = q.clone().sub(P), depth = d.dot(axis);
          if (depth <= 0.05) continue;
          if ((Math.abs(d.dot(up)) - 0.12) / depth / tv > 1) continue; // above or below the frame
          nearest = Math.min(nearest, (Math.abs(d.dot(right)) - 0.13) / depth / th); // inner edge of a ~13 cm thick body part
        }
        if (nearest >= want) break;
      }
    }
    if (["overhead", "worm", "aerial", "ground"].includes(angle.id)) notes.push(`${angle.name} doesn't suit ${view.name}; kept it at shoulder height.`);
  } else if (angle.height != null) {
    P = aim.clone().addScaledVector(dirH, d);
    P.y = gY + angle.height * k;
    if (!fixedLens) lens = fitLens(cover, P.distanceTo(aim), aspect);
  } else if (angle.ground) {
    P = V(0, gY + 0.15, 0);
    const hd = Math.max(0.6, (aim.y - P.y) / Math.tan(-angle.elev * D2R));
    P.x = aim.x + dirH.x * hd; P.z = aim.z + dirH.z * hd;
    if (!fixedLens) lens = Math.max(14, fitLens(cover, P.distanceTo(aim), aspect));
  } else {
    let e = (comp.level ? 0 : angle.elev) * D2R;
    const far = angle.far || 1;
    P = aim.clone().addScaledVector(dirH, d * far * Math.cos(e)).add(V(0, d * far * Math.sin(e), 0));
    if (angle.id === "overhead") P.addScaledVector(dirH, 0.02);
  }

  // composition that moves the camera relative to the set
  if (comp.through || comp.along) {
    const moved = comp.along ? alongLines(aim, dirH, fc) : throughFrame(aim, dirH, comp, fc);
    if (moved) {
      const keep = P.y - aim.y;
      const dist = moved.dist;
      P = aim.clone().addScaledVector(moved.dir, dist); P.y = aim.y + (comp.along ? Math.min(keep, 0.1) : Math.max(-0.2, Math.min(keep, 0.6)));
      if (!fixedLens) lens = moved.cover ? fitLens(moved.cover, P.distanceTo(moved.coverAt || aim), aspect) : fitLens(cover, P.distanceTo(aim), aspect);
      dirH = moved.dir;
    } else notes.push(comp.through?.[0] === "door" ? "No door or window near the subject, so it's framed normally." : comp.along ? "No long set piece to use as leading lines." : "No foreground object between camera and subject.");
  }

  // keep the camera inside a room's walls (the front of a room is open)
  if (room) {
    const clamped = clampToRoom(room, aim, P);
    if (clamped) {
      P = clamped;
      if (!fixedLens) { const was = lens; lens = Math.max(12, fitLens(cover, P.distanceTo(aim), aspect)); if (was - lens > 4) notes.push(`Moved inside the room; widened to ${Math.round(lens)} mm.`); }
    }
  }
  const gP = fc.heightAt(P.x, P.z);
  if (P.y < gP + 0.06) P.y = gP + 0.06;

  // ---------- screen placement (rule of thirds, lead room…) ----------
  T = aim.clone();
  const look = aim.clone().sub(P);
  const D = look.length();
  const right = V().crossVectors(look, UP).normalize();
  let sx = comp.sx;
  if (comp.id === "auto") sx = A && !wideNoSubject && !view.rel && ["mws", "ms", "mcu", "cu"].includes(size.id) ? "lead" : 0;
  if (typeof sx === "string") {
    const f = A ? A.fwd.dot(right) : 0; // >0: subject turned toward screen-right
    const dirSign = Math.abs(f) < 0.12 ? 1 : Math.sign(f);
    const mag = { lead: 1 / 3, far: 0.62, golden: 0.236, short: 1 / 3 }[sx];
    sx = (sx === "short" ? 1 : -1) * dirSign * mag; // lead room: subject on the side opposite their gaze
  }
  if (sx) T.addScaledVector(right, -sx * D * Math.tan(halfH(lens, aspect)));
  if (comp.sy) T.y += -comp.sy * D * Math.tan(halfV(lens, aspect));

  const gT = fc.heightAt(T.x, T.z);
  const entry = {
    name: spec.name || "Shot",
    x: r2(P.x), y: r2(P.y - gP), z: r2(P.z), look_at: null,
    tx: r2(T.x), ty: r2(T.y - gT), tz: r2(T.z),
    focal_mm: Math.round(THREE.MathUtils.clamp(lens, 10, 200)), aspect: aspectKey,
    move: spec.move || "static", move_seconds: THREE.MathUtils.clamp(Number(spec.seconds) || 4, 1, 30),
  };
  if (angle.roll) entry.roll = angle.roll * (dirH.x >= 0 ? 1 : -1);
  return { entry, notes, subject: A?.name || null, other: B?.name || null };
}

// ---- helpers for set-aware composition ----
function insideRoom(o, p, margin) {
  const e = o.entry;
  const local = V(p.x - e.x, 0, p.z - e.z).applyAxisAngle(UP, -(e.rot_y || 0) * D2R);
  return Math.abs(local.x) < (e.sx || 6) / 2 - margin && local.z > -(e.sz || 5) / 2 + margin && local.z < (e.sz || 5) / 2 + 0.01;
}
// If P is outside the side/back walls, slide it toward the aim until it's inside.
function clampToRoom(o, aim, P) {
  const e = o.entry, a = -(e.rot_y || 0) * D2R, m = 0.22;
  const toLocal = (p) => V(p.x - e.x, p.y, p.z - e.z).applyAxisAngle(UP, a);
  const hw = (e.sx || 6) / 2 - m, back = -(e.sz || 5) / 2 + m;
  const p = toLocal(P), q = toLocal(aim);
  if (Math.abs(p.x) <= hw && p.z >= back) return null;
  let t = 1;
  if (p.x > hw) t = Math.min(t, (hw - q.x) / (p.x - q.x));
  if (p.x < -hw) t = Math.min(t, (-hw - q.x) / (p.x - q.x));
  if (p.z < back) t = Math.min(t, (back - q.z) / (p.z - q.z));
  t = Math.max(0.08, t);
  return aim.clone().lerp(P, t);
}
// Frame within a frame: a door or window behind the subject frames them. Foreground: shoot past a near object.
function throughFrame(aim, dirH, comp, fc) {
  const wantFrame = comp.through[0] !== "*";
  let best = null;
  for (const o of fc.objects) {
    if (wantFrame ? !comp.through.includes(o.kind) : STRUCTURE.has(o.kind) || ["door", "window"].includes(o.kind)) continue;
    const w = flat(o.center.clone().sub(aim)); const dist = w.length();
    if (dist < (wantFrame ? 0.8 : 0.7) || dist > (wantFrame ? 12 : 4.5)) continue;
    const dir = w.normalize();
    const score = wantFrame ? -dir.dot(dirH) : dir.dot(dirH); // frame: object behind the subject; foreground: between camera and subject
    if (score < (wantFrame ? -0.2 : 0.35)) continue;
    if (!best || score - dist * 0.03 > best.score) best = { o, dir, dist, score: score - dist * 0.03 };
  }
  if (!best) return null;
  if (wantFrame) {
    const dir = best.dir.clone().negate(); // camera opposite the door/window
    const camDist = Math.max(2.2, best.dist * 0.9);
    return { dir, dist: camDist, cover: best.o.size.y * 1.25, coverAt: best.o.center };
  }
  return { dir: best.dir, dist: best.dist + 0.55 };
}
function alongLines(aim, dirH, fc) {
  const LONG = ["table", "road", "wall", "fence", "bridge", "sofa", "bed", "shelf", "rug"];
  let best = null;
  for (const o of fc.objects) {
    if (!LONG.includes(o.kind)) continue;
    const len = Math.max(o.size.x, o.size.z);
    if (len < 1.4 || flat(o.center.clone().sub(aim)).length() > 6) continue;
    const axis = o.size.x >= o.size.z ? V(1, 0, 0) : V(0, 0, 1);
    const dir = axis.dot(dirH) >= 0 ? axis : axis.negate();
    if (!best || len > best.len) best = { dir, len };
  }
  return best ? { dir: best.dir, dist: Math.max(2.5, best.len * 0.9) } : null;
}

// ---------- lighting setups ----------
// refs: { subject (frameContext char or null), camP, camT (Vector3), fc }
// scope "subject" setups only add lights (cheap, per frame); "scene" setups also change sky / sun / ambient.
export function applyLighting(world, id, refs, { env = true, lights = true, prefix = RIG } = {}) {
  const L = lib("light", id);
  if (!L) return [];
  const notes = [];
  const E = world.environment;
  const S = refs.subject;
  const center = S ? S.head.clone() : refs.camT?.clone() || V(0, 1.5, 0);
  const camP = refs.camP?.clone() || center.clone().add(V(0, 0, 3));
  const H = refs.fc?.heightAt || (() => 0);
  const toCam = flat(camP.clone().sub(center)).normalize();
  if (toCam.lengthSq() < 0.01) toCam.set(0, 0, 1);
  const rightCam = V().crossVectors(toCam.clone().negate(), UP).normalize();
  const faceSide = S ? (Math.abs(S.fwd.dot(rightCam)) < 0.1 ? 1 : Math.sign(S.fwd.dot(rightCam))) : 1;
  world.lights = (world.lights || []).filter((l) => !l.name.startsWith(prefix));
  const exterior = !(world.objects || []).some((o) => o.kind === "room") && !E.background;
  const spot = (name, az, up, dist, color, intensity, cone = 30, pen = 0.5, shadow = false, sideSign = faceSide) => {
    const dir = rotY(toCam, az * sideSign);
    const p = center.clone().addScaledVector(dir, dist * Math.cos(up * D2R)).add(V(0, dist * Math.sin(up * D2R), 0));
    return { name: RIG + name, type: "spot", x: r2(p.x), y: r2(Math.max(0.15, p.y - H(p.x, p.z))), z: r2(p.z), color, intensity, distance: 14, look_at: S ? S.name : null,
      tx: r2(center.x), ty: r2(center.y - H(center.x, center.z)), tz: r2(center.z), angle: cone, penumbra: pen, cast_shadow: shadow };
  };
  const point = (name, p, color, intensity, distance = 8) => ({ name: RIG + name, type: "point", x: r2(p.x), y: r2(Math.max(0.1, p.y - H(p.x, p.z))), z: r2(p.z), color, intensity, distance, look_at: null, tx: r2(p.x), ty: 0, tz: r2(p.z), angle: 30, penumbra: 0.5, cast_shadow: false });
  const amb = (intensity, sky, ground) => { if (env) E.ambient = { intensity, sky, ground }; };
  const sun = (azimuthFromCam, elevation, color, intensity, shadows = true) => {
    if (!env) return;
    const d = rotY(toCam, azimuthFromCam); // direction from subject toward the sun
    E.sun = { azimuth: Math.round(((Math.atan2(d.x, d.z) / D2R) % 360 + 360) % 360), elevation, intensity, color, shadows };
  };
  const add = (...ls) => { if (lights) world.lights.push(...ls.map((l) => ({ ...l, name: prefix + l.name.slice(RIG.length) }))); };

  switch (id) {
    case "natural": if (env) { E.sun = null; E.ambient = null; } break;
    // subject patterns (relative to this camera)
    case "three_point": add(spot("Key", 45, 35, 2.4, "#ffe2c0", 5, 30, 0.5, true), spot("Fill", -50, 10, 2.6, "#c8d8ff", 1.6, 45, 0.9), spot("Rim", 160, 40, 2.2, "#ffffff", 4, 25, 0.4)); if (env) amb(0.6, "#9aa8c0", "#2a2a30"); break;
    case "rembrandt": add(spot("Key", 50, 45, 2.2, "#ffd9b0", 6.5, 28, 0.35, true)); if (env) amb(0.3, "#8a90a0", "#1a1a1e"); break;
    case "loop": add(spot("Key", 32, 30, 2.3, "#ffe8cc", 5.5, 30, 0.5, true), spot("Fill", -45, 5, 2.8, "#d0dcff", 1.8, 50, 1)); if (env) amb(0.55, "#9aa8c0", "#2a2a30"); break;
    case "butterfly": add(spot("Key", 0, 50, 2.0, "#fff0e0", 6, 30, 0.5, true), spot("Fill", 0, -25, 1.6, "#ffffff", 1.2, 45, 1)); if (env) amb(0.55, "#a0a8b8", "#2a2a30"); break;
    case "split": add(spot("Key", 90, 5, 2.0, "#ffe6cc", 6.5, 26, 0.3, true)); if (env) amb(0.2, "#707888", "#101014"); break;
    case "broad": add(spot("Key", 50, 30, 2.3, "#ffe6cc", 5.5, 32, 0.5, true, -faceSide), spot("Fill", -40, 5, 2.8, "#d0dcff", 1.5, 50, 1, false, -faceSide)); if (env) amb(0.55, "#9aa8c0", "#2a2a30"); break;
    case "short": add(spot("Key", 55, 30, 2.2, "#ffe0c0", 6, 30, 0.45, true, faceSide)); if (env) amb(0.35, "#8a90a0", "#1a1a1e"); break;
    case "rim": add(spot("Rim", 165, 30, 2.0, "#fff4e6", 8, 28, 0.3), spot("Fill", 20, 5, 2.6, "#c8d8ff", 0.9, 50, 1)); if (env) amb(0.35, "#8090a8", "#141418"); break;
    case "under": add(spot("Under", 12, -50, 1.4, "#ffe6c8", 5.5, 40, 0.5, true)); if (env) amb(0.16, "#405070", "#050508"); break;
    // scene looks
    case "silhouette":
      if (E.background) E.background = "#f0dfc2"; else if (env) E.sky = "sunset";
      sun(180, 9, "#ffc890", 3.2); amb(0.09, "#ffb070", "#030303");
      add(spot("Rim", 175, 20, 2.4, "#fff0d8", 9, 30, 0.3));
      break;
    case "high_key":
      if (env && exterior) E.sky = "day";
      if (E.background && env) E.background = "#e9edf2";
      sun(40, 55, "#ffffff", 1.6, false); amb(1.8, "#ffffff", "#d8d8d8");
      add(spot("Key", 30, 25, 2.6, "#ffffff", 3, 55, 1), spot("Fill", -35, 10, 2.6, "#ffffff", 2.2, 55, 1));
      break;
    case "low_key":
      if (env && exterior) E.sky = "night";
      if (E.background && env) E.background = "#06070a";
      sun(-70, 35, "#9db4ff", 0.2); amb(0.14, "#20283a", "#05060a");
      add(spot("Key", 60, 40, 2.4, "#ffe2c0", 7.5, 22, 0.2, true));
      break;
    case "chiaroscuro":
      if (env && exterior) E.sky = "night";
      if (E.background && env) E.background = "#030304";
      sun(-90, 30, "#ffd2a0", 0.08); amb(0.09, "#1a1410", "#030303");
      add(spot("Key", 80, 25, 2.0, "#ffd2a0", 9, 22, 0.15, true));
      break;
    case "window": {
      const win = (refs.fc?.objects || []).filter((o) => o.kind === "window").sort((p, q) => p.center.distanceTo(center) - q.center.distanceTo(center))[0];
      let p;
      if (win) p = win.center.clone().add(flat(center.clone().sub(win.center)).normalize().multiplyScalar(0.4));
      else { p = center.clone().addScaledVector(rotY(toCam, 70 * faceSide), 2.6).add(V(0, 0.6, 0)); notes.push("No window in the set; the light comes from the side as if from one."); }
      add({ ...spot("Window", 0, 0, 1, "#dfe9ff", 6, 60, 1, true), x: r2(p.x), y: r2(Math.max(0.5, p.y - H(p.x, p.z))), z: r2(p.z) });
      sun(70 * faceSide, 30, "#e8f0ff", 0.7); amb(0.45, "#b8c8e8", "#2a2a30");
      break;
    }
    case "practical": {
      const lamps = (refs.fc?.objects || []).filter((o) => ["candle", "lamp", "floor_lamp", "tv"].includes(o.kind) && o.center.distanceTo(center) < 9).slice(0, 4);
      lamps.forEach((o, i) => add(point(`Practical ${i + 1}`, V(o.center.x, o.box.max.y + 0.1, o.center.z), o.kind === "tv" ? "#9fc4ff" : "#ffb366", o.kind === "candle" ? 2 : 3, 6)));
      if (!lamps.length) { add(point("Practical", center.clone().addScaledVector(rotY(toCam, 60 * faceSide), 1.1).add(V(0, -0.5, 0)), "#ffb366", 3, 6)); notes.push("No lamps or candles in the set; added a warm practical next to the subject."); }
      if (env && exterior) E.sky = "night";
      sun(-60, 30, "#9db4ff", 0.2); amb(0.18, "#3a3040", "#0a0806");
      break;
    }
    case "golden_hour":
      if (env && !E.background) E.sky = "sunset";
      sun(150 * faceSide, 7, "#ffaa5a", 2.8); amb(0.6, "#ffb07a", "#4a2f2a");
      add(spot("Bounce", 10, -5, 2.6, "#ffcf9a", 1.4, 55, 1));
      break;
    case "blue_hour":
      if (env && !E.background) E.sky = "dawn";
      sun(120, 4, "#7fa0ff", 0.5); amb(0.6, "#3a5a9a", "#141a2a");
      add(point("Warm accent", center.clone().addScaledVector(rotY(toCam, 70 * faceSide), 1.4).add(V(0, -0.3, 0)), "#ffb060", 2.5, 6));
      break;
    case "moonlight":
      if (env && !E.background) E.sky = "night";
      if (E.background && env) E.background = "#070a14";
      sun(60 * faceSide, 55, "#9db4ff", 1.1); amb(0.22, "#1a2a4d", "#05060a");
      break;
    case "overcast": if (env && !E.background) E.sky = "overcast"; sun(30, 60, "#e8eef5", 0.8, false); amb(1.4, "#c8ccd0", "#555555"); break;
    case "hard_noon": if (env && !E.background) E.sky = "day"; sun(20, 82, "#fff6e0", 3.4); amb(0.55, "#3a7bd5", "#6b5a3a"); break;
    case "neon":
      if (env && exterior) E.sky = "night";
      if (E.background && env) E.background = "#07060c";
      sun(0, 40, "#6050a0", 0.25); amb(0.26, "#30205a", "#0a0614");
      add(spot("Neon magenta", 70, 15, 2.2, "#ff2bd6", 6.5, 40, 0.6, false, -1), spot("Neon cyan", 70, 15, 2.2, "#20e0ff", 6.5, 40, 0.6, false, 1));
      break;
    case "teal_orange":
      sun(-120, 35, "#5fd0d0", 0.9); amb(0.55, "#2a8a8a", "#103030");
      add(spot("Warm key", 40, 30, 2.4, "#ffb070", 5.5, 30, 0.5, true));
      break;
    case "firelight":
      if (env && exterior) E.sky = "night";
      sun(0, 40, "#ff9a3a", 0.08); amb(0.15, "#3a2010", "#050302");
      add(point("Fire", center.clone().addScaledVector(rotY(toCam, 35 * faceSide), 1.0).setY((S ? S.ground : center.y - 1.5) + 0.55), "#ff9a3a", 3.5, 7));
      break;
    case "stage":
      if (E.background && env) E.background = "#030303"; else if (env && exterior) E.sky = "night";
      sun(0, 60, "#ffffff", 0); amb(0.08, "#202020", "#030303");
      add({ ...spot("Stage spot", 0, 85, 3.2, "#fff4e0", 12, 22, 0.3, true) });
      break;
  }
  return notes;
}
export const lightScope = (id) => lib("light", id)?.scope || "scene";
