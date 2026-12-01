import * as THREE from "three";
import { buildCharacter } from "./characters.js";

// Crowds are one editable entry that generates many low-detail mannequins:
// { name, type, count, cx, cz, radius, face_x, face_z, seed, palette, with_seats }
export const CROWD_INFO = {
  standing: { icon: "🧍", label: "Standing group", hint: "People standing around, loosely facing a point." },
  walking: { icon: "🚶", label: "Walking pedestrians", hint: "Passers-by; they walk back and forth in video." },
  seated: { icon: "🪑", label: "Seated audience", hint: "Rows of seated people (with seats) facing a stage or point." },
  conversation: { icon: "🗣", label: "Conversation clusters", hint: "Small groups of 2–4 talking to each other." },
  rally: { icon: "📢", label: "Rally / gathering", hint: "A dense crowd facing a speaker, some waving or pointing." },
  queue: { icon: "🧍‍🧍", label: "Queue", hint: "A line of people waiting toward a point." },
  mixed: { icon: "🎭", label: "Mixed crowd", hint: "A bit of everything: standing, talking, walking." },
};
const PALETTES = {
  muted: ["#8a8f99", "#a08f7a", "#6f7f8f", "#9a8a8a", "#7f8f7a", "#b0a89a", "#5f6a75", "#8c7a6b"],
  vivid: ["#e05a5a", "#5aa0e0", "#e0b85a", "#5fd35f", "#b07ae0", "#e07aa8", "#5ad0c8", "#f08a3a"],
  mono: ["#cfcfcf", "#b8b8b8", "#a3a3a3", "#dcdcdc", "#c2c2c2"],
};
function rng(seed) { let s = (seed >>> 0) || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const DEG = 180 / Math.PI;

// Plan where everyone goes. Pure data, so the same crowd always comes out the same.
export function planCrowd(c) {
  const r = rng(c.seed * 7919 + c.count * 31 + 17);
  const pal = PALETTES[c.palette] || PALETTES.muted;
  const types = ["man", "woman", "man", "woman", "youth", c.type === "rally" || c.type === "queue" ? "woman" : "child"];
  const hasFace = c.face_x !== null && c.face_x !== undefined;
  const face = hasFace ? new THREE.Vector2(c.face_x, c.face_z) : null;
  const facingTo = (x, z, jitter = 20) => {
    if (!face) return r() * 360;
    return Math.atan2(face.x - x, face.y - z) * DEG + (r() - 0.5) * jitter;
  };
  const people = [];
  const person = (x, z, rot, pose, extra = {}) => people.push({ x, z, rot, pose, type: types[Math.floor(r() * types.length)], color: pal[Math.floor(r() * pal.length)], ...extra });
  const n = c.count, R = c.radius;
  const inDisc = () => { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * R; return [c.cx + Math.cos(a) * d, c.cz + Math.sin(a) * d]; };
  const spaced = (minD) => { // rejection sampling so people don't overlap
    for (let i = 0; i < 30; i++) { const [x, z] = inDisc(); if (people.every((p) => (p.x - x) ** 2 + (p.z - z) ** 2 > minD * minD)) return [x, z]; }
    return inDisc();
  };
  switch (c.type) {
    case "seated": {
      // rows facing the face point (or +Z), centered on cx, cz
      const dir = face ? new THREE.Vector2(face.x - c.cx, face.y - c.cz).normalize() : new THREE.Vector2(0, 1);
      if (!dir.lengthSq()) dir.set(0, 1);
      const side = new THREE.Vector2(dir.y, -dir.x);
      const perRow = Math.max(2, Math.min(n, Math.round(Math.sqrt(n * 2.2))));
      const rows = Math.ceil(n / perRow);
      const rot = Math.atan2(dir.x, dir.y) * DEG;
      for (let i = 0; i < n; i++) {
        const row = Math.floor(i / perRow), col = i % perRow, inRow = Math.min(perRow, n - row * perRow);
        const lat = (col - (inRow - 1) / 2) * 0.7, back = (row - (rows - 1) / 2) * 1.0;
        person(c.cx + side.x * lat - dir.x * back, c.cz + side.y * lat - dir.y * back, rot, "sit", { seat: c.with_seats });
      }
      break;
    }
    case "queue": {
      const dir = face ? new THREE.Vector2(face.x - c.cx, face.y - c.cz).normalize() : new THREE.Vector2(0, 1);
      if (!dir.lengthSq()) dir.set(0, 1);
      const rot = Math.atan2(dir.x, dir.y) * DEG;
      for (let i = 0; i < n; i++) person(c.cx - dir.x * i * 0.75 + (r() - 0.5) * 0.12, c.cz - dir.y * i * 0.75 + (r() - 0.5) * 0.12, rot + (r() - 0.5) * 16, r() < 0.15 ? "talk" : "stand");
      break;
    }
    case "conversation": {
      let left = n;
      while (left > 0) {
        const size = Math.min(left, 2 + Math.floor(r() * 3));
        const [gx, gz] = spaced(2.2);
        for (let i = 0; i < size; i++) {
          const a = (i / size) * Math.PI * 2 + r() * 0.4, d = size === 2 ? 0.45 : 0.6;
          const x = gx + Math.cos(a) * d, z = gz + Math.sin(a) * d;
          person(x, z, Math.atan2(gx - x, gz - z) * DEG, r() < 0.5 ? "talk" : "stand");
        }
        left -= size;
      }
      break;
    }
    case "walking": {
      const flow = face ? Math.atan2(face.x - c.cx, face.y - c.cz) * DEG : r() * 360;
      for (let i = 0; i < n; i++) {
        const [x, z] = spaced(0.8);
        const rot = (r() < 0.5 ? flow : flow + 180) + (r() - 0.5) * 30;
        person(x, z, rot, "walk", { walker: true, speed: 1.1 + r() * 0.5, phase: r() * Math.PI * 2 });
      }
      break;
    }
    case "rally": {
      for (let i = 0; i < n; i++) {
        const [x, z] = spaced(0.55);
        const roll = r();
        person(x, z, facingTo(x, z, 25), roll < 0.12 ? "wave" : roll < 0.2 ? "point" : "stand");
      }
      break;
    }
    case "mixed": {
      for (let i = 0; i < n; i++) {
        const [x, z] = spaced(0.7);
        const roll = r();
        if (roll < 0.25) person(x, z, r() * 360, "walk", { walker: true, speed: 1.1 + r() * 0.4, phase: r() * Math.PI * 2 });
        else person(x, z, facingTo(x, z, 90), roll < 0.5 ? "talk" : "stand");
      }
      break;
    }
    default: { // standing
      for (let i = 0; i < n; i++) { const [x, z] = spaced(0.65); person(x, z, facingTo(x, z, 60), r() < 0.15 ? "talk" : "stand"); }
    }
  }
  return people;
}

const seatMat = new THREE.MeshStandardMaterial({ color: "#6d6f78", roughness: 0.8 });
function seat() {
  const g = new THREE.Group();
  const s = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.44), seatMat); s.position.y = 0.43;
  const b = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.45, 0.05), seatMat); b.position.set(0, 0.67, -0.2);
  const l = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.36), seatMat); l.position.y = 0.2;
  for (const m of [s, b, l]) { m.castShadow = m.receiveShadow = true; g.add(m); }
  return g;
}

// Build the crowd as one group. heightAt places everyone on the terrain.
export function buildCrowd(c, heightAt) {
  const g = new THREE.Group();
  const shadows = c.count <= 60;
  const people = planCrowd(c);
  g.userData.members = [];
  for (const p of people) {
    const m = buildCharacter({ type: p.type, pose: p.pose, rot_y: p.rot, color: p.color }, { lod: "low", shadows });
    m.position.set(p.x, heightAt(p.x, p.z), p.z);
    g.add(m);
    if (p.seat) {
      const s = seat();
      s.position.copy(m.position);
      s.rotation.y = THREE.MathUtils.degToRad(p.rot);
      g.add(s);
    }
    g.userData.members.push({ obj: m, ...p });
  }
  return g;
}
