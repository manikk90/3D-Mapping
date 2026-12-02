import * as THREE from "three";
import { makeProps, buildRoom, tileTexture } from "./props.js";
import { shading } from "./parts.js";

// ---------- deterministic noise for terrain ----------
function hash(x, z, seed) {
  let h = (x * 374761393 + z * 668265263 + seed * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function smooth(t) { return t * t * (3 - 2 * t); }
function valueNoise(x, z, seed) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = smooth(x - xi), zf = smooth(z - zi);
  const a = hash(xi, zi, seed), b = hash(xi + 1, zi, seed);
  const c = hash(xi, zi + 1, seed), d = hash(xi + 1, zi + 1, seed);
  return a + (b - a) * xf + (c - a) * zf + (a - b - c + d) * xf * zf;
}
export function makeHeightFn(env) {
  const amp = env.size * 0.06 * Math.max(0, Math.min(1, env.hilliness));
  const freq = 4 / env.size;
  const seed = env.seed | 0;
  const shape = env.terrain_shape || "open";
  const half = env.size / 2;
  const relief = Math.max(amp, env.size * 0.03); // islands/valleys need some relief even when "flat"
  return (x, z) => {
    if (env.ground === "none") return 0;
    let n = 0, f = freq, a = 1, norm = 0;
    for (let o = 0; o < 4; o++) { n += valueNoise(x * f, z * f, seed + o * 17) * a; norm += a; f *= 2; a *= 0.5; }
    n /= norm;
    const d = Math.min(1, Math.hypot(x, z) / half);
    if (shape === "island") {
      const m = 1 - smooth(Math.min(1, Math.max(0, (d - 0.45) / 0.4)));
      return n * amp * m + relief * 0.5 * m - relief * 0.25;
    }
    if (shape === "valley") return n * amp * 0.5 + relief * 1.6 * smooth(Math.min(1, d * 1.1)) ** 1.5;
    return n * amp;
  };
}

function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// ---------- materials ----------
const matCache = new Map();
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts) + shading.flat;
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, flatShading: shading.flat, roughness: shading.flat ? 0.9 : 0.7, ...opts }));
  return matCache.get(key);
}
function mesh(geo, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

const SKIES = {
  day: { top: "#3a7bd5", bottom: "#cfe7ff", sun: "#fff6e0", sunI: 2.6, hemi: 1.1, sunPos: [80, 120, 40], ground: "#6b5a3a" },
  sunset: { top: "#2b1d4a", bottom: "#ff9a5a", sun: "#ffb070", sunI: 2.2, hemi: 0.7, sunPos: [150, 25, -40], ground: "#4a2f2a" },
  dawn: { top: "#5a7fb8", bottom: "#ffd2b0", sun: "#ffe0c0", sunI: 1.8, hemi: 0.8, sunPos: [-150, 35, 40], ground: "#5a4a40" },
  overcast: { top: "#8a96a3", bottom: "#c8ccd0", sun: "#e8eef5", sunI: 0.9, hemi: 1.3, sunPos: [40, 120, 40], ground: "#555" },
  night: { top: "#03050f", bottom: "#1a2a4d", sun: "#9db4ff", sunI: 0.8, hemi: 0.55, sunPos: [-60, 100, -80], ground: "#05060a", stars: true },
  alien: { top: "#1a0533", bottom: "#c04a8a", sun: "#aaffdd", sunI: 1.8, hemi: 0.6, sunPos: [100, 60, -100], ground: "#301030", stars: true },
};
const GROUNDS = { studio: "#d9d6d0", grass: "#5f8f3e", sand: "#d9c38c", snow: "#eef3f7", rock: "#7d7b76", dirt: "#7a5c3c", asphalt: "#4a4c50", lava: "#3a1d14", none: "#000" };

// ---------- asset builders: return a Group at origin, base on y=0 ----------
const B = {
  tree(c) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.3, 0.45, 3, 6), mat("#6b4a2b"), 0, 1.5, 0));
    const leaf = mat(c || "#3f8a3a");
    g.add(mesh(new THREE.IcosahedronGeometry(2.6, 0), leaf, 0, 4.6, 0));
    g.add(mesh(new THREE.IcosahedronGeometry(1.8, 0), leaf, 0.8, 6.2, 0.3));
    return g;
  },
  pine(c) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.25, 0.4, 2.5, 6), mat("#5a3d22"), 0, 1.25, 0));
    const leaf = mat(c || "#2d5e3a");
    [[2.8, 3, 3], [2.2, 2.6, 5], [1.5, 2.2, 6.8], [0.8, 1.8, 8.4]].forEach(([r, h, y]) => g.add(mesh(new THREE.ConeGeometry(r, h, 7), leaf, 0, y, 0)));
    return g;
  },
  palm(c) {
    const g = new THREE.Group();
    const trunk = mat("#8a6a44");
    for (let i = 0; i < 6; i++) g.add(mesh(new THREE.CylinderGeometry(0.28, 0.34, 1.5, 6), trunk, i * 0.12, 0.75 + i * 1.4, 0));
    const leaf = mat(c || "#4a9a3a");
    for (let i = 0; i < 6; i++) {
      const f = mesh(new THREE.BoxGeometry(4, 0.1, 0.9), leaf, 0.7, 8.6, 0);
      f.geometry.translate(2, 0, 0);
      f.rotation.set(0, (i / 6) * Math.PI * 2, -0.35);
      g.add(f);
    }
    return g;
  },
  bush(c) {
    const g = new THREE.Group();
    const m = mat(c || "#4b7f35");
    g.add(mesh(new THREE.IcosahedronGeometry(0.9, 0), m, 0, 0.6, 0));
    g.add(mesh(new THREE.IcosahedronGeometry(0.7, 0), m, 0.7, 0.5, 0.2));
    g.add(mesh(new THREE.IcosahedronGeometry(0.6, 0), m, -0.6, 0.45, -0.3));
    return g;
  },
  rock(c, r) {
    const geo = new THREE.DodecahedronGeometry(1.2, 0);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (0.8 + r() * 0.5), p.getY(i) * (0.6 + r() * 0.4), p.getZ(i) * (0.8 + r() * 0.5));
    geo.computeVertexNormals();
    const g = new THREE.Group();
    g.add(mesh(geo, mat(c || "#8a8782"), 0, 0.6, 0));
    return g;
  },
  mountain(c, r) {
    const geo = new THREE.ConeGeometry(40, 60, 9, 4);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      if (y < 29) { const k = 0.8 + r() * 0.4; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); p.setY(i, y + (r() - 0.5) * 6); }
    }
    geo.computeVertexNormals();
    const g = new THREE.Group();
    g.add(mesh(geo, mat(c || "#76706a"), 0, 28, 0));
    g.add(mesh(new THREE.ConeGeometry(12, 16, 9), mat("#f4f7fa"), 0, 52, 0));
    return g;
  },
  cloud(c) {
    const g = new THREE.Group();
    const m = mat(c || "#ffffff", { roughness: 1 });
    [[0, 0, 0, 5], [5, -1, 1, 4], [-5, -1, -1, 4], [2, 2, -1, 3.5], [-2, 1.5, 2, 3.5]].forEach(([x, y, z, r]) => {
      const s = mesh(new THREE.IcosahedronGeometry(r, 1), m, x, y, z);
      s.castShadow = false;
      g.add(s);
    });
    return g;
  },
  house(c) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(8, 4.5, 7), mat(c || "#e8dcc4"), 0, 2.25, 0));
    const roof = mesh(new THREE.ConeGeometry(6.4, 3, 4), mat("#a0412d"), 0, 6, 0);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1, 1, 0.9);
    g.add(roof);
    g.add(mesh(new THREE.BoxGeometry(1.3, 2.2, 0.2), mat("#5a3a22"), 0, 1.1, 3.55));
    const win = mat("#ffe9a8", { emissive: "#ffcf6a", emissiveIntensity: 0.0 });
    win.userData.window = true;
    g.add(mesh(new THREE.BoxGeometry(1.2, 1.1, 0.2), win, -2.5, 2.8, 3.55));
    g.add(mesh(new THREE.BoxGeometry(1.2, 1.1, 0.2), win, 2.5, 2.8, 3.55));
    return g;
  },
  hut(c) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(2.2, 2.4, 2.4, 8), mat(c || "#b08a5a"), 0, 1.2, 0));
    g.add(mesh(new THREE.ConeGeometry(3.2, 2.8, 8), mat("#c9a860"), 0, 3.8, 0));
    return g;
  },
  tower(c) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(3, 3.4, 13, 10), mat(c || "#9a958c"), 0, 6.5, 0));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.add(mesh(new THREE.BoxGeometry(1, 1.2, 1), mat(c || "#9a958c"), Math.cos(a) * 3.1, 13.6, Math.sin(a) * 3.1));
    }
    g.add(mesh(new THREE.ConeGeometry(3.4, 5, 10), mat("#3d4f7a"), 0, 16.7, 0));
    return g;
  },
  skyscraper(c) {
    const g = new THREE.Group();
    const cv = document.createElement("canvas");
    cv.width = 64; cv.height = 128;
    const x = cv.getContext("2d");
    x.fillStyle = "#222"; x.fillRect(0, 0, 64, 128);
    for (let i = 0; i < 8; i++) for (let j = 0; j < 20; j++) {
      x.fillStyle = Math.random() > 0.55 ? "#ffd98a" : "#2c3a4a";
      x.fillRect(2 + i * 8, 2 + j * 6.3, 5, 4);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    const m = new THREE.MeshStandardMaterial({ color: c || "#b8c4d0", map: tex, emissive: "#ffffff", emissiveMap: tex, emissiveIntensity: 0, roughness: 0.6 });
    m.userData.window = true;
    g.add(mesh(new THREE.BoxGeometry(12, 40, 12), m, 0, 20, 0));
    g.add(mesh(new THREE.BoxGeometry(9, 2, 9), mat("#555b63"), 0, 41, 0));
    return g;
  },
  lamp() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.1, 0.15, 5, 6), mat("#333"), 0, 2.5, 0));
    const bulb = mesh(new THREE.SphereGeometry(0.35, 8, 6), new THREE.MeshStandardMaterial({ color: "#fff3c4", emissive: "#ffd27a", emissiveIntensity: 2 }), 0, 5.1, 0);
    bulb.castShadow = false;
    g.add(bulb);
    g.userData.glow = { y: 5, color: "#ffd27a" };
    return g;
  },
  car(c, r) {
    const g = new THREE.Group();
    const body = c || ["#c0392b", "#f1c40f", "#2c3e50", "#ecf0f1", "#2980b9"][Math.floor(r() * 5)];
    g.add(mesh(new THREE.BoxGeometry(1.9, 0.8, 4.4), mat(body), 0, 0.75, 0));
    g.add(mesh(new THREE.BoxGeometry(1.7, 0.7, 2.2), mat("#9fc4e0"), 0, 1.5, -0.2));
    const wheel = mat("#151515");
    [[-0.95, 1.4], [0.95, 1.4], [-0.95, -1.4], [0.95, -1.4]].forEach(([x, z]) => {
      const w = mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.3, 10), wheel, x, 0.38, z);
      w.rotation.z = Math.PI / 2;
      g.add(w);
    });
    return g;
  },
  crystal(c) {
    const g = new THREE.Group();
    const color = c || "#7af0ff";
    const m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.8, flatShading: true, transparent: true, opacity: 0.85 });
    [[0, 0, 0, 1], [0.8, 0, 0.3, 0.6], [-0.6, 0, -0.4, 0.7]].forEach(([x, , z, s]) => {
      const k = mesh(new THREE.OctahedronGeometry(1, 0), m, x, 1.6 * s, z);
      k.scale.set(0.5 * s, 1.8 * s, 0.5 * s);
      g.add(k);
    });
    return g;
  },
  water(c) {
    const g = new THREE.Group();
    const w = mesh(new THREE.CircleGeometry(5, 24), new THREE.MeshStandardMaterial({ color: c || "#3a8fc4", transparent: true, opacity: 0.8, roughness: 0.1, metalness: 0.2 }), 0, 0.05, 0);
    w.rotation.x = -Math.PI / 2;
    w.castShadow = false;
    g.add(w);
    return g;
  },
};

