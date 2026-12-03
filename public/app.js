import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { PointerLockControls } from "three/addons/controls/PointerLockControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { buildWorld, buildObject, decorate } from "./world.js";
import { buildCharacter, headPosition, CHARACTER_TYPES, POSES, PALETTE, JOINT_NAMES } from "./characters.js";
import { applyPartEdits, storePartTransform, partEdit, setPartColor, deletePart, resetPart, duplicatePart, partName, PART_SHAPES } from "./parts.js";
import { ASPECTS, MOVES, PRESETS, EDITOR_LAYER, poseCamera, lookTarget, camPosition, buildRig, presetEntry } from "./cameras.js";
import { renderShot, recordShot, shotSheet } from "./render.js";
import { createAgent, detectHost } from "./agent.js";
import { buildLight, threePoint, lightTarget } from "./lights.js";
import { buildShotPack, describeShot } from "./export-pack.js";
import { presetSun, presetAmbient, sunDirection } from "./world.js";
import { buildCrowd, CROWD_INFO, planCrowd } from "./crowd.js";
import { notify, setTipsEnabled } from "./toast.js";
import { openPalette } from "./palette.js";
import { match as matchKey, comboFor, pretty as prettyKey, comboOf, conflicts, setOverride, resetAll as resetKeys } from "./keymap.js";
import { saveProject, newId, loadProject, migrateLegacy } from "./projects.js";
import { LOCK_GROUPS } from "./catalog.js";
import { applyState, restState } from "./characters.js";
import { initVideo } from "./video.js";
import { initBoard } from "./board.js";
import { initHome } from "./home.js";
import { initTabs } from "./tabs.js";
import { createNavGizmo } from "./navgizmo.js";
import { createMagnet, footprint } from "./snap.js";
import { runChecks } from "./qc.js";
import { sceneSummary } from "./planner.js";
import { initBridge } from "./bridge.js";
import { sanitizeWorld } from "./catalog.js";
import { LIB, CATS, COVERAGE, entry as libEntry, label as libLabel } from "./shotlib.js";
import { frameContext, solveFrame, applyLighting, lightScope } from "./framing.js";
import { framesFromCoverage, normalizeFrame } from "./planner.js";
import { makeSearch, openPicker, closePicker } from "./libui.js";
import * as hist from "./history.js";
import { listProjects, removeProject } from "./projects.js";

const $ = (s) => document.querySelector(s);
const D2R = THREE.MathUtils.degToRad, R2D = THREE.MathUtils.radToDeg;
const round = (v, n = 2) => Math.round(v * 10 ** n) / 10 ** n;
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v;
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(kid));
  if (tag === "button") nameIconButton(el);
  return el;
}
// screen readers read "button ⌂"; an icon-only button gets its tooltip as its name
function nameIconButton(b) {
  if (b.title && !b.hasAttribute("aria-label") && !/[A-Za-z\u0900-\u097F]{3}/.test(b.textContent)) b.setAttribute("aria-label", b.title.split(" (")[0]);
}
document.querySelectorAll("button").forEach(nameIconButton);

// ---------- prefs (per viewer, not part of the world) ----------
const ui = { labels: true, grid: true, exposure: 1, tab: null, history: false, hoverSelect: true, snap: false, magnet: true, info: false, qcAuto: true, pins: { lib: false, insp: false, chat: false }, tips: true, mode: "previs", detail: "quick", engine: { type: "default" }, project: null };
try { Object.assign(ui, JSON.parse(localStorage.getItem("world-builder:ui") || "{}")); } catch {}
const saveUI = () => { try { localStorage.setItem("world-builder:ui", JSON.stringify(ui)); } catch {} };
setTipsEnabled(ui.tips);

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const stageEl = $("#stage");
const stageSize = () => [Math.max(1, stageEl.clientWidth), Math.max(1, stageEl.clientHeight)];
renderer.setSize(...stageSize());
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.autoClear = false;
$("#view").appendChild(renderer.domElement);

const labelRenderer = new CSS2DRenderer({ element: $("#labels") });
labelRenderer.setSize(...stageSize());

const scene = new THREE.Scene();
const viewCam = new THREE.PerspectiveCamera(55, stageSize()[0] / stageSize()[1], 0.05, 9000);
viewCam.position.set(80, 60, 80);
viewCam.layers.enable(EDITOR_LAYER);
const shotCam = new THREE.PerspectiveCamera(); // used while looking through a shot camera
let activeCam = viewCam;

const orbit = new OrbitControls(viewCam, renderer.domElement);
orbit.enableDamping = true;
orbit.dampingFactor = 0.14;       // snappy but smooth (the default 0.05 feels floaty and laggy)
orbit.rotateSpeed = 0.85;
orbit.zoomToCursor = true;        // scroll zooms toward what you point at
orbit.minDistance = 0.25;
orbit.maxPolarAngle = Math.PI * 0.495;
const fly = new PointerLockControls(viewCam, document.body);

const tc = new TransformControls(viewCam, renderer.domElement);
const tcHelper = tc.getHelper();
scene.add(tcHelper);
tcHelper.traverse((o) => o.layers.set(EDITOR_LAYER));
tc.addEventListener("dragging-changed", (e) => { orbit.enabled = !e.value; });

let grid = null;
const selBox = new THREE.BoxHelper(undefined, 0xffb86b);
selBox.layers.set(EDITOR_LAYER);
selBox.visible = false;
scene.add(selBox);

// navigation gizmo (top-right of the viewport): labelled X / Y / Z, click to look along an axis, drag to orbit
let navGizmo = null; // created once the stage exists (below)

// ---------- state ----------
let world = null;
let envRoot = null;
const itemsRoot = new THREE.Group();
scene.add(itemsRoot);
let items = [];            // { list: "objects"|"characters"|"cameras", entry, obj }
let selected = null;
let shotView = null;       // camera item we are looking through
let playing = null;        // { item, t0 }
let previewItem = null;
let mode = "orbit";
let partMode = null;       // item whose parts are being edited
let selPart = null;        // mesh (objects) or joint group (characters) being edited
let scatterSel = null;     // { gi, obj } a clicked tree/rock that belongs to a scatter group
const partBox = new THREE.BoxHelper(undefined, 0x8b7cff);
partBox.layers.set(EDITOR_LAYER);
partBox.visible = false;
scene.add(partBox);

const heightAt = (x, z) => envRoot?.userData.heightAt?.(x, z) ?? 0;
function camCtx() {
  const heads = new Map();
  for (const it of items) if (it.list === "characters" && it.obj) heads.set(it.entry.name, headPosition(it.obj));
  return { heightAt, size: world?.environment.size || 100, heads };
}

// ---------- undo / save ----------
let undoStack = [], redoStack = [], lastSnap = null, saveTimer = 0;
function commit() {
  const snap = JSON.stringify(world);
  if (snap === lastSnap) { refreshChrome(); return; }
  if (lastSnap) undoStack.push(lastSnap);
  if (undoStack.length > 60) undoStack.shift();
  redoStack = [];
  lastSnap = snap;
  pristine = false;
  persist();
  refreshChrome();
  scheduleQC();
}
let lastThumb = 0, thumbFor = null;
let pristine = false; // a project just made from a template and not touched yet: the next AI build reuses it
let pendingVersion = null; // a labelled history version to write on the next save (AI builds, boards)
function queueVersion(kind, label) { pendingVersion = { kind, label: (label || "").slice(0, 80) }; }
function makeThumb() {
  // the editor layer (camera rigs, light helpers, gizmos, grid) stays out of project thumbnails
  try {
    viewCam.layers.disable(EDITOR_LAYER);
    renderFrame();
    const src = renderer.domElement, c = document.createElement("canvas");
    c.width = 320; c.height = Math.round((320 * src.height) / Math.max(1, src.width));
    c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.7);
  } catch { return undefined; } finally { viewCam.layers.enable(EDITOR_LAYER); renderFrame(); }
}
let savePending = false;
function persist() {
  clearTimeout(saveTimer);
  $("#saved").textContent = "Saving…";
  savePending = true;
  saveTimer = setTimeout(saveNow, 500);
}
// Before the tab closes or hides: write pending edits right away.
function flushSaves() {
  if (commitTimer) { clearTimeout(commitTimer); commitTimer = 0; commit(); }
  if (savePending) { clearTimeout(saveTimer); saveNow(); }
  board?.save(ui.project, { now: true });
}
addEventListener("pagehide", flushSaves);
addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushSaves(); });
function saveNow() {
  savePending = false;
  {
    if (pristine) { $("#saved").textContent = ""; return; } // untouched template: saved on the first change
    if (!world.title) { $("#saved").textContent = ""; return; }
    try {
      if (!ui.project) { ui.project = newId(); saveUI(); tabs?.add(ui.project); }
      const meta = { mode: ui.mode === "home" ? "previs" : ui.mode };
      if (Date.now() - lastThumb > 15000 || thumbFor !== ui.project) { meta.thumb = makeThumb(); lastThumb = Date.now(); thumbFor = ui.project; }
      saveProject(ui.project, world, meta);
      board?.save(ui.project);
      $("#saved").textContent = "✓ Saved";
      tabs?.invalidate(); tabs?.render();
      const v = pendingVersion || { kind: "auto" };
      pendingVersion = null;
      hist.recordVersion(ui.project, { world, board: board?.snapshot(), thumb: meta.thumb || listProjects().find((p) => p.id === ui.project)?.thumb || null, ...v }).catch(() => {});
    } catch {
      $("#saved").textContent = "Not saved (storage full)";
      notify({ title: "Couldn't save", body: "Browser storage is full. Delete old projects from the main menu, or export the world JSON.", kind: "err" });
    }
  }
}
function restore(snap) {
  const keep = selected ? { list: selected.list, name: selected.entry.name, index: world[selected.list]?.indexOf(selected.entry) } : null;
  setWorld(JSON.parse(snap), { keepCamera: true, resetHistory: false });
  if (keep) {
    const again = items.find((i) => i.list === keep.list && (keep.name ? i.entry.name === keep.name : world[keep.list].indexOf(i.entry) === keep.index));
    if (again) select(again);
  }
  lastSnap = snap;
  persist();
  refreshChrome();
}
// a nudge / turn commits 300 ms later: flush it first so undo steps back exactly one edit
const flushNudge = () => { if (commitTimer) { clearTimeout(commitTimer); commitTimer = 0; commit(); } };
function undo() { flushNudge(); if (!undoStack.length) return; redoStack.push(lastSnap); restore(undoStack.pop()); }
function redo() { flushNudge(); if (!redoStack.length) return; undoStack.push(lastSnap); restore(redoStack.pop()); }
$("#undoBtn").onclick = undo;
$("#panelBtn").onclick = () => document.body.classList.toggle("insp-open");
$("#inspClose").onclick = () => document.body.classList.remove("insp-open");
$("#keysBtn").onclick = () => openShortcuts();
$("#help").onclick = () => openShortcuts();
$("#partDone").onclick = () => exitPartMode();
$("#redoBtn").onclick = redo;

// ---------- building ----------

// A new location starts with its set (rooms, walls, buildings…) locked in place, once. Things you add later stay free.
function lockInitialSet(w) {
  if (w.locks.init) return;
  for (const o of w.objects) if (WORLD_KINDS.has(o.kind)) o.locked = true;
  w.locks.init = true;
}
function setWorld(w, { keepCamera = false, resetHistory = true } = {}) {
  if (placing) { placing = null; orbit.mouseButtons.LEFT = savedLeft; $("#placeBanner").hidden = true; showTip(""); } // the item being placed belongs to the old world
  exitShotView();
  select(null, false);
  world = sanitizeWorld(w);
  lockInitialSet(world);
  rebuildEnv();
  rebuildItems();
  const size = world.environment.size;
  viewCam.far = Math.max(size * 20, 500);
  viewCam.updateProjectionMatrix();
  orbit.maxDistance = size * 2.5;
  if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); }
  grid = new THREE.GridHelper(size, Math.min(200, Math.round(size)), 0x555a66, 0x3a3e46);
  grid.material.transparent = true; grid.material.opacity = 0.35;
  grid.position.y = 0.002; // under room floors (top 4.5 mm), just above bare ground
  grid.layers.set(EDITOR_LAYER);
  grid.visible = ui.grid && ["studio", "none"].includes(world.environment.ground);
  scene.add(grid);
  if (!keepCamera) setView("hero");
  if (resetHistory) { undoStack = []; redoStack = []; lastSnap = JSON.stringify(world); persist(); }
  if (!previewItem || !items.includes(previewItem)) previewItem = items.find((i) => i.list === "cameras") || null;
  $("#worldTitle").textContent = world.title ? "· " + world.title : "";
  $("#edit").disabled = !world.title;
  if (world.title) $("#edit").checked = true;
  refreshChrome();
  if (resetHistory) { qcKnown = null; qcAi = []; }
  scheduleQC();
}

function rebuildEnv() {
  if (envRoot) { scene.remove(envRoot); dispose(envRoot); }
  envRoot = buildWorld(world, scene, renderer);
  scene.add(envRoot);
  renderer.toneMappingExposure *= ui.exposure;
}

function buildItemObj(list, entry) {
  let obj;
  if (list === "objects") {
    obj = buildObject(entry);
    applyPartEdits(obj, entry);
    obj.position.set(entry.x, heightAt(entry.x, entry.z) + (entry.y || 0), entry.z);
    decorate(obj, envRoot);
  } else if (list === "characters") {
    obj = buildCharacter(entry);
    obj.position.set(entry.x, heightAt(entry.x, entry.z) + (entry.y || 0), entry.z);
    const div = h("div", { className: "clabel" + (selected?.entry === entry ? " sel" : "") }, entry.name);
    const label = new CSS2DObject(div);
    label.position.y = 0.4;
    label.visible = ui.labels && entry.show_label !== false;
    obj.userData.head.add(label);
    obj.userData.label = label;
  } else if (list === "crowds") {
    obj = buildCrowd(entry, heightAt);
    obj.userData.base = { cx: entry.cx, cz: entry.cz };
  } else if (list === "lights") {
    obj = buildLight(entry, camCtx(), selected?.entry === entry);
  } else {
    obj = buildRig(entry, camCtx(), selected?.entry === entry);
  }
  obj.userData.item = true;
  return obj;
}
const RIG_LISTS = ["cameras", "lights"];
const ITEM_LISTS = ["objects", "characters", "crowds", "cameras", "lights"]; // rebuilt whenever characters move (they can aim at heads)

function rebuildItems() {
  const keepSel = selected?.entry, keepPreview = previewItem?.entry, keepShot = shotView?.entry;
  tc.detach();
  for (const it of items) if (it.obj) { itemsRoot.remove(it.obj); dispose(it.obj); }
  envRoot.userData.ctx.budget = 12;
  items = [];
  for (const list of ITEM_LISTS)
    for (const entry of world[list]) {
      const it = { list, entry, obj: null };
      items.push(it);
      if (!RIG_LISTS.includes(list)) { it.obj = buildItemObj(list, entry); itemsRoot.add(it.obj); }
    }
  refreshRigs(); // cameras and lights need character heads
  // items are new objects now: point the selection, preview and camera view at them
  const find = (e) => (e ? items.find((i) => i.entry === e) || null : null);
  selected = find(keepSel);
  previewItem = find(keepPreview) || items.find((i) => i.list === "cameras") || null;
  if (shotView) shotView = find(keepShot);
  if (partMode) { partMode = null; selPart = null; $("#partBanner").hidden = true; }
  if (selected && !shotView) { if (gizmoAllowed(selected)) tc.attach(selected.obj); else tc.detach(); if (selected.list === "characters") selected.obj.userData.label.element.classList.add("sel"); }
  updateSelBox();
}

function rebuildItem(it) {
  if (!items.includes(it)) return; // a stale item (the world was rebuilt meanwhile): adding its mesh would leave a ghost
  const attached = tc.object === it.obj;
  itemsRoot.remove(it.obj);
  dispose(it.obj);
  it.obj = buildItemObj(it.list, it.entry);
  itemsRoot.add(it.obj);
  if (attached) tc.attach(it.obj);
  if (it.list === "characters") refreshRigs();
  updateSelBox();
}

function refreshRigs() {
  const ctx = camCtx();
  for (const it of items) {
    if (!RIG_LISTS.includes(it.list)) continue;
    if (it.obj) { itemsRoot.remove(it.obj); dispose(it.obj); }
    it.obj = it.list === "lights" ? buildLight(it.entry, ctx, selected === it) : buildRig(it.entry, ctx, selected === it);
    it.obj.userData.item = true;
    itemsRoot.add(it.obj);
    if (selected === it && !shotView && gizmoAllowed(it)) tc.attach(it.obj);
  }
}

function dispose(obj) {
  obj.traverse((o) => {
    if (o.isCSS2DObject) o.element.remove();
    o.geometry?.dispose();
    if (o.isLight) o.dispose?.(); // frees the shadow map (a 4096² sun map is ~100 MB of GPU memory)
    // canvas textures are made per object (skyscraper windows, room tiles); shared materials are left alone
    for (const m of [].concat(o.material || [])) if (m.map?.isCanvasTexture) m.map.dispose();
  });
}

function addItem(list, entry, { selectIt = true, doCommit = true } = {}) {
  world[list].push(entry);
  const it = { list, entry, obj: null };
  items.push(it);
  if (RIG_LISTS.includes(list)) { if (list === "cameras") previewItem = it; refreshRigs(); }
  else { it.obj = buildItemObj(list, entry); itemsRoot.add(it.obj); if (list === "characters") refreshRigs(); }
  if (selectIt) select(it, false);
  if (doCommit) commit(); else refreshChrome();
  return it;
}
function removeItem(it, { force = false } = {}) {
  if (!it) return;
  if (!force && isLocked(it) && it !== placing?.it) return lockedNote(it, "deleted");
  if (shotView === it) exitShotView();
  world[it.list].splice(world[it.list].indexOf(it.entry), 1);
  items.splice(items.indexOf(it), 1);
  if (selected === it) select(null, false);
  itemsRoot.remove(it.obj); dispose(it.obj);
  if (previewItem === it) previewItem = items.find((i) => i.list === "cameras") || null;
  if (it.list === "characters") {
    for (const c of [...world.cameras, ...world.lights]) if (c.look_at === it.entry.name) c.look_at = null;
    refreshRigs();
  }
  commit();
}
function duplicate(it) {
  if (!it) return;
  const e = structuredClone(it.entry);
  delete e.locked;
  if (it.list === "crowds") { e.cx = round((e.cx || 0) + Math.max(1.5, (e.radius || 3) * 0.5)); e.seed = Math.floor(Math.random() * 1e6); e.name = uniqueName((e.name || "Crowd").replace(/_\d+$/, ""), "crowds"); }
  else e.x = (e.x || 0) + 1;
  if (it.list === "characters") { e.name = uniqueName(it.entry.type[0].toUpperCase() + it.entry.type.slice(1), "characters"); delete e.actions; }
  if (RIG_LISTS.includes(it.list)) e.name = uniqueName(it.entry.name.replace(/_\d+$/, ""), it.list);
  addItem(it.list, e);
}
function uniqueName(base, list) {
  let i = 1;
  while (world[list].some((e) => e.name === `${base}_${i}`)) i++;
  return `${base}_${i}`;
}
function spawnPoint() {
  const t = orbit.target;
  return { x: round(t.x), z: round(t.z) };
}
function facingViewer(x, z) {
  return (round(R2D(Math.atan2(viewCam.position.x - x, viewCam.position.z - z)), 0) + 360) % 360;
}

// ---------- locks ----------
// A lock keeps an item IN PLACE: it can't be dragged, nudged, dropped, deleted or moved by AI edits,
// but you can still select it, turn it, resize it, recolor it, rename it and edit its parts.
// "Location & set" (rooms, walls, buildings…) starts locked so clicks and drags inside a set never shove the set around.
const WORLD_KINDS = new Set(["room", "wall", "road", "bridge", "fence", "mountain", "house", "hut", "tower", "skyscraper", "water", "door", "window"]);
const groupOf = (it) => (it.list === "objects" ? (WORLD_KINDS.has(it.entry.kind) ? "set" : "props") : it.list);
const isLocked = (it) => Boolean(it && (it.entry.locked || world?.locks?.[groupOf(it)]));
const LOCK_LABELS = { set: "Location & set (rooms, walls, buildings)", props: "Props", characters: "Characters", crowds: "Crowds", lights: "Lights", cameras: "Cameras", env: "Sky, sun & ambient" };
const LOCK_SHORT = { set: "location & set", props: "props", characters: "characters", crowds: "crowds", lights: "lights", cameras: "cameras" };
function lockedNote(it, what = "moved") {
  notify({ title: "🔒 Locked in place", body: `${itemLabel(it)} can't be ${what}${it.entry.locked ? "" : ` (all ${LOCK_SHORT[groupOf(it)]} are locked)`}. You can still turn, resize or recolor it. Unlock with 🔓 or Ctrl+L.`, ms: 3500 });
}
// Unlock one item (also when only its group is locked: the rest of the group stays locked).
function unlockItem(it) {
  const g = groupOf(it);
  if (world.locks[g]) {
    world.locks[g] = false;
    for (const o of items) if (o !== it && groupOf(o) === g) o.entry.locked = true; // keep the others locked
  }
  delete it.entry.locked;
}
function toggleItemLock(it) {
  if (!it) return;
  const lockedNow = !isLocked(it);
  if (lockedNow) it.entry.locked = true; else unlockItem(it);
  syncGizmo();
  commit();
  notify({ title: lockedNow ? "🔒 Locked in place" : "🔓 Unlocked", body: `${itemLabel(it)} ${lockedNow ? "stays where it is (you can still turn, resize or recolor it)" : "can be moved again"}.`, ms: 2500 });
}
function setGroupLock(group, v) {
  world.locks[group] = v;
  if (!v) for (const it of items) if (groupOf(it) === group) delete it.entry.locked;
  syncGizmo();
  commit();
}
function toggleLockAll() {
  const all = LOCK_GROUPS.every((g) => world.locks[g]);
  for (const g of LOCK_GROUPS) world.locks[g] = !all;
  if (all) for (const it of items) delete it.entry.locked;
  syncGizmo();
  commit();
  notify({ title: all ? "🔓 Everything unlocked" : "🔒 Everything locked", body: all ? "" : "Nothing can be moved, by you or by AI edits, until you unlock it.", ms: 3000 });
}
// After an AI edit, keep every locked thing where it was (position and existence). The AI may still
// recolor / resize / turn it, and new things it adds stay. Returns how many locked things it tried to move or remove.
function enforceLocks(prev, next) {
  const L = prev.locks || {};
  next.locks = { ...L };
  let reverted = 0;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (L.env && !same({ ...next.environment, detail: 0 }, { ...prev.environment, detail: 0 })) { next.environment = { ...prev.environment, detail: next.environment.detail }; reverted++; }
  const POS = { characters: ["x", "y", "z"], cameras: ["x", "y", "z"], lights: ["x", "y", "z"], crowds: ["cx", "cz"] };
  const pin = (fresh, old, keys) => {
    if (keys.some((k) => Math.abs((fresh[k] || 0) - (old[k] || 0)) > 0.05)) reverted++;
    for (const k of keys) if (old[k] === undefined) delete fresh[k]; else fresh[k] = old[k];
    if (old.locked) fresh.locked = true;
    return fresh;
  };
  for (const list of ["characters", "crowds", "cameras", "lights"]) {
    for (const old of prev[list].filter((e) => e.locked || L[list])) {
      const i = next[list].findIndex((e) => e.name === old.name);
      if (i >= 0) next[list][i] = pin(next[list][i], old, POS[list]); else { next[list].push(old); reverted++; }
    }
  }
  const objGroup = (o) => (WORLD_KINDS.has(o.kind) ? "set" : "props");
  const keep = prev.objects.filter((o) => o.locked || L[objGroup(o)]);
  const pool = [...next.objects], pinned = [];
  for (const k of keep) {
    // the AI's version of a locked object: same label; else, when the AI kept the same number of that kind,
    // the one in the same order; else the nearest of that kind that isn't sitting where another one was
    let j = pool.findIndex((o) => o.kind === k.kind && k.label && o.label === k.label);
    if (j < 0) {
      const prevSame = prev.objects.filter((o) => o.kind === k.kind), nextSame = next.objects.filter((o) => o.kind === k.kind);
      if (prevSame.length === nextSame.length) j = pool.indexOf(nextSame[prevSame.indexOf(k)]);
    }
    if (j < 0) {
      let bd = Infinity;
      pool.forEach((o, i) => {
        if (o.kind !== k.kind) return;
        if (prev.objects.some((q) => q !== k && q.kind === o.kind && Math.hypot(q.x - o.x, q.z - o.z) < 0.3)) return; // that's another one
        const d = Math.hypot(o.x - k.x, o.z - k.z);
        if (d < bd) { bd = d; j = i; }
      });
    }
    if (j < 0) { pinned.push(structuredClone(k)); reverted++; continue; }
    pinned.push(pin(pool[j], k, ["x", "y", "z"]));
    pool.splice(j, 1);
  }
  next.objects = [...pool, ...pinned];
  return reverted;
}

// ---------- selection & gizmo ----------
function select(it, refresh = true, { hover = false } = {}) {
  const prev = selected;
  if (partMode && it !== partMode) exitPartMode(false);
  scatterSel = null;
  selected = it;
  $("#panelBtn").classList.toggle("has-sel", Boolean(it));
  // tablets: a click opens the inspector drawer; hover-selection doesn't (it would cover the stage while you just move the mouse)
  if (it && !hover && innerWidth > 760 && (innerWidth <= 1180 || !ui.pins.insp)) document.body.classList.add("insp-open");
  if (prev?.list === "characters" && prev.obj) prev.obj.userData.label.element.classList.remove("sel");
  if (it?.list === "characters") it.obj.userData.label.element.classList.add("sel");
  if (it?.list === "cameras") previewItem = it;
  if (RIG_LISTS.includes(prev?.list) || RIG_LISTS.includes(it?.list)) refreshRigs();
  if (it && !shotView && !hand) setTMode(it.list === "objects" ? tc.mode : "translate");
  else tc.detach();
  updateSelBox();
  if (refresh) refreshChrome();
}
function updateSelBox() {
  const target = selected?.obj || scatterSel?.obj;
  selBox.visible = Boolean(target && !RIG_LISTS.includes(selected?.list) && !shotView);
  if (selBox.visible) selBox.setFromObject(target);
  partBox.visible = Boolean(partMode && selPart);
  if (partBox.visible) partBox.setFromObject(selPart);
}
function setTMode(m) {
  if (!selected) return;
  if (partMode) {
    if (selected.list === "characters") m = "rotate"; // joints only rotate
    tc.setSpace(m === "translate" ? "world" : "local");
    tc.showX = tc.showY = tc.showZ = true;
  } else {
    if (RIG_LISTS.includes(selected.list) || selected.list === "crowds") m = "translate";
    if (selected.list === "characters" && m === "scale") m = "translate";
    tc.setSpace("world");
    tc.showX = tc.showZ = !(m === "rotate" && selected.list === "characters");
    tc.showY = true;
  }
  tc.setMode(m);
  if (!partMode) { if (gizmoAllowed(selected, m)) tc.attach(selected.obj); else tc.detach(); }
  document.querySelectorAll("[data-tm]").forEach((b) => b.classList.toggle("on", b.dataset.tm === m));
}
// A locked item keeps its place: its gizmo only turns / resizes it.
function gizmoAllowed(it, m = tc.mode) {
  if (!it || shotView || hand) return false;
  if (!isLocked(it)) return true;
  return m !== "translate" && ["objects", "characters"].includes(it.list);
}
function syncGizmo() {
  if (partMode) return;
  if (gizmoAllowed(selected)) tc.attach(selected.obj); else tc.detach();
  renderSelBar();
}
document.querySelectorAll("[data-tm]").forEach((b) => (b.onclick = () => setTMode(b.dataset.tm)));

