// 🕘 Version history (kept 60 days) and Trash (kept 30 days), stored in IndexedDB in this browser.
// Projects themselves stay in localStorage (projects.js); this keeps snapshots of them over time.
export const KEEP_VERSIONS_DAYS = 60;
export const KEEP_TRASH_DAYS = 30;
const MAX_PER_PROJECT = 150;
const DAY = 86400000;
let dbp = null, persisted = false;
const last = new Map(); // pid → { hash, t } of the latest version (skips duplicates)

function db() {
  if (!globalThis.indexedDB) return Promise.reject(new Error("This browser has no IndexedDB, so history is off."));
  dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open("world-builder-history", 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      const v = d.createObjectStore("versions", { keyPath: "vid", autoIncrement: true });
      v.createIndex("pid", "pid");
      v.createIndex("t", "t");
      d.createObjectStore("trash", { keyPath: "id" });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error("History storage is blocked by another tab."));
  }).catch((e) => { dbp = null; throw e; });
  return dbp;
}
const done = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function store(name, mode = "readonly") { return (await db()).transaction(name, mode).objectStore(name); }
const hashOf = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + ":" + s.length; };

export async function available() { try { await db(); return true; } catch { return false; } }

// Save a snapshot of a project. kind: "auto" | "ai" | "board" | "manual" | "restore". Returns false when skipped.
export async function recordVersion(pid, { world, board = null, thumb = null, label = "", kind = "auto" }) {
  if (!pid || !world?.title) return false;
  const body = JSON.stringify({ world, board });
  const hash = hashOf(body);
  const prev = last.get(pid) || (await latestMeta(pid));
  if (prev?.hash === hash) return false;
  if (kind === "auto" && prev && Date.now() - prev.t < 10 * 60000) return false; // auto-saves at most every 10 minutes
  const rec = { pid, t: Date.now(), kind, label: label || defaultLabel(kind), title: world.title, thumb, hash, world, board };
  await done((await store("versions", "readwrite")).add(rec));
  last.set(pid, { hash, t: rec.t });
  if (!persisted && navigator.storage?.persist) { persisted = true; navigator.storage.persist().catch(() => {}); }
  capProject(pid).catch(() => {});
  return true;
}
const defaultLabel = (kind) => ({ auto: "Auto-save", ai: "AI build", board: "Board", manual: "Saved version", restore: "Before restore" }[kind] || "Version");
async function latestMeta(pid) {
  const idx = (await store("versions")).index("pid");
  return new Promise((res) => {
    const r = idx.openCursor(IDBKeyRange.only(pid), "prev");
    r.onsuccess = () => { const c = r.result; res(c ? { hash: c.value.hash, t: c.value.t } : null); };
    r.onerror = () => res(null);
  });
}
async function capProject(pid) {
  const idx = (await store("versions", "readwrite")).index("pid");
  const keys = await done(idx.getAllKeys(IDBKeyRange.only(pid)));
  if (keys.length <= MAX_PER_PROJECT) return;
  const s = await store("versions", "readwrite");
  for (const k of keys.slice(0, keys.length - MAX_PER_PROJECT)) s.delete(k);
}

// Newest first, without the heavy world data.
export async function listVersions(pid) {
  const idx = (await store("versions")).index("pid");
  return new Promise((res, rej) => {
    const out = [];
    const r = idx.openCursor(IDBKeyRange.only(pid), "prev");
    r.onsuccess = () => { const c = r.result; if (!c) return res(out); const { vid, t, kind, label, title, thumb } = c.value; out.push({ vid, t, kind, label, title, thumb, expires: t + KEEP_VERSIONS_DAYS * DAY }); c.continue(); };
    r.onerror = () => rej(r.error);
  });
}
export async function getVersion(vid) { return done((await store("versions")).get(vid)); }
export async function deleteVersion(vid) { return done((await store("versions", "readwrite")).delete(vid)); }

// ---------- trash ----------
export async function trashProject(id, { world, meta = {}, board = null }) {
  await done((await store("trash", "readwrite")).put({ id, world, meta, board, deletedAt: Date.now() }));
}
export async function listTrash() {
  const all = await done((await store("trash")).getAll());
  return all.map(({ id, meta, world, deletedAt }) => ({ id, title: world?.title || meta.title || "Untitled", thumb: meta.thumb || null, mode: meta.mode, deletedAt, expires: deletedAt + KEEP_TRASH_DAYS * DAY })).sort((a, b) => b.deletedAt - a.deletedAt);
}
export async function peekTrash(id) { return (await done((await store("trash")).get(id))) || null; }
export async function takeFromTrash(id) {
  const rec = await done((await store("trash")).get(id));
  if (rec) await done((await store("trash", "readwrite")).delete(id));
  return rec || null;
}
export async function purgeTrash(id) {
  await done((await store("trash", "readwrite")).delete(id));
  await deleteProjectVersions(id);
}
export async function emptyTrash() { for (const t of await listTrash()) await purgeTrash(t.id); }
async function deleteProjectVersions(pid) {
  const keys = await done((await store("versions")).index("pid").getAllKeys(IDBKeyRange.only(pid)));
  const s = await store("versions", "readwrite");
  for (const k of keys) s.delete(k);
  last.delete(pid);
}

// Drop versions older than 60 days and trash older than 30 days (and a trashed project's versions with it).
export async function prune() {
  try {
    const now = Date.now();
    const old = await done((await store("versions")).index("t").getAllKeys(IDBKeyRange.upperBound(now - KEEP_VERSIONS_DAYS * DAY)));
    if (old.length) { const s = await store("versions", "readwrite"); for (const k of old) s.delete(k); }
    for (const t of await listTrash()) if (t.expires < now) await purgeTrash(t.id);
    return { versions: old.length };
  } catch { return null; }
}

// ---------- full backup ----------
export async function exportHistory() {
  return { versions: await done((await store("versions")).getAll()), trash: await done((await store("trash")).getAll()) };
}
export async function importHistory({ versions = [], trash = [] }) {
  const have = new Set((await done((await store("versions")).getAll())).map((v) => `${v.pid}:${v.t}:${v.hash}`));
  const s = await store("versions", "readwrite");
  let added = 0;
  for (const v of versions) { if (!v?.pid || have.has(`${v.pid}:${v.t}:${v.hash}`)) continue; const { vid, ...rest } = v; s.add(rest); added++; }
  const ts = await store("trash", "readwrite");
  for (const t of trash) if (t?.id) ts.put(t);
  return added;
}
