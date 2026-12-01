// Timeline evaluation for the Video mode: character actions, walking crowds, camera keyframes, cuts.
import * as THREE from "three";
import { poseState, blendStates, gaitState, gestureState, restState } from "./characters.js";
import { poseCamera } from "./cameras.js";

export const ACTION_INFO = {
  walk_to: { icon: "🚶", label: "Walk to", needs: "point", hint: "Click where they should walk to." },
  run_to: { icon: "🏃", label: "Run to", needs: "point", hint: "Click where they should run to." },
  turn_to: { icon: "↪", label: "Turn to", needs: "point", hint: "Click the point they should turn toward." },
  face: { icon: "👀", label: "Face someone", needs: "character", hint: "Click the character to face." },
  sit_down: { icon: "🪑", label: "Sit on", needs: "seat", hint: "Click a chair, sofa or bed." },
  stand_up: { icon: "⬆", label: "Stand up", needs: null, hint: "" },
  wave: { icon: "👋", label: "Wave", needs: null, hint: "" },
  talk: { icon: "💬", label: "Talk", needs: null, hint: "" },
  point: { icon: "👉", label: "Point", needs: null, hint: "" },
  crouch: { icon: "🧎", label: "Crouch", needs: null, hint: "" },
  idle: { icon: "⏸", label: "Pause", needs: null, hint: "" },
};
export const DEFAULT_DUR = { turn_to: 0.8, face: 0.8, sit_down: 1.6, stand_up: 1.2, wave: 2, talk: 3, point: 1.5, crouch: 2, idle: 1 };

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const ease = (u) => u * u * (3 - 2 * u);
const lerp = (a, b, u) => a + (b - a) * u;
function lerpAngle(a, b, u) { let d = ((b - a + 540) % 360) - 180; return a + d * u; }
const headingDeg = (dx, dz) => Math.atan2(dx, dz) * 180 / Math.PI;

export function actionsEnd(c) { return (c.actions || []).reduce((m, a) => Math.max(m, a.start + a.dur), 0); }

// Where a character is, which way it faces and how it is posed at time t.
export function evalCharacter(c, t, k, ctx) {
  let x = c.x, z = c.z, rot = c.rot_y, pose = c.pose;
  let st = null;
  for (const a of c.actions || []) {
    if (t < a.start) break;
    const end = a.start + a.dur, active = t < end, u = clamp01((t - a.start) / a.dur);
    switch (a.type) {
      case "walk_to":
      case "run_to": {
        const tx = a.x ?? x, tz = a.z ?? z, dx = tx - x, dz = tz - z, dist = Math.hypot(dx, dz);
        const head = dist > 0.01 ? headingDeg(dx, dz) : rot;
        if (active) {
          const turn = clamp01((t - a.start) / 0.35);
          const along = Math.min(dist, (dist / a.dur) * (t - a.start));
          const run = a.type === "run_to";
          st = blendStates(pose === "sit" ? poseState("sit", k) : restState({ pose: "stand" }, k), gaitState((along / (run ? 1.5 : 0.75)) * Math.PI * k ** -1, k, run), clamp01((t - a.start) / 0.25));
          return { x: x + (dist ? dx / dist : 0) * along, z: z + (dist ? dz / dist : 0) * along, rot: lerpAngle(rot, head, ease(turn)), st };
        }
        x = tx; z = tz; rot = head; pose = "stand"; st = null;
        break;
      }
      case "turn_to":
      case "face": {
        let target = a.angle ?? rot;
        if (a.type === "face" && a.target && ctx.positions[a.target]) { const p = ctx.positions[a.target]; target = headingDeg(p.x - x, p.z - z); }
        else if (a.type === "turn_to" && a.x != null && a.z != null) target = headingDeg(a.x - x, a.z - z);
        if (active) return { x, z, rot: lerpAngle(rot, target, ease(u)), st: st || (pose === "stand" ? null : poseState(pose, k)) };
        rot = target;
        break;
      }
      case "sit_down": {
        const seat = ctx.seatNear(a.x ?? x, a.z ?? z);
        const sx = seat ? seat.x : (a.x ?? x), sz = seat ? seat.z : (a.z ?? z), srot = seat ? seat.rot : rot;
        if (active) {
          const m = clamp01(u / 0.45), b = clamp01((u - 0.4) / 0.6);
          return { x: lerp(x, sx, ease(m)), z: lerp(z, sz, ease(m)), rot: lerpAngle(rot, srot, ease(m)), st: blendStates(poseState("stand", k), poseState("sit", k), ease(b)) };
        }
        x = sx; z = sz; rot = srot; pose = "sit"; st = null;
        break;
      }
      case "stand_up": {
        if (active) return { x, z, rot, st: blendStates(poseState("sit", k), poseState("stand", k), ease(u)) };
        pose = "stand"; st = null;
        break;
      }
      case "crouch": {
        if (active) { const w = u < 0.3 ? ease(u / 0.3) : u > 0.7 ? ease((1 - u) / 0.3) : 1; return { x, z, rot, st: blendStates(poseState(pose === "sit" ? "sit" : "stand", k), poseState("crouch", k), w) }; }
        break;
      }
      case "wave":
      case "talk":
      case "point": {
        if (active) {
          const base = poseState(pose === "sit" ? "sit" : "stand", k);
          const g = gestureState(base, a.type, t);
          const w = Math.min(clamp01((t - a.start) / 0.3), clamp01((end - t) / 0.3));
          return { x, z, rot, st: blendStates(base, g, ease(w)) };
        }
        break;
      }
      default: break;
    }
  }
  const rest = !c.actions?.length || t <= 0;
  return { x, z, rot, st: rest ? null : poseState(pose, k) };
}

