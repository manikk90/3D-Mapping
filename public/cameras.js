import * as THREE from "three";

export const ASPECTS = { "16:9": 16 / 9, "2.39:1": 2.39, "4:3": 4 / 3, "1:1": 1, "9:16": 9 / 16 };
export const MOVES = ["static", "push_in", "dolly_in", "dolly_out", "truck_left", "truck_right", "pan_left", "pan_right", "tilt_up", "tilt_down", "crane_up", "crane_down", "orbit_left", "orbit_right", "zoom_in", "zoom_out", "crash_zoom", "dolly_zoom", "whip_pan", "handheld"];
export const EDITOR_LAYER = 1; // camera rigs, gizmos, grid: visible in the editor, never in shots

// Shot presets (labels match the camera library in the UI).
export const PRESETS = [
  ["current", "Current view"], ["front_wide", "Front wide"], ["front_medium", "Front medium"], ["front_close", "Front close-up"],
  ["ots_a", "OTS on A"], ["ots_b", "OTS on B"], ["side_follow", "Side follow"], ["side_close", "Side close"],
  ["back_medium", "Back medium"], ["top_wide", "Top wide"], ["high_45", "45° high angle"], ["low_angle", "Low angle"],
];

// Full-frame 36 mm sensor width → horizontal FOV, then vertical FOV for the aspect.
export function vfovFor(focal, aspect) {
  const hfov = 2 * Math.atan(18 / Math.max(1, focal));
  return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hfov / 2) / aspect));
}
export function focalFromVfov(vfovDeg, aspect) {
  const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(vfovDeg) / 2) * aspect);
  return 18 / Math.tan(hfov / 2);
}

// Where a camera entry looks: a character's head (look_at) or its free target point.
export function lookTarget(entry, ctx, out = new THREE.Vector3()) {
  const ch = entry.look_at && ctx.heads.get(entry.look_at);
  if (ch) return out.copy(ch);
  return out.set(entry.tx, ctx.heightAt(entry.tx, entry.tz) + entry.ty, entry.tz);
}
export function camPosition(entry, ctx, out = new THREE.Vector3()) {
  return out.set(entry.x, ctx.heightAt(entry.x, entry.z) + entry.y, entry.z);
}

// Pose a THREE camera from an entry at normalized move time t (0..1).
export function poseCamera(cam, entry, ctx, t = 0) {
  const aspect = ASPECTS[entry.aspect] || 16 / 9;
  const P = camPosition(entry, ctx), T = lookTarget(entry, ctx);
  const fx = applyMove(entry.move, P, T, t, entry.move_seconds || 4);
  cam.position.copy(P);
  cam.fov = vfovFor(entry.focal_mm * fx.zoom, aspect);
  cam.aspect = aspect;
  cam.near = THREE.MathUtils.clamp(P.distanceTo(T) * 0.004, 0.02, 1); // a near plane scaled to the shot keeps depth precision (no flicker)
  cam.far = Math.max(500, ctx.size * 20);
  cam.up.set(0, 1, 0);
  cam.lookAt(T);
  const roll = (entry.roll || 0) + fx.roll;
  if (roll) cam.rotateZ(THREE.MathUtils.degToRad(roll));
  cam.updateProjectionMatrix();
  return cam;
}

