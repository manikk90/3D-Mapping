import * as THREE from "three";

export const CHARACTER_TYPES = { man: 1.8, woman: 1.68, youth: 1.52, child: 1.15 };
export const JOINT_NAMES = { pelvis: "Hips", torso: "Torso", head: "Head", lsh: "Left shoulder", rsh: "Right shoulder", lel: "Left elbow", rel: "Right elbow", lhip: "Left hip", rhip: "Right hip", lkn: "Left knee", rkn: "Right knee" };
export const POSES = ["stand", "sit", "walk", "talk", "wave", "point", "crouch", "lie"];
export const PALETTE = ["#5fd35f", "#e0905a", "#5aa0e0", "#b07ae0", "#e0d05a", "#e07aa8", "#5ad0c8", "#c8c8c8"];
const D = THREE.MathUtils.degToRad;
const JOINT_KEYS = Object.keys(JOINT_NAMES);

// Joint rotations in degrees (x = forward/back swing, z = sideways). The figure faces +Z.
// Negative x on hips/shoulders swings the limb forward; positive x on knees bends them back.
const POSE_TABLE = {
  stand: { lsh: [0, 0, 6], rsh: [0, 0, -6], lel: [-8], rel: [-8] },
  sit: { pelvisY: 0.47, torso: [6], lhip: [-90], rhip: [-90], lkn: [90], rkn: [90], lsh: [-40, 0, 6], rsh: [-40, 0, -6], lel: [-55], rel: [-55] },
  walk: { lhip: [-24], rhip: [18], rkn: [28], lkn: [6], lsh: [20, 0, 6], rsh: [-22, 0, -6], lel: [-10], rel: [-25] },
  talk: { head: [-4, 8], lsh: [0, 0, 6], rsh: [-30, 0, -10], lel: [-8], rel: [-70] },
  wave: { lsh: [0, 0, 6], rsh: [0, 0, -150], lel: [-8], rel: [-30] },
  point: { lsh: [0, 0, 6], rsh: [-88, 0, -4], lel: [-8], rel: [0] },
  crouch: { pelvisY: 0.3, torso: [28], lhip: [-110], rhip: [-95], lkn: [125], rkn: [115], lsh: [-30, 0, 8], rsh: [-30, 0, -8], lel: [-40], rel: [-40] },
  lie: { pelvisY: 0.12, root: [-90], lsh: [0, 0, 10], rsh: [0, 0, -10] },
};