tc.addEventListener("mouseDown", () => { if (selected?.list === "objects" && tc.mode === "translate" && !partMode) magnet.begin(selected, items); });
tc.addEventListener("objectChange", () => {
  if (!selected) return;
  if (magnet.active && tc.mode === "translate" && !partMode && /[XZ]/.test(tc.axis || "")) {
    const p = selected.obj.position;
    if (magnetOn()) {
      const m = magnet.apply(p.x, p.z, magnetT(selected), { y: p.y });
      if (tc.axis !== "Z") p.x = m.x;
      if (tc.axis !== "X") p.z = m.z;
    } else magnet.hide();
  }
  const { entry, obj, list } = selected;
  if (partMode && selPart) {
    if (list === "characters") {
      entry.joints ||= {};
      entry.joints[selPart.userData.joint] = [selPart.rotation.x, selPart.rotation.y, selPart.rotation.z].map((v) => round(R2D(v), 1));
    } else storePartTransform(entry, selPart);
    updateSelBox();
    return;
  }
  const p = obj.position;
  if (isLocked(selected) && tc.mode === "translate") { p.set(entry.x ?? entry.cx ?? p.x, p.y, entry.z ?? entry.cz ?? p.z); return; }
  if (RIG_LISTS.includes(list)) {
    entry.x = round(p.x); entry.z = round(p.z); entry.y = round(p.y - heightAt(p.x, p.z));
    return; // the rig is re-aimed on mouseUp
  }
  if (list === "crowds") { p.y = 0; entry.cx = round(obj.userData.base.cx + p.x); entry.cz = round(obj.userData.base.cz + p.z); updateSelBox(); return; }
  if (list === "characters" && p.y < heightAt(p.x, p.z)) p.y = heightAt(p.x, p.z);
  entry.x = round(p.x); entry.z = round(p.z);
  entry.y = round(p.y - heightAt(p.x, p.z));
  if (list === "characters" && !entry.y) delete entry.y;
  const deg = (v) => round(((R2D(v) % 360) + 360) % 360, 1);
  entry.rot_y = deg(obj.rotation.y);
  if (list === "objects") {
    const rx = deg(obj.rotation.x), rz = deg(obj.rotation.z);
    if (rx) entry.rot_x = rx; else delete entry.rot_x;
    if (rz) entry.rot_z = rz; else delete entry.rot_z;
  }
  if (list === "objects" && tc.mode === "scale" && entry.kind !== "room") {
    entry.sx = round(obj.scale.x, 3); entry.sz = round(obj.scale.z, 3);
    if (entry.kind !== "road") entry.sy = round(obj.scale.y, 3);
  }
  updateSelBox();
});
tc.addEventListener("mouseUp", () => {
  magnet.end();
  if (!selected) return;
  const { entry, obj, list } = selected;
  if (partMode) { if (list === "characters") refreshRigs(); commit(); return; }
  if (list === "crowds") { rebuildItem(selected); commit(); return; }
  if (list === "objects" && entry.kind === "room" && tc.mode === "scale") {
    entry.sx = round(entry.sx * obj.scale.x); entry.sy = round(entry.sy * obj.scale.y); entry.sz = round(entry.sz * obj.scale.z);
    rebuildItem(selected);
  }
  if (list !== "objects") refreshRigs();
  commit();
});

// click-to-select (ignored after a drag or when grabbing the gizmo)
const ray = new THREE.Raycaster();
ray.layers.enableAll();
let downAt = null;
renderer.domElement.addEventListener("pointerdown", (e) => { downAt = hand || navDrag ? null : [e.clientX, e.clientY, tc.axis]; });
function pickAt(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  ray.setFromCamera(ndc, viewCam);
  return ray;
}
const ownerOf = (o) => { while (o && !o.userData.item) o = o.parent; return o && items.find((i) => i.obj === o); };
function pickItem(hits, { includeLocked = true } = {}) {
  const picked = hits.map((x) => ownerOf(x.object)).filter((it) => it && (includeLocked || !isLocked(it)));
  // prefer anything over the room shell, so clicking furniture inside a room works
  return picked.find((i) => !(i.list === "objects" && i.entry.kind === "room")) || picked[0] || null;
}
function partFromHit(it, mesh) {
  if (it.list !== "characters") return mesh;
  let o = mesh;
  while (o && !o.userData.joint) o = o.parent;
  return o || null;
}
function firstPartHit(it, hits) {
  for (const x of hits) if (x.object.isMesh && ownerOf(x.object) === it) return partFromHit(it, x.object);
  return null;
}
renderer.domElement.addEventListener("pointerup", (e) => {
  if (!downAt || mode !== "orbit" || shotView || e.button !== 0) return;
  const [x0, y0, axis] = downAt;
  downAt = null;
  if (axis || Math.hypot(e.clientX - x0, e.clientY - y0) > 5) return;
  const hits = pickAt(e).intersectObjects(itemsRoot.children, true);
  if (partMode) {
    const part = firstPartHit(partMode, hits);
    if (part) { selectPart(part); return; }
    const other = pickItem(hits);
    if (other) select(other); else selectPart(null);
    return;
  }
  const it = pickItem(hits);
  if (it) { select(it); return; }
  // scattered trees / rocks are part of the environment: offer to make them editable
  const envHit = pickAt(e).intersectObjects(envRoot.children, true).find((x) => { let o = x.object; while (o && o.userData.scatter === undefined) o = o.parent; return o; });
  if (envHit) {
    let o = envHit.object;
    while (o.userData.scatter === undefined) o = o.parent;
    select(null, false);
    scatterSel = { gi: o.userData.scatter, obj: o };
    updateSelBox();
    if (matchMedia("(max-width: 1180px) and (min-width: 761px)").matches) document.body.classList.add("insp-open");
    refreshChrome();
    return;
  }
  select(null);
  tuckPanels();
});
renderer.domElement.addEventListener("dblclick", (e) => {
  if (mode !== "orbit" || shotView) return;
  const hits = pickAt(e).intersectObjects(itemsRoot.children, true);
  const it = partMode ? (firstPartHit(partMode, hits) ? partMode : pickItem(hits)) : pickItem(hits);
  if (!it || RIG_LISTS.includes(it.list)) return;
  if (partMode !== it) { select(it, false); enterPartMode(it); }
  const part = firstPartHit(it, hits);
  if (part) selectPart(part);
});

// ---------- hover, direct drag & placement ----------
const canHover = matchMedia("(hover: hover) and (pointer: fine)").matches;
const hoverBox = new THREE.BoxHelper(undefined, 0xffffff);
hoverBox.material.transparent = true;
hoverBox.material.opacity = 0.45;
hoverBox.layers.set(EDITOR_LAYER);
hoverBox.visible = false;
scene.add(hoverBox);
const SURFACE_KINDS = new Set(["room", "table", "chair", "sofa", "bed", "shelf", "cabinet", "box", "cylinder", "wall", "bridge", "road", "rug", "tv", "fence"]);
const SEATS = new Set(["chair", "sofa", "bed"]);
let hoverItem = null, hoverTimer = 0, hoverBoxFor = null;
let drag = null;     // { it, mode, grab, plane, start, startY, moved }
let placing = null;  // { it }
let clipboard = null;
let lastSurface = null;
const tipEl = $("#tip");

const itemLabel = (it) => (it.list === "objects"
  ? it.entry.label || (it.entry.kind === "room" && world?.title && world.objects.filter((o) => o.kind === "room").length === 1 ? world.title : it.entry.kind.replace("_", " "))
  : it.entry.name);
function showTip(text, e) {
  if (!text || !e) { tipEl.hidden = true; return; }
  const st = stageEl.getBoundingClientRect();
  tipEl.textContent = text;
  tipEl.hidden = false;
  tipEl.style.left = Math.min(st.width - 180, e.clientX - st.left + 14) + "px";
  tipEl.style.top = Math.min(st.height - 30, e.clientY - st.top + 18) + "px";
}
function setHover(it, e, label) {
  if (it !== hoverItem) {
    hoverItem = it;
    clearTimeout(hoverTimer);
    // hover-to-select after a short dwell, so sweeping across the scene doesn't steal the selection
    if (it && ui.hoverSelect && !partMode && it !== selected && !isLocked(it)) hoverTimer = setTimeout(() => {
      if (hoverItem === it && !drag && !tc.dragging && !tc.axis && !placing && mode === "orbit" && !shotView && items.includes(it)) select(it, true, { hover: true });
    }, 350);
  }
  const box = partMode ? label?.obj : it && it !== selected && !RIG_LISTS.includes(it.list) ? it.obj : null;
  hoverBox.visible = Boolean(box);
  if (box && box !== hoverBoxFor) hoverBox.setFromObject(box); // recompute only when the hovered thing changes
  hoverBoxFor = box;
  showTip(label?.text ?? (it ? `${itemLabel(it)}${it === selected ? " · drag to move · Shift+drag up/down" : ui.hoverSelect ? "" : " · click to select"}` : ""), e);
}

function rayFrom(e) { return pickAt(e); }
function surfaceHit(ray, exclude) {
  const targets = [];
  const terrain = envRoot.getObjectByName("terrain");
  if (terrain?.visible) targets.push(terrain);
  for (const it of items) if (it !== exclude && it.list === "objects" && SURFACE_KINDS.has(it.entry.kind)) targets.push(it.obj);
  for (const hit of ray.intersectObjects(targets, true)) {
    if (!hit.face || !hit.object.visible) continue;
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    if (n.y > 0.5) return { point: hit.point.clone(), owner: ownerOf(hit.object) };
    // a wall in the way: stop at its foot on your side instead of dropping things behind it
    const owner = ownerOf(hit.object);
    if (Math.abs(n.y) < 0.3 && owner && ["room", "wall", "house", "hut", "tower", "skyscraper", "fence"].includes(owner.entry.kind)) {
      const back = new THREE.Vector3(n.x, 0, n.z).normalize().multiplyScalar(0.35);
      const p = hit.point.clone().add(back);
      return { point: p.setY(heightAt(p.x, p.z) + (owner.entry.kind === "room" ? 0.0045 : 0)), owner: owner.entry.kind === "room" ? owner : null };
    }
  }
  const p = new THREE.Vector3();
  if (ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p)) return { point: p.setY(heightAt(p.x, p.z)), owner: null };
  return null;
}
function placeAt(it, x, surfaceY, z, { grid = true } = {}) {
  const e = it.entry;
  if (grid && ui.snap) { x = Math.round(x * 4) / 4; z = Math.round(z * 4) / 4; }
  if (it.list === "crowds") {
    e.cx = round(x); e.cz = round(z);
    it.obj.position.set(e.cx - it.obj.userData.base.cx, 0, e.cz - it.obj.userData.base.cz);
    if (it === selected) updateSelBox();
    return;
  }
  e.x = round(x); e.z = round(z);
  if (RIG_LISTS.includes(it.list)) { /* keep the rig's height above ground */ }
  else { e.y = round(surfaceY - heightAt(x, z)); if (it.list === "characters" && !e.y) delete e.y; }
  it.obj.position.set(e.x, heightAt(e.x, e.z) + (e.y || 0), e.z);
  if (it === selected) updateSelBox();
}
// Characters dropped onto a seat sit in it; dropped elsewhere from a seat, they stand.
function settleCharacter(it, owner) {
  const e = it.entry;
  if (it.list !== "characters") return false;
  if (owner && owner.list === "objects" && SEATS.has(owner.entry.kind)) {
    Object.assign(e, { x: owner.entry.x, z: owner.entry.z, rot_y: owner.entry.rot_y, pose: "sit" });
    delete e.y;
    rebuildItem(it);
    return true;
  }
  if (e.pose === "sit") { e.pose = "stand"; rebuildItem(it); return true; }
  return false;
}

let hoverEvent = null;
stageEl.addEventListener("pointermove", (e) => {
  if (e.pointerType === "touch" || mode !== "orbit" || shotView || hand) return;
  if (!drag && !placing && !e.buttons) { // hover picking: once per animation frame, not on every mouse event
    if (!hoverEvent) requestAnimationFrame(() => { const ev = hoverEvent; hoverEvent = null; if (ev) hoverAt(ev); });
    hoverEvent = e;
    return;
  }
  hoverAt(e);
});
function hoverAt(e) {
  if (mode !== "orbit" || shotView || hand) return;
  if (placing) { followPlacing(e); return; }
  const ray = rayFrom(e);
  if (drag) { dragMove(e, ray); return; }
  if (e.buttons || navDrag || spaceHeld || e.altKey || e.metaKey || e.ctrlKey) { if (!navDrag && !e.buttons) setHover(null); return; }
  const hits = ray.intersectObjects(itemsRoot.children, true);
  if (partMode) {
    const part = firstPartHit(partMode, hits);
    setHover(null, e, part ? { obj: part, text: partMode.list === "characters" ? JOINT_NAMES[part.userData.joint] : partName(part) } : null);
    return;
  }
  const hit = pickItem(hits);
  if (hit && isLocked(hit) && hit !== selected) { setHover(hit, e, { obj: null, text: `🔒 ${itemLabel(hit)} · locked in place (click to select)` }); return; }
  setHover(hit, e);
}
stageEl.addEventListener("pointerleave", () => { setHover(null); });
function followPlacing(e) {
  const ray = rayFrom(e);
  const hit = surfaceHit(ray, placing.it);
  if (!hit) return;
  lastSurface = hit;
  const lift = RIG_LISTS.includes(placing.it.list) ? 0 : hit.point.y;
  placeAt(placing.it, hit.point.x, lift, hit.point.z);
  showTip(hit.owner && placing.it.list === "characters" && SEATS.has(hit.owner.entry.kind) ? "Drop to sit here" : `on ${hit.owner ? itemLabel(hit.owner) : "the ground"}`, e);
}

// ---------- direct drag: the grabbed point follows the cursor 1:1 ----------
// · nothing moves until the pointer travels a few pixels (a click never nudges anything)
// · the drag plane runs through the point you grabbed, so tall things don't jump
// · grazing views can't fling an item to the horizon
// · small things climb onto tables and shelves; furniture stays on the floor; walls click together (🧲)
const FLOOR_KINDS = new Set(["chair", "sofa", "bed", "table", "shelf", "cabinet", "floor_lamp", "door", "car", "house", "hut", "tower", "skyscraper", "wall", "fence", "room", "bridge", "road", "tree", "pine", "palm", "rock", "mountain", "lamp"]);
const magnet = createMagnet({ scene, layer: EDITOR_LAYER });
const mods = { ctrl: false, meta: false, alt: false, shift: false };
let lockedDragTold = false;
const magnetOn = () => ui.magnet !== false && !mods.ctrl && !mods.meta;
const magnetT = (it) => THREE.MathUtils.clamp(viewCam.position.distanceTo(it.obj.position) * 0.018, 0.06, 0.45);
function climbFor(it) {
  if (it.list === "characters") return 0.25;
  return FLOOR_KINDS.has(it.entry.kind) ? 0.25 : 1.3;
}
// The surface an item rests on at (x, z): the highest floor / table top it can step onto from where it is.
function supportAt(d, x, z) {
  const top = d.it.obj.position.y + d.climb;
  const r = new THREE.Raycaster(new THREE.Vector3(x, top + 0.01, z), new THREE.Vector3(0, -1, 0), 0, top + 50);
  r.layers.enableAll();
  for (const hit of r.intersectObjects(d.surfaces, true)) {
    if (!hit.face || !hit.object.visible) continue;
    if (hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y < 0.5) continue;
    if (hit.point.y > top + 0.005) continue;
    return { y: Math.max(hit.point.y, heightAt(x, z)), owner: ownerOf(hit.object) };
  }
  return { y: heightAt(x, z), owner: null };
}
// a seat under the cursor while dragging a character
function seatAt(d, x, z) {
  const base = d.it.obj.position.y;
  const r = new THREE.Raycaster(new THREE.Vector3(x, base + 1.3, z), new THREE.Vector3(0, -1, 0), 0, 1.5);
  r.layers.enableAll();
  const hit = r.intersectObjects(d.surfaces, true)[0];
  const owner = hit && ownerOf(hit.object);
  return owner && owner.list === "objects" && SEATS.has(owner.entry.kind) ? owner : null;
}

// capture phase: runs before OrbitControls / TransformControls see the press
stageEl.addEventListener("pointerdown", (e) => {
  if (e.target !== renderer.domElement || mode !== "orbit" || shotView) return;
  const nav = navFor(e);
  if (nav) { startNav(nav, e); return; } // Option / Cmd / Ctrl / Space: look around, never touch the scene
  if (e.button !== 0 || hand) return;
  if (placing) {
    e.stopPropagation();
    finishPlacing(e.shiftKey);
    return;
  }
  if (partMode || tc.axis || !selected || e.pointerType === "touch") return;
  const ray = rayFrom(e);
  const hit = ray.intersectObjects(itemsRoot.children, true).find((x) => ownerOf(x.object) === selected);
  if (!hit) return;
  if (isLocked(selected)) {
    if (!lockedDragTold) { lockedDragTold = true; notify({ title: "🔒 Locked in place", body: `${itemLabel(selected)} stays put, so dragging it turns the view instead. Unlock it (Ctrl+L) to move it.`, ms: 3500 }); }
    return;
  }
  const it = selected, pos = it.obj.position;
  const vertical = e.shiftKey;
  const rig = RIG_LISTS.includes(it.list);
  drag = { it, moved: false, armed: false, x0: e.clientX, y0: e.clientY, mode: vertical ? "vertical" : rig ? "plane" : "surface", startY: pos.y, startX: pos.x, startZ: pos.z };
  if (vertical) {
    const n = viewCam.getWorldDirection(new THREE.Vector3()).setY(0).normalize().negate();
    drag.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, hit.point);
    drag.start = new THREE.Vector3();
    if (!ray.ray.intersectPlane(drag.plane, drag.start)) { drag = null; return; }
  } else {
    drag.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.point.y);
    drag.planeY = hit.point.y;
    drag.grab = new THREE.Vector3(hit.point.x - pos.x, 0, hit.point.z - pos.z);
    drag.tMax = hit.distance * 4 + 4;
    drag.climb = climbFor(it);
    const terrain = envRoot.getObjectByName("terrain");
    drag.surfaces = items.filter((o) => o !== it && o.list === "objects" && SURFACE_KINDS.has(o.entry.kind)).map((o) => o.obj);
    if (terrain?.visible) drag.surfaces.push(terrain);
    if (it.list === "objects") magnet.begin(it, items);
  }
  orbit.enabled = false;
  tc.enabled = false;
  renderer.domElement.setPointerCapture?.(e.pointerId);
}, true);
function dragMove(e, ray) {
  const d = drag;
  if (!d.armed) {
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < (e.pointerType === "pen" ? 7 : 4)) return;
    d.armed = true;
    hoverBox.visible = false;
    notify({ title: "🧭 Look around without moving things", body: "Hold a key while you drag: nothing gets selected or moved.", keys: [["⌥ Option/Alt", "orbit"], ["⌘/Ctrl", "zoom"], ["Space", "pan"], ["Shift+scroll", "pan sideways"]], tip: "nav-mods", ms: 7000 });
  }
  const it = d.it, p = new THREE.Vector3();
  if (d.mode === "vertical") {
    if (!ray.ray.intersectPlane(d.plane, p)) return;
    const ny = Math.max(heightAt(it.obj.position.x, it.obj.position.z), d.startY + (p.y - d.start.y));
    it.entry.y = round(ny - heightAt(it.entry.x, it.entry.z));
    it.obj.position.y = ny;
    showTip(`height ${it.entry.y.toFixed(2)} m`, e);
  } else {
    let t = ray.ray.distanceToPlane(d.plane);
    if (t === null || t > d.tMax) t = d.tMax; // looking along the floor: cap the reach instead of flinging it away
    ray.ray.at(t, p);
    let x = p.x - d.grab.x, z = p.z - d.grab.z;
    if (ui.snap) { x = Math.round(x * 4) / 4; z = Math.round(z * 4) / 4; }
    let snapped = null;
    if (magnet.active && magnetOn()) {
      const m = magnet.apply(x, z, magnetT(it), { y: it.obj.position.y });
      x = m.x; z = m.z;
      snapped = m.hits[0]?.it || null;
    } else magnet.hide();
    if (d.mode === "plane") {
      it.entry.x = round(x); it.entry.z = round(z);
      it.obj.position.x = it.entry.x; it.obj.position.z = it.entry.z;
      showTip("", e);
    } else {
      const sup = supportAt(d, x, z);
      d.owner = it.list === "characters" ? seatAt(d, x, z) || sup.owner : sup.owner;
      placeAt(it, x, sup.y, z, { grid: false });
      showTip(snapped ? `🧲 snapped to ${itemLabel(snapped)} · hold Ctrl/⌘ to place freely`
        : it.list === "characters" && d.owner && SEATS.has(d.owner.entry.kind) ? "Drop to sit here"
        : `on ${d.owner ? itemLabel(d.owner) : "the ground"}${ui.magnet !== false && it.list === "objects" ? " · 🧲 on" : ""}`, e);
    }
  }
  d.moved = true;
  updateSelBox();
}
addEventListener("pointerup", () => {
  if (!drag) return;
  const d = drag;
  drag = null;
  magnet.end();
  orbit.enabled = mode === "orbit";
  tc.enabled = true;
  showTip("");
  if (!d.moved) return;
  if (d.mode === "surface") settleCharacter(d.it, d.owner);
  if (d.it.list === "crowds") rebuildItem(d.it);
  if (RIG_LISTS.includes(d.it.list) || d.it.list === "characters") refreshRigs();
  updateSelBox();
  commit();
});

// ---------- navigation: look around without ever selecting or moving anything ----------
// Option/Alt + drag orbits · Cmd/Ctrl + drag zooms · Space + drag pans (like Figma / Photoshop)
// Shift + scroll or a sideways swipe pans · Cmd/Ctrl + scroll (or pinch) zooms fast toward the cursor
let spaceHeld = false, spaceUsed = false, navDrag = null, overStage = false;
const savedRight = orbit.mouseButtons.RIGHT;
function navFor(e) {
  if (e.pointerType === "touch") return null;
  if (e.button === 0 && spaceHeld) return "pan";
  if (e.button === 0 && e.altKey) return "orbit";
  if (e.button === 0 && (e.metaKey || e.ctrlKey)) return "zoom";
  if (e.button === 2 && e.altKey) return "zoom";
  return null;
}
function startNav(kind, e) {
  navDrag = kind;
  if (spaceHeld) spaceUsed = true;
  const M = { pan: THREE.MOUSE.PAN, zoom: THREE.MOUSE.DOLLY, orbit: THREE.MOUSE.ROTATE }[kind];
  if (e.button === 2) orbit.mouseButtons.RIGHT = M; else orbit.mouseButtons.LEFT = M;
  orbit.enabled = true;
  tc.enabled = false;
  clearTimeout(hoverTimer);
  hoverBox.visible = false; showTip("");
  renderer.domElement.style.cursor = kind === "zoom" ? "zoom-in" : "grabbing";
}
addEventListener("pointerup", () => {
  if (!navDrag) return;
  navDrag = null;
  orbit.mouseButtons.LEFT = placing ? null : savedLeft;
  orbit.mouseButtons.RIGHT = savedRight;
  tc.enabled = true;
  navCursor();
});
function navCursor() {
  const k = spaceHeld ? "pan" : mods.alt ? "orbit" : mods.meta || mods.ctrl ? "zoom" : null;
  renderer.domElement.style.cursor = navDrag ? renderer.domElement.style.cursor : k === "zoom" ? "zoom-in" : k ? "grab" : hand ? "grab" : "";
  const hud = $("#navHud");
  if (!hud) return;
  const show = Boolean(k) && overStage && mode === "orbit" && !shotView && !typing();
  hud.hidden = !show;
  if (show) hud.querySelectorAll("[data-nav]").forEach((s) => s.classList.toggle("on", s.dataset.nav === k));
}
stageEl.addEventListener("pointerenter", () => { overStage = true; navCursor(); });
stageEl.addEventListener("pointerleave", () => { overStage = false; navCursor(); });
function syncMods(e) {
  mods.ctrl = e.ctrlKey; mods.meta = e.metaKey; mods.alt = e.altKey; mods.shift = e.shiftKey;
  navCursor();
}
addEventListener("keydown", (e) => { if (["Control", "Meta", "Alt", "Shift"].includes(e.key)) syncMods(e); }, true);
addEventListener("keyup", (e) => {
  if (["Control", "Meta", "Alt", "Shift"].includes(e.key)) syncMods(e);
}, true);
addEventListener("blur", () => { Object.keys(mods).forEach((k) => (mods[k] = false)); spaceHeld = false; navCursor(); });
// pan the view sideways / up-down by screen pixels
function panBy(dx, dy) {
  const dist = viewCam.position.distanceTo(orbit.target);
  const perPx = (2 * dist * Math.tan(D2R(viewCam.fov / 2))) / Math.max(1, renderer.domElement.clientHeight);
  const r = new THREE.Vector3().setFromMatrixColumn(viewCam.matrix, 0), u = new THREE.Vector3().setFromMatrixColumn(viewCam.matrix, 1);
  const off = r.multiplyScalar(dx * perPx).add(u.multiplyScalar(-dy * perPx));
  viewCam.position.add(off);
  orbit.target.add(off);
  orbit.update();
}
// zoom by a factor toward the point under the cursor (or the view center)
function zoomAt(f, e = null) {
  const dist = viewCam.position.distanceTo(orbit.target);
  const nd = THREE.MathUtils.clamp(dist * f, orbit.minDistance, Math.min(orbit.maxDistance, 20000));
  f = nd / dist;
  if (Math.abs(f - 1) < 1e-4) return;
  let anchor = orbit.target.clone();
  if (e) {
    const n = viewCam.getWorldDirection(new THREE.Vector3());
    const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(n, orbit.target), p = new THREE.Vector3();
    if (pickAt(e).ray.intersectPlane(pl, p)) anchor = p;
  }
  viewCam.position.sub(anchor).multiplyScalar(f).add(anchor);
  orbit.target.sub(anchor).multiplyScalar(f).add(anchor);
  orbit.update();
}
stageEl.addEventListener("wheel", (e) => {
  if (placing || mode !== "orbit" || shotView || e.target !== renderer.domElement) return;
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const dx = e.deltaX * k, dy = e.deltaY * k;
  const zoomKey = e.ctrlKey || e.metaKey;
  if (!zoomKey && (e.shiftKey || Math.abs(dx) > Math.abs(dy) * 1.5)) {
    e.preventDefault(); e.stopPropagation();
    panBy(e.shiftKey ? dx || dy : dx, 0);
    return;
  }
  if (zoomKey) {
    e.preventDefault(); e.stopPropagation();
    zoomAt(THREE.MathUtils.clamp(Math.exp(dy * 0.006), 0.5, 2), e);
  }
}, { capture: true, passive: false });

// while placing, the wheel turns the item instead of zooming
stageEl.addEventListener("wheel", (e) => {
  if (!placing) return;
  e.preventDefault();
  e.stopPropagation();
  turnItem(placing.it, e.deltaY > 0 ? 15 : -15);
}, { capture: true, passive: false });

const savedLeft = orbit.mouseButtons.LEFT;
function startPlacing(list, entry) {
  if (hand) setHand(false);
  if (!canHover || shotView) { const it = addItem(list, entry); return it; }
  if (placing) cancelPlacing();
  if (mode !== "orbit") setMode("orbit");
  exitPartMode(false);
  const it = addItem(list, entry, { selectIt: false, doCommit: false });
  placing = { it };
  lastSurface = null;
  renderSelBar();
  orbit.mouseButtons.LEFT = null; // left click drops the item
  $("#placeBanner").hidden = false;
  notify({ title: "📍 Placing", body: "Move the cursor to a floor or table and click to drop it.", keys: [["scroll / [ ]", "turn"], ["Shift+click", "drop another"], ["Esc", "cancel"]], tip: "placing", ms: 5000 });
  $("#placeName").textContent = itemLabel(it);
  if (window.innerWidth < 761 || !ui.pins.lib) { ui.tab = null; renderLib(); }
  return it;
}
function finishPlacing(again) {
  const it = placing.it;
  placing = null;
  document.querySelector('#toasts .toast[data-id="placing"]')?.remove();
  orbit.mouseButtons.LEFT = savedLeft;
  $("#placeBanner").hidden = true;
  showTip("");
  settleCharacter(it, lastSurface?.owner);
  if (RIG_LISTS.includes(it.list)) refreshRigs();
  if (it.list === "crowds") rebuildItem(it);
  select(it, false);
  commit();
  if (again) {
    const e = structuredClone(it.entry);
    if (e.name) e.name = uniqueName(e.name.replace(/_\d+$/, ""), it.list);
    if (e.pose === "sit") e.pose = "stand";
    startPlacing(it.list, e);
  }
}
function cancelPlacing() {
  if (!placing) return;
  const it = placing.it;
  placing = null;
  orbit.mouseButtons.LEFT = savedLeft;
  $("#placeBanner").hidden = true;
  showTip("");
  removeItem(it, { force: true });
}
$("#placeCancel").onclick = cancelPlacing;