const UP = new THREE.Vector3(0, 1, 0);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const wobble = (s, a, b, c) => Math.sin(s * a) * 0.6 + Math.sin(s * b + 1.3) * 0.3 + Math.sin(s * c + 2.1) * 0.1;
// Moves P (camera) and T (target) in place for normalized time t; returns lens zoom and roll.
export function applyMove(move, P, T, t, seconds = 4) {
  const fx = { zoom: 1, roll: 0 };
  if (!move || move === "static" || t === 0) return fx;
  const d = T.clone().sub(P);
  const right = new THREE.Vector3().crossVectors(d, UP).normalize();
  switch (move) {
    case "push_in": P.addScaledVector(d, 0.18 * t); break;
    case "dolly_in": P.addScaledVector(d, 0.35 * t); break;
    case "truck_left":
    case "truck_right": { const s = (move === "truck_left" ? -1 : 1) * 1.4 * t; P.addScaledVector(right, s); T.addScaledVector(right, s); break; }
    case "tilt_up":
    case "tilt_down": { const a = THREE.MathUtils.degToRad(22) * t * (move === "tilt_up" ? 1 : -1); T.sub(P).applyAxisAngle(right, a).add(P); break; }
    case "zoom_in": fx.zoom = 1 + 0.9 * t; break;
    case "zoom_out": fx.zoom = 1 - 0.45 * t; break;
    case "crash_zoom": fx.zoom = 1 + 1.8 * (1 - Math.pow(1 - Math.min(1, t / 0.22), 3)); break;
    case "dolly_zoom": P.addScaledVector(d, 0.45 * t); fx.zoom = 1 - 0.45 * t; break;
    case "whip_pan": { const a = -THREE.MathUtils.degToRad(75) * easeInOut(t); T.sub(P).applyAxisAngle(UP, a).add(P); break; }
    case "handheld": {
      const s = t * seconds;
      P.addScaledVector(right, 0.025 * wobble(s, 2.1, 5.3, 11)).add(new THREE.Vector3(0, 0.02 * wobble(s, 1.7, 4.1, 9.7), 0));
      T.addScaledVector(right, 0.03 * wobble(s + 7, 1.3, 3.7, 8.9)).add(new THREE.Vector3(0, 0.025 * wobble(s + 3, 1.9, 4.6, 10.3), 0));
      fx.roll = 0.7 * wobble(s + 11, 1.1, 2.9, 6.3);
      break;
    }
    case "dolly_out": P.addScaledVector(d, -0.35 * t); break;
    case "orbit_left":
    case "orbit_right": {
      const a = THREE.MathUtils.degToRad(30) * t * (move === "orbit_left" ? -1 : 1);
      P.sub(T).applyAxisAngle(UP, a).add(T);
      break;
    }
    case "pan_left":
    case "pan_right": {
      const a = THREE.MathUtils.degToRad(25) * t * (move === "pan_left" ? 1 : -1);
      T.sub(P).applyAxisAngle(UP, a).add(P);
      break;
    }
    case "crane_up": P.y += 1.5 * t; T.y += 0.4 * t; break;
    case "crane_down": P.y -= Math.min(1.2, P.y - 0.3) * t; T.y -= 0.3 * t; break;
  }
  return fx;
}

// Small camera model + frustum outline shown in the editor viewport.
export function buildRig(entry, ctx, selected = false) {
  const g = new THREE.Group();
  const color = selected ? "#ffb86b" : "#7cc4ff";
  const m = new THREE.MeshBasicMaterial({ color });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.26), m);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.12, 12), m);
  lens.rotation.x = Math.PI / 2;
  lens.position.z = -0.18;
  g.add(body, lens);
  // frustum (1.2 m deep) in camera space: camera looks down -Z
  const aspect = ASPECTS[entry.aspect] || 16 / 9;
  const vf = THREE.MathUtils.degToRad(vfovFor(entry.focal_mm, aspect));
  const depth = 1.2, h = Math.tan(vf / 2) * depth, w = h * aspect;
  const c = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => new THREE.Vector3(x, y, -depth));
  const pts = [];
  for (const v of c) pts.push(new THREE.Vector3(), v);
  for (let i = 0; i < 4; i++) pts.push(c[i], c[(i + 1) % 4]);
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8 }));
  g.add(lines);
  g.position.copy(camPosition(entry, ctx));
  g.lookAt(lookTarget(entry, ctx)); // Object3D.lookAt points +Z at target; flip so -Z (lens) faces it
  g.rotateY(Math.PI);
  if (entry.roll) g.rotateZ(THREE.MathUtils.degToRad(entry.roll));
  g.traverse((o) => o.layers.set(EDITOR_LAYER));
  return g;
}

