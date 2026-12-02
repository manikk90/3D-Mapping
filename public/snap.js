// 🧲 Footprints (oriented boxes on the floor plan) + magnetic snapping.
// Used by dragging / the move gizmo (walls and furniture click together edge to edge)
// and by the scene check (overlaps, gaps between walls, things poking through walls).
import * as THREE from "three";

const HALF_PI = Math.PI / 2;
export const ROOM_WALL = 0.12; // props.js buildRoom wall thickness
// things that never act as magnets (flat, huge or natural)
const NO_MAGNET = new Set(["rug", "road", "water", "mountain", "cloud", "tree", "pine", "palm", "bush", "rock", "crystal", "candle", "plate", "bottle"]);

// The item's box with its own Y rotation removed: half sizes + the box center offset in its own frame.
export function footprint(it) {
  const o = it.obj;
  const ry = o.rotation.y;
  o.rotation.y = 0;
  o.updateMatrixWorld(true);
  const b = new THREE.Box3(), mb = new THREE.Box3();
  o.traverse((m) => {
    if (!m.isMesh || m.visible === false || !(m.layers.mask & 1) || !m.geometry) return;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    b.union(mb.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld));
  });
  o.rotation.y = ry;
  o.updateMatrixWorld(true);
  if (b.isEmpty()) b.setFromCenterAndSize(o.position, new THREE.Vector3(0.3, 0.3, 0.3));
  const p = o.position;
  const ox = (b.min.x + b.max.x) / 2 - p.x, oz = (b.min.z + b.max.z) / 2 - p.z;
  const c = Math.cos(ry), s = Math.sin(ry);
  return {
    it, rot: ry,
    hx: (b.max.x - b.min.x) / 2, hz: (b.max.z - b.min.z) / 2,
    ox, oz, // center offset in the item's own frame
    cx: p.x + ox * c + oz * s, cz: p.z - ox * s + oz * c, // world center
    minY: b.min.y, maxY: b.max.y,
    kind: it.list === "objects" ? it.entry.kind : it.list,
    room: it.list === "objects" && it.entry.kind === "room",
  };
}
// world → frame of angle θ (inverse of a three.js Y rotation)
const toFrame = (x, z, th) => { const c = Math.cos(th), s = Math.sin(th); return [x * c - z * s, x * s + z * c]; };
const fromFrame = (u, v, th) => { const c = Math.cos(th), s = Math.sin(th); return [u * c + v * s, -u * s + v * c]; };
// Is footprint f square to angle θ (0/90/180/270° apart)? Returns its half sizes in that frame, or null.
function squareTo(f, th, tol = 0.07) {
  const d = f.rot - th;
  const k = Math.round(d / HALF_PI);
  if (Math.abs(d - k * HALF_PI) > tol) return null;
  return Math.abs(k) % 2 ? [f.hz, f.hx] : [f.hx, f.hz];
}
// A footprint as a 1D-interval box in frame θ.
function boxIn(f, th, cx = f.cx, cz = f.cz) {
  const hs = squareTo(f, th);
  if (!hs) return null;
  const [u, v] = toFrame(cx, cz, th);
  return { u0: u - hs[0], u1: u + hs[0], v0: v - hs[1], v1: v + hs[1], u, v };
}
const gap = (a0, a1, b0, b1) => Math.max(a0, b0) - Math.min(a1, b1); // < 0: overlap depth, > 0: gap size