// ---------- quick edits (keyboard) ----------
let commitTimer = 0;
const commitSoon = () => { clearTimeout(commitTimer); commitTimer = setTimeout(() => { commitTimer = 0; commit(); }, 300); };
function turnItem(it, deg) {
  const e = it.entry;
  if (it.list === "crowds") return;
  if (RIG_LISTS.includes(it.list)) {
    // cameras / spot lights: pan the aim point around the rig
    if (e.look_at || e.tx === undefined) return;
    const P = new THREE.Vector3(e.x, 0, e.z), T = new THREE.Vector3(e.tx, 0, e.tz).sub(P).applyAxisAngle(new THREE.Vector3(0, 1, 0), D2R(-deg)).add(P);
    e.tx = round(T.x); e.tz = round(T.z);
    refreshRigs();
  } else {
    e.rot_y = round((((e.rot_y || 0) + deg) % 360 + 360) % 360, 1);
    it.obj.rotation.y = D2R(e.rot_y);
    updateSelBox();
  }
  if (it !== placing?.it) { commitSoon(); renderInspectorSoon(); }
}
function nudge(it, dx, dy, dz) {
  const e = it.entry;
  if (isLocked(it)) return lockedNote(it);
  if (it.list === "crowds") { e.cx = round(e.cx + dx, 3); e.cz = round(e.cz + dz, 3); rebuildItem(it); commitSoon(); return; }
  e.x = round(e.x + dx, 3); e.z = round(e.z + dz, 3);
  if (dy) { e.y = round(Math.max(0, (e.y || 0) + dy), 3); if (it.list === "characters" && !e.y) delete e.y; }
  if (RIG_LISTS.includes(it.list)) refreshRigs();
  else { it.obj.position.set(e.x, heightAt(e.x, e.z) + (e.y || 0), e.z); updateSelBox(); if (it.list === "characters") refreshRigs(); }
  commitSoon();
  renderInspectorSoon();
}
function dropToFloor(it) {
  if (isLocked(it)) return lockedNote(it);
  if (it.list === "crowds") return;
  const e = it.entry, p = it.obj.position;
  const ray = new THREE.Raycaster(new THREE.Vector3(p.x, p.y - 0.01, p.z), new THREE.Vector3(0, -1, 0));
  ray.layers.enableAll();
  const hit = surfaceHit(ray, it);
  const y = hit ? hit.point.y : heightAt(p.x, p.z);
  e.y = round(Math.max(0, y - heightAt(e.x, e.z)));
  if (it.list === "characters" && !e.y) delete e.y;
  if (RIG_LISTS.includes(it.list)) refreshRigs(); else { it.obj.position.y = heightAt(e.x, e.z) + (e.y || 0); updateSelBox(); }
  commit();
  renderInspectorSoon();
}
let inspTimer = 0;
const renderInspectorSoon = () => { clearTimeout(inspTimer); inspTimer = setTimeout(renderInspector, 120); };
function cameraFromView(it) {
  if (it?.list === "cameras" && isLocked(it)) return lockedNote(it);
  const T = orbit.target;
  const vals = { x: round(viewCam.position.x), z: round(viewCam.position.z), y: round(viewCam.position.y - heightAt(viewCam.position.x, viewCam.position.z)), look_at: null, tx: round(T.x), tz: round(T.z), ty: round(T.y - heightAt(T.x, T.z)) };
  if (it?.list === "cameras") { Object.assign(it.entry, vals); refreshRigs(); commit(); say("agent", `${it.entry.name} now matches your view.`); }
  else addCameraPreset("current");
}
function copyItem(it) { if (it) { clipboard = { list: it.list, entry: structuredClone(it.entry) }; say("agent", `Copied ${itemLabel(it)}.`); } }
function pasteItem() {
  if (!clipboard) return;
  const e = structuredClone(clipboard.entry);
  delete e.locked; // a pasted copy is a new, free item
  if (e.name) e.name = uniqueName(e.name.replace(/_\d+$/, ""), clipboard.list);
  if (!RIG_LISTS.includes(clipboard.list) && canHover) { startPlacing(clipboard.list, e); return; }
  e.x += 1;
  addItem(clipboard.list, e);
}
function frameAll() {
  const box = new THREE.Box3();
  for (const it of items) if (it.list === "objects" || it.list === "characters") box.expandByObject(it.obj);
  if (box.isEmpty()) return setView("hero");
  const c = box.getCenter(new THREE.Vector3()), r = Math.max(3, box.getSize(new THREE.Vector3()).length() * 0.7);
  const dir = viewCam.position.clone().sub(orbit.target).normalize();
  orbit.target.copy(c);
  viewCam.position.copy(c).addScaledVector(dir, r * 1.3);
}
function newLightEntry(type) {
  const t = orbit.target;
  return { name: uniqueName(type === "spot" ? "Spot" : "Light", "lights"), type, x: round(t.x), y: 2.5, z: round(t.z), color: type === "spot" ? "#fff1dc" : "#ffd9a8", intensity: type === "spot" ? 4 : 1.5, distance: type === "spot" ? 15 : 10, look_at: null, tx: round(t.x), ty: 0, tz: round(t.z), angle: 30, penumbra: 0.5, cast_shadow: type === "spot" };
}
function addLight(type) { startPlacing("lights", newLightEntry(type)); }
function addThreePoint() {
  const subj = selected?.list === "characters" ? selected : items.find((i) => i.list === "characters");
  const ctx = camCtx();
  const head = subj ? ctx.heads.get(subj.entry.name) : orbit.target.clone().add(new THREE.Vector3(0, 1.5, 0));
  for (const e of threePoint(head, viewCam.position, heightAt, subj?.entry.name || "")) { e.name = uniqueName(e.name, "lights").replace(/_1$/, ""); if (world.lights.some((l) => l.name === e.name)) e.name = uniqueName(e.name, "lights"); world.lights.push(e); }
  rebuildItems();
  commit();
  say("agent", `Added key, fill and rim lights${subj ? " on " + subj.entry.name : ""}. Select any of them to adjust.`);
}

// ---------- part editing ----------
function enterPartMode(it) {
  if (!it || RIG_LISTS.includes(it.list)) return;
  if (selected !== it) select(it, false);
  partMode = it;
  selPart = null;
  tc.detach();
  $("#partBanner").hidden = false;
  notify({ title: it.list === "characters" ? "🦴 Pose joints" : "🧩 Edit parts", body: it.list === "characters" ? "Click a body part, then rotate it with the gizmo or the sliders." : "Click any piece. Move, rotate, scale, recolor, duplicate or delete it, or add new pieces.", keys: [["G Y U", "gizmo"], ["Del", "delete part"], ["Ctrl+D", "duplicate"], ["Esc", "done"]], tip: "parts-" + it.list });
  $("#partName").textContent = it.list === "characters" ? it.entry.name : it.entry.label || it.entry.kind;
  updateSelBox();
  refreshChrome();
}
function exitPartMode(refresh = true) {
  if (!partMode) return;
  const it = partMode;
  partMode = null;
  selPart = null;
  $("#partBanner").hidden = true;
  if (selected === it && !shotView) { tc.attach(it.obj); setTMode("translate"); }
  updateSelBox();
  if (refresh) refreshChrome();
}
function selectPart(part) {
  selPart = part;
  if (part) { tc.attach(part); setTMode(partMode.list === "characters" ? "rotate" : tc.mode === "scale" || tc.mode === "rotate" ? tc.mode : "translate"); }
  else tc.detach();
  updateSelBox();
  refreshChrome();
}
// After a rebuild, find the same part again in the new object.
function refindPart(it, key) {
  if (!key) return null;
  let found = null;
  it.obj.traverse((o) => {
    if (found) return;
    if (key.joint && o.userData.joint === key.joint) found = o;
    else if (o.isMesh && key.extra != null && o.userData.extraIndex === key.extra) found = o;
    else if (o.isMesh && key.index != null && o.userData.extraIndex == null && o.userData.partIndex === key.index) found = o;
  });
  return found;
}
const partKey = (p) => (!p ? null : p.userData.joint ? { joint: p.userData.joint } : p.userData.extraIndex != null ? { extra: p.userData.extraIndex } : { index: p.userData.partIndex });
function rebuildKeepingPart(key) {
  const it = partMode;
  rebuildItem(it);
  tc.detach();
  selPart = refindPart(it, key);
  if (selPart) tc.attach(selPart);
  updateSelBox();
  commit();
}
function addPart(shape) {
  const it = partMode;
  if (!it || it.list !== "objects") return;
  const e = it.entry;
  e.extra_parts ||= [];
  // place it on top of the object, sized to ~0.5 m whatever the object's scale
  const box = new THREE.Box3().setFromObject(it.obj);
  const top = it.obj.worldToLocal(new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y + 0.3, (box.min.z + box.max.z) / 2));
  const sc = it.obj.scale;
  e.extra_parts.push({ shape, p: [top.x, top.y, top.z].map((v) => round(v, 3)), r: [0, 0, 0], s: [0.5 / sc.x, 0.5 / sc.y, 0.5 / sc.z].map((v) => round(v, 3)), color: "#b8b4ac" });
  rebuildKeepingPart({ extra: e.extra_parts.length - 1 });
  setTMode("translate");
  refreshChrome();
}
function makeScatterEditable(gi) {
  const group = envRoot.userData.scatterObjs[gi];
  const s = world.scatter[gi];
  if (!group || !s) return;
  const entries = group.map((o) => ({
    kind: s.kind, x: round(o.position.x), y: 0, z: round(o.position.z),
    sx: round(o.scale.x, 3), sy: round(o.scale.y, 3), sz: round(o.scale.z, 3),
    rot_y: round(((R2D(o.rotation.y) % 360) + 360) % 360, 1), color: s.color, label: null,
  }));
  world.scatter.splice(gi, 1);
  world.objects.push(...entries);
  scatterSel = null;
  rebuildEnv();
  rebuildItems();
  commit();
  return entries.length;
}
function makeAllScatterEditable() {
  let n = 0;
  while (world.scatter.length) n += makeScatterEditable(0) || 0;
  say("agent", `${n} scattered items are now individual objects you can select and edit.`);
}

// ---------- viewport movement ----------
const keys = new Set();
const typing = () => ["TEXTAREA", "INPUT", "SELECT"].includes(document.activeElement?.tagName);
// Every shortcut is an action (rebindable in ⌨ Shortcuts); "when" keeps keys relevant to what you're doing.
const ctxNow = () => ({ hand, sel: Boolean(selected), part: Boolean(partMode), selPart: Boolean(selPart), placing: Boolean(placing), shot: Boolean(shotView), video: ui.mode === "video", board: ui.mode === "board", flying: mode === "fly" && fly.isLocked });
// A: drop every tool and go back to the plain cursor and the 3D view.
// ✋ Hand tool (Tab): every drag orbits the view, Shift / right-drag pans, scroll zooms; nothing gets selected or moved.
let hand = false;
function setHand(on) {
  on = Boolean(on);
  if (on === hand) return;
  hand = on;
  if (on) {
    if (placing) cancelPlacing();
    if (shotView) exitShotView();
    if (mode === "fly") setMode("orbit");
    tc.detach();
    hoverBox.visible = false; showTip("");
    clearTimeout(hoverTimer); hoverItem = null;
  } else syncGizmo();
  renderer.domElement.style.cursor = on ? "grab" : "";
  $("#handBtn").classList.toggle("on", on);
  $("#handBtn2")?.classList.toggle("on", on);
  $("#handBanner").hidden = !on;
  orbit.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
}
renderer.domElement.addEventListener("pointerdown", () => { if (hand) renderer.domElement.style.cursor = "grabbing"; });
addEventListener("pointerup", () => { if (hand) renderer.domElement.style.cursor = "grab"; });
function normalCursor() {
  setHand(false);
  closePicker();
  if ($("#modal").classList.contains("show")) closeModal();
  if (document.getElementById("lockMenu")) closeLockMenu();
  if (placing) cancelPlacing();
  video?.cancelPick();
  if (shotView) exitShotView();
  if (partMode) exitPartMode();
  if (mode === "fly") setMode("orbit");
  select(null);
  tc.setMode("translate");
  renderer.domElement.style.cursor = "";
  document.activeElement?.blur?.();
  if (ui.mode === "board" && board.state.showBoard && board.plan?.frames.length) { board.state.showBoard = false; board.leave(); board.refreshPanel(); }
  refreshChrome();
  notify({ title: "Normal cursor", body: "Tools off, back to the 3D view.", ms: 1200, tip: null });
}
const editable = (c) => c.sel && !c.part && !c.shot;
function escapeChain() {
  if (closePicker()) return;
  if (document.getElementById("qcPanel")) return document.getElementById("qcPanel").remove();
  if (hand) return setHand(false);
  if ($("#modal").classList.contains("show")) return closeModal();
  if (document.getElementById("lockMenu")) return closeLockMenu();
  if (placing) return cancelPlacing();
  if (video?.cancelPick()) return;
  if (shotView) return exitShotView();
  if (partMode && selPart) return selectPart(null);
  if (partMode) return exitPartMode();
  select(null);
}
function nudgeView(e, dir) {
  const step = e.shiftKey ? 1 : e.altKey ? 0.01 : ui.snap ? 0.25 : 0.1;
  const f = viewCam.getWorldDirection(new THREE.Vector3()).setY(0).normalize(), r = new THREE.Vector3(-f.z, 0, f.x);
  const v = { f, b: f.clone().negate(), r, l: r.clone().negate() }[dir];
  if (ui.snap) { if (Math.abs(v.x) > Math.abs(v.z)) v.set(Math.sign(v.x), 0, 0); else v.set(0, 0, Math.sign(v.z)); }
  nudge(selected, v.x * step, 0, v.z * step);
}
const ACTIONS = [
  { id: "palette", label: "Command palette", group: "General", key: "Ctrl+KeyK", run: () => openCommandPalette() },
  { id: "shortcuts", label: "Show shortcuts", group: "General", key: "Shift+Slash", run: () => openShortcuts() },
  { id: "escape", label: "Back out / deselect", group: "General", key: "Escape", run: escapeChain },
  { id: "normal", label: "Normal cursor: drop every tool, back to the 3D view", group: "General", key: "KeyA", when: (c) => !c.flying, run: normalCursor },
  { id: "hand", label: "Hand tool: drag to change the view angle (Tab again to leave)", group: "View", key: "Tab", run: () => setHand(!hand) },
  { id: "history", label: "Version history", group: "General", key: "Alt+KeyH", run: () => openHistory() },
  { id: "newTab", label: "New project in a new tab", group: "Tabs", key: "Alt+KeyT", run: () => tabs.newBlank() },
  { id: "openTab", label: "Open a project in a tab (＋ menu)", group: "Tabs", key: "Alt+KeyO", run: () => tabs.plusMenu() },
  { id: "closeTab", label: "Close this tab", group: "Tabs", key: "Alt+KeyW", run: () => { if (ui.project) tabs.close(ui.project); } },
  { id: "nextTab", label: "Next tab", group: "Tabs", key: "Alt+Period", run: () => tabs.cycle(1) },
  { id: "prevTab", label: "Previous tab", group: "Tabs", key: "Alt+Comma", run: () => tabs.cycle(-1) },
  { id: "home", label: "Main menu", group: "General", key: "Alt+KeyM", run: () => home.show() },
  { id: "modeBoard", label: "Quick Board mode", group: "General", key: "Alt+Digit1", run: () => setAppMode("board") },
  { id: "modePrevis", label: "Pre-visualizer mode", group: "General", key: "Alt+Digit2", run: () => setAppMode("previs") },
  { id: "modeVideo", label: "Video mode", group: "General", key: "Alt+Digit3", run: () => setAppMode("video") },
  { id: "hover", label: "Hover-to-select on / off", group: "General", key: "KeyH", run: () => { ui.hoverSelect = !ui.hoverSelect; saveUI(); notify({ title: ui.hoverSelect ? "Hover to select: on" : "Hover to select: off", body: ui.hoverSelect ? "Point at something for a moment to select it." : "Click to select.", ms: 2500 }); renderInspector(); } },
  { id: "snap", label: "Grid snap on / off", group: "Transform", key: "KeyN", run: () => { ui.snap = !ui.snap; saveUI(); tc.setTranslationSnap(ui.snap ? 0.25 : null); tc.setRotationSnap(ui.snap ? THREE.MathUtils.degToRad(15) : null); notify({ title: ui.snap ? "Grid snap: on" : "Grid snap: off", body: ui.snap ? "Moves snap to 25 cm, turns to 15°." : "", ms: 2500 }); refreshChrome(); } },
  { id: "magnet", label: "Magnetic snap on / off (walls and furniture click together)", group: "Transform", key: "Shift+KeyN", run: () => toggleMagnet() },
  { id: "info", label: "Info labels: names of people, props and the location", group: "View", key: "KeyI", run: () => setInfo(!ui.info) },
  { id: "qc", label: "Scene check (QC agent)", group: "General", key: "Alt+KeyC", run: () => openQC() },
  { id: "chat", label: "Open the chat", group: "General", key: "Slash", run: () => openChat() },
  { id: "panels", label: "Hide / show all side panels", group: "View", key: "Backslash", run: () => togglePanels() },
  { id: "zoomIn", label: "Zoom in", group: "View", key: "Equal", free: true, when: (c) => !c.shot, run: () => zoomAt(0.7) },
  { id: "zoomOut", label: "Zoom out", group: "View", key: "Minus", when: (c) => !c.shot, run: () => zoomAt(1.45) },
  { id: "undo", label: "Undo", group: "Edit", key: "Ctrl+KeyZ", run: undo },
  { id: "redo", label: "Redo", group: "Edit", key: "Ctrl+Shift+KeyZ", run: redo },
  { id: "redo2", label: "Redo (alternate)", group: "Edit", key: "Ctrl+KeyY", run: redo },
  { id: "duplicate", label: "Duplicate", group: "Edit", key: "Ctrl+KeyD", when: (c) => c.sel, run: () => {
    if (partMode && selPart && partMode.list === "objects") { duplicatePart(partMode.entry, selPart); rebuildKeepingPart({ extra: partMode.entry.extra_parts.length - 1 }); refreshChrome(); }
    else if (!partMode) duplicate(selected);
  } },
  { id: "delete", label: "Delete", group: "Edit", key: "Delete", when: (c) => c.sel, run: () => {
    if (partMode && selPart && partMode.list === "objects") { deletePart(partMode.entry, selPart); rebuildKeepingPart(null); refreshChrome(); }
    else if (!partMode) removeItem(selected);
  } },
  { id: "delete2", label: "Delete (alternate)", group: "Edit", key: "Backspace", when: (c) => c.sel, run: (e) => ACTIONS.find((a) => a.id === "delete").run(e) },
  { id: "copy", label: "Copy", group: "Edit", key: "Ctrl+KeyC", when: (c) => c.sel, run: () => copyItem(selected) },
  { id: "paste", label: "Paste", group: "Edit", key: "Ctrl+KeyV", run: () => pasteItem() },
  { id: "lock", label: "Lock / unlock selection", group: "Edit", key: "Ctrl+KeyL", when: (c) => c.sel, run: () => toggleItemLock(selected) },
  { id: "lockAll", label: "Lock / unlock everything", group: "Edit", key: "Ctrl+Shift+KeyL", run: () => toggleLockAll() },
  { id: "parts", label: "Edit parts / pose joints", group: "Edit", key: "Enter", when: (c) => c.sel && !c.part && !c.shot, run: () => enterPartMode(selected) },
  { id: "move", label: "Move gizmo", group: "Transform", key: "KeyG", when: (c) => c.sel, run: () => setTMode("translate") },
  { id: "rotate", label: "Rotate gizmo", group: "Transform", key: "KeyY", when: (c) => c.sel, run: () => setTMode("rotate") },
  { id: "scale", label: "Scale gizmo", group: "Transform", key: "KeyU", when: (c) => c.sel, run: () => setTMode("scale") },
  { id: "nudgeF", label: "Nudge away (Shift 1 m, Alt 1 cm)", group: "Transform", key: "ArrowUp", free: true, when: editable, run: (e) => nudgeView(e, "f") },
  { id: "nudgeB", label: "Nudge toward you", group: "Transform", key: "ArrowDown", free: true, when: editable, run: (e) => nudgeView(e, "b") },
  { id: "nudgeL", label: "Nudge left", group: "Transform", key: "ArrowLeft", free: true, when: editable, run: (e) => nudgeView(e, "l") },
  { id: "nudgeR", label: "Nudge right", group: "Transform", key: "ArrowRight", free: true, when: editable, run: (e) => nudgeView(e, "r") },
  { id: "raise", label: "Raise", group: "Transform", key: "PageUp", free: true, when: editable, run: (e) => nudge(selected, 0, e.shiftKey ? 1 : e.altKey ? 0.01 : 0.1, 0) },
  { id: "lower", label: "Lower", group: "Transform", key: "PageDown", free: true, when: editable, run: (e) => nudge(selected, 0, -(e.shiftKey ? 1 : e.altKey ? 0.01 : 0.1), 0) },
  { id: "turnL", label: "Turn left 15° (Shift 45°)", group: "Transform", key: "BracketLeft", free: true, when: (c) => c.placing || editable(c), run: (e) => turnItem(placing?.it || selected, -(e.shiftKey ? 45 : 15)) },
  { id: "turnR", label: "Turn right 15° (Shift 45°)", group: "Transform", key: "BracketRight", free: true, when: (c) => c.placing || editable(c), run: (e) => turnItem(placing?.it || selected, e.shiftKey ? 45 : 15) },
  { id: "drop", label: "Drop onto the surface below", group: "Transform", key: "End", when: editable, run: () => dropToFloor(selected) },
  { id: "frame", label: "Frame selection (or everything)", group: "View", key: "KeyZ", run: () => (selected ? focusOn(selected) : frameAll()) },
  { id: "fly", label: "Fly / orbit", group: "View", key: "KeyF", when: (c) => !c.shot, run: () => setMode(mode === "orbit" ? "fly" : "orbit") },
  { id: "view1", label: "Reset view", group: "View", key: "Digit1", when: (c) => !c.shot, run: () => setView("hero") },
  { id: "view2", label: "Iso view", group: "View", key: "Digit2", when: (c) => !c.shot, run: () => setView("iso") },
  { id: "view3", label: "Top view", group: "View", key: "Digit3", when: (c) => !c.shot, run: () => setView("top") },
  { id: "view4", label: "Walk view", group: "View", key: "Digit4", when: (c) => !c.shot, run: () => setView("ground") },
  { id: "camFromView", label: "Camera from my view", group: "Cameras", key: "KeyV", when: (c) => !c.shot, run: () => cameraFromView(selected) },
  { id: "lookThrough", label: "Look through camera", group: "Cameras", key: "Digit0", run: () => { const cam = selected?.list === "cameras" ? selected : previewItem; if (cam) shotView ? exitShotView() : enterShotView(cam); } },
  { id: "pointLight", label: "Add point light", group: "Add", key: "KeyL", run: () => addLight("point") },
  { id: "spotLight", label: "Add spot light", group: "Add", key: "Shift+KeyL", run: () => addLight("spot") },
  { id: "addChar", label: "Add character", group: "Add", key: "KeyP", when: (c) => !c.board, run: () => addCharacter("man") },
  { id: "play", label: "Play / pause timeline", group: "Video", key: "Space", when: (c) => c.video, run: () => video.togglePlay() },
  { id: "vkey", label: "Add camera key at playhead", group: "Video", key: "KeyK", when: (c) => c.video, run: () => video.keyAtPlayhead() },
  { id: "stepBack", label: "Step back ¼ s", group: "Video", key: "Comma", when: (c) => c.video, run: () => video.step(-0.25) },
  { id: "stepFwd", label: "Step forward ¼ s", group: "Video", key: "Period", when: (c) => c.video, run: () => video.step(0.25) },
  { id: "toStart", label: "Go to start", group: "Video", key: "Home", when: (c) => c.video, run: () => video.seek(0) },
];
let rebinding = false;
const onControl = (el) => Boolean(el?.closest?.('button, a[href], [role="button"], summary, [tabindex]:not([tabindex="-1"])'));
addEventListener("keydown", (e) => {
  if (rebinding || typing() || document.getElementById("palette")) return;
  // on a focused button, Tab moves focus and Space / Enter press it (keyboard and screen-reader users)
  if (["Tab", "Space", "Enter"].includes(e.code) && onControl(document.activeElement) && document.activeElement.matches(":focus-visible") && !e.ctrlKey && !e.metaKey && !e.altKey) return;
  const modalOpen = $("#modal").classList.contains("show");
  if (modalOpen && e.code !== "Escape") return;
  // hold Space = pan tool; a quick tap still runs whatever Space does (play in Video) on release
  if (e.code === "Space" && !home?.open && mode !== "fly" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    if (!spaceHeld) { spaceHeld = true; spaceUsed = false; navCursor(); }
    return;
  }
  const a = matchKey(ACTIONS, e, ctxNow());
  if (home?.open && !modalOpen) { // the main menu covers the editor: only mode keys, palette and Esc work
    if (a && /^mode/.test(a.id)) { e.preventDefault(); home.hide(); a.run(e); }
    else if (a && ["palette", "shortcuts", "history", "openTab"].includes(a.id)) { e.preventDefault(); a.run(e); }
    else if (a && ["newTab", "nextTab", "prevTab"].includes(a.id)) { e.preventDefault(); home.hide(); a.run(e); }
    else if (e.code === "Escape" && world?.title) { e.preventDefault(); home.hide(); }
    return;
  }
  if (a) { e.preventDefault(); a.run(e); return; }
  keys.add(e.code);
  if (e.code === "Space") e.preventDefault();
});
addEventListener("keyup", (e) => {
  keys.delete(e.code);
  if (e.code === "Space" && spaceHeld) {
    spaceHeld = false;
    navCursor();
    e.preventDefault();
    if (!spaceUsed && !typing() && !rebinding) { const a = matchKey(ACTIONS, e, ctxNow()); if (a) a.run(e); }
  }
});
addEventListener("blur", () => keys.clear());

const fwd = new THREE.Vector3(), right = new THREE.Vector3(), move = new THREE.Vector3();
function updateMovement(dt) {
  if (playing) return;
  const size = world?.environment.size || 200;
  const base = shotView || world?.environment.ground === "studio" ? 2 : Math.max(3, size * 0.12);
  const speed = (keys.has("ShiftLeft") || keys.has("ShiftRight") ? 3 : 1) * base * dt;
  activeCam.getWorldDirection(fwd);
  if (mode === "orbit") { fwd.y = 0; fwd.normalize(); }
  right.crossVectors(fwd, activeCam.up).normalize();
  move.set(0, 0, 0);
  const arrows = !selected || partMode || shotView;
  const flying = mode === "fly" && fly.isLocked; // WASD fly only while the mouse is captured; otherwise A = normal cursor
  if ((flying && keys.has("KeyW")) || (arrows && keys.has("ArrowUp"))) move.add(fwd);
  if ((flying && keys.has("KeyS")) || (arrows && keys.has("ArrowDown"))) move.sub(fwd);
  if ((flying && keys.has("KeyD")) || (arrows && keys.has("ArrowRight"))) move.add(right);
  if ((flying && keys.has("KeyA")) || (arrows && keys.has("ArrowLeft"))) move.sub(right);
  if ((flying && keys.has("Space")) || keys.has("KeyE")) move.y += 1;
  if ((flying && keys.has("KeyC")) || keys.has("KeyQ")) move.y -= 1;
  if (move.lengthSq() === 0) return;
  move.normalize().multiplyScalar(speed);
  activeCam.position.add(move);
  if (mode === "orbit") orbit.target.add(move);
  const gh = heightAt(activeCam.position.x, activeCam.position.z);
  if (activeCam.position.y < gh + 0.2) activeCam.position.y = gh + 0.2;
  if (shotView) writeShotBack(false);
}

function setMode(m) {
  if (m === "fly" && hand) setHand(false);
  mode = m;
  $("#modeBtn").replaceChildren(m === "orbit" ? "🛰 " : "🕊 ", h("span", { className: "lbl" }, m === "orbit" ? "Orbit" : "Fly"));
  $("#modeBtn").classList.toggle("on", m === "fly");
  $("#crosshair").style.display = m === "fly" ? "block" : "none";
  orbit.enabled = m === "orbit";
  if (m === "fly") { exitPartMode(false); select(null); }
  else {
    fly.unlock();
    viewCam.getWorldDirection(fwd);
    orbit.target.copy(viewCam.position).addScaledVector(fwd, Math.max(3, viewCam.position.y * 1.5));
  }
}
renderer.domElement.addEventListener("click", () => {
  if (mode !== "fly") return;
  try { const p = document.body.requestPointerLock?.(); p?.catch?.(() => say("agent", "Mouse-look is blocked here. Use WASD + Space/C to fly, or switch back to Orbit (F).")); } catch {}
});
$("#modeBtn").onclick = () => !shotView && setMode(mode === "orbit" ? "fly" : "orbit");
$("#handBtn").onclick = () => setHand(!hand);
$("#handOff").onclick = () => setHand(false);
navGizmo = createNavGizmo({ host: stageEl, camera: viewCam, controls: orbit, enabled: () => mode === "orbit" && !shotView && !playing,
  onView: (name) => notify({ title: "🧭 " + name, body: "Double-click the gizmo for the ¾ view; drag it to orbit.", ms: 1400, tip: null }) });