// ---------- pose states (plain numbers, so they can be blended for animation) ----------
// state = { j: { joint: [x,y,z] deg }, pelvisY, pelvisZ, bodyX, bodyZ }   (lengths in meters at 1.8 m scale k)
export function poseState(name, k = 1) {
  const p = POSE_TABLE[name] || POSE_TABLE.stand;
  const j = {};
  for (const key of JOINT_KEYS) { const r = p[key] || [0, 0, 0]; j[key] = [r[0] || 0, r[1] || 0, r[2] || 0]; }
  return {
    j,
    pelvisY: p.pelvisY == null ? 0.98 * k : name === "sit" ? p.pelvisY : p.pelvisY * k,
    pelvisZ: name === "sit" ? -0.05 : 0,
    bodyX: p.root ? p.root[0] : 0,
    bodyZ: name === "lie" ? -0.9 * k : 0,
  };
}
const lerp = (a, b, u) => a + (b - a) * u;
export function blendStates(a, b, u) {
  const j = {};
  for (const key of JOINT_KEYS) j[key] = [0, 1, 2].map((i) => lerp(a.j[key][i], b.j[key][i], u));
  return { j, pelvisY: lerp(a.pelvisY, b.pelvisY, u), pelvisZ: lerp(a.pelvisZ, b.pelvisZ, u), bodyX: lerp(a.bodyX, b.bodyX, u), bodyZ: lerp(a.bodyZ, b.bodyZ, u) };
}
// Procedural walk / run cycle; phase in radians (one full cycle = 2π = two steps).
export function gaitState(phase, k = 1, run = false) {
  const s = Math.sin(phase), c = Math.cos(phase);
  const amp = run ? 1.7 : 1;
  const st = poseState("stand", k);
  st.j.lhip = [-24 * s * amp, 0, 0];
  st.j.rhip = [24 * s * amp, 0, 0];
  st.j.lkn = [Math.max(0, 35 * c * amp) + 4, 0, 0];
  st.j.rkn = [Math.max(0, -35 * c * amp) + 4, 0, 0];
  st.j.lsh = [22 * s * amp, 0, 6];
  st.j.rsh = [-22 * s * amp, 0, -6];
  st.j.lel = [run ? -80 : -14, 0, 0];
  st.j.rel = [run ? -80 : -14, 0, 0];
  st.j.torso = [run ? 12 : 3, 0, 0];
  st.pelvisY = 0.98 * k - (run ? 0.06 : 0.02) * k + Math.abs(c) * 0.03 * k;
  return st;
}
// Overlay an arm gesture (t = seconds, for a little motion).
export function gestureState(base, type, t) {
  const st = { ...base, j: { ...base.j } };
  if (type === "wave") { st.j.rsh = [0, 0, -150]; st.j.rel = [-30 + Math.sin(t * 9) * 25, 0, 0]; }
  if (type === "talk") { st.j.rsh = [-30 + Math.sin(t * 3) * 8, 0, -10]; st.j.rel = [-70 + Math.sin(t * 5) * 12, 0, 0]; st.j.head = [-4, 8 * Math.sin(t * 1.5), 0]; }
  if (type === "point") { st.j.rsh = [-88, 0, -4]; st.j.rel = [0, 0, 0]; }
  return st;
}
export function applyState(root, st) {
  const { joints, body } = root.userData;
  for (const key of JOINT_KEYS) { const r = st.j[key]; joints[key].rotation.set(D(r[0]), D(r[1]), D(r[2])); }
  joints.pelvis.position.y = st.pelvisY;
  joints.pelvis.position.z = st.pelvisZ;
  body.rotation.x = D(st.bodyX);
  body.position.z = st.bodyZ;
}
// The character's resting state: its pose plus any joints the user bent by hand.
export function restState(c, k) {
  const st = poseState(c.pose, k);
  if (c.joints) for (const [name, r] of Object.entries(c.joints)) if (st.j[name] && Array.isArray(r)) st.j[name] = [+r[0] || 0, +r[1] || 0, +r[2] || 0];
  return st;
}

// ---------- mesh ----------
const matCache = new Map();
function mmat(color) {
  if (!matCache.has(color)) matCache.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 }));
  return matCache.get(color);
}