// ---------- magnet ----------
// begin(it, items) once per drag; apply(x, z, T) → snapped {x, z, hits:[{label, axis}], guides:[[p0,p1],…]}.
export function createMagnet({ scene, layer }) {
  const mat = new THREE.LineBasicMaterial({ color: 0xff4fd8, transparent: true, opacity: 0.95, depthTest: false });
  const lines = new THREE.LineSegments(new THREE.BufferGeometry(), mat);
  lines.renderOrder = 999;
  lines.layers.set(layer);
  lines.visible = false;
  lines.frustumCulled = false;
  scene.add(lines);
  let me = null, others = [];

  function begin(it, items) {
    me = footprint(it);
    const p = it.obj.position;
    me.posY = p.y;
    others = items.filter((o) => o !== it && o.list === "objects" && !NO_MAGNET.has(o.entry.kind))
      .map(footprint)
      .filter((f) => Math.hypot(f.cx - p.x, f.cz - p.z) < 30 + Math.max(f.hx, f.hz));
    return me;
  }
  function end() { me = null; others = []; lines.visible = false; }

  function apply(x, z, T, { y = null } = {}) {
    if (!me) return { x, z, hits: [] };
    const th = me.rot;
    // my box in my own frame at the proposed position
    const [pu, pv] = toFrame(x, z, th);
    const U = pu + me.ox, V = pv + me.oz;
    const M = { u0: U - me.hx, u1: U + me.hx, v0: V - me.hz, v1: V + me.hz };
    const baseY = y === null ? me.minY : y + (me.minY - me.posY), topY = baseY + (me.maxY - me.minY);
    let bestU = null, bestV = null;
    const consider = (axis, d, f, kind, edge, span) => {
      if (Math.abs(d) > T) return;
      const cur = axis === "u" ? bestU : bestV;
      // contact beats alignment when both are about as close
      const score = Math.abs(d) - (kind === "contact" ? T * 0.35 : 0);
      if (!cur || score < cur.score) {
        const rec = { d, f, kind, edge, span, score };
        if (axis === "u") bestU = rec; else bestV = rec;
      }
    };
    for (const f of others) {
      if (f.minY > topY - 0.02 || f.maxY < baseY + 0.02) continue; // not at the same height (a vase on a table)
      const O = boxIn(f, th);
      if (!O) continue;
      const gV = gap(M.v0, M.v1, O.v0, O.v1), gU = gap(M.u0, M.u1, O.u0, O.u1);
      const span = (a, b) => [Math.min(a[0], b[0]) - 0.25, Math.max(a[1], b[1]) + 0.25];
      if (f.room) {
        // furniture inside a room: snap flush against the inner faces of its walls
        const iu0 = O.u0 + ROOM_WALL, iu1 = O.u1 - ROOM_WALL, iv0 = O.v0 + ROOM_WALL, iv1 = O.v1 - ROOM_WALL;
        const insideV = M.v0 > O.v0 - T && M.v1 < O.v1 + T, insideU = M.u0 > O.u0 - T && M.u1 < O.u1 + T;
        if (insideV) { consider("u", iu0 - M.u0, f, "contact", iu0, [O.v0, O.v1]); consider("u", iu1 - M.u1, f, "contact", iu1, [O.v0, O.v1]); }
        if (insideU) { consider("v", iv0 - M.v0, f, "contact", iv0, [O.u0, O.u1]); }
        // outside: against the outer faces
        if (gV < T) { consider("u", O.u0 - M.u1, f, "contact", O.u0, span([M.v0, M.v1], [O.v0, O.v1])); consider("u", O.u1 - M.u0, f, "contact", O.u1, span([M.v0, M.v1], [O.v0, O.v1])); }
        if (gU < T) consider("v", O.v0 - M.v1, f, "contact", O.v0, span([M.u0, M.u1], [O.u0, O.u1]));
        continue;
      }
      const sv = span([M.v0, M.v1], [O.v0, O.v1]), su = span([M.u0, M.u1], [O.u0, O.u1]);
      if (gV < T) { // side by side along U: touch faces, or line up the edges
        consider("u", O.u0 - M.u1, f, "contact", O.u0, sv);
        consider("u", O.u1 - M.u0, f, "contact", O.u1, sv);
        if (gU < T) {
          consider("u", O.u0 - M.u0, f, "align", O.u0, sv);
          consider("u", O.u1 - M.u1, f, "align", O.u1, sv);
        }
      }
      if (gU < T) {
        consider("v", O.v0 - M.v1, f, "contact", O.v0, su);
        consider("v", O.v1 - M.v0, f, "contact", O.v1, su);
        if (gV < T) {
          consider("v", O.v0 - M.v0, f, "align", O.v0, su);
          consider("v", O.v1 - M.v1, f, "align", O.v1, su);
        }
      }
    }
    const du = bestU?.d || 0, dv = bestV?.d || 0;
    const [wx, wz] = fromFrame(pu + du, pv + dv, th);
    const hits = [], segs = [];
    const gy = baseY + 0.02, ty = Math.max(gy + 0.05, topY);
    for (const [axis, b] of [["u", bestU], ["v", bestV]]) {
      if (!b) continue;
      hits.push({ axis, kind: b.kind, it: b.f.it });
      const [s0, s1] = b.span;
      const ends = axis === "u" ? [[b.edge, s0], [b.edge, s1]] : [[s0, b.edge], [s1, b.edge]];
      const [a, c] = ends.map(([u, v]) => fromFrame(u, v, th));
      segs.push(a[0], gy, a[1], c[0], gy, c[1], a[0], ty, a[1], c[0], ty, c[1], a[0], gy, a[1], a[0], ty, a[1], c[0], gy, c[1], c[0], ty, c[1]);
    }
    lines.visible = segs.length > 0;
    if (segs.length) {
      lines.geometry.dispose();
      lines.geometry = new THREE.BufferGeometry();
      lines.geometry.setAttribute("position", new THREE.Float32BufferAttribute(segs, 3));
    }
    return { x: wx, z: wz, hits };
  }
  return { begin, apply, end, hide: () => { lines.visible = false; }, get active() { return Boolean(me); } };
}