function setView(v) {
  if (!world || shotView) return;
  const s = world.environment.size, c = world.camera;
  const interior = world.environment.ground === "studio";
  const span = interior ? Math.min(s, 14) : s;
  if (mode === "fly" && v !== "ground") setMode("orbit");
  if (v === "hero") { viewCam.position.set(c.x, c.y, c.z); orbit.target.set(c.tx, c.ty, c.tz); }
  if (v === "iso") { viewCam.position.set(span * 0.55, span * 0.45, span * 0.55); orbit.target.set(0, 0, 0); }
  if (v === "top") { viewCam.position.set(0, span * 1.05, 0.01); orbit.target.set(0, 0, 0); }
  if (v === "ground") {
    const x = span * (interior ? 0.2 : 0.42), z = span * (interior ? 0.3 : 0.42);
    viewCam.position.set(x, heightAt(x, z) + 1.7, z);
    orbit.target.set(0, heightAt(0, 0) + 1.7, 0);
    viewCam.lookAt(orbit.target);
    setMode("fly");
    return;
  }
  viewCam.lookAt(orbit.target);
}
document.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => setView(b.dataset.view)));

// ---------- shot camera view ----------
const savedView = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
function enterShotView(it) {
  if (!it) return;
  exitPartMode(false);
  if (mode === "fly") setMode("orbit");
  if (!shotView) { savedView.pos.copy(viewCam.position); savedView.target.copy(orbit.target); }
  shotView = it;
  previewItem = it;
  playing = null;
  poseCamera(shotCam, it.entry, camCtx());
  shotCam.layers.set(0);
  activeCam = shotCam;
  orbit.object = shotCam;
  orbit.target.copy(lookTarget(it.entry, camCtx()));
  orbit.maxPolarAngle = Math.PI * 0.95;
  orbit.maxDistance = Infinity;
  tc.detach();
  selBox.visible = false;
  $("#camBanner").hidden = false;
  $("#camName").textContent = it.entry.name;
  refreshChrome();
}
function exitShotView() {
  if (!shotView) return;
  shotView = null;
  playing = null;
  activeCam = viewCam;
  orbit.object = viewCam;
  orbit.target.copy(savedView.target);
  viewCam.position.copy(savedView.pos);
  orbit.maxPolarAngle = Math.PI * 0.495;
  orbit.maxDistance = (world?.environment.size || 200) * 2.5;
  $("#camBanner").hidden = true;
  labelRenderer.setSize(...stageSize());
  Object.assign($("#labels").style, { left: "0px", top: "0px" });
  if (selected) select(selected, false);
  refreshChrome();
}
function writeShotBack(commitNow) {
  if (!shotView) return;
  if (isLocked(shotView)) { // a locked camera keeps its framing: snap the view back
    poseCamera(shotCam, shotView.entry, camCtx());
    orbit.target.copy(lookTarget(shotView.entry, camCtx()));
    if (commitNow && !lockedDragTold) { lockedDragTold = true; lockedNote(shotView); }
    return;
  }
  const e = shotView.entry, p = shotCam.position;
  e.x = round(p.x); e.z = round(p.z); e.y = round(p.y - heightAt(p.x, p.z));
  if (!e.look_at) { const t = orbit.target; e.tx = round(t.x); e.tz = round(t.z); e.ty = round(t.y - heightAt(t.x, t.z)); }
  if (commitNow) { refreshRigs(); commit(); }
}
orbit.addEventListener("change", () => { if (shotView && !playing) writeShotBack(false); });
orbit.addEventListener("end", () => { if (shotView && !playing) writeShotBack(true); });
let wheelTimer = 0;
renderer.domElement.addEventListener("wheel", () => { if (shotView) { clearTimeout(wheelTimer); wheelTimer = setTimeout(() => writeShotBack(true), 200); } }, { passive: true });
$("#exitCam").onclick = exitShotView;
$("#enterCam").onclick = () => (shotView ? exitShotView() : enterShotView(previewItem));
$("#playMove").onclick = () => playMove(previewItem);
function playMove(it) {
  if (!it) return;
  enterShotView(it);
  playing = { item: it, t0: performance.now() };
}

// letterboxed rect for the shot camera inside the free viewport area
function shotRect(aspect) {
  const [W, H] = stageSize();
  const st = stageEl.getBoundingClientRect();
  const top = Math.min(H * 0.3, $("#camBanner").getBoundingClientRect().bottom - st.top + 8);
  let bottom = $("#chat").getBoundingClientRect().top - st.top - 8;
  if (bottom - top < H * 0.45) bottom = H - 8; // small screens: let the chat overlap the frame
  const left = 8, right = W - 8;
  let w = Math.max(60, right - left), hgt = Math.max(40, bottom - top);
  if (w / hgt > aspect) w = hgt * aspect; else hgt = w / aspect;
  return { x: Math.round(left + (right - left - w) / 2), y: Math.round(top + (bottom - top - hgt) / 2), w: Math.round(w), h: Math.round(hgt) };
}

// ---------- camera preview (inspector) ----------
const previewCanvas = $("#preview");
const previewRenderer = new THREE.WebGLRenderer({ canvas: previewCanvas, antialias: true });
previewRenderer.shadowMap.enabled = true;
previewRenderer.toneMapping = THREE.ACESFilmicToneMapping;
const previewCam = new THREE.PerspectiveCamera();
const playT = () => (playing ? Math.min(1, (performance.now() - playing.t0) / (Math.max(1, playing.item.entry.move_seconds || 4) * 1000)) : 0);
function previewVisible() {
  if (ui.mode === "board" || previewCanvas.style.display === "none") return false;
  const r = previewCanvas.getBoundingClientRect();
  return r.width > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
}
function renderPreview() {
  if (!previewItem || !world || shotView === previewItem || !previewVisible()) return;
  const aspect = ASPECTS[previewItem.entry.aspect] || 16 / 9;
  const w = 532, hh = Math.round(Math.min(420, w / aspect));
  if (previewCanvas.height !== hh || previewCanvas.width !== w) previewRenderer.setSize(w, hh, false);
  if (shotView === previewItem) previewCam.copy(shotCam);
  else poseCamera(previewCam, previewItem.entry, camCtx());
  previewCam.aspect = w / hh;
  previewCam.updateProjectionMatrix();
  previewCam.layers.set(0);
  previewRenderer.toneMappingExposure = renderer.toneMappingExposure;
  previewRenderer.render(scene, previewCam);
}
$("#previewCam").onchange = (e) => { previewItem = items.find((i) => i.entry === world.cameras[+e.target.value]) || null; if (shotView) enterShotView(previewItem); refreshChrome(); };

// ---------- library (left) ----------
const PROP_GROUPS = {
  Interior: [["table", "🍽"], ["chair", "🪑"], ["sofa", "🛋"], ["bed", "🛏"], ["shelf", "📚"], ["cabinet", "🗄"], ["door", "🚪"], ["window", "🪟"], ["candle", "🕯"], ["plate", "🍽"], ["bottle", "🍾"], ["rug", "🟫"], ["plant", "🪴"], ["floor_lamp", "💡"], ["tv", "📺"], ["room", "🏠"]],
  Outdoor: [["tree", "🌳"], ["pine", "🌲"], ["palm", "🌴"], ["bush", "🌿"], ["rock", "🪨"], ["house", "🏡"], ["hut", "🛖"], ["tower", "🗼"], ["skyscraper", "🏢"], ["lamp", "🏮"], ["car", "🚗"], ["water", "💧"], ["crystal", "💎"], ["mountain", "⛰"], ["cloud", "☁"]],
  Shapes: [["box", "⬛"], ["sphere", "⚪"], ["cylinder", "🛢"], ["cone", "🔺"], ["torus", "⭕"], ["wall", "🧱"], ["fence", "🚧"], ["road", "🛣"], ["bridge", "🌉"]],
};
const SIZED_DEFAULTS = { room: [6, 3, 5], box: [1, 1, 1], sphere: [1, 1, 1], cylinder: [1, 2, 1], cone: [1, 1.5, 1], torus: [1, 1, 1], wall: [4, 2.5, 0.2], fence: [3, 1, 1], road: [6, 1, 20], bridge: [3, 1, 10] };
const CHAR_ICONS = { man: "🧍‍♂️", woman: "🧍‍♀️", youth: "🧑", child: "🧒" };

function renderLib() {
  renderLibInner();
  const h3 = $("#lib").querySelector("h3");
  if (h3 && ui.tab && ui.tab !== "board" && !h3.querySelector("#libPin"))
    h3.insertBefore(h("button", { id: "libPin", className: "pinBtn" + (ui.pins?.lib ? " on" : ""), title: "Pin the library (otherwise it tucks away while you work in the canvas)", onclick: (e) => { e.stopPropagation(); setPin("lib", !ui.pins.lib); } }, "📌"), h3.lastChild);
}
function renderLibInner() {
  document.querySelectorAll("#rail [data-tab]").forEach((b) => { b.classList.toggle("on", b.dataset.tab === ui.tab); b.hidden = !b.dataset.modes.split(" ").includes(ui.mode); });
  const lib = $("#lib");
  if (ui.tab && ui.tab !== "board" && !document.querySelector(`#rail [data-tab="${ui.tab}"]:not([hidden])`)) ui.tab = null;
  lib.hidden = !ui.tab;
  $("#app").classList.toggle("lib-open", Boolean(ui.tab));
  if (ui.tab === "board") { if (world) board.renderPanel(lib); return; }
  if (!ui.tab || !world) return;
  lib.replaceChildren();
  const close = h("button", { style: "padding:2px 8px", onclick: () => { ui.tab = null; saveUI(); renderLib(); } }, "‹");
  const row = (it, text, color, extra) => h("div", { className: "row" + (selected === it ? " sel" : "") + (isLocked(it) ? " locked" : ""), onclick: () => select(it), ondblclick: () => focusOn(it) },
    color ? h("span", { className: "dot", style: `background:${color}` }) : null, h("span", {}, text), extra ? h("small", {}, extra) : null,
    h("button", { className: "lockBtn" + (isLocked(it) ? " on" : ""), title: isLocked(it) ? "Unlock (Ctrl+L)" : "Lock (Ctrl+L)", onclick: (e) => { e.stopPropagation(); toggleItemLock(it); } }, isLocked(it) ? "🔒" : "🔓"));

  if (ui.tab === "objects") {
    lib.append(h("h3", {}, "Objects", close));
    for (const [list, title] of [["characters", "Characters"], ["crowds", "Crowds"], ["cameras", "Cameras"], ["lights", "Lights"], ["objects", "Set & props"]]) {
      const its = items.filter((i) => i.list === list);
      if (!its.length) continue;
      lib.append(h("div", { className: "sub" }, `${title} (${its.length})`));
      lib.append(h("div", { className: "list" }, its.map((it) =>
        list === "characters" ? row(it, it.entry.name, it.entry.color || PALETTE[0], it.entry.pose)
        : list === "cameras" ? row(it, it.entry.name, "#7cc4ff", `${it.entry.focal_mm}mm`)
        : list === "lights" ? row(it, it.entry.name, it.entry.color, it.entry.type)
        : list === "crowds" ? row(it, it.entry.name, "#9aa1b4", `${it.entry.count} · ${it.entry.type}`)
        : row(it, it.entry.label || it.entry.kind, null, it.entry.label ? it.entry.kind : ""))));
    }
    if (world.scatter.length) {
      lib.append(h("div", { className: "sub" }, `Scattered: ${world.scatter.map((s) => `${s.count} ${s.kind}`).join(", ")}`));
      lib.append(h("div", { className: "note" }, "Scattered items are placed as groups. Make them individual objects to move or edit each one."));
      lib.append(h("div", { className: "btns" }, h("button", { onclick: makeAllScatterEditable }, "Make scattered items editable")));
    }
    if (!items.length) lib.append(h("div", { style: "color:var(--dim)" }, "Nothing yet. Describe a world below, or add characters and props from the other tabs."));
  }

  if (ui.tab === "characters") {
    lib.append(h("h3", {}, "Characters", close));
    lib.append(h("div", { className: "grid" }, Object.keys(CHARACTER_TYPES).map((type) =>
      dnd(h("button", { className: "card", title: "Click, or drag onto the scene", onclick: () => addCharacter(type) }, h("span", { className: "ico" }, CHAR_ICONS[type]), type[0].toUpperCase() + type.slice(1)), () => characterSpec(type)))));
    lib.append(h("div", { className: "sub" }, "Crowds"));
    lib.append(h("div", { className: "grid" }, Object.entries(CROWD_INFO).map(([type, info]) =>
      dnd(h("button", { className: "card", title: info.hint, onclick: () => addCrowd(type) }, h("span", { className: "ico" }, info.icon), info.label), () => crowdSpec(type)))));
    const its = items.filter((i) => i.list === "characters" || i.list === "crowds");
    if (its.length) lib.append(h("div", { className: "sub" }, "In scene"), h("div", { className: "list" }, its.map((it) => it.list === "crowds" ? row(it, it.entry.name, "#9aa1b4", `${it.entry.count} · ${it.entry.type}`) : row(it, it.entry.name, it.entry.color, it.entry.pose))));
    lib.append(h("div", { className: "sub" }, "Tip"), h("div", { className: "note" }, "Drag a card onto the scene, or click it and click where it goes. Drop a person on a chair and they sit. Pose by chat: “make them sit facing each other”."));
  }

  if (ui.tab === "props") {
    lib.append(h("h3", {}, "Props", close));
    for (const [group, list] of Object.entries(PROP_GROUPS)) {
      lib.append(h("div", { className: "sub" }, group));
      lib.append(h("div", { className: "grid", style: "grid-template-columns:1fr 1fr 1fr" }, list.map(([kind, ico]) =>
        dnd(h("button", { className: "card", style: "min-height:62px", title: "Click, or drag onto the scene", onclick: () => addProp(kind) }, h("span", { className: "ico", style: "font-size:18px" }, ico), kind.replace("_", " ")), () => propSpec(kind)))));
    }
  }

  if (ui.tab === "cameras") {
    const chars = items.filter((i) => i.list === "characters");
    lib.append(h("h3", {}, "Cameras", close));
    const subject = selected?.list === "characters" ? selected.entry.name : chars[0]?.entry.name;
    const other = chars.find((c) => c.entry.name !== subject)?.entry.name;
    if (chars.length) {
      const sel = h("select", { onchange: (e) => { const c = items.find((i) => i.list === "characters" && i.entry.name === e.target.value); select(c); } },
        chars.map((c) => h("option", { value: c.entry.name, selected: c.entry.name === subject }, c.entry.name)));
      lib.append(h("div", { className: "field" }, h("label", {}, "Subject"), sel));
    }
    const sb = shotSpec;
    const specChip = (cat) => h("button", { className: "fchip", title: libEntry(cat, sb[cat])?.desc || "", onclick: (ev) => openPicker(h, ev.currentTarget, { cat, current: sb[cat], onPick: (v) => { sb[cat] = v; renderLib(); } }) }, `${CATS[cat].icon} ${libEntry(cat, sb[cat])?.name || sb[cat]}`);
    lib.append(h("div", { className: "sub" }, "Shot builder"),
      makeSearch(h, {
        cats: ["coverage", "size", "angle", "view", "comp", "move"], placeholder: "🔎 Find a shot: close-up, low angle, OTS, dutch…",
        onPick: (r) => { if (r.cat === "coverage") addCoverageCameras(r.id, subject); else { sb[r.cat] = r.id; renderLib(); } },
        context: () => ({ world }), hint: () => "Pick a size, angle, view, composition or move, then add the shot. Shot lists add several cameras at once.",
      }).el,
      h("div", { className: "fchips specChips" }, ["size", "angle", "view", "comp", "move"].map(specChip)),
      h("button", { className: "primary", style: "width:100%;margin:6px 0 2px", onclick: () => addSpecCamera(subject) }, `🎥 Add ${libEntry("size", sb.size)?.name.toLowerCase()}${subject ? " on " + subject : ""}`),
      h("div", { className: "sub" }, "Quick presets"));
    lib.append(h("div", { className: "grid" }, PRESETS.map(([kind, label]) => {
      const twoNeeded = kind.startsWith("ots");
      const text = !twoNeeded ? label : chars.length >= 2 ? `OTS on ${kind === "ots_a" ? subject : other}` : label;
      return h("button", { className: "card", disabled: twoNeeded && chars.length < 2, title: twoNeeded && chars.length < 2 ? "Needs two characters" : "", onclick: () => addCameraPreset(kind, subject) },
        h("span", { className: "ico" }, kind === "current" ? "📹" : "🎥"), text);
    })));
    const cams = items.filter((i) => i.list === "cameras");
    if (cams.length) {
      lib.append(h("div", { className: "sub" }, "Shots"));
      lib.append(h("div", { className: "list" }, cams.map((it, i) => row(it, `${i + 1}. ${it.entry.name}`, "#7cc4ff", h("span", { style: "cursor:pointer", title: "Look through", onclick: (e) => { e.stopPropagation(); enterShotView(it); } }, "👁")))));
      lib.append(h("div", { className: "btns" }, h("button", { onclick: () => openRender("sheet") }, "🖼 Shot sheet"), h("button", { onclick: () => openRender("image") }, "▶ Render")));
    }
    lib.append(h("div", { className: "sub" }, "180° rule"), h("div", { style: "color:var(--dim)" }, "Two-character presets stay on the same side of the action line as your existing cameras, so screen direction never flips."));
  }

  if (ui.tab === "lights") {
    lib.append(h("h3", {}, "Lights", close));
    lib.append(h("div", { className: "grid" },
      dnd(h("button", { className: "card", onclick: () => addLight("point") }, h("span", { className: "ico" }, "💡"), "Point light", h("small", { className: "note" }, "L")), () => ({ list: "lights", entry: newLightEntry("point") })),
      dnd(h("button", { className: "card", onclick: () => addLight("spot") }, h("span", { className: "ico" }, "🔦"), "Spot light", h("small", { className: "note" }, "Shift+L")), () => ({ list: "lights", entry: newLightEntry("spot") })),
      h("button", { className: "card", onclick: addThreePoint }, h("span", { className: "ico" }, "🎬"), "Three-point lighting"),
      h("button", { className: "card", onclick: () => { select(null); document.body.classList.add("insp-open"); } }, h("span", { className: "ico" }, "☀"), "Sun & ambient")));
    lib.append(h("div", { className: "sub" }, "Lighting setups"),
      makeSearch(h, { cats: ["light"], placeholder: "🔎 Rembrandt, golden hour, noir, neon…", onPick: (r) => applyLightSetup(r.id), context: () => ({ world }), hint: () => "Portrait patterns are aimed from where you look (or the shot you're in) at the selected character." }).el,
      h("div", { className: "grid lightGrid" }, LIB.light.map((L) => h("button", { className: "card", title: L.desc, onclick: () => applyLightSetup(L.id) },
        h("span", { className: "ico" }, L.scope === "subject" ? "👤" : "🌗"), L.name))));
    const its = items.filter((i) => i.list === "lights");
    if (its.length) lib.append(h("div", { className: "sub" }, "In scene"), h("div", { className: "list" }, its.map((it) => row(it, it.entry.name, it.entry.color, `${it.entry.type} · ${it.entry.intensity}`))));
    lib.append(h("div", { className: "sub" }, "Tip"), h("div", { className: "note" }, "Three-point lighting aims a key, fill and rim light at the selected character from where your view is. Candles and lamps light themselves."));
  }

  if (ui.tab === "moves") {
    lib.append(h("h3", {}, "Camera moves", close));
    const target = selected?.list === "cameras" ? selected : previewItem;
    if (!target) { lib.append(h("div", { style: "color:var(--dim)" }, "Add a camera first (Cameras tab).")); return; }
    lib.append(h("div", { style: "color:var(--dim);margin-bottom:8px" }, "Applies to: ", h("b", { style: "color:var(--text)" }, target.entry.name)));
    lib.append(h("div", { className: "grid" }, MOVES.map((m) =>
      h("button", { className: "card" + (target.entry.move === m ? " on" : ""), style: "height:48px", title: libEntry("move", m)?.desc || "", onclick: () => { target.entry.move = m; commit(); if (m !== "static") playMove(target); } }, libEntry("move", m)?.name || m.replace(/_/g, " ")))));
    lib.append(sliderField("Duration", 1, 15, 0.5, () => target.entry.move_seconds, (v, done) => { target.entry.move_seconds = v; if (done) commit(); }, (v) => v + "s"));
    lib.append(h("div", { className: "btns" }, h("button", { onclick: () => playMove(target) }, "▶ Play"), h("button", { onclick: () => openRender("video", target) }, "⏺ Record video")));
  }
}
document.querySelectorAll("#rail [data-tab]").forEach((b) => (b.onclick = () => {
  ui.tab = ui.tab === b.dataset.tab ? null : b.dataset.tab; saveUI(); renderLib();
  const t = TAB_TIPS[ui.tab];
  if (t) notify({ title: t[0], body: t[1], tip: "tab-" + ui.tab, ms: 5000 });
}));

function focusOn(it) {
  if (shotView || !it.obj) return;
  const bb = new THREE.Box3().setFromObject(it.obj);
  const c = bb.getCenter(new THREE.Vector3()), r = Math.max(1.5, bb.getSize(new THREE.Vector3()).length());
  const dir = viewCam.position.clone().sub(orbit.target).normalize();
  orbit.target.copy(c);
  viewCam.position.copy(c).addScaledVector(dir, r * 1.4);
}

const CROWD_DEFAULTS = { seated: 24, walking: 16, standing: 18, conversation: 14, rally: 40, queue: 10, mixed: 24 };
function characterSpec(type) {
  const { x, z } = spawnPoint();
  const n = world.characters.length;
  return { list: "characters", entry: { name: uniqueName(type[0].toUpperCase() + type.slice(1), "characters"), type, x, z, rot_y: facingViewer(x, z), pose: "stand", color: PALETTE[n % PALETTE.length], show_label: true } };
}
function propSpec(kind) {
  const { x, z } = spawnPoint();
  const s = SIZED_DEFAULTS[kind] || [1, 1, 1];
  return { list: "objects", entry: { kind, x, y: 0, z, sx: s[0], sy: s[1], sz: s[2], rot_y: facingViewer(x, z), color: null, label: null } };
}
function crowdSpec(type) {
  const { x, z } = spawnPoint();
  const faces = ["seated", "rally", "queue"].includes(type);
  return { list: "crowds", entry: { name: uniqueName(CROWD_INFO[type].label.split(" ")[0], "crowds"), type, count: CROWD_DEFAULTS[type], cx: x, cz: z, radius: type === "rally" ? 5 : type === "queue" ? 3 : 4, face_x: faces ? round(viewCam.position.x) : null, face_z: faces ? round(viewCam.position.z) : null, seed: Math.floor(Math.random() * 1e6), palette: "muted", with_seats: true } };
}
function addCrowd(type) { const { list, entry } = crowdSpec(type); return startPlacing(list, entry); }
// HTML5 drag from a library card onto the stage: the item follows the cursor and drops on release.
let dndSpec = null;
function dnd(el, make) {
  el.draggable = true;
  el.addEventListener("dragstart", (e) => { dndSpec = make; e.dataTransfer.setData("text/plain", "world-builder"); e.dataTransfer.effectAllowed = "copy"; });
  el.addEventListener("dragend", () => { if (placing && dndSpec) cancelPlacing(); dndSpec = null; });
  return el;
}
stageEl.addEventListener("dragover", (e) => {
  if (!dndSpec) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
  if (!placing) { const { list, entry } = dndSpec(); startPlacing(list, entry); }
  followPlacing(e);
});
stageEl.addEventListener("drop", (e) => {
  if (!dndSpec || !placing) return;
  e.preventDefault();
  followPlacing(e);
  dndSpec = null;
  finishPlacing(false);
});
stageEl.addEventListener("dragleave", (e) => { if (placing && dndSpec && !stageEl.contains(e.relatedTarget)) cancelPlacing(); });

function addCharacter(type) {
  const { x, z } = spawnPoint();
  const n = world.characters.length;
  return startPlacing("characters", { name: uniqueName(type[0].toUpperCase() + type.slice(1), "characters"), type, x: round(x + (n % 3) * 0.8 - 0.8), z, rot_y: facingViewer(x, z), pose: "stand", color: PALETTE[n % PALETTE.length], show_label: true });
}
function addProp(kind) {
  const { x, z } = spawnPoint();
  const s = SIZED_DEFAULTS[kind] || [1, 1, 1];
  return startPlacing("objects", { kind, x, y: 0, z, sx: s[0], sy: s[1], sz: s[2], rot_y: facingViewer(x, z), color: null, label: null });
}
// A camera entry for a shot preset (not added yet).
function presetFor(kind, subject) {
  const ctx = camCtx();
  const chars = items.filter((i) => i.list === "characters").map((it) => ({
    name: it.entry.name, head: ctx.heads.get(it.entry.name), pos: it.obj.position.clone(),
    fwd: new THREE.Vector3(Math.sin(D2R(it.entry.rot_y)), 0, Math.cos(D2R(it.entry.rot_y))),
  }));
  const entry = presetEntry(kind, { ...ctx, chars, view: viewCam, viewTarget: orbit.target.clone(), cameras: world.cameras }, subject);
  if (!entry) return null;
  for (const k of ["x", "y", "z", "tx", "ty", "tz"]) entry[k] = round(entry[k]);
  return entry;
}
// Shot builder (Cameras tab): a spec solved into a real camera by framing.js.
const shotSpec = { size: "ms", angle: "eye", view: "three_q", comp: "auto", move: "static" };
function specCamera(spec, subject) {
  const fc = frameContext(app);
  const A = subject || fc.chars[0]?.name || null;
  const B = fc.chars.find((c) => c.name !== A)?.name || null;
  const name = uniqueName(`${libLabel("size", spec.size)} · ${libEntry("view", spec.view)?.name || ""}${A ? " · " + A : ""}`, "cameras");
  const { entry, notes } = solveFrame({ ...spec, subject: A, other: B, aspect: "16:9", name }, fc);
  return { entry, notes };
}
function addSpecCamera(subject) {
  const { entry, notes } = specCamera(shotSpec, subject);
  const it = addItem("cameras", entry);
  if (it) { previewItem = it; refreshChrome(); }
  if (notes.length) notify({ title: "🎥 Shot added", body: notes.join(" "), ms: 4000 });
}
function addCoverageCameras(id, subject) {
  const fc = frameContext(app);
  const A = subject || fc.chars[0]?.name || null;
  const B = fc.chars.find((c) => c.name !== A)?.name || null;
  const c = COVERAGE.find((x) => x.id === id);
  if (c.need > [A, B].filter(Boolean).length) { notify({ title: `${c.icon} ${c.name} needs ${c.need} characters`, body: "Add people first (People tab).", kind: "err" }); return; }
  let first = null;
  for (const f of framesFromCoverage(id, { chars: [A, B].filter(Boolean) })) {
    const fc2 = frameContext(app);
    const name = uniqueName(`${libLabel("size", f.size)} · ${f.beat}`.slice(0, 40), "cameras");
    const { entry } = solveFrame({ ...f, aspect: "16:9", name }, fc2);
    world.cameras.push(entry);
    rebuildItems();
    first ||= items.find((i) => i.entry === world.cameras.at(-1));
  }
  commit();
  if (first) { previewItem = first; refreshChrome(); }
  renderLib();
  notify({ title: `${c.icon} ${c.name}`, body: `Added ${c.frames.length} cameras on one side of the action line. Render a shot sheet to see them together.`, ms: 4000 });
}
// Lights tab: apply a lighting setup from the library (portrait patterns aim from the current view).
function applyLightSetup(id) {
  const L = libEntry("light", id);
  if (!L) return;
  if (world.locks.lights) { notify({ title: "🔒 Lights are locked", body: "Unlock Lights in the 🔒 menu to apply a lighting setup.", ms: 3500 }); return; }
  const keepLocked = world.lights.filter((l) => l.locked).map((l) => structuredClone(l));
  const envBefore = structuredClone(world.environment);
  const fc = frameContext(app);
  const subj = selected?.list === "characters" ? fc.chars.find((c) => c.name === selected.entry.name) : fc.chars[0] || null;
  const ctx = camCtx();
  const camP = shotView ? camPosition(shotView.entry, ctx) : viewCam.position.clone();
  const camT = shotView ? lookTarget(shotView.entry, ctx) : orbit.target.clone();
  const notes = applyLighting(world, id, { subject: subj, camP, camT, fc }, { env: !world.locks.env });
  if (world.locks.env) world.environment = envBefore;
  for (const l of keepLocked) { // locked lights stay exactly as they were
    const i = world.lights.findIndex((x) => x.name === l.name);
    if (i >= 0) world.lights[i] = l; else world.lights.push(l);
  }
  setWorld(world, { keepCamera: true, resetHistory: false });
  commit();
  notify({ title: `💡 ${L.name}`, body: L.desc + (notes[0] ? " " + notes[0] : ""), ms: 3500 });
}
function addCameraPreset(kind, subject) {
  const entry = presetFor(kind, subject);
  if (!entry) return null;
  entry.name = uniqueName(entry.name, "cameras");
  return addItem("cameras", entry);
}