// Walkers in a crowd stroll back and forth through the crowd area.
export function evalWalker(m, t, radius) {
  const range = Math.max(2, radius);
  const d = m.speed * t;
  const cyc = d % (2 * range);
  const fwd = cyc < range;
  const off = (fwd ? cyc : 2 * range - cyc) - range / 2;
  const h = THREE.MathUtils.degToRad(m.rot);
  return { x: m.x + Math.sin(h) * off, z: m.z + Math.cos(h) * off, rot: fwd ? m.rot : m.rot + 180, phase: m.phase + (d / 0.75) * Math.PI };
}

// ---------- cameras ----------
function catmull(p0, p1, p2, p3, u) {
  const u2 = u * u, u3 = u2 * u;
  return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
}
export function sampleKeys(keys, t) {
  if (keys.length === 1 || t <= keys[0].t) return { ...keys[0] };
  const last = keys[keys.length - 1];
  if (t >= last.t) return { ...last };
  let i = 0;
  while (i < keys.length - 2 && t >= keys[i + 1].t) i++;
  const a = keys[Math.max(0, i - 1)], b = keys[i], c = keys[i + 1], d = keys[Math.min(keys.length - 1, i + 2)];
  const u = ease(clamp01((t - b.t) / Math.max(0.001, c.t - b.t)));
  const out = {};
  for (const f of ["x", "y", "z", "tx", "ty", "tz", "focal"]) out[f] = catmull(a[f], b[f], c[f], d[f], u);
  return out;
}
// Pose a THREE camera for a shot camera entry at timeline time t (shotStart = when its cut began).
export function poseShotCamera(cam, entry, ctx, t, shotStart = 0) {
  if (entry.keys?.length) {
    const k = sampleKeys(entry.keys, t);
    return poseCamera(cam, { ...entry, x: k.x, y: k.y, z: k.z, tx: k.tx, ty: k.ty, tz: k.tz, focal_mm: k.focal, move: "static" }, ctx, 0);
  }
  const u = entry.move && entry.move !== "static" ? clamp01((t - shotStart) / Math.max(0.5, entry.move_seconds || 4)) : 0;
  return poseCamera(cam, entry, ctx, u);
}

// ---------- timeline ----------
export function timelineDuration(world) {
  if (world.timeline?.duration) return world.timeline.duration;
  let d = 4;
  for (const c of world.characters) d = Math.max(d, actionsEnd(c) + 1);
  for (const c of world.cameras) if (c.keys?.length) d = Math.max(d, c.keys[c.keys.length - 1].t + 0.5);
  for (const cut of world.timeline?.cuts || []) d = Math.max(d, cut.t + 2);
  return Math.round(d * 10) / 10;
}
// Which camera is live at time t, and since when.
export function cutAt(world, t, fallbackName) {
  const cuts = (world.timeline?.cuts || []).filter((c) => world.cameras.some((cam) => cam.name === c.camera));
  let live = null;
  for (const c of cuts) if (c.t <= t + 1e-6) live = c;
  if (!live && cuts.length) live = cuts[0];
  const name = live?.camera || fallbackName || world.cameras[0]?.name;
  return { camera: world.cameras.find((c) => c.name === name) || null, start: live ? Math.min(live.t, t) : 0 };
}
