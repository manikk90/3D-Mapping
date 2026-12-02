import * as THREE from "three";

// Interior / prop builders. Every builder returns a Group with its base on y=0,
// facing +Z, at real-world size. `m(color, opts)` and `box/cyl` helpers keep it short.
export function makeProps({ mat, mesh }) {
  const box = (w, h, d, color, x = 0, y = h / 2, z = 0, opts) => mesh(new THREE.BoxGeometry(w, h, d), mat(color, opts), x, y, z);
  const cyl = (rt, rb, h, color, x = 0, y = h / 2, z = 0, seg = 12, opts) => mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat(color, opts), x, y, z);
  const group = (...kids) => { const g = new THREE.Group(); kids.forEach((k) => g.add(k)); return g; };
  const glowMat = (color) => new THREE.MeshStandardMaterial({ color: "#fff3d0", emissive: color, emissiveIntensity: 2.5 });

  return {
    table(c) {
      const wood = c || "#d8d4cc";
      const g = group(box(1.8, 0.06, 0.9, wood, 0, 0.72));
      for (const [x, z] of [[-0.82, -0.38], [0.82, -0.38], [-0.82, 0.38], [0.82, 0.38]]) g.add(box(0.07, 0.69, 0.07, wood, x, 0.345, z));
      return g;
    },
    chair(c) {
      const wood = c || "#cfcac2";
      const g = group(box(0.46, 0.05, 0.46, wood, 0, 0.45), box(0.46, 0.55, 0.05, wood, 0, 0.75, -0.21));
      for (const [x, z] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) g.add(box(0.04, 0.45, 0.04, wood, x, 0.225, z));
      return g;
    },
    sofa(c) {
      const fab = c || "#8a8f99";
      return group(box(2.1, 0.42, 0.9, fab, 0, 0.21), box(2.1, 0.5, 0.2, fab, 0, 0.67, -0.35), box(0.2, 0.25, 0.9, fab, -0.95, 0.545), box(0.2, 0.25, 0.9, fab, 0.95, 0.545));
    },
    bed(c) {
      return group(box(1.6, 0.35, 2.05, "#8a7a66", 0, 0.175), box(1.55, 0.2, 2.0, c || "#e8e6e0", 0, 0.45), box(1.6, 0.9, 0.08, "#7a6a56", 0, 0.45, -1.02), box(1.3, 0.12, 0.4, "#ffffff", 0, 0.61, -0.75));
    },
    shelf(c) {
      const wood = c || "#b8b2a8";
      const g = group(box(1, 2, 0.04, wood, 0, 1, -0.17), box(0.04, 2, 0.36, wood, -0.48, 1), box(0.04, 2, 0.36, wood, 0.48, 1));
      for (let i = 0; i < 5; i++) g.add(box(0.96, 0.03, 0.34, wood, 0, 0.05 + i * 0.47));
      const books = ["#8a4a3a", "#3a5a8a", "#6a7a4a", "#9a8a5a"];
      for (let i = 0; i < 4; i++) for (let j = 0; j < 6; j++) g.add(box(0.08, 0.28, 0.24, books[(i + j) % 4], -0.33 + j * 0.13, 0.22 + i * 0.47, 0));
      return g;
    },
    cabinet(c) {
      const wood = c || "#bdb7ad";
      return group(box(1.2, 0.9, 0.5, wood, 0, 0.45), box(0.56, 0.8, 0.02, wood, -0.29, 0.45, 0.26), box(0.56, 0.8, 0.02, wood, 0.29, 0.45, 0.26));
    },
    door(c) {
      const f = c || "#a39e93";
      return group(box(0.08, 2.1, 0.12, f, -0.49, 1.05), box(0.08, 2.1, 0.12, f, 0.49, 1.05), box(1.06, 0.08, 0.12, f, 0, 2.14), box(0.9, 2.08, 0.04, "#8a8072", 0, 1.04));
    },
    window(c) {
      const f = c || "#e8e6e0";
      const glass = new THREE.MeshStandardMaterial({ color: "#cfe3f0", emissive: "#a8c8e0", emissiveIntensity: 0.6, transparent: true, opacity: 0.55 });
      const pane = mesh(new THREE.BoxGeometry(1.1, 1.3, 0.02), glass, 0, 0.7, 0);
      pane.castShadow = false;
      return group(pane, box(1.2, 0.06, 0.1, f, 0, 0.03), box(1.2, 0.06, 0.1, f, 0, 1.37), box(0.06, 1.4, 0.1, f, -0.57, 0.7), box(0.06, 1.4, 0.1, f, 0.57, 0.7), box(0.04, 1.3, 0.1, f, 0, 0.7));
    },
    candle(c) {
      const g = group(cyl(0.035, 0.05, 0.03, "#b0a070", 0, 0.015), cyl(0.02, 0.02, 0.22, c || "#f4f0e4", 0, 0.14));
      const flame = mesh(new THREE.ConeGeometry(0.015, 0.05, 6), glowMat("#ffb040"), 0, 0.275, 0);
      flame.castShadow = false;
      g.add(flame);
      g.userData.glow = { y: 0.3, color: "#ffb060", intensity: 3, distance: 5 };
      return g;
    },
    plate(c) { return group(cyl(0.13, 0.1, 0.02, c || "#f0eeea", 0, 0.01, 0, 20)); },
    bottle(c) { return group(cyl(0.04, 0.04, 0.22, c || "#3a5a3a", 0, 0.11), cyl(0.012, 0.03, 0.1, c || "#3a5a3a", 0, 0.27)); },
    rug(c) { const r = box(2, 0.01, 3, c || "#8a5a4a", 0, 0.005); r.castShadow = false; return group(r); },
    plant(c) {
      return group(cyl(0.18, 0.14, 0.35, "#a0705a", 0, 0.175), mesh(new THREE.IcosahedronGeometry(0.35, 0), mat(c || "#4a8a3a"), 0, 0.65, 0), mesh(new THREE.IcosahedronGeometry(0.25, 0), mat(c || "#4a8a3a"), 0.15, 0.9, 0.05));
    },
    floor_lamp(c) {
      const g = group(cyl(0.18, 0.2, 0.03, "#333", 0, 0.015), cyl(0.015, 0.015, 1.5, "#333", 0, 0.78));
      const shade = mesh(new THREE.CylinderGeometry(0.14, 0.22, 0.28, 16, 1, true), new THREE.MeshStandardMaterial({ color: c || "#f0e6d0", emissive: "#ffcf8a", emissiveIntensity: 0.8, side: THREE.DoubleSide }), 0, 1.58, 0);
      shade.castShadow = false;
      g.add(shade);
      g.userData.glow = { y: 1.5, color: "#ffd08a", intensity: 6, distance: 7 };
      return g;
    },
    tv(c) { return group(box(1.4, 0.82, 0.06, c || "#1a1a1a", 0, 1.2), box(0.4, 0.05, 0.2, "#222", 0, 0.025), box(0.06, 0.75, 0.04, "#222", 0, 0.4)); },
  };
}