Object.assign(B, makeProps({ mat, mesh }));

// sized kinds: sx/sy/sz are real dimensions
const SIZED = {
  box: (c) => mesh(new THREE.BoxGeometry(1, 1, 1), mat(c || "#b0b0b0"), 0, 0.5, 0),
  sphere: (c) => mesh(new THREE.SphereGeometry(0.5, 16, 12), mat(c || "#b0b0b0"), 0, 0.5, 0),
  cylinder: (c) => mesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 16), mat(c || "#b0b0b0"), 0, 0.5, 0),
  cone: (c) => mesh(new THREE.ConeGeometry(0.5, 1, 16), mat(c || "#b0b0b0"), 0, 0.5, 0),
  torus: (c) => { const t = mesh(new THREE.TorusGeometry(0.4, 0.1, 8, 24), mat(c || "#b0b0b0"), 0, 0.5, 0); return t; },
  wall: (c) => mesh(new THREE.BoxGeometry(1, 1, 1), mat(c || "#a39e93"), 0, 0.5, 0),
  bridge: (c) => {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(1, 0.15, 1), mat(c || "#8a6a44"), 0, 0.92, 0));
    g.add(mesh(new THREE.BoxGeometry(0.04, 0.3, 1), mat("#5a4028"), -0.48, 1.15, 0));
    g.add(mesh(new THREE.BoxGeometry(0.04, 0.3, 1), mat("#5a4028"), 0.48, 1.15, 0));
    return g;
  },
  fence: (c) => {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(1, 0.08, 0.04), mat(c || "#8a6a44"), 0, 0.7, 0));
    g.add(mesh(new THREE.BoxGeometry(1, 0.08, 0.04), mat(c || "#8a6a44"), 0, 0.35, 0));
    return g;
  },
  road: (c) => { const m = mesh(new THREE.BoxGeometry(1, 1, 1), mat(c || "#3a3c40"), 0, 0.5, 0); m.castShadow = false; return m; },
};