// Build a posable mannequin. Height in meters from the type. Returns a Group whose
// origin is on the floor under the pelvis, facing +Z. opts.lod = "low" for crowds.
export function buildCharacter(c, { lod = "high", shadows = true } = {}) {
  const H = CHARACTER_TYPES[c.type] || 1.8;
  const k = H / 1.8; // proportions are authored for 1.8 m
  const color = c.color || PALETTE[0];
  const seg = lod === "low" ? 6 : 10;
  const part = (geo, y = 0) => {
    const m = new THREE.Mesh(geo, mmat(color));
    m.position.y = y;
    m.castShadow = shadows;
    m.receiveShadow = shadows;
    return m;
  };
  const joint = (parent, x, y, z) => { const j = new THREE.Group(); j.position.set(x, y, z); parent.add(j); return j; };
  const limb = (parent, x, y, len, r) => { const j = joint(parent, x, y, 0); j.add(part(new THREE.CapsuleGeometry(r, len - 2 * r, 2, seg), -len / 2)); return j; };

  const root = new THREE.Group();
  const body = new THREE.Group(); // gets the whole-body rotation (e.g. lying down)
  root.add(body);
  const pelvis = joint(body, 0, 0.98 * k, 0);
  pelvis.add(part(new THREE.CapsuleGeometry(0.15 * k, 0.12 * k, 2, seg), 0.02 * k).rotateZ(Math.PI / 2));
  const torso = joint(pelvis, 0, 0.06 * k, 0);
  const chest = part(new THREE.CapsuleGeometry(0.17 * k, 0.28 * k, 3, seg + 2), 0.26 * k);
  chest.scale.set(1.15, 1, 0.75);
  torso.add(chest);
  const neck = joint(torso, 0, 0.55 * k, 0);
  neck.add(part(new THREE.CylinderGeometry(0.05 * k, 0.06 * k, 0.1 * k, 8), 0.03 * k));
  const head = joint(neck, 0, 0.1 * k, 0);
  const skull = part(new THREE.SphereGeometry(0.11 * k, lod === "low" ? 10 : 16, lod === "low" ? 8 : 12), 0.1 * k);
  skull.scale.set(0.9, 1.1, 1);
  head.add(skull);
  const nose = part(new THREE.ConeGeometry(0.025 * k, 0.06 * k, 6), 0.1 * k); // marks the facing direction
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 0.11 * k;
  head.add(nose);

  const arm = 0.3 * k, fore = 0.28 * k, thigh = 0.46 * k, shin = 0.46 * k;
  const lsh = limb(torso, 0.24 * k, 0.48 * k, arm, 0.055 * k);
  const rsh = limb(torso, -0.24 * k, 0.48 * k, arm, 0.055 * k);
  const lel = limb(lsh, 0, -arm, fore, 0.047 * k);
  const rel = limb(rsh, 0, -arm, fore, 0.047 * k);
  lel.add(part(new THREE.SphereGeometry(0.05 * k, 8, 6), -fore));
  rel.add(part(new THREE.SphereGeometry(0.05 * k, 8, 6), -fore));
  const lhip = limb(pelvis, 0.1 * k, -0.04 * k, thigh, 0.075 * k);
  const rhip = limb(pelvis, -0.1 * k, -0.04 * k, thigh, 0.075 * k);
  const lkn = limb(lhip, 0, -thigh, shin, 0.06 * k);
  const rkn = limb(rhip, 0, -thigh, shin, 0.06 * k);
  for (const kn of [lkn, rkn]) {
    const foot = part(new THREE.BoxGeometry(0.1 * k, 0.07 * k, 0.24 * k), -shin - 0.01 * k);
    foot.position.z = 0.06 * k;
    kn.add(foot);
  }

  const joints = { pelvis, torso, head, lsh, rsh, lel, rel, lhip, rhip, lkn, rkn };
  for (const [name, j] of Object.entries(joints)) j.userData.joint = name;
  // OpenPose (COCO-18) keypoint markers, read when exporting pose maps
  const mark = (parent, x, y, z) => { const m = new THREE.Object3D(); m.position.set(x, y, z); parent.add(m); return m; };
  const keypoints = {
    nose: mark(head, 0, 0.1 * k, 0.12 * k), neck,
    rsh, rel, rwr: mark(rel, 0, -fore, 0), lsh, lel, lwr: mark(lel, 0, -fore, 0),
    rhip, rkn, rank: mark(rkn, 0, -shin + 0.02 * k, 0), lhip, lkn, lank: mark(lkn, 0, -shin + 0.02 * k, 0),
    reye: mark(head, -0.04 * k, 0.13 * k, 0.095 * k), leye: mark(head, 0.04 * k, 0.13 * k, 0.095 * k),
    rear: mark(head, -0.1 * k, 0.11 * k, 0), lear: mark(head, 0.1 * k, 0.11 * k, 0),
  };
  root.userData.head = head; // for look-at and labels
  root.userData.joints = joints;
  root.userData.body = body;
  root.userData.keypoints = keypoints;
  root.userData.height = H;
  root.userData.k = k;
  applyState(root, restState(c, k));
  root.rotation.y = D(c.rot_y || 0);
  return root;
}

// World-space head position (for camera look-at and label placement).
export function headPosition(obj, target = new THREE.Vector3()) {
  obj.updateWorldMatrix(true, true);
  return obj.userData.head.localToWorld(target.set(0, 0.12 * (obj.userData.height / 1.8), 0));
}
