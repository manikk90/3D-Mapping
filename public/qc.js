// 🩺 Scene check: a QC agent that looks at the 3D model and points out what looks wrong,
// each with a one-click fix. Pure geometry (fast, offline); an optional AI review adds a second opinion.
import * as THREE from "three";
import { footprint, overlapDepth, overlapInfo, contains, squareGap, alongAxis, roomOverflow } from "./snap.js";

const STRUCT = new Set(["room", "wall", "road", "bridge", "fence", "mountain", "house", "hut", "tower", "skyscraper", "water", "door", "window"]);
const FLAT = new Set(["rug", "road", "water"]);
const NATURE = new Set(["tree", "pine", "palm", "bush", "rock", "mountain", "cloud", "crystal"]);
const DECOR = new Set(["candle", "plate", "bottle", "plant"]);
const HANGING = new Set(["cloud", "window", "tv"]); // may sit high up on purpose
const SEATS = new Set(["chair", "sofa", "bed"]);
const TABLES = new Set(["table", "cabinet", "shelf", "bed", "sofa"]);
const SQUARE = new Set(["room", "wall", "door", "window", "shelf", "cabinet", "bed", "sofa", "table", "fence"]);
const cm = (m) => (m >= 1 ? `${m.toFixed(2)} m` : `${Math.round(m * 100)} cm`);