// Root scale is always (sx, sy, sz): composites treat it as a multiplier, sized kinds
// are authored as unit shapes so the same scale gives real dimensions. "room" is built at size.
export function seedFor(...parts) {
  let h = 2166136261;
  for (const ch of parts.join("|")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}
export function buildObject(o, r) {
  r ||= rng(seedFor(o.kind, Math.round((o.x || 0) * 10), Math.round((o.z || 0) * 10)));
  let obj;
  if (o.kind === "room") {
    obj = buildRoom(o, { mat, mesh });
  } else if (SIZED[o.kind]) {
    const inner = SIZED[o.kind](o.color, r);
    obj = new THREE.Group();
    obj.add(inner);
    obj.scale.set(o.sx || 1, o.kind === "road" ? 0.08 : o.sy || 1, o.sz || 1);
  } else {
    obj = (B[o.kind] || B.rock)(o.color, r);
    obj.scale.set(o.sx || 1, o.sy || 1, o.sz || 1);
  }
  const D = THREE.MathUtils.degToRad;
  obj.rotation.set(D(o.rot_x || 0), D(o.rot_y || 0), D(o.rot_z || 0));
  obj.userData.kind = o.kind;
  obj.userData.label = o.label;
  return obj;
}

function makeSky(sky) {
  const geo = new THREE.SphereGeometry(4000, 32, 16);
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { top: { value: new THREE.Color(sky.top) }, bottom: { value: new THREE.Color(sky.bottom) } },
    vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(vP.y*1.6+0.1,0.0,1.0); gl_FragColor = vec4(mix(bottom, top, pow(h,0.8)),1.0);}`,
  });
  return new THREE.Mesh(geo, m);
}

function makeStars() {
  const n = 1500, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(3500);
    v.y = Math.abs(v.y);
    pos.set([v.x, v.y, v.z], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ color: "#ffffff", size: 4, sizeAttenuation: false, fog: false }));
}

// Sun direction from angles: azimuth 0 = light travels toward -Z (sun sits at +Z).
export function sunDirection(azimuth, elevation) {
  const a = THREE.MathUtils.degToRad(azimuth), e = THREE.MathUtils.degToRad(elevation);
  return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}
// The automatic sun for a sky preset, expressed as editable angles.
export function presetSun(skyName) {
  const sky = SKIES[skyName] || SKIES.day;
  const v = new THREE.Vector3(...sky.sunPos).normalize();
  return {
    azimuth: Math.round(((THREE.MathUtils.radToDeg(Math.atan2(v.x, v.z)) % 360) + 360) % 360),
    elevation: Math.round(THREE.MathUtils.radToDeg(Math.asin(v.y))),
    intensity: sky.sunI, color: sky.sun, shadows: true,
  };
}
export function presetAmbient(skyName) {
  const sky = SKIES[skyName] || SKIES.day;
  return { intensity: sky.hemi, sky: sky.top, ground: sky.ground };
}

// ---------- main entry: environment (sky, terrain, water, scatter, lights) ----------
// Objects, characters and cameras are built individually by the app via buildObject /
// buildCharacter so each one can be selected, edited and rebuilt on its own.
export function buildWorld(world, scene, renderer) {
  const env = world.environment;
  shading.flat = env.detail !== "detailed";
  const sky = SKIES[env.sky] || SKIES.day;
  const size = Math.max(20, Math.min(1000, env.size || 200));
  env.size = size;
  if (env.ground === "studio") env.hilliness = 0;
  const heightAt = makeHeightFn(env);
  const root = new THREE.Group();
  root.name = "world";
  const r = rng(env.seed || 1);
  const isDark = env.sky === "night" || env.sky === "alien";

  // sky / background + fog + lights
  if (env.background) {
    scene.background = new THREE.Color(env.background);
    scene.fog = env.fog > 0.05 ? new THREE.FogExp2(new THREE.Color(env.background), (env.fog * 2.4) / size) : null;
  } else {
    scene.background = null;
    // keep the sky dome and stars inside the cameras' far plane (far = max(500, size * 20)), or small sets get a black sky
    const R = Math.max(500, size * 20) * 0.9;
    const dome = makeSky(sky); dome.scale.setScalar(R / 4000); root.add(dome);
    if (sky.stars) { const st = makeStars(); st.scale.setScalar(R / 3600); root.add(st); }
    const fogDensity = Math.max(0, Math.min(1, env.fog)) * 0.012 + 0.0004;
    scene.fog = new THREE.FogExp2(new THREE.Color(sky.bottom), (fogDensity * 200) / size);
  }
  const amb = env.ambient;
  const hemi = new THREE.HemisphereLight(amb?.sky || sky.top, amb?.ground || sky.ground, amb ? amb.intensity : sky.hemi);
  root.add(hemi);
  const sunCfg = env.sun || presetSun(env.sky);
  const sun = new THREE.DirectionalLight(sunCfg.color, sunCfg.intensity);
  sun.position.copy(sunDirection(sunCfg.azimuth, sunCfg.elevation).multiplyScalar(Math.max(size * 0.8, 30)));
  sun.castShadow = sunCfg.shadows !== false;
  const res = size <= 60 ? 2048 : 4096; // a room doesn't need a city's shadow resolution (texels stay ~2 cm)
  sun.shadow.mapSize.set(res, res);
  const half = size * 0.6;
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: Math.max(size * 3, 100) });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = size < 80 ? 0.05 : 0.6;
  root.add(sun, sun.target);
  root.userData.sun = sun;
  root.userData.hemi = hemi;
  root.userData.sunDistance = Math.max(size * 0.8, 30);
  renderer.toneMappingExposure = isDark ? 1.3 : 1.0;

  // terrain
  if (env.ground === "studio") {
    const tex = tileTexture(env.ground_color || GROUNDS.studio, "#c4c1bb");
    tex.repeat.set(size / 1.2, size / 1.2);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    floor.name = "terrain";
    root.add(floor);
  } else if (env.ground !== "none") {
    const seg = 160;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    const base = new THREE.Color(env.ground_color || GROUNDS[env.ground] || GROUNDS.grass);
    const colors = new Float32Array(p.count * 3);
    const maxH = Math.max(size * 0.06 * env.hilliness, size * 0.03, 1);
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const h = heightAt(p.getX(i), p.getZ(i));
      p.setY(i, h);
      const t = h / maxH;
      c.copy(base).offsetHSL(0, 0, (t - 0.5) * 0.12 + (hash(i, 3, 9) - 0.5) * 0.04);
      if (env.water_level != null && h < env.water_level + 0.8 && env.ground !== "snow") c.set("#d9c38c").offsetHSL(0, 0, (hash(i, 5, 9) - 0.5) * 0.04);
      if (env.ground === "grass" && t > 0.85 && env.hilliness > 0.5) c.set("#8c8a84");
      if (env.ground === "lava") c.lerp(new THREE.Color("#ff4a10"), Math.max(0, 0.3 - t) * 2);
      colors.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, emissive: env.ground === "lava" ? "#401000" : "#000" }));
    ground.receiveShadow = true;
    ground.name = "terrain";
    root.add(ground);
  }
  if (env.terrain_shape === "island" && (env.water_level === null || env.water_level === undefined)) env.water_level = 0;
  if (env.water_level !== null && env.water_level !== undefined) {
    const ws = size * (env.terrain_shape === "island" ? 8 : 1.02);
    const w = new THREE.Mesh(new THREE.PlaneGeometry(ws, ws), new THREE.MeshStandardMaterial({ color: isDark ? "#1a3050" : "#2f7fb8", transparent: true, opacity: 0.82, roughness: 0.15, metalness: 0.3 }));
    w.rotation.x = -Math.PI / 2;
    w.position.y = env.water_level;
    w.receiveShadow = true;
    root.add(w);
  }

  root.userData.heightAt = heightAt;
  root.userData.ctx = { isDark, sunset: env.sky === "sunset", budget: 12 };

  // scatter (not individually editable)
  const wl = env.water_level ?? -Infinity;
  root.userData.scatterObjs = [];
  for (const [gi, s] of (world.scatter || []).entries()) {
    const r = rng(seedFor(env.seed, s.kind, s.cx, s.cz, s.radius, s.count));
    const group = [];
    root.userData.scatterObjs.push(group);
    const count = Math.max(0, Math.min(300, s.count | 0));
    let placed = 0, tries = 0;
    while (placed < count && tries < count * 6) {
      tries++;
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * s.radius;
      const x = s.cx + Math.cos(a) * d, z = s.cz + Math.sin(a) * d;
      if (Math.abs(x) > size / 2 - 2 || Math.abs(z) > size / 2 - 2) continue;
      if (heightAt(x, z) < wl + 0.3) continue;
      const sc = s.min_scale + r() * Math.max(0, s.max_scale - s.min_scale);
      const obj = buildObject({ kind: s.kind, sx: sc, sy: sc, sz: sc, rot_y: r() * 360, color: s.color }, r);
      obj.position.set(x, heightAt(x, z), z);
      decorate(obj, root);
      obj.userData.scatter = gi;
      root.add(obj);
      group.push(obj);
      placed++;
    }
  }

  return root;
}

// Night windows + practical lights (candles, lamps). Call for every built object.
export function decorate(obj, root) {
  const ctx = root.userData.ctx;
  obj.traverse((o) => {
    if (o.isMesh && o.material?.userData?.window) o.material.emissiveIntensity = ctx.isDark ? 0.55 : ctx.sunset ? 0.35 : 0;
    const g = o.userData.glow;
    if (!g) return;
    const practical = g.intensity != null; // candles / floor lamps are always lit
    if (!(practical || ctx.isDark || ctx.sunset) || ctx.budget <= 0) return;
    ctx.budget--;
    const l = new THREE.PointLight(g.color, practical ? g.intensity : 30, practical ? g.distance : 25, practical ? 2 : 1.6);
    l.position.set(0, g.y, 0);
    o.add(l);
  });
}
