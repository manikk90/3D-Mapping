// Projects live in this browser (localStorage): an index with thumbnails + one key per world.
const INDEX = "world-builder:projects";
const keyOf = (id) => `world-builder:project:${id}`;
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };

export function listProjects() { return read(INDEX, []).sort((a, b) => b.updated - a.updated); }
export function loadProject(id) { return read(keyOf(id), null); }
export function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
export function saveProject(id, world, meta = {}) {
  const idx = read(INDEX, []);
  const i = idx.findIndex((p) => p.id === id);
  const entry = { ...(i >= 0 ? idx[i] : { id, created: Date.now() }), title: world.title || "Untitled", updated: Date.now(), ...meta };
  localStorage.setItem(keyOf(id), JSON.stringify(world)); // throws when storage is full
  if (i >= 0) idx[i] = entry; else idx.push(entry);
  localStorage.setItem(INDEX, JSON.stringify(idx));
  return entry;
}
export function removeProject(id) {
  localStorage.removeItem(keyOf(id));
  localStorage.setItem(INDEX, JSON.stringify(read(INDEX, []).filter((p) => p.id !== id)));
}
export function duplicateProject(id) {
  const w = loadProject(id);
  if (!w) return null;
  const nid = newId();
  w.title = (w.title || "Untitled") + " (copy)";
  const meta = read(INDEX, []).find((p) => p.id === id) || {};
  saveProject(nid, w, { thumb: meta.thumb, mode: meta.mode });
  return nid;
}
// One-time import of the single autosave used by earlier versions.
export function migrateLegacy() {
  try {
    const old = localStorage.getItem("world-builder:last");
    if (!old || listProjects().length) return null;
    const w = JSON.parse(old);
    if (!w?.environment || !w.title) return null;
    const id = newId();
    saveProject(id, w, { mode: "previs" });
    return id;
  } catch { return null; }
}