// ---- presets ----
// ctx.chars: [{ name, head: Vector3, pos: Vector3, fwd: Vector3 }]; ctx.view: viewport camera; ctx.viewTarget
// ctx.cameras: existing camera entries (to stay on the same side of the action line).
export function presetEntry(kind, ctx, subjectName) {
  const chars = ctx.chars;
  let A = chars.find((c) => c.name === subjectName) || chars[0];
  const B = chars.find((c) => c !== A);
  const h = (v) => new THREE.Vector3(v.x, 0, v.z);
  let mid, n, eye, spread;
  if (A && B) {
    mid = A.head.clone().add(B.head).multiplyScalar(0.5);
    const u = h(B.head.clone().sub(A.head)).normalize();
    n = new THREE.Vector3(-u.z, 0, u.x);
    spread = A.head.distanceTo(B.head);
    // 180-degree rule: reuse the side existing cameras are on, else the side the viewport is on
    let side = null;
    for (const c of ctx.cameras) {
      const d = new THREE.Vector3(c.x - mid.x, 0, c.z - mid.z).dot(n);
      if (Math.abs(d) > 0.2) { side = Math.sign(d); break; }
    }
    if (side === null) side = Math.sign(h(ctx.view.position.clone().sub(mid)).dot(n)) || 1;
    n.multiplyScalar(side);
  } else {
    const center = A ? A.head.clone() : ctx.viewTarget.clone().add(new THREE.Vector3(0, 1.5, 0));
    mid = center;
    n = h(ctx.view.position.clone().sub(center)).normalize();
    if (n.lengthSq() < 0.01) n.set(0, 0, 1);
    if (A) n = A.fwd.clone(); // single character: "front" is where they face
    spread = 0.6;
  }
  eye = mid.y;
  const ground = (v) => ctx.heightAt(v.x, v.z);
  const make = (label, P, look, T, focal) => ({
    name: label, x: P.x, y: P.y - ground(P), z: P.z,
    look_at: look || null, tx: T.x, ty: T.y - ground(T), tz: T.z,
    focal_mm: Math.round(focal), aspect: "16:9", move: "static", move_seconds: 4,
  });
  const at = (base, dir, dist, up = 0) => base.clone().addScaledVector(dir, dist).add(new THREE.Vector3(0, up, 0));
  const sideDir = A && B ? n : new THREE.Vector3(-n.z, 0, n.x);

  switch (kind) {
    case "current": {
      const T = ctx.viewTarget.clone();
      return make("Current view", ctx.view.position, null, T, focalFromVfov(ctx.view.fov, 16 / 9));
    }
    case "front_wide": return make("Front wide", at(mid, n, Math.max(3, spread * 1.3 + 2.6), 0.1), null, mid, 24);
    case "front_medium": return make("Front medium", at(mid, n, Math.max(1.8, spread * 0.8 + 1.6), 0), null, mid, 35);
    case "front_close": {
      const target = A ? A.head : mid;
      const dir = (A ? A.fwd.clone().add(n.clone().multiplyScalar(B ? 0.6 : 0)) : n).normalize();
      return make("Front close-up", at(target, dir, 1.3, 0), A?.name, target, 70);
    }
    case "ots_a":
    case "ots_b": {
      if (!(A && B)) return null;
      const [subj, over] = kind === "ots_a" ? [A, B] : [B, A];
      const back = h(over.head.clone().sub(subj.head)).normalize();
      const P = over.head.clone().addScaledVector(back, 0.6).addScaledVector(n, 0.4).add(new THREE.Vector3(0, 0.05, 0));
      return make(`OTS on ${subj.name}`, P, subj.name, subj.head, 40);
    }
    case "side_follow": return make("Side follow", at(A ? A.head : mid, sideDir, 2.4, 0), A?.name, A ? A.head : mid, 35);
    case "side_close": return make("Side close", at(A ? A.head : mid, sideDir, 1.2, 0), A?.name, A ? A.head : mid, 50);
    case "back_medium": {
      const f = A ? A.fwd : n.clone().negate();
      const P = at(A ? A.head : mid, f, -2, 0.25);
      return make("Back medium", P, null, at(A ? A.head : mid, f, 2, -0.2), 35);
    }
    case "top_wide": {
      const d = Math.max(6, spread * 2 + 5);
      return make("Top wide", at(mid, n, 0.05, d), null, mid, 24);
    }
    case "high_45": {
      const d = Math.max(4, spread * 1.5 + 3);
      return make("45° high angle", at(mid, n, d * 0.707, d * 0.707 - (eye - ground(mid)) * 0.5), null, mid, 28);
    }
    case "low_angle": {
      const P = at(mid, n, Math.max(2, spread + 1.5), 0);
      P.y = ground(P) + 0.35;
      return make("Low angle", P, null, mid, 24);
    }
  }
  return null;
}