// Tiled floor texture for rooms and the studio ground.
export function tileTexture(base = "#d9d6d0", line = "#b9b6b0") {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 128;
  const x = cv.getContext("2d");
  x.fillStyle = base; x.fillRect(0, 0, 128, 128);
  x.strokeStyle = line; x.lineWidth = 3; x.strokeRect(1.5, 1.5, 125, 125);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// A film-set style room: floor + back wall (-Z) + left/right walls, open front (+Z), no ceiling.
// Built at unit-agnostic real size from sx (width), sy (height), sz (depth).
export function buildRoom(o, { mat, mesh }) {
  const w = o.sx || 6, h = o.sy || 3, d = o.sz || 5, t = 0.12;
  const wall = mat(o.color || "#c9c6c0");
  const g = new THREE.Group();
  const tex = tileTexture();
  tex.repeat.set(w / 0.6, d / 0.6);
  // a thin slab just above the ground: thick floors hid rugs and sank feet, and a floor flush with the ground flickers
  const floor = mesh(new THREE.BoxGeometry(w, 0.006, d), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }), 0, 0.0015, 0);
  floor.castShadow = false;
  g.add(floor);
  g.add(mesh(new THREE.BoxGeometry(w + 2 * t, h, t), wall, 0, h / 2, -d / 2 - t / 2));
  g.add(mesh(new THREE.BoxGeometry(t, h, d), wall, -w / 2 - t / 2, h / 2, 0));
  g.add(mesh(new THREE.BoxGeometry(t, h, d), wall, w / 2 + t / 2, h / 2, 0));
  g.userData.isRoom = true;
  return g;
}