// ---------- inspector (right) ----------
function field(label, control) { return h("div", { className: "field" }, h("label", {}, label), control); }
function numInput(get, set, step = 0.1) {
  return h("input", { type: "number", step, value: round(get(), 3), onchange: (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) set(v); } });
}
function xyzField(label, getters, setters, step, axes = getters.length === 2 ? ["X", "Z"] : ["X", "Y", "Z"]) {
  return field(label, h("div", { className: "xyz", style: getters.length === 2 ? "grid-template-columns:1fr 1fr" : "" },
    getters.map((g, i) => h("label", { title: axes[i] }, h("i", {}, axes[i]), numInput(g, setters[i], step)))));
}
function selectField(label, options, get, set) {
  return field(label, h("select", { onchange: (e) => set(e.target.value) }, options.map(([v, t]) => h("option", { value: v, selected: String(get()) === String(v) }, t))));
}
function sliderField(label, min, max, step, get, set, fmt = (v) => v) {
  const out = h("span", { style: "min-width:44px;text-align:right;color:var(--dim)" }, fmt(get()));
  const input = h("input", { type: "range", min, max, step, value: get(), oninput: (e) => { set(+e.target.value, false); out.textContent = fmt(+e.target.value); }, onchange: (e) => set(+e.target.value, true) });
  return field(label, h("div", { className: "inline" }, input, out));
}
function toggleField(label, get, set) {
  return h("label", { className: "toggle" }, label, h("input", { type: "checkbox", checked: get(), onchange: (e) => set(e.target.checked) }));
}
function colorField(label, get, set, swatches = PALETTE) {
  const pick = h("input", { type: "color", value: get() || "#cccccc", onchange: (e) => set(e.target.value) });
  return h("div", {}, field(label, h("div", { className: "inline" }, pick, h("button", { style: "padding:3px 8px", onclick: () => set(null) }, "Default"))),
    h("div", { className: "swatches" }, swatches.map((c) => h("i", { style: `background:${c}`, title: c, onclick: () => set(c) }))));
}

const LIGHT_SWATCHES = ["#ff9329", "#ffc58f", "#ffe2c0", "#fff6e0", "#ffffff", "#c9e2ff", "#9db4ff", "#ff4d6d", "#4dd2ff", "#a78bfa"];
// Compass dial: top = north (−Z), right = +X. The small dot marks where your viewport camera is.
function dialField(label, get, set, { at = null, sun = false } = {}) {
  const S = 84, c = h("canvas", { width: S * 2, height: S * 2, style: `width:${S}px;height:${S}px;touch-action:none;cursor:grab;flex:none` });
  const out = h("span", { className: "note", style: "min-width:44px" });
  const toTheta = (rot) => (sun ? rot + 180 : 180 - rot); // screen angle, clockwise from top
  const fromTheta = (t) => Math.round((((sun ? t - 180 : 180 - t) % 360) + 360) % 360);
  const draw = (rot) => {
    const g = c.getContext("2d"), r = S / 2 - 5;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.clearRect(0, 0, S, S);
    g.translate(S / 2, S / 2);
    g.fillStyle = "rgba(255,255,255,.05)"; g.strokeStyle = "rgba(255,255,255,.18)"; g.lineWidth = 1;
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill(); g.stroke();
    for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; g.beginPath(); g.moveTo(Math.sin(a) * (r - (i % 6 ? 3 : 6)), -Math.cos(a) * (r - (i % 6 ? 3 : 6))); g.lineTo(Math.sin(a) * r, -Math.cos(a) * r); g.stroke(); }
    g.fillStyle = "rgba(230,233,238,.7)"; g.font = "600 9px system-ui"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("N", 0, -r + 12);
    if (at) { // viewport camera direction
      const v = viewCam.position.clone().sub(at), t = D2R(180 - R2D(Math.atan2(v.x, v.z)));
      g.fillStyle = "#7cc4ff"; g.beginPath(); g.arc(Math.sin(t) * (r - 2), -Math.cos(t) * (r - 2), 4, 0, Math.PI * 2); g.fill();
    }
    const t = D2R(toTheta(rot));
    g.strokeStyle = sun ? "#ffd27a" : "#ffb86b"; g.lineWidth = 3; g.lineCap = "round";
    g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.sin(t) * (r - 10), -Math.cos(t) * (r - 10)); g.stroke();
    g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(Math.sin(t) * (r - 10), -Math.cos(t) * (r - 10), 4.5, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(0, 0, 3, 0, Math.PI * 2); g.fill();
    out.textContent = Math.round(rot) + "°";
  };
  let dragging = false;
  const fromEvent = (e) => { const b = c.getBoundingClientRect(); return fromTheta(R2D(Math.atan2(e.clientX - b.left - b.width / 2, -(e.clientY - b.top - b.height / 2)))); };
  c.addEventListener("pointerdown", (e) => { dragging = true; c.setPointerCapture(e.pointerId); const v = fromEvent(e); draw(v); set(v, false); });
  c.addEventListener("pointermove", (e) => { if (!dragging) return; const v = fromEvent(e); draw(v); set(v, false); });
  c.addEventListener("pointerup", (e) => { if (!dragging) return; dragging = false; set(fromEvent(e), true); });
  draw(get());
  return field(label, h("div", { className: "inline" }, c, h("div", { style: "display:flex;flex-direction:column;gap:6px" }, out,
    h("div", { className: "inline" }, h("button", { style: "padding:3px 8px", title: "−15° ( [ )", onclick: () => set((get() + 345) % 360, true) }, "⟲"), h("button", { style: "padding:3px 8px", title: "+15° ( ] )", onclick: () => set((get() + 15) % 360, true) }, "⟳")))));
}

function renderInspector() {
  const body = $("#inspBody");
  body.replaceChildren();
  if (!world) return;
  const it = selected;
  // edit(fn): apply, rebuild the item, commit when the gesture is done
  const edit = (fn, rebuild = true) => (v, done = true) => { fn(v); if (rebuild) rebuildItem(it); if (done !== false) commit(); };

  if (!it && scatterSel) { renderScatterInspector(body); return; }
  if (!it && ui.mode === "video") { video.inspectTimeline(body); }
  if (!it && world.locks.env) {
    body.append(h("section", {}, h("div", { className: "callout" }, "🔒 Sky, sun & ambient are locked, so the environment can't change. ",
      h("button", { onclick: () => setGroupLock("env", false) }, "Unlock"))));
  }
  if (!it) {
    const env = world.environment;
    const envEdit = (fn) => (v, done = true) => { if (world.locks.env) return; fn(v); if (done !== false) { rebuildEnv(); rebuildItems(); commit(); } };
    body.append(h("section", {},
      h("h3", {}, "🌐 3D Scene"),
      selectField("Sky / time", ["day", "dawn", "sunset", "overcast", "night", "alien"].map((s) => [s, s]), () => env.sky, envEdit((v) => { env.sky = v; env.sun = null; env.ambient = null; })),
      toggleField("Solid background", () => Boolean(env.background), envEdit((v) => (env.background = v ? "#3a3d42" : null))),
      env.background ? field("Background", h("input", { type: "color", value: env.background, onchange: (e) => envEdit((v) => (env.background = v))(e.target.value) })) : null,
      sliderField("Fog", 0, 1, 0.05, () => env.fog, envEdit((v) => (env.fog = v)), (v) => Math.round(v * 100) + "%"),
    ));
    const sunNow = env.sun || presetSun(env.sky), ambNow = env.ambient || presetAmbient(env.sky);
    const worldLocked = () => { if (!world.locks.env) return false; notify({ title: "🔒 Sky, sun & ambient are locked", body: "Unlock them from the 🔒 menu to change the sun or ambient light.", ms: 2500, tip: "world-locked-light" }); renderInspector(); return true; };
    const sunEdit = (fn) => (v, done = true) => {
      if (worldLocked()) return;
      env.sun ||= { ...presetSun(env.sky) };
      fn(v);
      const L = envRoot.userData.sun;
      L.color.set(env.sun.color); L.intensity = env.sun.intensity; L.castShadow = env.sun.shadows;
      L.position.copy(sunDirection(env.sun.azimuth, env.sun.elevation).multiplyScalar(envRoot.userData.sunDistance));
      if (done !== false) commit();
    };
    const ambEdit = (fn) => (v, done = true) => {
      if (worldLocked()) return;
      env.ambient ||= { ...presetAmbient(env.sky) };
      fn(v);
      const H = envRoot.userData.hemi;
      H.intensity = env.ambient.intensity; H.color.set(env.ambient.sky); H.groundColor.set(env.ambient.ground);
      if (done !== false) commit();
    };
    body.append(h("section", {},
      h("h3", {}, "☀ Sun", env.sun ? h("button", { style: "padding:2px 8px;font-weight:400", onclick: () => { env.sun = null; rebuildEnv(); rebuildItems(); commit(); } }, "Auto") : h("span", { className: "note" }, "auto")),
      dialField("Direction", () => sunNow.azimuth, sunEdit((v) => (env.sun.azimuth = v)), { sun: true }),
      sliderField("Height", -5, 90, 1, () => sunNow.elevation, sunEdit((v) => (env.sun.elevation = v)), (v) => v + "°"),
      sliderField("Intensity", 0, 8, 0.05, () => sunNow.intensity, sunEdit((v) => (env.sun.intensity = v)), (v) => (+v).toFixed(2)),
      colorField("Color", () => sunNow.color, sunEdit((v) => (env.sun.color = v || "#fff6e0")), LIGHT_SWATCHES),
      toggleField("Shadows", () => sunNow.shadows !== false, sunEdit((v) => (env.sun.shadows = v))),
    ));
    body.append(h("section", {},
      h("h3", {}, "🌫 Ambient light", env.ambient ? h("button", { style: "padding:2px 8px;font-weight:400", onclick: () => { env.ambient = null; rebuildEnv(); rebuildItems(); commit(); } }, "Auto") : h("span", { className: "note" }, "auto")),
      sliderField("Intensity", 0, 3, 0.05, () => ambNow.intensity, ambEdit((v) => (env.ambient.intensity = v)), (v) => (+v).toFixed(2)),
      field("Sky / ground", h("div", { className: "inline" },
        h("input", { type: "color", value: ambNow.sky, onchange: (e) => ambEdit((v) => (env.ambient.sky = v))(e.target.value) }),
        h("input", { type: "color", value: ambNow.ground, onchange: (e) => ambEdit((v) => (env.ambient.ground = v))(e.target.value) }))),
    ));
    body.append(h("section", {},
      h("h3", {}, "💡 Global lighting"),
      sliderField("Brightness", 0.2, 2.5, 0.05, () => ui.exposure, (v) => { const base = renderer.toneMappingExposure / ui.exposure; ui.exposure = v; renderer.toneMappingExposure = base * v; saveUI(); }, (v) => Math.round(v * 100) + "%"),
    ));
    body.append(h("section", {},
      h("h3", {}, "👁 Display"),
      toggleField("Hover to select (H)", () => ui.hoverSelect, (v) => { ui.hoverSelect = v; saveUI(); }),
      toggleField("Character labels", () => ui.labels, (v) => { ui.labels = v; saveUI(); for (const i of items) if (i.list === "characters") i.obj.userData.label.visible = v && i.entry.show_label !== false; }),
      toggleField("Ground grid", () => ui.grid, (v) => { ui.grid = v; saveUI(); if (grid) grid.visible = v; }),
      toggleField("Show terrain / floor", () => envRoot?.getObjectByName("terrain")?.visible ?? true, (v) => { const t = envRoot.getObjectByName("terrain"); if (t) t.visible = v; }),
    ));
    body.append(h("section", {}, h("div", { className: "note" }, `${world.objects.length} objects · ${world.characters.length} characters · ${world.cameras.length} cameras · ${world.lights.length} lights. Point at or click anything to edit it. Press ? for shortcuts.`)));
    return;
  }

  if (partMode && it === partMode) { renderPartInspector(body); return; }
  const locked = isLocked(it);
  if (locked) {
    body.append(h("section", { className: "lockNote" }, h("div", { className: "callout" }, h("b", {}, "🔒 Locked in place. "),
      it.entry.locked ? "It can't be moved or deleted, by you or by AI edits." : `All ${LOCK_SHORT[groupOf(it)]} are locked in place.`,
      " Turning, size, color, label and parts still work. ",
      h("button", { onclick: () => { unlockItem(it); syncGizmo(); commit(); } }, "🔓 Unlock"))));
  }
  // position fields are read-only while the item is locked in place
  const xyzPos = (...args) => {
    const f = xyzField(...args);
    if (locked) { f.classList.add("lockedPos"); f.querySelectorAll("input").forEach((i) => { i.disabled = true; i.title = "Locked in place · unlock to move it"; }); }
    return f;
  };
  const e = it.entry;
  const header = (icon, title) => h("h3", {}, icon, " ", title, h("span", { style: "margin-left:auto;color:var(--dim);font-weight:400" }, it.list === "objects" ? e.kind : it.list.slice(0, -1)));

  if (it.list === "characters") {
    body.append(h("section", {}, header("🧍", e.name),
      field("Name", h("input", { type: "text", value: e.name, onchange: (ev) => renameCharacter(it, ev.target.value.trim() || e.name) })),
      selectField("Type", Object.keys(CHARACTER_TYPES).map((t) => [t, t]), () => e.type, edit((v) => (e.type = v))),
      selectField("Pose", POSES.map((p) => [p, p]), () => e.pose, edit((v) => (e.pose = v))),
      toggleField("Show label", () => e.show_label !== false, edit((v) => (e.show_label = v))),
    ));
    body.append(h("section", {}, h("h3", {}, "Transform"),
      xyzPos("Position", [() => e.x, () => e.y || 0, () => e.z], [edit((v) => (e.x = v)), edit((v) => { if (v) e.y = Math.max(0, v); else delete e.y; }), edit((v) => (e.z = v))]),
      dialField("Facing", () => e.rot_y, edit((v) => (e.rot_y = v)), { at: it.obj.position }),
      h("div", { className: "btns" },
        h("button", { onclick: () => edit((v) => (e.rot_y = v))(facingViewer(e.x, e.z)) }, "Face camera"),
        ...world.characters.filter((c) => c !== e).slice(0, 3).map((c) => h("button", { onclick: () => edit((v) => (e.rot_y = v))((round(R2D(Math.atan2(c.x - e.x, c.z - e.z)), 0) + 360) % 360) }, `Face ${c.name}`))),
    ));
    body.append(h("section", {}, h("h3", {}, "🦴 Pose"),
      h("div", { className: "note" }, e.joints && Object.keys(e.joints).length ? `${Object.keys(e.joints).length} joints posed by hand on top of “${e.pose}”.` : "Bend any joint by hand: arms, legs, head, torso."),
      h("div", { className: "btns" }, h("button", { className: "primary", onclick: () => enterPartMode(it) }, "✏ Pose joints"),
        e.joints ? h("button", { onclick: () => { delete e.joints; rebuildItem(it); commit(); } }, "Reset joints") : null)));
    body.append(h("section", {}, h("h3", {}, "Material"), colorField("Color", () => e.color, edit((v) => (e.color = v || PALETTE[0])))));
  }

  if (it.list === "objects") {
    const sized = SIZED_DEFAULTS[e.kind] !== undefined;
    body.append(h("section", {}, header("📦", e.label || e.kind),
      field("Label", h("input", { type: "text", value: e.label || "", placeholder: e.kind, onchange: (ev) => edit((v) => (e.label = v || null), false)(ev.target.value.trim()) })),
    ));
    body.append(h("section", {}, h("h3", {}, "Transform"),
      xyzPos("Position", [() => e.x, () => e.y, () => e.z], [edit((v) => (e.x = v)), edit((v) => (e.y = v)), edit((v) => (e.z = v))]),
      dialField("Direction", () => e.rot_y, edit((v) => (e.rot_y = v)), { at: it.obj.position }),
      xyzField("Rotation (°)", [() => e.rot_x || 0, () => e.rot_y, () => e.rot_z || 0], [edit((v) => (v ? (e.rot_x = v) : delete e.rot_x)), edit((v) => (e.rot_y = v)), edit((v) => (v ? (e.rot_z = v) : delete e.rot_z))], 5),
      xyzField(sized ? "Size (m)" : "Scale", [() => e.sx, () => e.sy, () => e.sz], [edit((v) => (e.sx = v)), edit((v) => (e.sy = v)), edit((v) => (e.sz = v))], sized ? 0.1 : 0.05),
    ));
    const nEdited = Object.keys(e.parts || {}).length, nAdded = (e.extra_parts || []).length;
    body.append(h("section", {}, h("h3", {}, "🧩 Parts"),
      h("div", { className: "note" }, nEdited || nAdded ? `${nEdited} part${nEdited === 1 ? "" : "s"} edited · ${nAdded} added` : "Move, rotate, scale, recolor or delete any piece of this model, or add new pieces."),
      h("div", { className: "btns" }, h("button", { className: "primary", onclick: () => enterPartMode(it) }, "✏ Edit parts"),
        nEdited || nAdded ? h("button", { onclick: () => { delete e.parts; delete e.extra_parts; rebuildItem(it); commit(); } }, "Reset all parts") : null)));
    body.append(h("section", {}, h("h3", {}, "Material"), colorField("Color", () => e.color, edit((v) => (e.color = v)), ["#d8d4cc", "#8a6a44", "#5a3d22", "#c9c6c0", "#3a3d42", "#a0412d", "#3f8a3a", "#3a5a8a", "#e8dcc4", "#222222"])));
  }

  if (it.list === "lights") {
    const chars = world.characters.map((c) => [c.name, c.name]);
    const lightEdit = (fn) => (v, done = true) => { fn(v); refreshRigs(); if (done !== false) { commit(); renderInspectorSoon(); } };
    body.append(h("section", {}, header(e.type === "spot" ? "🔦" : "💡", e.name),
      field("Name", h("input", { type: "text", value: e.name, onchange: (ev) => lightEdit((v) => (e.name = v || e.name))(ev.target.value.trim()) })),
      selectField("Type", [["point", "Point (all directions)"], ["spot", "Spot (cone)"]], () => e.type, lightEdit((v) => (e.type = v))),
    ));
    body.append(h("section", {}, h("h3", {}, "Position"),
      xyzPos("Position", [() => e.x, () => e.y, () => e.z], [lightEdit((v) => (e.x = v)), lightEdit((v) => (e.y = Math.max(0, v))), lightEdit((v) => (e.z = v))]),
      h("div", { className: "note" }, "Drag the bulb in the viewport · Shift+drag for height · arrows / PageUp / PageDown to nudge"),
    ));
    body.append(h("section", {}, h("h3", {}, "Light"),
      sliderField("Intensity", 0, 20, 0.1, () => e.intensity, lightEdit((v) => (e.intensity = v)), (v) => (+v).toFixed(1)),
      sliderField("Range", 0, 60, 0.5, () => e.distance, lightEdit((v) => (e.distance = v)), (v) => (+v ? v + " m" : "∞")),
      colorField("Color", () => e.color, lightEdit((v) => (e.color = v || "#ffd9a8")), LIGHT_SWATCHES),
      toggleField("Cast shadows", () => e.cast_shadow, lightEdit((v) => (e.cast_shadow = v))),
    ));
    if (e.type === "spot") body.append(h("section", {}, h("h3", {}, "Aim"),
      selectField("Aim at", [["", "Free point"], ...chars], () => e.look_at || "", lightEdit((v) => {
        if (!v) { const t = lightTarget(e, camCtx()); e.tx = round(t.x); e.tz = round(t.z); e.ty = round(t.y - heightAt(t.x, t.z)); }
        e.look_at = v || null;
      })),
      !e.look_at ? xyzField("Point", [() => e.tx, () => e.ty, () => e.tz], [lightEdit((v) => (e.tx = v)), lightEdit((v) => (e.ty = v)), lightEdit((v) => (e.tz = v))]) : null,
      !e.look_at ? h("div", { className: "btns" }, h("button", { onclick: () => lightEdit(() => { const t = orbit.target; e.tx = round(t.x); e.tz = round(t.z); e.ty = round(t.y - heightAt(t.x, t.z)); })() }, "⊕ Aim at viewport center")) : null,
      sliderField("Cone angle", 5, 80, 1, () => e.angle, lightEdit((v) => (e.angle = v)), (v) => v + "°"),
      sliderField("Softness", 0, 1, 0.05, () => e.penumbra, lightEdit((v) => (e.penumbra = v)), (v) => Math.round(v * 100) + "%"),
    ));
  }

  if (it.list === "cameras") {
    const chars = world.characters.map((c) => [c.name, c.name]);
    const camEdit = (fn) => (v, done = true) => { fn(v); refreshRigs(); if (shotView === it) enterShotView(it); if (done !== false) commit(); };
    body.append(h("section", {}, header("🎥", e.name),
      field("Name", h("input", { type: "text", value: e.name, onchange: (ev) => camEdit((v) => renameCameraRefs(e.name, v, e))(ev.target.value.trim()) })),
    ));
    body.append(h("section", {}, h("h3", {}, "Transform"),
      xyzPos("Position", [() => e.x, () => e.y, () => e.z], [camEdit((v) => (e.x = v)), camEdit((v) => (e.y = v)), camEdit((v) => (e.z = v))]),
      h("div", { className: "btns" }, h("button", { onclick: () => cameraFromView(it) }, "⌖ Match my view (V)")),
    ));
    body.append(h("section", {}, h("h3", {}, "Lens"),
      sliderField("Focal length", 12, 135, 1, () => e.focal_mm, camEdit((v) => (e.focal_mm = v)), (v) => v + "mm"),
      selectField("Aspect ratio", Object.keys(ASPECTS).map((a) => [a, a]), () => e.aspect, camEdit((v) => (e.aspect = v))),
      sliderField("Dutch roll", -30, 30, 1, () => e.roll || 0, camEdit((v) => { if (v) e.roll = v; else delete e.roll; }), (v) => v + "°"),
    ));
    body.append(h("section", {}, h("h3", {}, "Look-at"),
      selectField("Target", [["", "Free point"], ...chars], () => e.look_at || "", camEdit((v) => {
        if (!v) { const t = lookTarget(e, camCtx()); e.tx = round(t.x); e.tz = round(t.z); e.ty = round(t.y - heightAt(t.x, t.z)); }
        e.look_at = v || null;
      })),
      !e.look_at ? xyzField("Point", [() => e.tx, () => e.ty, () => e.tz], [camEdit((v) => (e.tx = v)), camEdit((v) => (e.ty = v)), camEdit((v) => (e.tz = v))]) : null,
      !e.look_at ? h("div", { className: "btns" }, h("button", { title: "Aim at the viewport's orbit center", onclick: () => camEdit(() => { const t = orbit.target; e.tx = round(t.x); e.tz = round(t.z); e.ty = round(t.y - heightAt(t.x, t.z)); })() }, "⊕ Select from viewport")) : null,
    ));
    body.append(h("section", {}, h("h3", {}, "Move"),
      selectField("Camera move", MOVES.map((m) => [m, libEntry("move", m)?.name || m.replace(/_/g, " ")]), () => e.move, camEdit((v) => (e.move = v))),
      sliderField("Duration", 1, 15, 0.5, () => e.move_seconds, camEdit((v) => (e.move_seconds = v)), (v) => v + "s"),
    ));
  }

  if (it.list === "crowds") renderCrowdInspector(body, it);
  if (ui.mode === "video") video.inspect(body, it);
  body.append(h("div", { className: "btns", style: "margin-top:10px" },
    h("button", { title: (locked ? "Unlock" : "Lock in place") + " (Ctrl+L)", className: locked ? "on" : "", onclick: () => toggleItemLock(it) }, locked ? "🔓 Unlock" : "🔒 Lock in place"),
    it.list === "cameras" ? h("button", { onclick: () => enterShotView(it) }, "⛶ Look through (0)") : h("button", { onclick: () => focusOn(it) }, "◎ Focus (Z)"),
    !RIG_LISTS.includes(it.list) && !locked ? h("button", { onclick: () => dropToFloor(it) }, "⤓ Drop (End)") : null,
    it.list === "cameras" ? h("button", { onclick: () => openRender("image", it) }, "▶ Render") : null,
    h("button", { onclick: () => duplicate(it) }, "⧉ Duplicate"),
    locked ? null : h("button", { onclick: () => removeItem(it), style: "color:#ff8a8a" }, "🗑 Delete"),
  ));
}

const PART_SWATCHES = ["#d8d4cc", "#b8b4ac", "#8a6a44", "#5a3d22", "#a0412d", "#e0905a", "#e0d05a", "#3f8a3a", "#3a5a8a", "#8b7cff", "#e8e6e0", "#222222"];
function renderPartInspector(body) {
  const it = partMode, e = it.entry, isChar = it.list === "characters";
  const parts = [];
  if (isChar) for (const [key, label] of Object.entries(JOINT_NAMES)) { const j = it.obj.userData.joints[key]; if (j) parts.push([j, label]); }
  else it.obj.traverse((o) => { if (o.isMesh) parts.push([o, partName(o)]); });
  const hidden = isChar ? 0 : Object.values(e.parts || {}).filter((p) => p.hidden).length;
  body.append(h("section", {},
    h("h3", {}, isChar ? "🦴 Joints" : "🧩 Parts", h("span", { style: "color:var(--dim);font-weight:400;margin-right:auto" }, " · " + (isChar ? e.name : e.label || e.kind)), h("button", { className: "primary", onclick: () => exitPartMode() }, "Done")),
    h("div", { className: "note" }, isChar ? "Click a body part in the viewport, then rotate it with the gizmo or the sliders." : "Click a part in the viewport, or pick it here. Drag the gizmo to move it in 3D; G / Y / U switch move, rotate, scale."),
    h("div", { className: "list scroll" }, parts.map(([o, label]) => h("div", { className: "row" + (selPart === o ? " sel" : ""), onclick: () => selectPart(o) },
      !isChar ? h("span", { className: "dot", style: `background:#${o.material?.color?.getHexString?.() || "999"}` }) : null, h("span", {}, label),
      isChar && e.joints?.[o.userData.joint] ? h("small", {}, "posed") : null))),
    hidden ? h("div", { className: "btns" }, h("button", { onclick: () => { for (const k of Object.keys(e.parts)) if (e.parts[k].hidden) delete e.parts[k]; rebuildKeepingPart(partKey(selPart)); refreshChrome(); } }, `↺ Restore ${hidden} deleted part${hidden === 1 ? "" : "s"}`)) : null,
  ));

  if (selPart && isChar) {
    const name = selPart.userData.joint;
    const setAxis = (i) => (v, done) => {
      const r = [selPart.rotation.x, selPart.rotation.y, selPart.rotation.z].map((x) => round(R2D(x), 1));
      r[i] = v;
      selPart.rotation.set(D2R(r[0]), D2R(r[1]), D2R(r[2]));
      e.joints ||= {};
      e.joints[name] = r;
      updateSelBox();
      if (done) { refreshRigs(); commit(); }
    };
    body.append(h("section", {}, h("h3", {}, JOINT_NAMES[name]),
      ...["Bend (X)", "Twist (Y)", "Side (Z)"].map((label, i) => sliderField(label, -180, 180, 1, () => round(R2D([selPart.rotation.x, selPart.rotation.y, selPart.rotation.z][i]), 0), setAxis(i), (v) => v + "°")),
      h("div", { className: "btns" }, h("button", { onclick: () => { if (e.joints) delete e.joints[name]; rebuildKeepingPart({ joint: name }); refreshChrome(); } }, "Reset joint"))));
  }

  if (selPart && !isChar) {
    const m = selPart;
    const store = () => { storePartTransform(e, m); updateSelBox(); commit(); };
    const setV = (prop, i, conv = (v) => v) => (v) => { m[prop].setComponent ? m[prop].setComponent(i, conv(v)) : (m[prop][["x", "y", "z"][i]] = conv(v)); store(); };
    const rot = (i) => round(R2D([m.rotation.x, m.rotation.y, m.rotation.z][i]), 1);
    const setRot = (i) => (v) => { const r = [0, 1, 2].map(rot); r[i] = v; m.rotation.set(D2R(r[0]), D2R(r[1]), D2R(r[2])); store(); };
    body.append(h("section", {}, h("h3", {}, partName(m)),
      xyzField("Position", [0, 1, 2].map((i) => () => m.position.getComponent(i)), [0, 1, 2].map((i) => setV("position", i)), 0.05),
      xyzField("Rotation (°)", [0, 1, 2].map((i) => () => rot(i)), [0, 1, 2].map(setRot), 5),
      xyzField("Scale", [0, 1, 2].map((i) => () => m.scale.getComponent(i)), [0, 1, 2].map((i) => setV("scale", i, (v) => v || 0.01)), 0.05),
      colorField("Color", () => "#" + (m.material?.color?.getHexString?.() || "cccccc"), (v) => { setPartColor(e, m, v || "#b8b4ac"); rebuildKeepingPart(partKey(m)); refreshChrome(); }, PART_SWATCHES),
      h("div", { className: "btns" },
        h("button", { onclick: () => { duplicatePart(e, m); rebuildKeepingPart({ extra: e.extra_parts.length - 1 }); refreshChrome(); } }, "⧉ Duplicate"),
        m.userData.extraIndex == null ? h("button", { onclick: () => { resetPart(e, m); rebuildKeepingPart(partKey(m)); refreshChrome(); } }, "↺ Reset") : null,
        h("button", { className: "danger", onclick: () => { deletePart(e, m); rebuildKeepingPart(null); refreshChrome(); } }, "🗑 Delete part")),
    ));
  }

  if (!isChar) {
    const icons = { box: "⬛", sphere: "⚪", cylinder: "🛢", cone: "🔺", torus: "⭕", wedge: "📐" };
    body.append(h("section", {}, h("h3", {}, "➕ Add a part"),
      h("div", { className: "grid small" }, Object.keys(PART_SHAPES).map((shape) => h("button", { className: "card", style: "min-height:52px", onclick: () => addPart(shape) }, h("span", { className: "ico", style: "font-size:16px" }, icons[shape]), shape)))));
  }
}