// api: { world, items, heightAt, itemLabel, isLocked, camCtx, lookTarget, camPosition, mode,
//        rebuild(it), refreshRigs(), addItem(list, entry), removeItem(it), applyLightSetup(id), addCoverageCameras(id) }
export function runChecks(api) {
  const { world, items, heightAt, isLocked } = api;
  const L = (it) => (it.list === "objects" && it.entry.kind === "room" && !it.entry.label ? world.title || "the room" : api.itemLabel(it));
  if (!world) return [];
  const out = [];
  const add = (f) => { if (!out.some((o) => o.id === f.id)) out.push(f); };
  const objs = items.filter((i) => i.list === "objects");
  const chars = items.filter((i) => i.list === "characters");
  const fp = new Map(objs.concat(chars).map((i) => [i, footprint(i)]));
  const solid = objs.filter((i) => !STRUCT.has(i.entry.kind) && !FLAT.has(i.entry.kind) && !NATURE.has(i.entry.kind));
  const rooms = objs.filter((i) => i.entry.kind === "room");
  const walls = objs.filter((i) => i.entry.kind === "wall" || i.entry.kind === "room");
  const movable = (it) => !isLocked(it);
  const moveBy = (it, dx, dz) => () => {
    const e = it.entry;
    if (it.list === "crowds") { e.cx += dx; e.cz += dz; } else { e.x = +(e.x + dx).toFixed(3); e.z = +(e.z + dz).toFixed(3); }
    api.rebuild(it);
  };
  const lockedNote = (it) => (isLocked(it) ? ` ${L(it)} is locked in place, so unlock it to fix this.` : "");
  const onWhat = (o) => (!o ? "the floor" : o.entry.kind === "room" ? "the floor" : L(o));
  // the nearest spot around (x, z) where a person fits: not inside furniture, still inside the room they were in
  const freeSpot = (x, z, self) => {
    const room = rooms.find((r) => contains(fp.get(r), x, z, 0.1));
    const blocked = (px, pz) => solid.some((o) => o !== self && fp.get(o).maxY > 0.25 && contains(fp.get(o), px, pz, -0.28))
      || chars.some((c) => c !== self && Math.hypot(c.entry.x - px, c.entry.z - pz) < 0.55)
      || (room && !contains(fp.get(room), px, pz, 0.12 + 0.3));
    for (let r = 0.2; r <= 4; r += 0.1) for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      if (!blocked(px, pz)) return [px, pz];
    }
    return null;
  };

  // the surface under a point (rooms' floors, tables, terrain), ignoring `self`
  const ray = new THREE.Raycaster();
  ray.layers.enableAll();
  const supportUnder = (self, x, y, z) => {
    const targets = objs.filter((o) => o !== self && o.obj.visible !== false && contains(fp.get(o), x, z, -0.05)).map((o) => o.obj);
    ray.set(new THREE.Vector3(x, y + 0.02, z), new THREE.Vector3(0, -1, 0));
    ray.far = y + 100;
    for (const h of ray.intersectObjects(targets, true)) {
      if (!h.face || h.face.normal.clone().transformDirection(h.object.matrixWorld).y < 0.5) continue;
      let o = h.object; while (o && !o.userData.item) o = o.parent;
      return { y: Math.max(h.point.y, heightAt(x, z)), owner: objs.find((i) => i.obj === o) || null };
    }
    return { y: heightAt(x, z), owner: null };
  };
  const supportOf = (it) => {
    const f = fp.get(it);
    const c = Math.cos(f.rot), s = Math.sin(f.rot);
    let best = { y: -Infinity, owner: null };
    for (const [i, j] of [[0, 0], [-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]]) {
      const lx = i * f.hx, lz = j * f.hz;
      const sp = supportUnder(it, f.cx + lx * c + lz * s, f.minY, f.cz - lx * s + lz * c);
      if (sp.y > best.y) best = sp;
    }
    return best;
  };

  // 1 · floating / sunk objects
  for (const it of objs) {
    const e = it.entry, f = fp.get(it);
    if (FLAT.has(e.kind) || NATURE.has(e.kind) || e.kind === "room" || e.rot_x || e.rot_z) continue;
    // terrain under the footprint (slopes: the base may touch the high side and dip on the low side)
    const c = Math.cos(f.rot), sn = Math.sin(f.rot);
    const hs = [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => { const lx = i * f.hx * 0.9, lz = j * f.hz * 0.9; return heightAt(f.cx + lx * c + lz * sn, f.cz - lx * sn + lz * c); });
    const g = Math.max(...hs), gLow = Math.min(...hs);
    if (f.minY < gLow - 0.08 && !["water", "road", "bridge"].includes(e.kind)) {
      const by = gLow - f.minY;
      add({ id: `sunk:${L(it)}:${e.x}:${e.z}`, sev: by > 0.4 ? "high" : "med", title: `${L(it)} sinks ${cm(by)} into the ground`, detail: "Part of it is under the floor." + lockedNote(it), items: [it],
        fix: movable(it) ? { label: "Lift it", run: () => { e.y = +((e.y || 0) + by).toFixed(3); api.rebuild(it); } } : null });
      continue;
    }
    if (f.minY <= g + 0.04 || HANGING.has(e.kind)) continue;
    const sp = supportOf(it);
    const gap = f.minY - sp.y;
    if (gap > 0.05) {
      add({ id: `float:${L(it)}:${e.x}:${e.z}`, sev: gap > 0.25 ? "high" : "med", title: `${L(it)} is floating ${cm(gap)} above ${onWhat(sp.owner)}`,
        detail: "Nothing holds it up. Drop it onto the surface below." + lockedNote(it), items: [it],
        fix: movable(it) ? { label: "Drop it", run: () => { e.y = +Math.max(0, (e.y || 0) - gap).toFixed(3); api.rebuild(it); } } : null });
    }
  }

  // 2 · duplicates stacked in one spot
  for (let i = 0; i < objs.length; i++) for (let j = i + 1; j < objs.length; j++) {
    const a = objs[i], b = objs[j];
    if (a.entry.kind !== b.entry.kind || DECOR.has(a.entry.kind)) continue;
    const A = fp.get(a), B = fp.get(b);
    const dr = Math.abs((((A.rot - B.rot) % Math.PI) + Math.PI) % Math.PI);
    if (Math.min(dr, Math.PI - dr) > 0.09) continue; // crossing (e.g. two roads at an intersection)
    if (Math.hypot(A.cx - B.cx, A.cz - B.cz) > 0.08 || Math.abs(A.minY - B.minY) > 0.05 || Math.abs(A.hx - B.hx) > 0.05 || Math.abs(A.hz - B.hz) > 0.05) continue;
    const extra = movable(b) ? b : movable(a) ? a : null;
    add({ id: `dup:${L(a)}:${L(b)}`, sev: "high", title: `Two ${a.entry.kind.replace("_", " ")}s in the same spot`, detail: `${L(a)} and ${L(b)} are stacked inside each other.`, items: [a, b],
      fix: extra ? { label: "Delete the copy", run: () => api.removeItem(extra) } : null });
  }

  // 3 · furniture overlapping furniture / walls
  const solidPlusWalls = [...solid, ...objs.filter((i) => i.entry.kind === "wall")];
  const allowed = (a, b) => {
    const k = [a.entry.kind, b.entry.kind];
    if (k.some((x) => SEATS.has(x)) && k.some((x) => x === "table")) return true; // chairs tuck under tables
    if (k.some((x) => DECOR.has(x))) return true;
    if (k[0] === "wall" && k[1] === "wall") return true; // walls overlap at corners by design
    return false;
  };
  for (let i = 0; i < solidPlusWalls.length; i++) for (let j = i + 1; j < solidPlusWalls.length; j++) {
    const a = solidPlusWalls[i], b = solidPlusWalls[j];
    if (allowed(a, b)) continue;
    const A = fp.get(a), B = fp.get(b);
    if (Math.hypot(A.cx - B.cx, A.cz - B.cz) > Math.hypot(A.hx, A.hz) + Math.hypot(B.hx, B.hz)) continue;
    const vy = Math.min(A.maxY, B.maxY) - Math.max(A.minY, B.minY);
    if (vy < 0.12) continue; // one rests on the other
    const depth = overlapDepth(A, B);
    const small = Math.min(A.hx, A.hz, B.hx, B.hz) * 2;
    if (depth < Math.max(0.08, small * 0.3)) continue;
    if (A.minY > B.maxY - 0.15 || B.minY > A.maxY - 0.15) continue;
    // move the smaller, unlocked one out along the line between their centers
    let [m, o] = A.hx * A.hz <= B.hx * B.hz ? [a, b] : [b, a];
    if (!movable(m) && movable(o)) [m, o] = [o, m];
    // push the movable one out along the axis where they overlap least: one move separates them
    const info = overlapInfo(fp.get(o), fp.get(m));
    const dx = info.ax, dz = info.az, len = 1;
    const push = info.depth + 0.03;
    add({ id: `overlap:${L(a)}:${L(b)}`, sev: depth > 0.3 ? "high" : "med", title: `${L(a)} and ${L(b)} overlap by ${cm(depth)}`, detail: "They pass through each other." + (movable(m) ? "" : lockedNote(m)), items: [a, b],
      fix: movable(m) ? { label: `Push ${L(m)} out`, run: moveBy(m, (dx / len) * push, (dz / len) * push) } : null });
  }

  // 4 · things poking through a room's walls
  for (const r of rooms) {
    const R = fp.get(r);
    for (const it of [...solid, ...chars]) {
      const ov = roomOverflow(R, fp.get(it));
      if (!ov || ov.by < 0.04) continue;
      const who = it.list === "characters" ? `${L(it)} stands in the wall of ${L(r)}` : `${L(it)} pokes through the wall of ${L(r)}`;
      add({ id: `wall:${L(it)}:${L(r)}`, sev: ov.by > 0.25 ? "high" : "med", title: who, detail: `${cm(ov.by)} of it is inside or behind the wall.` + lockedNote(it), items: [it, r],
        fix: movable(it) ? { label: "Move it inside", run: moveBy(it, ov.dx * 1.02 + Math.sign(ov.dx) * 0.01, ov.dz * 1.02 + Math.sign(ov.dz) * 0.01) } : null });
    }
  }

  // 5 · people: inside furniture, inside each other, sitting on air, floating
  for (const c of chars) {
    const e = c.entry, C = fp.get(c);
    const sitting = e.pose === "sit" || e.pose === "lie";
    for (const o of solid) {
      if (sitting && SEATS.has(o.entry.kind)) continue;
      const O = fp.get(o);
      if (!contains(O, e.x, e.z, 0.05) || O.maxY < C.minY + 0.2 || O.minY > C.minY + 1.2) continue;
      add({ id: `inside:${e.name}:${L(o)}`, sev: "high", title: `${e.name} is standing inside ${L(o)}`, detail: "The body passes through it." + lockedNote(c), items: [c, o],
        fix: movable(c) ? { label: "Step out", run: () => { const p = freeSpot(e.x, e.z, c); if (!p) throw new Error("No free spot nearby."); moveBy(c, p[0] - e.x, p[1] - e.z)(); } } : null });
    }
    if (e.pose === "sit") {
      const seat = objs.find((o) => SEATS.has(o.entry.kind) && contains(fp.get(o), e.x, e.z, -0.2));
      if (!seat) add({ id: `air:${e.name}`, sev: "med", title: `${e.name} is sitting on thin air`, detail: "There's no chair, sofa or bed under them.", items: [c],
        fix: { label: "Add a chair", run: () => api.addItem("objects", { kind: "chair", x: e.x, z: e.z, rot_y: e.rot_y || 0 }) } });
    } else if (!sitting && (e.y || 0) > 0.05) {
      const sp = supportUnder(c, e.x, C.minY, e.z);
      const gap = C.minY - sp.y;
      if (gap > 0.06) add({ id: `cfloat:${e.name}`, sev: "med", title: `${e.name} floats ${cm(gap)} above ${onWhat(sp.owner)}`, detail: "Their feet don't touch anything." + lockedNote(c), items: [c],
        fix: movable(c) ? { label: "Put them down", run: () => { e.y = Math.max(0, +((e.y || 0) - gap).toFixed(3)); if (!e.y) delete e.y; api.rebuild(c); } } : null });
    }
  }
  for (let i = 0; i < chars.length; i++) for (let j = i + 1; j < chars.length; j++) {
    const a = chars[i].entry, b = chars[j].entry;
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (d > 0.36 || Math.abs((a.y || 0) - (b.y || 0)) > 0.5) continue;
    const m = movable(chars[j]) ? chars[j] : movable(chars[i]) ? chars[i] : null;
    const [ux, uz] = d > 1e-3 ? [(b.x - a.x) / d, (b.z - a.z) / d] : [1, 0];
    const sgn = m === chars[j] ? 1 : -1;
    add({ id: `bump:${a.name}:${b.name}`, sev: "med", title: `${a.name} and ${b.name} are standing inside each other`, detail: `Only ${cm(d)} apart.`, items: [chars[i], chars[j]],
      fix: m ? { label: "Give them space", run: moveBy(m, sgn * ux * (0.6 - d), sgn * uz * (0.6 - d)) } : null });
  }

  // 6 · gaps between walls that should meet, walls a little off square
  for (let i = 0; i < walls.length; i++) for (let j = i + 1; j < walls.length; j++) {
    const a = walls[i], b = walls[j];
    const g = squareGap(fp.get(a), fp.get(b));
    if (!g || g.gap < 0.01 || g.gap > 0.3) continue;
    const m = movable(b) ? b : movable(a) ? a : null;
    let fix = null;
    if (m) {
      const [dx, dz] = alongAxis(fp.get(a), g.axis, (m === b ? -1 : 1) * g.dir * g.gap);
      fix = { label: "Close the gap", run: moveBy(m, dx, dz) };
    }
    add({ id: `gap:${L(a)}:${L(b)}`, sev: "med", title: `${cm(g.gap)} gap between ${L(a)} and ${L(b)}`, detail: "Light and the background will leak through. 🧲 Magnetic snap closes gaps while you drag." + (m ? "" : " Both are locked in place."), items: [a, b], fix });
  }
  for (const it of objs) {
    const e = it.entry;
    if (!SQUARE.has(e.kind)) continue;
    const r = ((e.rot_y || 0) % 90 + 90) % 90, off = Math.min(r, 90 - r);
    if (off < 0.6 || off > 6) continue;
    add({ id: `crooked:${L(it)}:${e.x}:${e.z}`, sev: "low", title: `${L(it)} is ${off.toFixed(1)}° off square`, detail: "Probably meant to line up with the walls.", items: [it],
      fix: { label: "Straighten", run: () => { e.rot_y = Math.round((e.rot_y || 0) / 90) * 90 % 360; api.rebuild(it); } } });
  }

  // 7 · unusual sizes
  for (const it of objs) {
    const e = it.entry;
    if (STRUCT.has(e.kind) || NATURE.has(e.kind) || ["box", "sphere", "cylinder", "cone", "torus"].includes(e.kind)) continue;
    const s = Math.max(e.sx || 1, e.sy || 1, e.sz || 1), t = Math.min(e.sx || 1, e.sy || 1, e.sz || 1);
    if (s <= 3 && t >= 0.34) continue;
    add({ id: `size:${L(it)}:${e.x}:${e.z}`, sev: "low", title: `${L(it)} is ${s > 3 ? `${s.toFixed(1)}× bigger` : `${(1 / t).toFixed(1)}× smaller`} than usual`, detail: "Check the scale against the people in the scene.", items: [it],
      fix: { label: "Reset size", run: () => { delete e.sx; delete e.sy; delete e.sz; api.rebuild(it); } } });
  }

  // 8 · doors blocked
  for (const d of objs.filter((o) => o.entry.kind === "door")) {
    const D = fp.get(d);
    const zone = { ...D, hz: D.hz + 0.7, hx: D.hx * 0.9 };
    for (const o of solid) {
      if (overlapDepth(zone, fp.get(o)) < 0.05 || fp.get(o).maxY < 0.4) continue;
      add({ id: `door:${L(d)}:${L(o)}`, sev: "low", title: `${L(o)} blocks ${L(d)}`, detail: "Nobody could walk through that door.", items: [o, d], fix: null });
    }
  }

  // 9 · cameras inside things or looking through walls
  const ctx = api.camCtx();
  const blockers = objs.filter((o) => !FLAT.has(o.entry.kind) && o.entry.kind !== "window");
  for (const cam of items.filter((i) => i.list === "cameras")) {
    const e = cam.entry;
    const P = api.camPosition(e, ctx), T = api.lookTarget(e, ctx);
    const inside = solid.find((o) => { const O = fp.get(o); return contains(O, P.x, P.z, 0.02) && P.y > O.minY && P.y < O.maxY; });
    if (inside) { add({ id: `camin:${e.name}`, sev: "high", title: `${e.name} is inside ${L(inside)}`, detail: "The shot will show the inside of the object.", items: [cam, inside], fix: null }); continue; }
    const dir = T.clone().sub(P), dist = dir.length();
    if (dist < 0.3) continue;
    dir.divideScalar(dist);
    ray.set(P, dir); ray.far = dist - 0.35;
    const hit = ray.intersectObjects(blockers.map((o) => o.obj), true)[0];
    if (!hit) continue;
    let o = hit.object; while (o && !o.userData.item) o = o.parent;
    const owner = objs.find((i) => i.obj === o);
    if (!owner || (!STRUCT.has(owner.entry.kind) && fp.get(owner).hx * fp.get(owner).hz < 0.5)) continue; // small foreground things are fine (dirty frames)
    const np = hit.point.clone().addScaledVector(dir, 0.3);
    add({ id: `camblock:${e.name}`, sev: "high", title: `${e.name}'s view is blocked by ${L(owner)}`, detail: `It looks through ${STRUCT.has(owner.entry.kind) ? "a wall" : "it"} ${cm(hit.distance)} in front of the lens.` + lockedNote(cam), items: [cam, owner],
      fix: movable(cam) ? { label: "Move in front of it", run: () => { e.x = +np.x.toFixed(2); e.z = +np.z.toFixed(2); e.y = +Math.max(0.2, np.y - heightAt(np.x, np.z)).toFixed(2); api.refreshRigs(); } } : null });
  }

  // 10 · the whole scene
  const env = world.environment;
  if (env.sky === "night" && !world.lights.length && !env.sun && !env.ambient && (chars.length || world.crowds.length))
    add({ id: "night-dark", sev: "med", title: "Night scene with no lights", detail: "Faces will be hard to read. Add moonlight or practical lamps.", items: [],
      fix: { label: "Add moonlight", run: () => api.applyLightSetup("moonlight") } });
  if (api.mode !== "board" && chars.length && !world.cameras.length)
    add({ id: "no-cams", sev: "low", title: "No cameras yet", detail: "Add coverage so you can render shots.", items: [],
      fix: { label: chars.length > 1 ? "Add dialogue coverage" : "Add establishing shots", run: () => api.addCoverageCameras(chars.length > 1 ? "dialogue" : "establishing") } });

  const rank = { high: 0, med: 1, low: 2 };
  return out.sort((a, b) => rank[a.sev] - rank[b.sev]);
}