// ---------- shared geometry for the scene check ----------
// Overlap depth of two footprints on the floor plan (separating-axis test on oriented rectangles).
// Returns the smallest overlap along any axis (> 0 means they intersect by that much), or a negative gap.
export function overlapDepth(a, b) { return overlapInfo(a, b).depth; }
// The same test, plus the axis of least overlap: moving b by depth along [ax, az] separates them.
export function overlapInfo(a, b) {
  const corners = (f) => {
    const c = Math.cos(f.rot), s = Math.sin(f.rot);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => { const lx = i * f.hx, lz = j * f.hz; return [f.cx + lx * c + lz * s, f.cz - lx * s + lz * c]; });
  };
  const A = corners(a), B = corners(b);
  let best = Infinity, axis = [1, 0];
  for (const f of [a, b]) {
    for (const th of [f.rot, f.rot + HALF_PI]) {
      const ax = [Math.cos(th), -Math.sin(th)];
      const proj = (P) => { let lo = Infinity, hi = -Infinity; for (const [x, z] of P) { const d = x * ax[0] + z * ax[1]; lo = Math.min(lo, d); hi = Math.max(hi, d); } return [lo, hi]; };
      const [a0, a1] = proj(A), [b0, b1] = proj(B);
      const o = Math.min(a1, b1) - Math.max(a0, b0);
      if (o < best) {
        best = o;
        const away = (b0 + b1) / 2 >= (a0 + a1) / 2 ? 1 : -1; // push b away from a's side
        axis = [ax[0] * away, ax[1] * away];
      }
    }
  }
  return { depth: best, ax: axis[0], az: axis[1] };
}
// Point inside a footprint (shrunk by pad)?
export function contains(f, x, z, pad = 0) {
  const [u, v] = toFrame(x - f.cx, z - f.cz, f.rot);
  return Math.abs(u) <= f.hx - pad && Math.abs(v) <= f.hz - pad;
}
// The gap between two footprints that are square to each other (null if they aren't, or are far apart sideways).
export function squareGap(a, b) {
  const A = boxIn(a, a.rot), B = boxIn(b, a.rot);
  if (!A || !B) return null;
  const gU = gap(A.u0, A.u1, B.u0, B.u1), gV = gap(A.v0, A.v1, B.v0, B.v1);
  if (gU > 0 && gV < -0.05) return { gap: gU, axis: "u", dir: Math.sign(B.u - A.u) };
  if (gV > 0 && gU < -0.05) return { gap: gV, axis: "v", dir: Math.sign(B.v - A.v) };
  return null;
}
// Move a world point by d along a footprint's own u / v axis.
export function alongAxis(f, axis, d) {
  const [x, z] = fromFrame(axis === "u" ? d : 0, axis === "v" ? d : 0, f.rot);
  return [x, z];
}
// How far a footprint sticks out of a room's inner floor (only when square to the room). {u, v} pushes to fix it.
export function roomOverflow(room, f) {
  const R = boxIn(room, room.rot), F = boxIn(f, room.rot);
  if (!R || !F) return null;
  const i = { u0: R.u0 + ROOM_WALL, u1: R.u1 - ROOM_WALL, v0: R.v0 + ROOM_WALL, v1: R.v1 - ROOM_WALL };
  if (F.u < i.u0 || F.u > i.u1 || F.v < i.v0 || F.v > i.v1) return null; // center outside: not "in" this room
  let du = 0, dv = 0;
  if (F.u0 < i.u0) du = i.u0 - F.u0; else if (F.u1 > i.u1) du = i.u1 - F.u1;
  if (F.v0 < i.v0) dv = i.v0 - F.v0;
  // the room is open at the front (+v): only the back wall counts on v
  if (!du && !dv) return null;
  const [x, z] = fromFrame(du, dv, room.rot);
  return { dx: x, dz: z, by: Math.max(Math.abs(du), Math.abs(dv)) };
}