function renderCrowdInspector(body, it) {
  const e = it.entry;
  const crowdEdit = (fn) => (v, done = true) => { fn(v); if (done !== false) { rebuildItem(it); commit(); renderInspectorSoon(); } };
  body.append(h("section", {}, h("h3", {}, CROWD_INFO[e.type].icon, " ", e.name, h("span", { className: "note", style: "margin-left:auto" }, "crowd")),
    field("Name", h("input", { type: "text", value: e.name, onchange: (ev) => crowdEdit((v) => (e.name = v || e.name))(ev.target.value.trim()) })),
    selectField("Type", Object.entries(CROWD_INFO).map(([k, v]) => [k, v.label]), () => e.type, crowdEdit((v) => (e.type = v))),
    h("div", { className: "note" }, CROWD_INFO[e.type].hint),
    sliderField("People", 1, 200, 1, () => e.count, crowdEdit((v) => (e.count = v)), (v) => v),
    sliderField("Area", 1, 30, 0.5, () => e.radius, crowdEdit((v) => (e.radius = v)), (v) => v + " m"),
    selectField("Colors", [["muted", "Muted"], ["vivid", "Vivid"], ["mono", "Mono (grey)"]], () => e.palette, crowdEdit((v) => (e.palette = v))),
    e.type === "seated" ? toggleField("With seats", () => e.with_seats, crowdEdit((v) => (e.with_seats = v))) : null,
  ));
  body.append(h("section", {}, h("h3", {}, "Faces toward"),
    h("div", { className: "note" }, e.face_x === null ? "Natural / random directions." : `Point (${e.face_x}, ${e.face_z}).`),
    h("div", { className: "btns" },
      h("button", { onclick: () => crowdEdit(() => { e.face_x = round(orbit.target.x); e.face_z = round(orbit.target.z); })() }, "⊕ Viewport center"),
      h("button", { onclick: () => crowdEdit(() => { e.face_x = round(viewCam.position.x); e.face_z = round(viewCam.position.z); })() }, "📷 My camera"),
      ...world.characters.slice(0, 2).map((c) => h("button", { onclick: () => crowdEdit(() => { e.face_x = c.x; e.face_z = c.z; })() }, c.name)),
      h("button", { onclick: () => crowdEdit(() => { e.face_x = null; e.face_z = null; })() }, "Natural"))));
  body.append(h("section", {}, h("div", { className: "btns" },
    h("button", { onclick: () => crowdEdit(() => (e.seed = Math.floor(Math.random() * 1e6)))() }, "🎲 Shuffle"),
    h("button", { title: "Turn every person into a separate character you can pose", onclick: () => {
      if (isLocked(it)) return lockedNote(it, "split up");
      const people = planCrowd(e);
      const base = e.name.replace(/\s+/g, "_");
      for (const [i, p] of people.entries()) {
        const rot = round(((p.rot % 360) + 360) % 360, 1);
        let name = `${base}_${i + 1}`;
        if (world.characters.some((c) => c.name === name)) name = uniqueName(`${base}_${i + 1}`, "characters");
        world.characters.push({ name, type: p.type, x: round(p.x), z: round(p.z), rot_y: rot, pose: p.pose, color: p.color, show_label: false });
        if (p.seat) world.objects.push({ kind: "chair", x: round(p.x), y: 0, z: round(p.z), sx: 1, sy: 1, sz: 1, rot_y: rot, color: "#6d6f78", label: null });
      }
      world.crowds.splice(world.crowds.indexOf(e), 1);
      select(null, false); rebuildItems(); commit();
      notify({ title: `${people.length} individual characters`, body: "Each person can now be selected, posed and animated on its own." });
    } }, "Make individuals editable"))));
}

function renderScatterInspector(body) {
  const { gi, obj } = scatterSel;
  const s = world.scatter[gi];
  if (!s) { scatterSel = null; return; }
  const count = envRoot.userData.scatterObjs[gi]?.length || 0;
  body.append(h("section", {},
    h("h3", {}, "🌳 Scattered " + s.kind.replace("_", " ")),
    h("div", { className: "callout" }, `This ${s.kind.replace("_", " ")} is one of ${count} placed together as a group, so it can't be edited on its own yet.`),
    h("div", { className: "btns" },
      h("button", { className: "primary", onclick: () => {
        const at = obj.position.clone();
        const n = makeScatterEditable(gi);
        const near = items.filter((i) => i.list === "objects" && i.entry.kind === s.kind).sort((a, b) => a.obj.position.distanceTo(at) - b.obj.position.distanceTo(at))[0];
        if (near) select(near);
        say("agent", `${n} ${s.kind}s are now individual objects. Select any of them to move it or edit its parts.`);
      } }, `Make all ${count} editable`),
      h("button", { className: "danger", onclick: () => { world.scatter.splice(gi, 1); scatterSel = null; rebuildEnv(); rebuildItems(); commit(); } }, "🗑 Remove group")),
  ));
}

function renameCharacter(it, name) {
  const old = it.entry.name;
  if (name === old) return;
  if (world.characters.some((c) => c !== it.entry && c.name === name)) name = uniqueName(name, "characters");
  for (const c of world.cameras) {
    if (c.look_at === old) c.look_at = name;
    const renamed = c.name.replace(`on ${old}`, `on ${name}`);
    if (renamed !== c.name) renameCameraRefs(c.name, renamed, c);
  }
  for (const l of world.lights) if (l.look_at === old) l.look_at = name;
  for (const c of world.characters) for (const a of c.actions || []) if (a.target === old) a.target = name;
  board?.renameCharacter(old, name);
  it.entry.name = name;
  rebuildItems();
  commit();
}
// Cameras are referenced by name from timeline cuts and Quick Board frames.
function renameCameraRefs(old, name, entry) {
  if (!name || name === old) return old;
  if (world.cameras.some((c) => c !== entry && c.name === name)) name = uniqueName(name, "cameras");
  for (const cut of world.timeline?.cuts || []) if (cut.camera === old) cut.camera = name;
  board?.renameCamera(old, name);
  entry.name = name;
  return name;
}

function refreshChrome() {
  if (!world) return;
  tabs?.render();
  $("#tmodes").hidden = true;
  renderSelBar();
  const anyLock = LOCK_GROUPS.some((g) => world.locks[g]) || items.some((i) => i.entry.locked);
  $("#lockBtn").classList.toggle("on", anyLock);
  $("#lockBtn").title = anyLock ? "Some things are locked · click to manage (Ctrl+Shift+L locks everything)" : "Lock things so they can't change (Ctrl+Shift+L)";
  document.querySelectorAll("[data-appmode]").forEach((b) => b.classList.toggle("on", b.dataset.appmode === ui.mode));
  document.querySelectorAll("[data-detail]").forEach((b) => b.classList.toggle("on", b.dataset.detail === ui.detail));
  $("#snapBtn").classList.toggle("on", ui.snap);
  $("#undoBtn").disabled = !undoStack.length;
  $("#redoBtn").disabled = !redoStack.length;
  const cams = world.cameras;
  $("#previewCam").replaceChildren(...(cams.length ? cams.map((c, i) => h("option", { value: i, selected: previewItem?.entry === c }, c.name)) : [h("option", {}, "No cameras")]));
  $("#previewCam").disabled = !cams.length;
  $("#enterCam").disabled = $("#playMove").disabled = !previewItem;
  $("#enterCam").textContent = shotView ? "⤫ Exit camera view" : "⛶ Enter camera view";
  previewCanvas.style.display = previewItem ? "block" : "none";
  // a chair's properties shouldn't open with "No cameras": the preview shows for cameras and the scene overview
  const noPreview = !cams.length || Boolean(selected && selected.list !== "cameras");
  $("#previewWrap").classList.toggle("collapsed", noPreview);
  $("#previewTitle").textContent = noPreview ? "⚙ Properties" : "📷 Camera preview";
  renderLib();
  renderInspector();
  if (ui.mode === "video") video?.refresh();
  if (ui.mode === "board") board?.refreshPanel?.();
  $("#magnetBtn").classList.toggle("on", ui.magnet !== false);
  refreshInfoSoon();
}

// ---------- selection bar ----------
function renderSelBar() {
  const bar = $("#selBar");
  const it = selected;
  if (!it || partMode || shotView || placing || ui.mode === "board") { bar.hidden = true; return; }
  bar.hidden = false;
  const k = (id) => { const a = ACTIONS.find((x) => x.id === id); return a ? ` (${prettyKey(comboFor(a))})` : ""; };
  const locked = isLocked(it);
  const btn = (label, title, fn, cls = "") => h("button", { className: cls, title, onclick: fn }, label);
  const tm = (m, label, id) => btn(label, label.slice(2) + k(id), () => setTMode(m), tc.mode === m && tc.object ? "on" : "");
  const icon = { objects: "📦", characters: "🧍", crowds: "👥", lights: "💡", cameras: "🎥" }[it.list];
  bar.replaceChildren(
    h("span", { className: "selName" }, `${icon} ${itemLabel(it)}`),
    locked ? h("span", { className: "selLock", title: "Locked in place: it can't be moved or deleted. Turning, size and color still work." }, "🔒 in place") : tm("translate", "✥ Move", "move"),
    ...(["objects", "characters"].includes(it.list) ? [tm("rotate", "⟲ Rotate", "rotate")] : []),
    ...(it.list === "objects" ? [tm("scale", "⤢ Scale", "scale")] : []),
    ...(["objects", "characters"].includes(it.list) ? [btn("✏", (it.list === "characters" ? "Pose joints" : "Edit parts") + k("parts"), () => enterPartMode(it))] : []),
    ...(it.list === "cameras" ? [btn("⛶", "Look through" + k("lookThrough"), () => enterShotView(it))] : []),
    btn("⧉", "Duplicate" + k("duplicate"), () => duplicate(it)),
    btn(locked ? "🔒" : "🔓", (locked ? "Unlock" : "Lock in place") + k("lock"), () => toggleItemLock(it), locked ? "on" : ""),
    btn("⚙", "Properties (inspector)", () => openInspector()),
    btn("◎", "Focus" + k("frame"), () => focusOn(it)),
    ...(locked ? [] : [btn("🗑", "Delete" + k("delete"), () => removeItem(it), "danger")]),
  );
}

// ---------- lock menu ----------
let lockMenuOff = null;
function closeLockMenu() {
  document.getElementById("lockMenu")?.remove();
  if (lockMenuOff) { removeEventListener("pointerdown", lockMenuOff); lockMenuOff = null; }
}
function openLockMenu() {
  if (document.getElementById("lockMenu")) return closeLockMenu();
  const b = $("#lockBtn").getBoundingClientRect();
  const all = LOCK_GROUPS.every((g) => world.locks[g]);
  const menu = h("div", { id: "lockMenu", className: "glass", style: `top:${b.bottom + 8}px;left:${Math.max(8, Math.min(innerWidth - 268, b.left - 100))}px` },
    h("div", { className: "sub", style: "margin-top:0" }, "Lock in place: can't be moved or removed (by you or AI)"),
    ...LOCK_GROUPS.map((g) => toggleField(LOCK_LABELS[g], () => world.locks[g], (v) => { setGroupLock(g, v); closeLockMenu(); openLockMenu(); })),
    h("div", { className: "btns" }, h("button", { className: all ? "" : "primary", onclick: () => { toggleLockAll(); closeLockMenu(); } }, all ? "🔓 Unlock all" : "🔒 Lock all"),
      items.some((i) => i.entry.locked) ? h("button", { onclick: () => { for (const i of items) delete i.entry.locked; commit(); closeLockMenu(); } }, "Clear item locks") : null),
    h("div", { className: "note", style: "margin-top:8px" }, "The location starts locked so dragging inside a set never shoves it around. Locked things can still be turned, resized and recolored. Single items: select one and press Ctrl+L."));
  document.body.append(menu);
  setTimeout(() => {
    if (!menu.isConnected) return;
    lockMenuOff = (e) => { if (!menu.contains(e.target) && e.target !== $("#lockBtn")) closeLockMenu(); };
    addEventListener("pointerdown", lockMenuOff);
  }, 0);
}
$("#lockBtn").onclick = openLockMenu;

// ---------- command palette ----------
function openCommandPalette() {
  const cmds = ACTIONS.filter((a) => !a.when || a.when(ctxNow())).map((a) => ({ label: a.label, group: a.group, keys: prettyKey(comboFor(a)), run: () => a.run({ shiftKey: false, altKey: false }) }));
  for (const it of items) cmds.push({ icon: "◉", label: `Select ${itemLabel(it)}`, group: it.list, run: () => { select(it); focusOn(it); } });
  for (const [kind] of Object.values(PROP_GROUPS).flat()) cmds.push({ icon: "＋", label: `Add ${kind.replace("_", " ")}`, group: "Add prop", run: () => addProp(kind) });
  for (const type of Object.keys(CHARACTER_TYPES)) cmds.push({ icon: "＋", label: `Add ${type}`, group: "Add character", run: () => addCharacter(type) });
  for (const [type, info] of Object.entries(CROWD_INFO)) cmds.push({ icon: info.icon, label: `Add crowd: ${info.label}`, group: "Add crowd", run: () => addCrowd(type) });
  for (const [kind, label] of PRESETS) cmds.push({ icon: "🎥", label: `Add camera: ${label}`, group: "Cameras", run: () => addCameraPreset(kind) });
  for (const L of LIB.light) cmds.push({ icon: "💡", label: `Lighting: ${L.name}`, group: "Lighting setups", run: () => applyLightSetup(L.id) });
  for (const c of COVERAGE) cmds.push({ icon: c.icon, label: `Shot list: ${c.name}`, group: "Cameras", run: () => addCoverageCameras(c.id) });
  for (const z of LIB.size) cmds.push({ icon: "🎥", label: `Add shot: ${z.name}`, group: "Cameras", run: () => { shotSpec.size = z.id; addSpecCamera(); } });
  cmds.push(
    { icon: "🏠", label: "Main menu / projects", group: "General", run: () => home.show() },
    { icon: "⚙", label: "AI engine & MCP settings", group: "General", run: () => home.settings() },
    { icon: "🎬", label: "Export shot pack for AI models", group: "Export", run: () => openPackDialog() },
    { icon: "⬇", label: "Export GLB / JSON", group: "Export", run: () => $("#exportBtn").click() },
    { icon: "🎬", label: "Three-point lighting", group: "Lights", run: () => addThreePoint() },
    { icon: "🕘", label: "Version history", group: "General", run: () => openHistory() },
    { icon: "🗂", label: "New project in a new tab", group: "Tabs", run: () => tabs.newBlank() },
    ...tabs.ids.filter((id) => id !== ui.project).map((id) => ({ icon: "🗂", label: `Switch to tab: ${listProjects().find((p) => p.id === id)?.title || "New project"}`, group: "Tabs", run: () => tabs.open(id) })),
    { icon: "🗑", label: "Trash (deleted projects)", group: "General", run: () => openTrash() },
    { icon: "⬇", label: "Download full backup", group: "General", run: () => downloadBackup() },
    { icon: "▦", label: ui.detail === "detailed" ? "Build mode: switch to Quick" : "Build mode: switch to Detailed", group: "AI", run: () => setDetail(ui.detail === "detailed" ? "quick" : "detailed") },
  );
  openPalette(cmds);
}
$("#paletteBtn").onclick = () => openCommandPalette();
$("#historyBtn").onclick = () => openHistory();

// ---------- app modes ----------
const MODE_TIPS = {
  board: { title: "⚡ Quick Board", body: "Two ways in: write a story, a script or a prompt (add images if you like) and press Plan & build, or use the current scene with smart picks. Click any frame's chips to change its shot, angle, composition or light.", keys: [["Alt+1", "this mode"], ["A", "normal cursor"], ["Ctrl+K", "commands"]] },
  previs: { title: "🎬 Pre-visualizer", body: "Build the set, block characters and crowds, light it and frame every shot. Point at things to select, drag to move, drop library cards onto the scene.", keys: [["G Y U", "move · rotate · scale"], ["Ctrl+K", "commands"], ["?", "shortcuts"]] },
  video: { title: "🎞 Video", body: "Give characters actions (walk, sit, wave…), keyframe cameras, cut between shots and render a video.", keys: [["Space", "play"], ["K", "camera key"], [", .", "step"]] },
};
const TAB_TIPS = {
  objects: ["Objects", "Everything in the scene. Click to select, 🔓 to lock, double-click to frame it."],
  characters: ["Characters & crowds", "Drag a person or a crowd onto the scene. Drop a person on a chair and they sit."],
  props: ["Props", "Drag any prop onto a floor or table. Scroll or [ ] turns it while placing."],
  lights: ["Lights", "Lighting setups (Rembrandt, golden hour, noir, neon…) light the scene in one click. Point and spot lights move in 3D."],
  cameras: ["Cameras", "Shot builder: pick a size, angle, view and composition (or search) and it frames your characters. Shot lists add full coverage at once."],
  moves: ["Camera moves", "Preset moves (dolly, orbit, pan, crane). For full control add keyframes in the timeline."],
};
function setAppMode(m) {
  if (!["board", "previs", "video"].includes(m)) m = "previs";
  const prev = ui.mode;
  ui.mode = m; saveUI();
  document.body.dataset.mode = m;
  document.body.classList.remove("insp-open");
  if (placing) cancelPlacing();
  exitPartMode(false);
  if (prev === "video" && m !== "video") video.leave();
  if (m === "board") { ui.tab = "board"; board.enter(); } else { if (ui.tab === "board") ui.tab = null; board.leave(); }
  if (m === "video") { video.enter(); if (!ui.pins.chat) $("#chat").classList.add("mini"); } // the timeline owns the bottom; the chat waits as a pill
  home.hide();
  renderLib(); refreshChrome(); onStageResize();
  notify({ ...MODE_TIPS[m], tip: "mode-" + m, ms: 9000 });
}
document.querySelectorAll("[data-appmode]").forEach((b) => (b.onclick = () => setAppMode(b.dataset.appmode)));
function setDetail(d) {
  ui.detail = d; saveUI(); refreshChrome();
  notify({ title: d === "detailed" ? "▦ Detailed build" : "⚡ Quick build", body: d === "detailed" ? "The AI builds richer models with bespoke parts and set dressing, using smooth shading. Slower." : "Fast blockout with stock assets.", tip: "detail-" + d, ms: 5000 });
}
document.querySelectorAll("[data-detail]").forEach((b) => (b.onclick = () => setDetail(b.dataset.detail)));
$("#snapBtn").onclick = () => ACTIONS.find((a) => a.id === "snap").run();
$("#homeBtn").onclick = () => home.show();

