import * as THREE from "three";

// Part-level editing. Every mesh an asset builder creates gets a stable index (build
// order), so per-part edits can be stored in the world JSON and re-applied on rebuild:
//   entry.parts       = { "<index>": { p:[x,y,z], r:[deg,deg,deg], s:[x,y,z], color:"#hex", hidden:true } }
//   entry.extra_parts = [ { shape, p, r, s, color } ]   — parts the user added
// Transforms are local to the part's parent, exactly as three.js stores them.

const D = THREE.MathUtils.degToRad, R2D = THREE.MathUtils.radToDeg;
// "quick" builds use faceted low-poly shading; "detailed" builds use smooth shading.
export const shading = { flat: true };
const r3 = (v) => Math.round(v * 1000) / 1000;

export const PART_SHAPES = {
  box: () => new THREE.BoxGeometry(1, 1, 1),
  sphere: () => new THREE.SphereGeometry(0.5, 20, 14),
  cylinder: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 20),
  cone: () => new THREE.ConeGeometry(0.5, 1, 20),
  torus: () => new THREE.TorusGeometry(0.4, 0.12, 10, 28),
  wedge: () => {
    const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 3);
    g.rotateZ(Math.PI / 2);
    return g;
  },
};

const NAMES = {
  BoxGeometry: "Box", CylinderGeometry: "Cylinder", ConeGeometry: "Cone", SphereGeometry: "Sphere",
  IcosahedronGeometry: "Blob", DodecahedronGeometry: "Rock", CapsuleGeometry: "Limb", CircleGeometry: "Disc",
  OctahedronGeometry: "Crystal", TorusGeometry: "Ring", PlaneGeometry: "Panel",
};
export function partName(mesh) {
  const base = NAMES[mesh.geometry?.type] || "Part";
  if (mesh.userData.extraIndex != null) return `Added ${mesh.userData.shape || base.toLowerCase()} ${mesh.userData.extraIndex + 1}`;
  return `${base} ${mesh.userData.partIndex + 1}`;
}

function indexParts(obj) {
  let i = 0;
  obj.traverse((o) => { if (o.isMesh) o.userData.partIndex = i++; });
  return i;
}

function applyEdit(mesh, e) {
  if (e.p) mesh.position.fromArray(e.p);
  if (e.r) mesh.rotation.set(D(e.r[0]), D(e.r[1]), D(e.r[2]));
  if (e.s) mesh.scale.fromArray(e.s);
  if (e.color) {
    // builders share cached materials between parts: give this part its own
    mesh.material = mesh.material.clone();
    mesh.material.color.set(e.color);
    if (mesh.material.map && !mesh.material.userData?.window) mesh.material.map = null;
  }
}

export function makeExtraPart(x) {
  const geo = (PART_SHAPES[x.shape] || PART_SHAPES.box)();
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: x.color || "#b8b4ac", flatShading: shading.flat, roughness: 0.85 }));
  m.castShadow = m.receiveShadow = true;
  m.userData.shape = x.shape;
  m.position.fromArray(x.p || [0, 0.5, 0]);
  if (x.r) m.rotation.set(D(x.r[0]), D(x.r[1]), D(x.r[2]));
  m.scale.fromArray(x.s || [1, 1, 1]);
  return m;
}

// Apply stored part edits to a freshly built object.
export function applyPartEdits(obj, entry) {
  indexParts(obj);
  if (entry.parts) {
    const byIndex = new Map();
    obj.traverse((o) => { if (o.isMesh) byIndex.set(o.userData.partIndex, o); });
    for (const [k, e] of Object.entries(entry.parts)) {
      const m = byIndex.get(+k);
      if (!m || !e) continue;
      if (e.hidden) { m.removeFromParent(); continue; }
      applyEdit(m, e);
    }
  }
  for (const [i, x] of (entry.extra_parts || []).entries()) {
    const m = makeExtraPart(x);
    m.userData.extraIndex = i;
    obj.add(m);
  }
}

// Read a part's current transform back into the entry (after a gizmo drag).
export function storePartTransform(entry, mesh) {
  const t = { p: mesh.position.toArray().map(r3), r: [mesh.rotation.x, mesh.rotation.y, mesh.rotation.z].map((v) => r3(R2D(v))), s: mesh.scale.toArray().map(r3) };
  if (mesh.userData.extraIndex != null) Object.assign(entry.extra_parts[mesh.userData.extraIndex], t);
  else {
    entry.parts ||= {};
    entry.parts[mesh.userData.partIndex] = { ...(entry.parts[mesh.userData.partIndex] || {}), ...t };
  }
}

export function partEdit(entry, mesh) {
  return mesh.userData.extraIndex != null ? entry.extra_parts[mesh.userData.extraIndex] : (entry.parts?.[mesh.userData.partIndex] || {});
}
export function setPartColor(entry, mesh, color) {
  if (mesh.userData.extraIndex != null) entry.extra_parts[mesh.userData.extraIndex].color = color;
  else { entry.parts ||= {}; entry.parts[mesh.userData.partIndex] = { ...(entry.parts[mesh.userData.partIndex] || {}), color }; }
}
export function deletePart(entry, mesh) {
  if (mesh.userData.extraIndex != null) entry.extra_parts.splice(mesh.userData.extraIndex, 1);
  else { entry.parts ||= {}; entry.parts[mesh.userData.partIndex] = { hidden: true }; }
}
export function resetPart(entry, mesh) {
  if (mesh.userData.extraIndex != null) return;
  if (entry.parts) delete entry.parts[mesh.userData.partIndex];
}
export function duplicatePart(entry, mesh) {
  entry.extra_parts ||= [];
  const shapeOf = { BoxGeometry: "box", SphereGeometry: "sphere", CylinderGeometry: "cylinder", ConeGeometry: "cone", TorusGeometry: "torus" };
  // added parts live in the object's root space; bake the part's transform into that space
  const root = mesh.parent && rootOf(mesh);
  const m = mesh.matrixWorld.clone();
  const local = root ? new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(m) : m;
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  local.decompose(p, q, s);
  mesh.geometry.computeBoundingBox();
  const size = mesh.geometry.boundingBox.getSize(new THREE.Vector3());
  const shape = mesh.userData.shape || shapeOf[mesh.geometry.type] || "box";
  // unit shapes: fold the original geometry's size into the scale (sphere/cylinder/cone are 1 wide)
  const geoScale = shape === "torus" ? new THREE.Vector3(1, 1, 1) : size;
  const e = new THREE.Euler().setFromQuaternion(q);
  entry.extra_parts.push({
    shape,
    p: [p.x + 0.3, p.y, p.z].map(r3),
    r: [e.x, e.y, e.z].map((v) => r3(R2D(v))),
    s: [s.x * geoScale.x, s.y * geoScale.y, s.z * geoScale.z].map(r3),
    color: "#" + (mesh.material.color?.getHexString?.() || "b8b4ac"),
  });
}
function rootOf(mesh) {
  let o = mesh;
  while (o.parent && !o.userData.item) o = o.parent;
  return o.userData.item ? o : null;
}