// ---------- render / export modal ----------
const modal = $("#modal"), box = $("#modalBox");
const modalCleanup = []; // run when the dialog closes (e.g. stop listening for a new shortcut)
function closeModal() { modal.classList.remove("show"); modalCleanup.splice(0).forEach((f) => { try { f(); } catch {} }); }
// Dialog focus: move focus into an opened dialog, keep Tab inside it, give focus back when it closes.
{
  let returnTo = null;
  const focusables = () => [...$("#modalBox").querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled && el.offsetParent);
  new MutationObserver(() => {
    const open = modal.classList.contains("show");
    if (open && !returnTo) {
      returnTo = document.activeElement;
      $("#modalBox").setAttribute("aria-label", $("#modalBox h3")?.textContent.replace("✕", "").trim() || "Dialog");
      // focus the dialog itself (screen readers announce it; Tab goes to its first control; Esc still closes it)
      $("#modalBox").tabIndex = -1;
      setTimeout(() => $("#modalBox").focus({ preventScroll: true }), 0);
    } else if (!open && returnTo) { const r = returnTo; returnTo = null; if (r?.isConnected) r.focus?.({ preventScroll: true }); }
  }).observe(modal, { attributes: true, attributeFilter: ["class"] });
  modal.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = focusables();
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f.at(-1).focus(); }
    else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  });
}
modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
let downloadsApi; // claude.ai artifact: files go through the viewer's save prompt
async function getDownloads() {
  if (downloadsApi === undefined) downloadsApi = window.claude?.use ? await window.claude.use("downloads").catch(() => null) : null;
  return downloadsApi;
}
async function download(name, blob) {
  const dl = await getDownloads();
  if (dl) {
    try { await dl.save({ filename: name, data: blob }); }
    catch (e) { if (e?.code !== "declined") say("err", `⚠ Couldn't save ${name} (${e?.code || "error"}).`); }
    return;
  }
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const slug = (s = world?.title || "world") => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "world";
function labelsForRender() {
  const out = items.filter((i) => i.list === "characters" && (ui.info || i.entry.show_label !== false)).map((i) => ({ text: i.entry.name, pos: headPosition(i.obj).add(new THREE.Vector3(0, 0.4, 0)) }));
  // with ⓘ Info on, renders also name the props and the location
  if (ui.info) for (const o of infoRoot.children) if (["prop", "loc", "crowds"].includes(o.userData.info?.kind)) out.push({ text: o.userData.info.text, pos: o.position.clone() });
  return out;
}

function openRender(kind = "image", it = previewItem) {
  if (kind === "video") return video.openRender(it);
  if (!world.cameras.length) { say("err", "Add a camera first: open the Cameras tab and pick a shot preset."); return; }
  const start = (it || previewItem || items.find((i) => i.list === "cameras")).entry;
  const opts = { kind, cam: Math.max(0, world.cameras.indexOf(start)), res: 1080, labels: ui.labels, t: 0 };
  const img = h("canvas", { id: "modalImg" });
  const status = h("div", { style: "color:var(--dim);margin-top:8px;min-height:18px" });
  const side = h("div", { className: "side" });
  const exposure = () => renderer.toneMappingExposure;
  const draw = () => {
    const entry = world.cameras[opts.cam];
    const labels = opts.labels ? labelsForRender() : [];
    const c = opts.kind === "sheet"
      ? shotSheet({ scene, cameras: world.cameras, ctx: camCtx(), getLabels: () => labels, exposure: exposure() })
      : renderShot({ scene, entry, ctx: camCtx(), height: 540, labels, t: opts.kind === "video" ? 0 : opts.t, exposure: exposure() });
    img.width = c.width; img.height = c.height;
    img.getContext("2d").drawImage(c, 0, 0);
  };
  const seg = (vals, get, set) => h("div", { className: "seg" }, vals.map(([v, t]) => h("button", { className: get() === v ? "on" : "", onclick: () => { set(v); build(); } }, t)));
  const build = () => {
    side.replaceChildren();
    side.append(seg([["image", "Image"], ["sheet", "Shot sheet"]], () => opts.kind, (v) => (opts.kind = v)));
    const entry = world.cameras[opts.cam];
    if (opts.kind !== "sheet") side.append(field("Camera", h("select", { onchange: (e) => { opts.cam = +e.target.value; build(); } }, world.cameras.map((c, i) => h("option", { value: i, selected: i === opts.cam }, c.name)))));
    if (opts.kind === "image" && entry.move !== "static") side.append(sliderField("Frame", 0, 1, 0.01, () => opts.t, (v) => { opts.t = v; draw(); }, (v) => Math.round(v * 100) + "%"));
    if (opts.kind === "video") side.append(h("div", { style: "color:var(--dim);margin:6px 0" }, `Move: ${entry.move.replace("_", " ")} · ${entry.move_seconds}s (change it in Camera moves).`));
    if (opts.kind !== "sheet") side.append(field("Resolution", h("select", { onchange: (e) => (opts.res = +e.target.value) }, [[720, "720p"], [1080, "1080p"], [2160, "4K"]].map(([v, t]) => h("option", { value: v, selected: v === opts.res }, t)))));
    if (opts.kind !== "sheet") side.append(field("Aspect", h("span", {}, entry.aspect)));
    side.append(toggleField("Burn in labels", () => opts.labels, (v) => { opts.labels = v; draw(); }));
    side.append(h("div", { className: "grow" }));
    const go = h("button", { className: "primary", onclick: async () => {
      const labels = opts.labels ? labelsForRender() : [];
      if (opts.kind === "image") {
        renderShot({ scene, entry, ctx: camCtx(), height: opts.res, labels, t: opts.t, exposure: exposure() }).toBlob((b) => download(`${slug()}-${slug(entry.name)}.png`, b));
      } else if (opts.kind === "sheet") {
        shotSheet({ scene, cameras: world.cameras, ctx: camCtx(), getLabels: () => labels, exposure: exposure() }).toBlob((b) => download(`${slug()}-shot-sheet.png`, b));
      } else {
        go.disabled = true;
        const blob = await recordShot({ scene, entry, ctx: camCtx(), height: Math.min(opts.res, 1080), getLabels: () => (opts.labels ? labelsForRender() : []), exposure: exposure(), onProgress: (t) => (status.textContent = `Recording… ${Math.round(t * 100)}%`) });
        status.textContent = "Done.";
        go.disabled = false;
        download(`${slug()}-${slug(entry.name)}.webm`, blob);
      }
    } }, opts.kind === "video" ? "⏺ Record & download" : "⬇ Download");
    side.append(h("div", { className: "btns" }, h("button", { onclick: closeModal }, "Cancel"), go,
      h("button", { title: "Render + depth, normal, segmentation, OpenPose, camera data and prompt for AI models", onclick: () => openPackDialog() }, "🎬 Shot pack")), status);
    draw();
    if (opts.kind !== "sheet") {
      const { info } = describeShot({ world, entry, index: opts.cam, items, ctx: camCtx(), envRoot, w: 1920, h: 1080 });
      promptBox.replaceChildren(promptEditor(entry.name, info));
    } else promptBox.replaceChildren();
  };
  const promptBox = h("div", { className: "full" });
  box.replaceChildren(h("h3", {}, "Render preview", h("button", { onclick: closeModal }, "✕")), h("div", {}, img), side, promptBox);
  build();
  modal.classList.add("show");
}
$("#renderBtn").onclick = () => (ui.mode === "video" ? video.openRender() : ui.mode === "board" ? board.exportBoard() : openRender("image"));

// ---------- prompts & shot pack ----------
const promptOverrides = {}; // camera name -> prompt the user edited or Claude rewrote
function promptEditor(name, info) {
  const ta = h("textarea", { className: "promptText", rows: 5, value: promptOverrides[name] || info.prompt, oninput: (e) => (promptOverrides[name] = e.target.value) });
  const note = h("span", { className: "note" });
  const copy = h("button", { onclick: async () => { try { await navigator.clipboard.writeText(ta.value); note.textContent = "Copied."; } catch { ta.select(); note.textContent = "Press Ctrl+C to copy."; } } }, "⧉ Copy");
  const improve = agent?.writePrompt ? h("button", { onclick: async () => {
    improve.disabled = true; note.textContent = "Claude is writing…";
    try { const text = await agent.writePrompt({ ...info, prompt: ta.value }); if (text) { ta.value = text; promptOverrides[name] = text; note.textContent = "Rewritten by Claude. Edit freely."; } else note.textContent = "No AI agent in this mode."; }
    catch (err) { note.textContent = err.message; }
    finally { improve.disabled = false; }
  } }, "✨ Improve with Claude") : null;
  return h("div", { className: "promptWrap" },
    h("div", { className: "sub", style: "margin-top:4px" }, `Prompt for image / video models · ${info.shot_type}`),
    ta, h("div", { className: "btns" }, copy, improve, note),
    h("div", { className: "note" }, "Negative: " + info.negative_prompt));
}

function openPackDialog(preselect = null) {
  if (!world.cameras.length) {
    box.replaceChildren(h("h3", {}, "🎬 Shot pack", h("button", { onclick: closeModal }, "✕")),
      h("div", { className: "full" }, h("p", { className: "note" }, "A shot pack is built from your shot cameras. Add one first."),
        h("div", { className: "btns" }, h("button", { className: "primary", onclick: () => { addCameraPreset("front_wide"); openPackDialog(); } }, "Add a Front wide camera"), h("button", { onclick: () => { addCameraPreset("current"); openPackDialog(); } }, "Use my current view"))));
    modal.classList.add("show");
    return;
  }
  const opts = { shots: new Set(Array.isArray(preselect) && preselect.length ? preselect : world.cameras.map((c) => c.name)), res: 1080, labels: ui.labels, focus: (Array.isArray(preselect) && preselect[0]) || world.cameras[0].name,
    passes: { beauty: true, depth: true, normal: true, mask: true, pose: true } };
  const left = h("div", { style: "min-width:0" }), side = h("div", { className: "side" });
  const status = h("div", { className: "note", style: "min-height:18px;margin-top:8px" });
  const build = () => {
    left.replaceChildren(h("div", { className: "sub", style: "margin-top:0" }, "Shots"),
      h("div", { className: "list" }, world.cameras.map((c, i) => h("div", { className: "row" + (opts.focus === c.name ? " sel" : ""), onclick: () => { opts.focus = c.name; build(); } },
        h("input", { type: "checkbox", checked: opts.shots.has(c.name), onclick: (e) => e.stopPropagation(), onchange: (e) => { e.target.checked ? opts.shots.add(c.name) : opts.shots.delete(c.name); } }),
        h("span", {}, `${i + 1}. ${c.name}`), h("small", {}, `${c.focal_mm}mm · ${c.aspect}`)))));
    const idx = world.cameras.findIndex((c) => c.name === opts.focus);
    const entry = world.cameras[idx];
    const { info } = describeShot({ world, entry, index: idx, items, ctx: camCtx(), envRoot, w: 1920, h: 1080 });
    left.append(promptEditor(entry.name, info));
    side.replaceChildren(
      h("div", { className: "sub", style: "margin-top:0" }, "Include"),
      ...[["beauty", "Render (beauty)"], ["depth", "Depth map"], ["normal", "Normal map"], ["mask", "Segmentation mask"], ["pose", "OpenPose skeletons"]].map(([k, t]) => toggleField(t, () => opts.passes[k], (v) => (opts.passes[k] = v))),
      toggleField("Labeled copy of render", () => opts.labels, (v) => (opts.labels = v)),
      field("Resolution", h("select", { onchange: (e) => (opts.res = +e.target.value) }, [[720, "720p"], [1080, "1080p"], [1440, "1440p"]].map(([v, t]) => h("option", { value: v, selected: v === opts.res }, t)))),
      h("div", { className: "note" }, "Always included: shot.json (camera, framing, blocking, lighting), prompt.txt, shot sheet, scene.json, README."),
      h("div", { className: "grow" }),
      h("div", { className: "btns" }, h("button", { onclick: closeModal }, "Cancel"), go), status);
  };
  const go = h("button", { className: "primary", onclick: async () => {
    const cams = world.cameras.filter((c) => opts.shots.has(c.name));
    if (!cams.length) { status.textContent = "Tick at least one shot."; return; }
    go.disabled = true;
    try {
      const blob = await buildShotPack({ scene, envRoot, world, items, ctx: camCtx(), cameras: cams, height: opts.res, passes: opts.passes, exposure: renderer.toneMappingExposure, labels: opts.labels ? labelsForRender() : [], prompts: promptOverrides, onProgress: (t) => (status.textContent = t + "…") });
      status.textContent = `Pack ready (${(blob.size / 1048576).toFixed(1)} MB).`;
      await download(`${slug()}-shot-pack.zip`, blob);
    } catch (err) { status.textContent = "Couldn't build the pack: " + err.message; }
    finally { go.disabled = false; }
  } }, "⬇ Download shot pack (.zip)");
  box.replaceChildren(h("h3", {}, "🎬 Shot pack for AI image / video models", h("button", { onclick: closeModal }, "✕")), left, side);
  build();
  modal.classList.add("show");
}

// ---------- 🕘 version history, trash and backups ----------
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
const dayLabel = (t) => { const d = new Date(t), today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1); return d.toDateString() === today.toDateString() ? "Today" : d.toDateString() === y.toDateString() ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }); };
async function openHistory() {
  const pid = ui.project;
  const body = h("div", { className: "full histBody" }, h("div", { className: "note" }, "Loading…"));
  const nameIn = h("input", { type: "text", placeholder: "Name this version (optional)", style: "flex:1;min-width:140px" });
  box.replaceChildren(h("h3", {}, "🕘 Version history", h("button", { onclick: closeModal }, "✕")),
    h("p", { className: "note full" }, `Every project keeps versions for ${hist.KEEP_VERSIONS_DAYS} days: an auto-save every 10 minutes of work, one before and after each AI build, and any you save here. Deleted projects stay in the Trash for ${hist.KEEP_TRASH_DAYS} days.`),
    h("div", { className: "btns full" }, nameIn, h("button", { className: "primary", disabled: !pid || !world.title, onclick: async () => {
      persist();
      const ok = await hist.recordVersion(pid, { world, board: board.snapshot(), thumb: makeThumb(), label: nameIn.value.trim() || "Saved version", kind: "manual" }).catch((e) => { notify({ title: "Couldn't save the version", body: e.message, kind: "err" }); return null; });
      if (ok === false) notify({ title: "Nothing changed", body: "This version is identical to the last one.", ms: 2500 });
      openHistory();
    } }, "📌 Save version now")),
    body,
    h("div", { className: "btns full", style: "justify-content:space-between;margin-top:6px" },
      h("button", { onclick: () => openTrash() }, "🗑 Trash"),
      h("span", {}, h("button", { onclick: downloadBackup }, "⬇ Download full backup"), " ", h("button", { onclick: pickBackup }, "⬆ Restore a backup"))));
  modal.classList.add("show");
  if (!pid || !world.title) { body.replaceChildren(h("div", { className: "note" }, "This scene isn't saved as a project yet. Build or edit something first.")); return; }
  let list;
  try { list = await hist.listVersions(pid); } catch (e) { body.replaceChildren(h("div", { className: "callout" }, "History isn't available in this browser view: " + e.message)); return; }
  if (!list.length) { body.replaceChildren(h("div", { className: "note" }, "No versions yet. They appear as you work.")); return; }
  const groups = new Map();
  for (const v of list) { const k = dayLabel(v.t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(v); }
  body.replaceChildren(...[...groups].map(([day, vs]) => h("div", {}, h("div", { className: "sub" }, day),
    h("div", { className: "verList" }, vs.map((v) => h("div", { className: "verRow" },
      v.thumb ? h("img", { src: v.thumb, alt: "" }) : h("span", { className: "verNoThumb" }, "🎬"),
      h("div", { className: "verMeta" }, h("b", {}, v.label), h("span", { className: "note" }, `${new Date(v.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${ago(v.t)} · kept until ${new Date(v.expires).toLocaleDateString()}`)),
      h("div", { className: "verBtns" },
        h("button", { onclick: () => restoreVersion(v.vid) }, "↺ Restore"),
        h("button", { className: "link", title: "Open this version as a new project", onclick: () => copyVersion(v.vid) }, "⧉ As copy"))))))));
}
async function restoreVersion(vid) {
  const v = await hist.getVersion(vid);
  if (!v) return;
  await hist.recordVersion(ui.project, { world, board: board.snapshot(), thumb: makeThumb(), label: "Before restoring " + v.label.slice(0, 40), kind: "restore" }).catch(() => {});
  const before = lastSnap;
  setWorld(v.world, { keepCamera: true, resetHistory: false });
  board.restore(v.board);
  if (before) undoStack.push(before);
  redoStack = [];
  lastSnap = JSON.stringify(world);
  persist(); refreshChrome(); closeModal();
  notify({ title: "↺ Version restored", body: `“${v.label}” from ${ago(v.t)}. Ctrl+Z (or History) brings back what you had.`, ms: 5000 });
}
async function copyVersion(vid) {
  const v = await hist.getVersion(vid);
  if (!v) return;
  const id = newId();
  const w = { ...v.world, title: (v.world.title || "Untitled") + " (" + dayLabel(v.t).toLowerCase() + ")" };
  try { saveProject(id, w, { thumb: v.thumb, mode: ui.mode === "home" ? "previs" : ui.mode }); }
  catch { notify({ title: "Couldn't make the copy", body: "Browser storage is full. Move old projects to the Trash, or download a backup first.", kind: "err" }); return; }
  if (v.board) try { localStorage.setItem(board.keyOf(id), JSON.stringify(v.board)); } catch {}
  closeModal();
  tabs.open(id); // the copy opens in its own tab
  notify({ title: "⧉ Opened as a copy", body: "The original project is unchanged.", ms: 3500 });
}
// Delete = move to the Trash for 30 days.
async function trashProjectById(id) {
  const w = loadProject(id);
  const meta = listProjects().find((p) => p.id === id) || {};
  let b = null;
  try { b = JSON.parse(localStorage.getItem(board.keyOf(id)) || "null"); } catch {}
  try { if (w) await hist.trashProject(id, { world: w, meta, board: b }); }
  catch (e) { notify({ title: "Couldn't move it to the Trash", body: e.message + " The project was kept.", kind: "err" }); return false; }
  removeProject(id); board.remove(id);
  clearTimeout(saveTimer); savePending = false; // don't write the trashed project back
  if (ui.project === id) tabs.close(id); else { tabs.drop(id); tabs.render(); }
  board.remove(id); // closing the tab flushed the board once more
  notify({ title: "🗑 Moved to the Trash", body: `Kept for ${hist.KEEP_TRASH_DAYS} days. Restore it from 🗑 Trash on the main menu.`, ms: 4000 });
  return true;
}
async function openTrash() {
  const body = h("div", { className: "full histBody" }, h("div", { className: "note" }, "Loading…"));
  box.replaceChildren(h("h3", {}, "🗑 Trash", h("button", { onclick: closeModal }, "✕")),
    h("p", { className: "note full" }, `Deleted projects stay here for ${hist.KEEP_TRASH_DAYS} days, then they're removed for good together with their history.`), body);
  modal.classList.add("show");
  let list;
  try { list = await hist.listTrash(); } catch (e) { body.replaceChildren(h("div", { className: "callout" }, "The Trash isn't available in this browser view: " + e.message)); return; }
  if (!list.length) { body.replaceChildren(h("div", { className: "note" }, "The Trash is empty.")); return; }
  body.replaceChildren(h("div", { className: "verList" }, list.map((t) => h("div", { className: "verRow" },
    t.thumb ? h("img", { src: t.thumb, alt: "" }) : h("span", { className: "verNoThumb" }, "🎬"),
    h("div", { className: "verMeta" }, h("b", {}, t.title), h("span", { className: "note" }, `deleted ${ago(t.deletedAt)} · ${Math.max(0, Math.ceil((t.expires - Date.now()) / 86400000))} days left`)),
    h("div", { className: "verBtns" },
      h("button", { onclick: async () => {
        const rec = await hist.peekTrash(t.id); // keep it in the Trash until it's safely back
        if (!rec) return;
        try { saveProject(t.id, rec.world, { ...rec.meta }); }
        catch { notify({ title: "Couldn't restore", body: "Browser storage is full. Move another project to the Trash or download a backup, then try again. It's still in the Trash.", kind: "err", ms: 7000 }); return; }
        await hist.takeFromTrash(t.id);
        if (rec.board) try { localStorage.setItem(board.keyOf(t.id), JSON.stringify(rec.board)); } catch {}
        notify({ title: "Restored", body: `“${t.title}” is back in your projects.`, ms: 3000 });
        openTrash(); if (home.open) home.show();
      } }, "↺ Restore"),
      armed(h("button", { className: "link danger" }, "Delete forever"), async () => { await hist.purgeTrash(t.id); openTrash(); }))))),
    h("div", { className: "btns", style: "justify-content:flex-end" }, armed(h("button", { className: "danger" }, "Empty Trash"), async () => { await hist.emptyTrash(); openTrash(); })));
}
// A button that needs a second click within 2.5 s.
function armed(btn, run) {
  const text = btn.textContent;
  btn.onclick = () => { if (btn.dataset.armed) { run(); return; } btn.dataset.armed = "1"; btn.textContent = "Sure? Click again"; setTimeout(() => { btn.dataset.armed = ""; btn.textContent = text; }, 2500); };
  return btn;
}
async function downloadBackup() {
  const projects = listProjects().map((p) => { let b = null; try { b = JSON.parse(localStorage.getItem(board.keyOf(p.id)) || "null"); } catch {} return { meta: p, world: loadProject(p.id), board: b }; });
  let h2 = { versions: [], trash: [] };
  try { h2 = await hist.exportHistory(); } catch {}
  const data = { app: "world-builder", v: 1, exported: new Date().toISOString(), projects, ...h2 };
  download(`world-builder-backup-${new Date().toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify(data)], { type: "application/json" }));
  notify({ title: "⬇ Backup downloaded", body: `${projects.length} projects, ${h2.versions.length} versions, ${h2.trash.length} in the Trash.`, ms: 4000 });
}
function pickBackup() {
  const input = h("input", { type: "file", accept: "application/json,.json", onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data?.app !== "world-builder") throw new Error("That file isn't a World Builder backup.");
      const local = new Map(listProjects().map((p) => [p.id, p]));
      let n = 0;
      for (const p of data.projects || []) {
        if (!p?.meta?.id || !p.world) continue;
        const mine = local.get(p.meta.id);
        if (mine && mine.updated >= (p.meta.updated || 0)) continue;
        saveProject(p.meta.id, p.world, { ...p.meta });
        if (p.board) try { localStorage.setItem(board.keyOf(p.meta.id), JSON.stringify(p.board)); } catch {}
        n++;
      }
      let added = 0;
      try { added = await hist.importHistory(data); } catch {}
      notify({ title: "⬆ Backup restored", body: `${n} project${n === 1 ? "" : "s"} updated, ${added} versions added.`, ms: 4500 });
      closeModal(); if (home.open) home.show();
    } catch (err) { notify({ title: "Couldn't restore", body: err.message, kind: "err" }); }
  } });
  input.click();
}

function openShortcuts() {
  const groups = {};
  for (const a of ACTIONS) (groups[a.group] ||= []).push(a);
  const fixed = [["Drag · right-drag · scroll", "orbit · pan · zoom"], ["Arrow keys · Q E", "move the view · down / up (W A S D while flying)"], ["Point / click", "select (hover-select: H)"], ["Drag selected item", "move it (Shift = up / down)"], ["Double-click", "edit parts / pose joints"], ["Drag a library card", "drop it onto the scene"]];
  const rowFor = (a) => {
    const key = h("kbd", {}, prettyKey(comboFor(a)));
    const change = h("button", { className: "link", onclick: () => {
      rebinding = true;
      key.textContent = "press keys…";
      key.classList.add("listening");
      const onKey = (e) => {
        e.preventDefault(); e.stopPropagation();
        if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
        removeEventListener("keydown", onKey, true);
        rebinding = false;
        if (e.code !== "Escape") {
          const combo = comboOf(e);
          const clash = conflicts(ACTIONS, a.id, combo);
          setOverride(a.id, combo);
          if (clash.length) notify({ title: "Shortcut also used by", body: clash.join(", ") + ". Change one of them if you want both.", kind: "err" });
        }
        openShortcuts();
      };
      addEventListener("keydown", onKey, true);
      modalCleanup.push(() => { removeEventListener("keydown", onKey, true); rebinding = false; });
    } }, "change");
    return h("div", { className: "scRow" }, key, h("span", {}, a.label), change);
  };
  box.replaceChildren(h("h3", {}, "⌨ Shortcuts", h("span", { className: "inline" }, h("button", { onclick: () => { resetKeys(); openShortcuts(); } }, "Reset to defaults"), h("button", { onclick: closeModal }, "✕"))),
    h("div", { className: "full note" }, "Shortcuts only act where they make sense (e.g. nudge keys need a selection, Space plays in Video). Click “change” and press the new keys."),
    h("div", { className: "full shortcuts" },
      h("div", { className: "scGroup" }, h("div", { className: "sub", style: "margin-top:0" }, "Mouse"), ...fixed.map(([k, d]) => h("div", { className: "scRow" }, h("kbd", {}, k), h("span", {}, d)))),
      ...Object.entries(groups).map(([g, list]) => h("div", { className: "scGroup" }, h("div", { className: "sub", style: "margin-top:0" }, g), ...list.map(rowFor)))));
  modal.classList.add("show");
}

$("#exportBtn").onclick = () => {
  const btn = (t, d, fn) => h("button", { className: "card", style: "height:auto;padding:12px;align-items:flex-start;text-align:left", onclick: fn }, h("b", {}, t), h("span", { style: "color:var(--dim)" }, d));
  box.replaceChildren(h("h3", {}, "Export", h("button", { onclick: closeModal }, "✕")), h("div", { className: "full grid" },
    btn("🎬 Shot pack for AI models", "Render + depth, normal, segmentation and OpenPose maps, camera & lighting data and a prompt for every shot (.zip).", openPackDialog),
    btn("⬇ GLB (3D model)", "Open in Blender, Unity, Unreal or any glTF viewer (zipped when saved from claude.ai).", exportGLB),
    btn("⬇ World JSON", "Save the scene, characters and cameras. Load it back later.", () => download(slug() + ".json", new Blob([JSON.stringify(world, null, 2)], { type: "application/json" }))),
    btn("📷 Viewport PNG", "Screenshot of the current viewport.", () => { renderFrame(); renderer.domElement.toBlob((b) => download(slug() + "-viewport.png", b)); }),
    btn("⬆ Load JSON", "Open a previously saved world.", () => $("#jsonFile").click()),
  ));
  modal.classList.add("show");
};
async function exportGLB() {
  const root = new THREE.Group();
  for (const c of envRoot.children) if (!(c.isMesh && c.material?.isShaderMaterial) && !c.isPoints && !c.isLight) root.add(c.clone());
  for (const it of items) if (it.list !== "cameras") root.add(it.obj.clone());
  const strip = [];
  root.traverse((o) => { if (o.isCSS2DObject) strip.push(o); });
  strip.forEach((o) => o.removeFromParent());
  const glb = await new GLTFExporter().parseAsync(root, { binary: true });
  if (await getDownloads()) {
    const { zipSync } = await import("fflate");
    download(slug() + "-glb.zip", new Blob([zipSync({ [slug() + ".glb"]: new Uint8Array(glb) })], { type: "application/zip" }));
  } else download(slug() + ".glb", new Blob([glb], { type: "model/gltf-binary" }));
}
$("#jsonFile").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data?.app === "world-builder") throw new Error("That's a full backup. Use 🕘 History → Restore a backup.");
    const looksLikeWorld = data && typeof data === "object" && (data.environment || Array.isArray(data.objects) || Array.isArray(data.characters));
    if (!looksLikeWorld) throw new Error("This file isn't a World Builder world (no environment, objects or characters).");
    if (!data.title) data.title = f.name.replace(/\.json$/i, "");
    // a loaded file becomes its own project; the open one stays as it was
    startNewProjectTab(); pristine = false; board.reset();
    setWorld(data);
    say("agent", `Loaded ${f.name} as a new project. The project you had open is unchanged in the main menu.`);
    closeModal();
  } catch (err) { say("err", "⚠ Could not load: " + err.message); notify({ title: "Couldn't load that file", body: err.message, kind: "err" }); }
  e.target.value = "";
};

// ---------- chat / agent ----------
const historyEl = $("#history");
function setHistory(open) {
  ui.history = open; saveUI();
  historyEl.hidden = !open;
  $("#histToggle").textContent = (open ? "▾" : "▸") + " Chat history";
  if (open) historyEl.scrollTop = historyEl.scrollHeight;
}
$("#histToggle").onclick = () => setHistory(historyEl.hidden);
function say(cls, text, meta, img) {
  historyEl.append(h("div", { className: "msg " + cls }, img ? h("img", { src: img }) : null, text, meta ? h("small", {}, meta) : null));
  historyEl.scrollTop = historyEl.scrollHeight;
  // keep the viewport clear: show only the latest reply; the full log stays one click away
  if (cls !== "user") { $("#lastMsg").textContent = text; $("#lastMsg").className = cls === "err" ? "err" : ""; }
  // ChatGPT plan errors come with the fix one click away
  if (cls === "err" && /chatgpt\.com\/settings\/usage/.test(text)) notify({ title: "ChatGPT plan limit reached", body: "World Builder's share of your ChatGPT plan is used up for now.", kind: "err", ms: 10000, actions: [["Manage usage", () => open("https://chatgpt.com/settings/usage", "_blank", "noopener")]] });
  else if (cls === "err" && /Continue with ChatGPT again|Not signed in to ChatGPT/.test(text)) notify({ title: "Sign in to ChatGPT again", body: "Your ChatGPT sign-in has expired.", kind: "err", ms: 10000, actions: [["Sign in", () => home.settings()]] });
  syncChatPill();
}
$("#lastMsg").onclick = () => setHistory(true);

let attached = null; // { dataUrl, blob } of the reference image
function setAttachment(img) {
  attached = img;
  $("#attach").replaceChildren(...(img ? [h("div", { className: "chip" }, h("img", { src: img.dataUrl }), h("b", { onclick: () => setAttachment(null) }, "✕"))] : []));
  if (img && !$("#prompt").value) $("#prompt").value = "Create a 3D scene from this";
  if (img) $("#edit").checked = false;
}
async function loadImage(file) {
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, 1568 / Math.max(bmp.width, bmp.height));
    const c = h("canvas", { width: Math.round(bmp.width * s), height: Math.round(bmp.height * s) });
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.88));
    setAttachment({ dataUrl: c.toDataURL("image/jpeg", 0.88), blob });
  } catch { say("err", "⚠ That file couldn't be read as an image. Try a JPEG or PNG."); }
}
$("#imgBtn").onclick = () => $("#imgFile").click();
$("#imgFile").onchange = (e) => { if (e.target.files[0]) loadImage(e.target.files[0]); e.target.value = ""; };
addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith("image/")); if (f) loadImage(f); });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/")); if (f) loadImage(f); });

let agent = null, hostEnv = null;
function applyAgent() {
  agent = createAgent(hostEnv, ui.engine);
  $("#model").replaceChildren(...agent.models.map((m) => h("option", { value: m.value, selected: m.value === agent.defaultModel }, m.label)));
  $("#status").textContent = agent.note;
  // offline: say how to get the real AI, one click away (settings used to be reachable only from the main menu)
  // ChatGPT plan: say so next to the composer, with a way to manage usage (OpenAI's sign-in guidelines)
  if (agent.mode === "chatgpt") $("#status").replaceChildren("🟢 Using ChatGPT plan · ", h("a", { href: "https://chatgpt.com/settings/usage", target: "_blank", rel: "noopener" }, "Manage usage"));
  if (agent.mode === "offline" && hostEnv?.host === "server") $("#status").replaceChildren("Offline demo engine · ", h("button", { className: "link", onclick: () => home.settings() }, "⚙ Set up AI (Claude key or a local model)"));
  return agent;
}
let agentReady = detectHost().then((env) => { hostEnv = env; bridge = initBridge(app, env); return applyAgent(); });
let sendCtl = null;
$("#stopBtn").onclick = () => sendCtl?.abort();

// The agent's reply may drop editor-only fields; copy them from the matching old item.
function carryHandEdits(prev, next) {
  const used = new Set();
  for (const o of next.objects) {
    if (o.parts || o.extra_parts || o.rot_x || o.rot_z) continue;
    const match = prev.objects.find((p) => !used.has(p) && p.kind === o.kind && Math.abs(p.x - o.x) < 0.3 && Math.abs(p.z - o.z) < 0.3);
    if (!match) continue;
    used.add(match);
    for (const k of ["parts", "extra_parts", "rot_x", "rot_z"]) if (match[k] !== undefined) o[k] = structuredClone(match[k]);
  }
  for (const c of next.cameras) {
    const match = prev.cameras.find((p) => p.name === c.name);
    if (match?.keys && !c.keys) c.keys = structuredClone(match.keys);
  }
  if (!next.timeline?.cuts?.length && prev.timeline?.cuts?.length) next.timeline = structuredClone(prev.timeline);
  for (const c of next.characters) {
    const match = prev.characters.find((p) => p.name === c.name);
    if (!match) continue;
    if (!c.actions && match.actions) c.actions = structuredClone(match.actions);
    if (c.joints === undefined && match.joints && c.pose === match.pose) c.joints = structuredClone(match.joints);
    if (c.y === undefined && match.y) c.y = match.y;
  }
}

// Run the AI engine: new world or an edit of the current one. Used by chat, Quick Board and MCP.
// Show the busy pill with a Stop button around any long AI call.
async function withBusy(text, fn) {
  if (sendCtl) throw new Error("Already working, wait for it to finish.");
  $("#busyText").textContent = text;
  $("#busy").classList.add("show");
  setTimeout(syncChatPill, 0);
  $("#go").disabled = true;
  sendCtl = new AbortController();
  try { return await fn(sendCtl.signal); }
  finally { sendCtl = null; $("#go").disabled = false; $("#busy").classList.remove("show"); }
}
async function runAgent({ prompt, image = null, editing = false, detail = ui.detail, quiet = false }) {
  const a = agent || (await agentReady);
  if (sendCtl) throw new Error("Already building, wait for it to finish.");
  $("#busyText").textContent = a.mode === "sample" ? "Asking Claude…" : detail === "detailed" ? "🛠 Building in detail…" : "🛠 Building…";
  $("#busy").classList.add("show");
  $("#go").disabled = true;
  sendCtl = new AbortController();
  const t0 = performance.now();
  const pid = ui.project, base = world; // the project this build belongs to
  try {
    const data = await a.build({
      prompt, current: editing ? world : null, image, model: $("#model").value, signal: sendCtl.signal, detail,
      onProgress: (n) => ($("#busyText").textContent = `Writing the world… ${(n / 1000).toFixed(1)}k characters`),
    });
    if (ui.project !== pid || world !== base) throw new Error("You switched projects while it was building, so the result wasn't applied. Send it again.");
    data.environment.detail = detail === "detailed" ? "detailed" : editing ? world.environment.detail || "quick" : "quick";
    const before = editing ? lastSnap : null;
    if (editing && ui.project) hist.recordVersion(ui.project, { world, board: board?.snapshot(), label: "Before AI edit: " + prompt.slice(0, 50), kind: "restore" }).catch(() => {});
    queueVersion("ai", (editing ? "AI edit: " : "AI build: ") + prompt.replace(/\s+/g, " ").slice(0, 60));
    if (editing) { carryHandEdits(world, data); const kept = enforceLocks(world, data); if (kept) notify({ title: "🔒 Kept locked things in place", body: `${kept} locked item${kept === 1 ? "" : "s"} stayed where ${kept === 1 ? "it was" : "they were"}. Unlock them in 🔒 (top bar) if you want the AI to move or remove them.`, ms: 6000 }); }
    else if (!quiet && !pristine) { startNewProjectTab(); board.reset(); } // a new world becomes a new project in a new tab (unless the current one is an untouched template), with an empty board
    lastThumb = 0; // an AI build changes the scene a lot: refresh the project thumbnail
    pristine = false;
    setWorld(data, { keepCamera: Boolean(editing) });
    // the QC agent takes a look at every fresh build
    setTimeout(() => {
      const f = runQC().filter((x) => x.sev !== "low");
      if (f.length && !quiet) say("agent", `🩺 Scene check: ${f.length} thing${f.length === 1 ? "" : "s"} look${f.length === 1 ? "s" : ""} off, e.g. ${f[0].title.toLowerCase()}. Open 🩺 (Alt+C) to review and fix.`);
    }, 400);
    if (before) { undoStack.push(before); refreshChrome(); } // agent edits are undoable too
    return { data, seconds: (performance.now() - t0) / 1000 };
  } finally {
    sendCtl = null;
    $("#go").disabled = false;
    $("#busy").classList.remove("show");
  }
}
const EDIT_WORDS = /\b(add|make|change|move|remove|delete|put|place|replace|turn|rotate|set|swap|give|let|bigger|smaller|more|less|another|also|too|instead|them|they|him|her|it|its|this|that|these|those|daalo|dalo|karo|hatao|badlo|lagao|banao)\b/i;
const PLACE_WORDS = /\b(room|kitchen|bedroom|living room|dining|street|city|forest|village|beach|island|office|cafe|restaurant|house|castle|desert|mountain|studio|park|market|station|school|hospital|temple|palace|bar|club|warehouse|alley|road|field|garden|lake|river|jungle|space|planet|cave|ship|train|stadium|hall|church|mosque|factory|rooftop|corridor|ghar|gaon|shehar|bazaar|mandir|dukaan|jungle)\b/gi;
function looksLikeNewWorld(p) {
  const t = p.trim();
  if (EDIT_WORDS.test(t)) return false;
  if (/^(build|create|generate|new)\b/i.test(t)) return true;
  if (!/^(a|an)\s/i.test(t)) return false;
  const here = `${world?.title || ""} ${world?.summary || ""}`.toLowerCase();
  const places = (t.match(PLACE_WORDS) || []).map((w) => w.toLowerCase());
  return places.length > 0 && places.every((w) => !here.includes(w)); // a different place than the one we're in
}
async function send(prompt) {
  prompt = prompt.trim();
  if (!prompt || sendCtl) return;
  let editing = Boolean($("#edit").checked && world?.title);
  if (editing && looksLikeNewWorld(prompt)) {
    editing = false;
    notify({ title: "Building a new world", body: "That reads like a new place, so it becomes a new project. To change the current scene instead, say what to change (add, move, make…).", ms: 4500, tip: "new-vs-edit" });
  }
  const image = attached;
  say("user", prompt, null, image?.dataUrl);
  $("#prompt").value = "";
  setAttachment(null);
  try {
    const { data, seconds } = await runAgent({ prompt, image, editing });
    setHistory(false); // the latest reply stays visible above the prompt
    say("agent", data.summary || "Done.", `${data.title} · ${data.objects.length} objects · ${data.characters.length} characters · ${data.cameras.length} cameras · ${seconds.toFixed(1)}s`);
  } catch (err) {
    say("err", "⚠ " + (err?.name === "AbortError" ? "Stopped." : err.message));
  }
}
$("#go").onclick = () => send($("#prompt").value);
$("#prompt").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send($("#prompt").value); } });
document.querySelectorAll(".examples button").forEach((b) => (b.onclick = () => { $("#edit").checked = false; send(b.dataset.p); }));

// ---------- loop ----------
function onStageResize() {
  const [w, hh] = stageSize();
  viewCam.aspect = w / hh;
  viewCam.updateProjectionMatrix();
  renderer.setSize(w, hh);
  if (!shotView) labelRenderer.setSize(w, hh);
}
new ResizeObserver(onStageResize).observe(stageEl);

// ---------- 🩺 scene check: a QC agent that watches the 3D model ----------
let qcFindings = [], qcAi = [], qcKnown = null, qcTimer = 0, qcLastToast = 0, qcBusy = false;
const qcApi = () => ({
  world, items, heightAt, itemLabel, isLocked, camCtx, lookTarget, camPosition, mode: ui.mode,
  rebuild: (it) => { rebuildItem(it); if (it.list === "characters") refreshRigs(); },
  refreshRigs, addItem: (list, e) => addItem(list, e, { selectIt: false, doCommit: false }),
  removeItem: (it) => removeItem(it), applyLightSetup, addCoverageCameras,
});
function runQC({ notifyNew = false } = {}) {
  if (!world) return [];
  let found = [];
  try { found = runChecks(qcApi()); } catch (err) { console.error("scene check", err); }
  qcFindings = found;
  updateQCBadge();
  if (document.getElementById("qcPanel")) renderQC();
  // the agent speaks up when your last change made something look wrong (one note at a time)
  if (notifyNew && ui.qcAuto && qcKnown && Date.now() - qcLastToast > 12000) {
    const fresh = found.filter((f) => f.sev !== "low" && !qcKnown.has(f.id));
    if (fresh.length) {
      const f = fresh[0];
      qcLastToast = Date.now();
      notify({ title: "🩺 " + f.title, body: f.detail, ms: 8000, actions: [f.fix ? ["✨ " + f.fix.label, () => applyFix(f)] : null, f.items.length ? ["👁 Show", () => showFinding(f)] : null, ["All checks", () => openQC()]].filter(Boolean) });
    }
  }
  qcKnown = new Set(found.map((f) => f.id));
  return found;
}
function scheduleQC() {
  clearTimeout(qcTimer);
  qcTimer = setTimeout(() => { if (drag || tc.dragging || placing || sendCtl || home?.open) return scheduleQC(); runQC({ notifyNew: true }); }, 1200);
}
function updateQCBadge() {
  const b = $("#qcBadge");
  if (!b) return;
  const n = qcFindings.filter((f) => f.sev !== "low").length, high = qcFindings.some((f) => f.sev === "high");
  b.hidden = !n;
  b.textContent = n > 9 ? "9+" : String(n);
  b.classList.toggle("high", high);
  $("#qcBtn").title = n ? `Scene check: ${n} thing${n === 1 ? "" : "s"} look${n === 1 ? "s" : ""} off (Alt+C)` : "Scene check: the QC agent looks for mistakes in the 3D model (Alt+C)";
}
function showFinding(f) {
  const it = f.items.find((i) => items.includes(i));
  if (!it) return;
  if (shotView) exitShotView();
  select(it);
  focusOn(it);
}
function applyFix(f, { quiet = false } = {}) {
  if (!f.fix) return false;
  try { f.fix.run(); } catch (err) { notify({ title: "Couldn't fix that", body: err.message, kind: "err" }); return false; }
  commit();
  if (!quiet) { notify({ title: "✨ Fixed", body: f.title, ms: 1800, tip: null }); runQC(); }
  return true;
}
function fixAll() {
  let n = 0;
  for (let pass = 0; pass < 3; pass++) {
    const touched = new Set();
    let did = 0;
    for (const f of runChecks(qcApi())) {
      if (!f.fix || f.items.some((i) => touched.has(i))) continue;
      const w0 = world;
      try { f.fix.run(); did++; f.items.forEach((i) => touched.add(i)); } catch {}
      if (world !== w0) break; // that fix rebuilt the whole world: re-check before touching old items
    }
    n += did;
    if (!did) break;
  }
  commit();
  runQC();
  notify({ title: n ? `✨ Fixed ${n} thing${n === 1 ? "" : "s"}` : "Nothing to fix automatically", body: qcFindings.length ? `${qcFindings.length} note${qcFindings.length === 1 ? "" : "s"} left to look at.` : "The scene looks clean.", ms: 3000 });
}
function openQC() {
  if (document.getElementById("qcPanel")) { document.getElementById("qcPanel").remove(); return; }
  if (ui.mode === "board" && board.state.showBoard) { board.state.showBoard = false; board.leave?.(); }
  runQC();
  stageEl.append(h("div", { id: "qcPanel", className: "glass" }));
  renderQC();
}
function renderQC() {
  const panel = document.getElementById("qcPanel");
  if (!panel) return;
  const all = [...qcFindings, ...qcAi];
  const row = (f) => h("div", { className: "qcRow" + (f.ai ? " ai" : "") },
    h("span", { className: "sev " + f.sev, title: { high: "Important", med: "Worth fixing", low: "Minor" }[f.sev] }),
    h("div", {}, h("b", {}, (f.ai ? "🤖 " : "") + f.title), f.detail ? h("p", {}, f.detail) : null),
    h("div", { className: "qcBtns" },
      f.fix ? h("button", { className: "primary", onclick: () => applyFix(f) }, "✨ " + f.fix.label) : null,
      f.items?.length ? h("button", { onclick: () => showFinding(f) }, "👁 Show") : null));
  const fixable = qcFindings.filter((f) => f.fix).length;
  panel.replaceChildren(
    h("h3", {}, "🩺 Scene check", h("small", {}, all.length ? `${all.length} note${all.length === 1 ? "" : "s"}` : "all clear"), h("span", { style: "flex:1" }),
      h("button", { className: "pinBtn", title: "Close (Alt+C)", onclick: () => panel.remove() }, "✕")),
    h("div", { className: "qcList" }, ...(all.length ? all.map(row) : [h("div", { className: "qcEmpty" }, "✅ Nothing looks wrong: nothing floating, overlapping, poking through walls or blocking a camera.")])),
    h("div", { className: "btns" },
      fixable ? h("button", { className: "primary", onclick: fixAll }, `✨ Fix all (${fixable})`) : null,
      h("button", { disabled: qcBusy, title: "Send a screenshot and the scene to the AI for a director's eye review", onclick: (e) => aiReview(e.currentTarget) }, qcBusy ? "🤖 Reviewing…" : "🤖 Ask AI to review"),
      h("button", { onclick: () => { qcAi = []; runQC(); } }, "↻ Re-check")),
    toggleField("Warn me while I work", () => ui.qcAuto, (v) => { ui.qcAuto = v; saveUI(); }),
  );
}
async function aiReview() {
  const a = agent || (await agentReady);
  if (qcBusy) return;
  qcBusy = true; renderQC();
  try {
    renderFrame();
    const src = renderer.domElement, k = Math.min(1, 1280 / src.width);
    const c = document.createElement("canvas");
    c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL("image/jpeg", 0.82);
    const blob = await (await fetch(dataUrl)).blob();
    const summary = {
      ...sceneSummary(world),
      objects: world.objects.slice(0, 160).map((o) => ({ name: o.label || o.kind, kind: o.kind, x: o.x, z: o.z, rot_y: o.rot_y, ...(o.sx ? { size: [o.sx, o.sy, o.sz] } : {}) })),
      characters: world.characters.map((c) => ({ name: c.name, type: c.type, pose: c.pose, x: c.x, z: c.z, facing: c.rot_y })),
      cameras: world.cameras.map((c) => ({ name: c.name, look_at: c.look_at, lens_mm: c.lens_mm })),
      lights: world.lights.map((l) => ({ name: l.name, type: l.type })),
      environment: { sky: world.environment.sky, ground: world.environment.ground },
    };
    const res = await a.review({ image: { dataUrl, blob }, summary, findings: qcFindings.map((f) => f.title), model: $("#model").value });
    const byName = (n) => items.find((i) => (i.list === "objects" ? (i.entry.label || i.entry.kind) : i.entry.name)?.toLowerCase() === String(n).toLowerCase());
    qcAi = (res?.suggestions || []).slice(0, 10).map((s, i) => ({ id: "ai:" + i, ai: true, sev: ["high", "med", "low"].includes(s.severity) ? s.severity : "med", title: String(s.title || ""), detail: String(s.detail || ""), items: (s.items || []).map(byName).filter(Boolean) }));
    if (!qcAi.length) notify({ title: "🤖 The AI found nothing else to flag", ms: 2500 });
  } catch (err) {
    notify({ title: "AI review unavailable", body: err.message, kind: "err", ms: 6000 });
  } finally { qcBusy = false; renderQC(); }
}

// ---------- ⓘ info labels: names of people, props and the location in the 3D view ----------
const infoRoot = new THREE.Group();
infoRoot.name = "infoLabels";
scene.add(infoRoot);
const INFO_SKIP = new Set(["cloud", "candle", "plate", "bottle"]);
let infoQueued = false, infoLastSnap = null;
function setInfo(on) {
  ui.info = Boolean(on);
  infoSig = "";
  saveUI();
  refreshInfo();
  notify({ title: ui.info ? "ⓘ Info on" : "ⓘ Info off", body: ui.info ? "Names of people, props and the location are shown in the view (and burnt into renders with labels on)." : "", ms: 1800, tip: null });
}
let infoSig = "";
function refreshInfoSoon() {
  const sig = `${ui.info}|${items.length}|${ui.mode}`;
  if (sig === infoSig && lastSnap === infoLastSnap) return; // nothing changed but the selection
  infoSig = sig; infoLastSnap = lastSnap;
  if (infoQueued) return;
  infoQueued = true;
  requestAnimationFrame(() => { infoQueued = false; refreshInfo(); });
}
function refreshInfo() {
  for (const o of [...infoRoot.children]) infoRoot.remove(o);
  $("#infoBtn")?.classList.toggle("on", ui.info);
  for (const i of items) if (i.list === "characters" && i.obj.userData.label) i.obj.userData.label.visible = ui.info || (ui.labels && i.entry.show_label !== false);
  const bar = $("#infoBar");
  bar.hidden = !ui.info || !world || ui.mode === "board";
  if (!ui.info || !world) return;
  const many = world.objects.length > 80;
  for (const it of items) {
    if (it.list === "characters") continue;
    let text, cls = "", pos;
    if (it.list === "objects") {
      const k = it.entry.kind;
      if (INFO_SKIP.has(k) && (many || !it.entry.label)) continue;
      const loc = WORLD_KINDS.has(k) && k !== "door" && k !== "window";
      const rooms = world.objects.filter((o) => o.kind === "room").length;
      text = (loc ? "📍 " : "") + (k === "room" && !it.entry.label && rooms === 1 && world.title ? world.title : itemLabel(it));
      cls = loc ? "loc" : "";
      const b = new THREE.Box3().setFromObject(it.obj);
      pos = b.isEmpty() ? it.obj.position.clone() : new THREE.Vector3((b.min.x + b.max.x) / 2, b.max.y + 0.12, (b.min.z + b.max.z) / 2);
    } else {
      text = { crowds: `👥 ${it.entry.name} · ${it.entry.count}`, cameras: `🎥 ${it.entry.name}`, lights: `💡 ${it.entry.name}` }[it.list];
      cls = it.list === "crowds" ? "crowd" : "cam";
      pos = it.list === "crowds" ? new THREE.Vector3(it.entry.cx, heightAt(it.entry.cx, it.entry.cz) + 2.3, it.entry.cz) : it.obj.position.clone().add(new THREE.Vector3(0, 0.45, 0));
    }
    if (!text) continue;
    const div = document.createElement("div");
    div.className = "ilabel " + cls;
    div.textContent = text;
    const o = new CSS2DObject(div);
    o.position.copy(pos);
    o.userData.info = { kind: it.list === "objects" ? (cls === "loc" ? "loc" : "prop") : it.list, text: text.replace(/^(📍|👥|🎥|💡) /, "") };
    infoRoot.add(o);
  }
  const env = world.environment;
  const interior = env.ground === "studio" || world.objects.some((o) => o.kind === "room");
  const rooms = world.objects.filter((o) => o.kind === "room").map((o) => o.label || "Room");
  const people = world.characters.map((c) => c.name);
  bar.replaceChildren(
    h("b", {}, "📍 ", world.title || "Untitled location"),
    h("span", {}, [interior ? "Interior" : "Exterior", env.sky, rooms.length ? rooms.join(", ") : null].filter(Boolean).join(" · ")),
    h("span", {}, `${people.length ? `🧍 ${people.slice(0, 6).join(", ")}${people.length > 6 ? ` +${people.length - 6}` : ""}` : "No characters"} · 📦 ${world.objects.length} props & set · 🎥 ${world.cameras.length}`));
}
// far-away prop names fade out so a busy set stays readable
function cullInfo() {
  if (!ui.info || !infoRoot.children.length) return;
  const reach = Math.max(18, viewCam.position.distanceTo(orbit.target) * 2.2);
  for (const o of infoRoot.children) if (o.userData.info?.kind === "prop") o.visible = viewCam.position.distanceTo(o.position) < reach;
}

// ---------- side panels: tuck away while you work in the canvas, 📌 to keep them docked ----------
const PANEL_NAMES = { lib: "library", insp: "inspector", chat: "chat" };
const isPhone = () => innerWidth <= 760;
function updateStageTop() { document.documentElement.style.setProperty("--stageTop", Math.round(stageEl.getBoundingClientRect().top) + "px"); }
new ResizeObserver(updateStageTop).observe(document.getElementById("topWrap"));
addEventListener("resize", updateStageTop);
function applyPins() {
  ui.pins ||= { lib: false, insp: false, chat: false };
  const b = document.body;
  b.classList.toggle("ah-lib", !ui.pins.lib);
  b.classList.toggle("ah-insp", !ui.pins.insp);
  $("#inspPin").classList.toggle("on", ui.pins.insp);
  $("#chatPin").classList.toggle("on", ui.pins.chat);
  $("#libPin")?.classList.toggle("on", ui.pins.lib);
  if (ui.pins.chat) $("#chat").classList.remove("mini");
  if (ui.pins.insp && innerWidth > 760 && innerWidth <= 1180) b.classList.add("insp-open"); // tablets: a pinned drawer stays open
  updateStageTop();
}
function setPin(which, v) {
  ui.pins[which] = v;
  saveUI();
  applyPins();
  notify({ title: v ? `📌 ${PANEL_NAMES[which]} pinned` : `${PANEL_NAMES[which]}: auto-hide`, body: v ? "It stays in view." : "It tucks away while you work in the canvas and comes back when you need it.", ms: 2000, tip: null });
}
function openInspector() { document.body.classList.remove("focusMode"); document.body.classList.add("insp-open"); }
function openChat() {
  document.body.classList.remove("focusMode");
  $("#chat").classList.remove("mini");
  setTimeout(() => $("#prompt").focus(), 0);
}
// you went back to the canvas: unpinned panels slide away
function tuckPanels() {
  if (isPhone()) return;
  if (!ui.pins.insp) document.body.classList.remove("insp-open");
  if (!ui.pins.lib && ui.tab && ui.mode !== "board") { ui.tab = null; renderLib(); }
  if (!ui.pins.chat && document.activeElement !== $("#prompt") && !$("#prompt").value.trim()) $("#chat").classList.add("mini");
}
function togglePanels() {
  const on = !document.body.classList.contains("focusMode");
  document.body.classList.toggle("focusMode", on);
  notify({ title: on ? "Panels hidden" : "Panels back", body: on ? "Press \\ again to bring them back." : "", ms: 1500, tip: null });
}
let pressAt = null, tuckedThisPress = false;
stageEl.addEventListener("pointerdown", (e) => { if (e.target === renderer.domElement) { pressAt = [e.clientX, e.clientY]; tuckedThisPress = false; } }, true);
stageEl.addEventListener("pointermove", (e) => {
  if (!pressAt || !e.buttons || tuckedThisPress) return;
  if (Math.hypot(e.clientX - pressAt[0], e.clientY - pressAt[1]) > 6) { tuckedThisPress = true; tuckPanels(); }
});
addEventListener("pointerup", () => { pressAt = null; });
$("#inspPin").onclick = () => setPin("insp", !ui.pins.insp);
$("#chatPin").onclick = () => setPin("chat", !ui.pins.chat);
$("#inspHandle").onclick = openInspector;
$("#chatPill").onclick = openChat;
$("#prompt").addEventListener("focus", () => $("#chat").classList.remove("mini"));
function syncChatPill() {
  const t = $("#chatPill .pillText");
  if (!t) return;
  t.textContent = sendCtl ? $("#busyText").textContent : ($("#lastMsg").textContent || "Describe a change or a new world…").slice(0, 90);
}

// ---------- nav buttons, magnet, QC ----------
$("#zoomInBtn").onclick = () => zoomAt(0.7);
$("#zoomOutBtn").onclick = () => zoomAt(1.45);
$("#fitBtn").onclick = () => (selected ? focusOn(selected) : frameAll());
$("#handBtn2").onclick = () => setHand(!hand);
$("#infoBtn").onclick = () => setInfo(!ui.info);
$("#qcBtn").onclick = () => openQC();
function toggleMagnet() {
  ui.magnet = ui.magnet === false;
  saveUI();
  $("#magnetBtn").classList.toggle("on", ui.magnet);
  notify({ title: ui.magnet ? "🧲 Magnetic snap on" : "🧲 Magnetic snap off", body: ui.magnet ? "Walls and furniture click together edge to edge while you drag. Hold Ctrl/⌘ to place freely." : "Things move freely.", ms: 2500, tip: null });
}
$("#magnetBtn").onclick = toggleMagnet;
applyPins();

// Near plane follows the zoom: a tiny fixed near plane with a far plane in the thousands wastes depth
// precision and makes floors, rugs and grid lines flicker (z-fighting).
function fitDepthRange() {
  const dist = mode === "orbit" ? viewCam.position.distanceTo(orbit.target) : Math.max(1, viewCam.position.y - heightAt(viewCam.position.x, viewCam.position.z));
  const near = THREE.MathUtils.clamp(dist * 0.004, 0.02, 4);
  if (Math.abs(viewCam.near - near) / near > 0.12) { viewCam.near = near; viewCam.updateProjectionMatrix(); }
}
function renderFrame() {
  const [W, H] = stageSize();
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, W, H);
  if (shotView) {
    navGizmo?.setVisible(false);
    navBtnsEl.hidden = true;
    const aspect = ASPECTS[shotView.entry.aspect] || 16 / 9;
    renderer.setClearColor(0x050608, 1);
    renderer.clear();
    const r = shotRect(aspect);
    renderer.setScissorTest(true);
    renderer.setScissor(r.x, H - r.y - r.h, r.w, r.h);
    renderer.setViewport(r.x, H - r.y - r.h, r.w, r.h);
    shotCam.aspect = aspect;
    shotCam.updateProjectionMatrix();
    renderer.render(scene, shotCam);
    renderer.setScissorTest(false);
    labelRenderer.setSize(r.w, r.h);
    Object.assign($("#labels").style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" });
    labelRenderer.render(scene, shotCam);
    return;
  }
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(scene, viewCam);
  labelRenderer.render(scene, viewCam);
  navGizmo?.setVisible(true);
  navGizmo?.setTop(partMode ? 52 : 10);
  navBtnsEl.hidden = false;
  navBtnsEl.style.top = (partMode ? 52 : 10) + (isPhone() ? 80 : 100) + "px";
}
const navBtnsEl = document.getElementById("navBtns");

const clock = new THREE.Clock();
let frame = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.25);
  if (home?.open && !modal.classList.contains("show")) return; // the menu covers the stage: don't spend the GPU on a hidden scene
  updateMovement(dt);
  video?.tick(dt);
  if (video?.drivesCamera()) { /* the video timeline poses shotCam */ }
  else if (playing && shotView) {
    const t = playT();
    poseCamera(shotCam, playing.item.entry, camCtx(), t);
    if (t >= 1) { playing = null; poseCamera(shotCam, shotView.entry, camCtx()); orbit.target.copy(lookTarget(shotView.entry, camCtx())); }
  } else if (mode === "orbit") {
    navGizmo?.update(dt);
    orbit.update();
    // never orbit under the ground / floor
    const gh = heightAt(viewCam.position.x, viewCam.position.z);
    if (viewCam.position.y < gh + 0.12) { viewCam.position.y = gh + 0.12; viewCam.lookAt(orbit.target); }
  }
  fitDepthRange();
  renderFrame();
  if (frame++ % 3 === 0) renderPreview();
  if (frame % 6 === 0) cullInfo();
});

// ---------- context for the mode modules (video, board, home, MCP bridge) ----------
const app = {
  get world() { return world; }, get items() { return items; }, get selected() { return selected; }, get envRoot() { return envRoot; },
  get previewItem() { return previewItem; }, set previewItem(v) { previewItem = v; }, get shotView() { return shotView; }, get agent() { return agent; },
  get hostEnv() { return hostEnv; }, get placing() { return placing; }, get busy() { return Boolean(sendCtl) || Boolean(board?.busy); },
  ui, saveUI, scene, renderer, shotCam, orbit, stageEl, tc, THREE, h, $, round, heightAt, camCtx, ACTIONS,
  select, commit, refreshChrome, renderInspector, renderLib, rebuildItems, rebuildItem, refreshRigs, setWorld, say, notify,
  modal, box, closeModal, download, slug, labelsForRender, addItem, removeItem, startPlacing, addCameraPreset, uniqueName,
  enterShotView, exitShotView, setAppMode, isLocked, lockedNote, toggleItemLock, setGroupLock, enforceLocks, openPackDialog, runAgent, setAttachment,
  field, sliderField, selectField, toggleField, xyzField, numInput, focusOn, setView, renderFrame, pickAt, surfaceHit, ownerOf, itemLabel,
  applyAgent: () => applyAgent(), presetFor, shotRect, persist, makeThumb, setDetail, openShortcuts, openCommandPalette, onStageResize,
  newProject(w, m = ui.mode) { ui.project = newId(); saveUI(); board.reset(); setWorld(w); setHistory(false); pristine = true; setAppMode(m); },
  openWorld(id, w, m) { ui.project = id; pristine = false; saveUI(); setWorld(w); board.load(id); setHistory(false); setAppMode(m); tabs?.add(id); tabs?.render(); },
  blankProject() { ui.project = null; saveUI(); board.reset(); setWorld(BLANK); pristine = true; setHistory(true); tabs?.render(); },
  renameProject(name) { world.title = name.slice(0, 80); $("#worldTitle").textContent = "· " + world.title; pristine = false; commit(); },
  historyState: () => ({ undo: undoStack.slice(), redo: redoStack.slice() }),
  restoreHistoryState(st) { if (!st) return; undoStack = st.undo || []; redoStack = st.redo || []; lastSnap = JSON.stringify(world); refreshChrome(); },
  viewState: () => ({ pos: viewCam.position.toArray(), target: orbit.target.toArray() }),
  setViewState(v) { if (!v) return; viewCam.position.fromArray(v.pos); orbit.target.fromArray(v.target); orbit.update(); },
  get pristine() { return pristine; }, set pristine(v) { pristine = v; },
  get savePending() { return savePending; }, flushSaves,
  get home() { return home; }, get tabs() { return tabs; },
  qcRun: () => runQC(), qcFixAll: () => fixAll(),
  getAgent: async () => agent || (await agentReady),
  withBusy, busyText: (t) => ($("#busyText").textContent = t), modelChoice: () => $("#model").value,
  freshProject() { if (!pristine) startNewProjectTab(); pristine = false; },
  get board() { return board; }, queueVersion, openHistory, openTrash, normalCursor, trashProjectById, downloadBackup, pickBackup, get viewCam() { return viewCam; },
};
let video = null, board = null, home = null, bridge = null, tabs = null;
video = initVideo(app);
board = initBoard(app);
home = initHome(app);
tabs = initTabs(app);
// The current project is saved as is and a new id (in a new tab, next to it) takes over.
function startNewProjectTab() {
  const prev = ui.project;
  flushSaves();
  ui.project = newId();
  saveUI();
  tabs.adopt(ui.project, prev);
}

// ---------- boot ----------
setHistory(ui.history);
renderLib();
const BLANK = { title: "", summary: "", environment: { sky: "day", background: null, fog: 0.1, ground: "grass", ground_color: null, size: 200, hilliness: 0.2, terrain_shape: "open", seed: 3, water_level: null }, objects: [], scatter: [], characters: [], cameras: [], lights: [], camera: { x: 70, y: 40, z: 70, tx: 0, ty: 0, tz: 0 } };
{
  const legacy = migrateLegacy();
  if (legacy && !ui.project) ui.project = legacy;
  const w = ui.project ? loadProject(ui.project) : null;
  if (w?.environment) setWorld(w); else { ui.project = null; setWorld(BLANK); setHistory(true); }
  board.load(ui.project);
  tabs.restore();
  hist.prune();
  document.body.dataset.mode = ui.mode;
  if (ui.mode === "board") board.enter();
  if (ui.mode === "video") video.enter();
  renderLib(); refreshChrome();
  home.show();
}

window.WB = { app, video, board, home, setAppMode, openCommandPalette, toggleItemLock, setGroupLock, toggleLockAll, addCrowd, runAgent, _cam: () => viewCam, startPlacing, cancelPlacing, finishPlacing, addLight, addThreePoint, openPackDialog, openShortcuts, nudge, turnItem, dropToFloor, cameraFromView, get placing() { return placing; }, describeShot: (i) => describeShot({ world, entry: world.cameras[i], index: i, items, ctx: camCtx(), envRoot, w: 1920, h: 1080 }).info,
  pack: (passes) => buildShotPack({ scene, envRoot, world, items, ctx: camCtx(), cameras: world.cameras, height: 540, passes, exposure: renderer.toneMappingExposure, labels: [] }), enterPartMode, exitPartMode, selectPart, addPart, makeAllScatterEditable, get selPart() { return selPart; }, get partMode() { return partMode; }, send, setWorld, setView, select, enterShotView, exitShotView, playMove, addCharacter, addProp, addCameraPreset, openRender, setAttachment, get world() { return world; }, get items() { return items; } };
