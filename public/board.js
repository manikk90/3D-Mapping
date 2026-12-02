// ⚡ Quick Board, two ways in:
//  ✍️ By story / prompt / images: the AI plans scenes and a shot list, builds each set, frames and renders every shot.
//  🎬 By scene: the current 3D set; pick smart coverage, search the shot library, or let the AI suggest shots.
// Every frame is a spec (size, angle, viewpoint, composition, lighting, move) solved into a real camera.
import { renderShot } from "./render.js";
import { camPosition, lookTarget, ASPECTS } from "./cameras.js";
import { LIB, COVERAGE, entry, label, describeSpec, suggest, moodTags } from "./shotlib.js";
import { frameContext, solveFrame, applyLighting, lightScope } from "./framing.js";
import { framesFromCoverage, normalizeFrame, sceneBrief, offlinePlan, normalizePlan } from "./planner.js";
import { makeSearch, openPicker } from "./libui.js";

const PREFIX = "▣ ";
const FRAME_RIG = "✧ ";
const KEY = (pid) => `world-builder:board:${pid}`;
const clone = (o) => JSON.parse(JSON.stringify(o));
const tick = () => new Promise((r) => setTimeout(r, 20));
const slugOf = (t) => (t || "board").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "board";
const pad = (n) => String(n).padStart(2, "0");
const FIELD = { size: "size", angle: "angle", view: "view", comp: "comp", light: "light", move: "move" };
const COUNTS = [[0, "Auto"], [4, "4"], [6, "6"], [8, "8"], [12, "12"]];
const ANGLE_SHORT = { eye: "Eye", shoulder: "Shoulder", high: "High", low: "Low", overhead: "Top", worm: "Worm's-eye", dutch: "Dutch", hip: "Hip", ground: "Ground", aerial: "Aerial" };
const VIEW_SHORT = { three_q: "¾", front: "Front", profile: "Profile", back_q: "¾ back", behind: "Behind", two_shot: "2-shot", ots: "OTS", dirty: "Dirty", clean: "Clean", pov: "POV", group: "Group" };

export function initBoard(app) {
  const { h } = app;
  const st = { mode: "story", text: "", note: "", images: [], count: 0, aspect: "16:9", labels: true, subjA: "", subjB: "", plan: null, active: 0, sel: null, showBoard: true, status: "" };
  const renders = new Map(), notes = new Map();
  let overlay = null, panelEl = null, saveTimer = 0, working = false, readTimer = 0, quickRead = "", searchBox = null;

  // ---------- helpers ----------
  const P = () => st.plan;
  const sceneFrames = (i) => (st.plan ? st.plan.frames.filter((f) => f.scene === i) : []);
  const frameNo = (f) => st.plan.frames.indexOf(f) + 1;
  const camName = (f) => `${PREFIX}${pad(frameNo(f))} ${label("size", f.size)}${f.subject ? " · " + f.subject : ""}`;
  const selFrame = () => st.plan?.frames.find((f) => f.id === st.sel) || null;
  const chars = () => app.world.characters.map((c) => c.name);
  const subjects = () => { const cs = chars(); const A = cs.includes(st.subjA) ? st.subjA : cs[0] || null; const B = cs.includes(st.subjB) && st.subjB !== A ? st.subjB : cs.find((c) => c !== A) || null; return [A, B].filter(Boolean); };
  const activeScene = () => st.plan?.scenes[st.active] || null;
  function setStatus(t) { st.status = t; const el = document.getElementById("boardStatus"); if (el) el.textContent = t; }
  function snapshot() {
    const plan = st.plan ? clone(st.plan) : null;
    if (plan) plan.scenes.forEach((s, i) => { if (i === st.active) s.world = null; }); // the live world is the project's world
    return { v: 1, mode: st.mode, text: st.text, note: st.note, count: st.count, aspect: st.aspect, labels: st.labels, subjA: st.subjA, subjB: st.subjB, plan, active: st.active };
  }
  function save(pid = app.ui.project, { now = false } = {}) {
    clearTimeout(saveTimer);
    const write = () => { if (!pid) return; try { localStorage.setItem(KEY(pid), JSON.stringify(snapshot())); } catch { /* storage full: the board plan isn't saved, the world still is */ } };
    if (now) write(); else saveTimer = setTimeout(write, 300);
  }
  function restore(d) {
    Object.assign(st, { mode: "story", text: "", note: "", images: [], count: 0, plan: null, active: 0, sel: null, status: "", subjA: "", subjB: "" });
    renders.clear(); notes.clear();
    if (d?.v === 1) Object.assign(st, clone(d), { images: [], sel: null, status: "" });
    if (st.plan && !st.plan.scenes[st.active]) st.active = 0;
    if (!st.plan && app.world?.characters?.length && !st.text) st.mode = "scene";
    if (app.ui.mode === "board") { drawOverlay(); renderPanel(panelEl); }
  }
  function load(pid) {
    let d = null;
    if (pid) try { d = JSON.parse(localStorage.getItem(KEY(pid)) || "null"); } catch {}
    restore(d);
  }
  function ensurePlan() {
    if (st.plan) return st.plan;
    const w = app.world;
    st.plan = { title: w.title || "Board", logline: "", style: { genre: "", mood: "", palette: "" },
      scenes: [{ title: w.title || "Scene 1", location: w.title || "", time: "day", light: "natural", characters: w.characters.map((c) => ({ name: c.name, type: c.type, look: "" })), blocking: "", image: null, current: true, built: true, lookApplied: "natural" }],
      frames: [] };
    st.active = 0;
    return st.plan;
  }

  // ---------- images ----------
  async function addImages(files) {
    for (const file of [...files].slice(0, 5 - st.images.length)) {
      const bmp = await createImageBitmap(file);
      const s = Math.min(1, 1568 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      st.images.push({ name: file.name, dataUrl: c.toDataURL("image/jpeg", 0.88), blob: await new Promise((r) => c.toBlob(r, "image/jpeg", 0.88)) });
    }
    st.mode = "story";
    refreshRead();
    renderPanel(panelEl);
  }

  // ---------- planning ----------
  async function planStory({ build = true } = {}) {
    if (working) return;
    if (!st.text.trim() && !st.images.length) { setStatus("Write a story, a scene or a prompt, or add an image."); return; }
    working = true;
    try {
      setStatus("🧠 Reading it and planning scenes and shots…");
      const agent = await app.getAgent();
      const plan = await app.withBusy("🧠 Planning scenes and shots…", (signal) => agent.plan({ text: st.text, images: st.images, frames: st.count, model: app.modelChoice(), signal, onProgress: (n) => app.busyText(`🧠 Planning… ${(n / 1000).toFixed(1)}k characters`) }));
      plan.scenes.forEach((s) => { s.built = false; s.lookApplied = null; });
      app.freshProject();
      st.plan = plan; st.active = 0; st.sel = null; renders.clear(); notes.clear();
      setStatus(`Plan: ${plan.scenes.length} scene${plan.scenes.length > 1 ? "s" : ""}, ${plan.frames.length} frames.${build ? "" : " Edit any shot, then Build board."}`);
      renderPanel(panelEl);
      save();
    } catch (err) { setStatus("⚠ " + err.message); working = false; return; }
    working = false;
    if (build) await buildAll();
  }
  // A plan written elsewhere (an AI app over MCP): scenes may carry a full world JSON as their set.
  async function setPlan(raw, { build = true } = {}) {
    if (working) throw new Error("The board is busy, try again in a moment.");
    const plan = normalizePlan(raw, {});
    (raw?.scenes || []).forEach((s, i) => { if (plan.scenes[i] && s?.world && typeof s.world === "object") plan.scenes[i].prebuilt = s.world; });
    plan.scenes.forEach((s) => { s.built = false; s.lookApplied = null; });
    if (!plan.frames.length) throw new Error("The plan has no frames.");
    app.freshProject();
    st.plan = plan; st.active = 0; st.sel = null; st.mode = "story"; st.text = raw?.logline || plan.logline || ""; renders.clear(); notes.clear();
    renderPanel(panelEl); save();
    if (build) await buildAll();
  }
  async function suggestForScene() {
    if (working) return;
    working = true;
    try {
      const agent = await app.getAgent();
      setStatus("🧠 Picking shots for this scene…");
      const plan = await app.withBusy("🧠 Picking shots…", (signal) => agent.plan({ text: st.note, frames: st.count, current: app.world, model: app.modelChoice(), signal }));
      const p = ensurePlan();
      const fresh = plan.frames.map((f) => normalizeFrame({ ...f, scene: st.active }, p.scenes));
      const keep = p.frames.filter((f) => f.scene !== st.active);
      for (const f of sceneFrames(st.active)) renders.delete(f.id);
      p.frames = [...keep, ...fresh].sort((a, b) => a.scene - b.scene);
      setStatus(`${fresh.length} shots suggested${agent.mode === "offline" ? " (offline: smart coverage)" : ""}. Rendering…`);
      working = false;
      await renderScene(st.active, { resolve: true });
    } catch (err) { setStatus("⚠ " + err.message); }
    working = false;
    renderPanel(panelEl);
  }
  function addCoverage(id) {
    const c = COVERAGE.find((x) => x.id === id);
    const p = ensurePlan();
    const [A, B] = subjects();
    const have = [A, B].filter(Boolean).length;
    if (c.need > have) { app.notify({ title: `${c.icon} ${c.name} needs ${c.need} character${c.need > 1 ? "s" : ""}`, body: "Add people from the People tab (or describe them in the story), then try again.", kind: "err", ms: 4500 }); return; }
    const fs = framesFromCoverage(id, { scene: st.active, chars: [A, B].filter(Boolean) }).map((f) => normalizeFrame(f, p.scenes));
    const after = selFrame();
    const at = after ? p.frames.indexOf(after) + 1 : lastIndexOfScene(st.active) + 1;
    p.frames.splice(at, 0, ...fs);
    setStatus(`Added ${c.name}: ${fs.length} frames.`);
    afterEdit(fs);
  }
  function lastIndexOfScene(i) { let k = -1; st.plan.frames.forEach((f, j) => { if (f.scene === i) k = j; }); return k < 0 ? st.plan.frames.length - 1 : k; }
  function addFrame(partial = {}) {
    const p = ensurePlan();
    const [A, B] = subjects();
    const f = normalizeFrame({ scene: st.active, size: "ms", angle: "eye", view: "three_q", subject: A, other: B, comp: "auto", move: "static", seconds: 3, ...partial }, p.scenes);
    const after = selFrame();
    p.frames.splice(after ? p.frames.indexOf(after) + 1 : lastIndexOfScene(st.active) + 1, 0, f);
    st.sel = f.id;
    afterEdit([f]);
  }
  function updateFrame(f, patch) {
    Object.assign(f, patch);
    if (patch.view && !entry("view", patch.view)?.rel) { /* singles keep "other" for the 180° side */ }
    renders.delete(f.id);
    afterEdit([f]);
  }
  function removeFrame(f) {
    const p = st.plan;
    p.frames.splice(p.frames.indexOf(f), 1);
    renders.delete(f.id);
    if (f.scene === st.active) { app.world.cameras = app.world.cameras.filter((c) => c.name !== f.cam); app.rebuildItems(); app.commit(); }
    else { const w = p.scenes[f.scene]?.world; if (w) w.cameras = w.cameras.filter((c) => c.name !== f.cam); }
    if (st.sel === f.id) st.sel = null;
    renderPanel(panelEl); drawOverlay(); save();
  }
  function moveFrame(f, d) {
    const fs = st.plan.frames, i = fs.indexOf(f), j = i + d;
    if (j < 0 || j >= fs.length) return;
    [fs[i], fs[j]] = [fs[j], fs[i]];
    if (fs[i].scene !== f.scene) { f.scene = fs[i].scene; }
    renderPanel(panelEl); drawOverlay(); save();
  }
  // re-frame + re-render changed frames that live in the active, built scene
  async function afterEdit(list) {
    renderPanel(panelEl); drawOverlay(); save();
    const s = activeScene();
    const here = list.filter((f) => f.scene === st.active);
    if (!s?.built || !here.length || working) return;
    solveFrames(here);
    await tick();
    renderFrames(here);
    app.commit();
  }

  // ---------- building scenes ----------
  async function buildAll() {
    if (working || !st.plan) return;
    working = true;
    const p = st.plan, n = p.scenes.length;
    try {
      for (let i = 0; i < n; i++) {
        const s = p.scenes[i];
        if (!s.built) {
          if (p.scenes[st.active]?.built) p.scenes[st.active].world = clone(app.world);
          setStatus(`Scene ${i + 1}/${n} · building the set “${s.title}”…`);
          if (s.prebuilt) { app.setWorld({ title: s.title, ...s.prebuilt }); delete s.prebuilt; } // a set written by the planner (e.g. an AI app over MCP)
          else {
            const img = s.image != null ? st.images[s.image] : n === 1 ? st.images[0] : null;
            await app.runAgent({ prompt: sceneBrief(s), image: img || null, editing: false, quiet: true, detail: app.ui.detail });
          }
          st.active = i;
          reconcileCast(s);
          s.built = true; s.lookApplied = null; s.current = false;
        } else await switchScene(i);
        if (!sceneFrames(i).length) { s.world = clone(app.world); continue; }
        setStatus(`Scene ${i + 1}/${n} · framing ${sceneFrames(i).length} shots…`);
        solveFrames(sceneFrames(i));
        applySceneLook(i);
        setStatus(`Scene ${i + 1}/${n} · rendering…`);
        await tick();
        renderFrames(sceneFrames(i));
        app.commit();
        s.world = clone(app.world);
      }
      if (n > 1) await switchScene(0);
      app.queueVersion("board", `Board: ${p.title || app.world.title}`.slice(0, 70));
      app.persist();
      setStatus(`${p.frames.length} frames in ${n} scene${n > 1 ? "s" : ""}. Click a frame to change its shot; 🎬 opens it in the Pre-visualizer.`);
      app.notify({ title: "⚡ Board ready", body: `${p.frames.length} frames${n > 1 ? ` across ${n} scenes` : ""}. Edit any chip to re-frame a shot, or export the storyboard.`, ms: 5000 });
    } catch (err) {
      setStatus("⚠ " + err.message);
    } finally { working = false; renderPanel(panelEl); drawOverlay(); save(); }
  }
  async function renderScene(i, { resolve = false } = {}) {
    if (working) return;
    working = true;
    try {
      await switchScene(i);
      const fs = sceneFrames(i);
      if (!fs.length) return;
      if (resolve || fs.some((f) => !app.world.cameras.some((c) => c.name === f.cam))) solveFrames(fs);
      applySceneLook(i);
      setStatus(`Rendering ${fs.length} frames…`);
      await tick();
      renderFrames(fs);
      app.commit();
      setStatus(`${fs.length} frames rendered.`);
    } catch (err) { setStatus("⚠ " + err.message); }
    finally { working = false; renderPanel(panelEl); drawOverlay(); save(); }
  }
  async function renderEverything() {
    for (let i = 0; i < (st.plan?.scenes.length || 0); i++) {
      const missing = sceneFrames(i).some((f) => !renders.has(f.id));
      if (missing && st.plan.scenes[i].built) await renderScene(i);
    }
  }
  async function switchScene(i) {
    const p = st.plan;
    if (!p || i === st.active || !p.scenes[i]) return;
    if (!p.scenes[i].built || !p.scenes[i].world) { setStatus(`Scene ${i + 1} isn't built yet. Press Build board.`); return; }
    p.scenes[st.active].world = clone(app.world);
    st.active = i;
    app.setWorld(p.scenes[i].world);
    drawOverlay(); renderPanel(panelEl); save();
  }
  // Make sure the planned characters exist in the built set, with the planned names.
  function reconcileCast(s) {
    const w = app.world;
    const want = s.characters || [];
    if (!want.length) return;
    const names = new Set(want.map((c) => c.name));
    const used = new Set(w.characters.filter((c) => names.has(c.name)));
    const renamed = new Map();
    for (const c of want) {
      if (w.characters.some((x) => x.name === c.name)) continue;
      const free = w.characters.filter((x) => !used.has(x) && !names.has(x.name));
      const cand = free.find((x) => x.type === c.type) || free[0];
      if (cand) { renamed.set(cand.name, c.name); cand.name = c.name; cand.type = c.type; used.add(cand); continue; }
      const others = w.characters;
      const fc = frameContext(app);
      const base = others.length ? { x: others[0].x, z: others[0].z, rot: others[0].rot_y || 0 } : { x: fc.set.getCenter(new app.THREE.Vector3()).x, z: fc.set.getCenter(new app.THREE.Vector3()).z, rot: 0 };
      const a = (base.rot * Math.PI) / 180;
      const x = others.length ? base.x + Math.sin(a) * 1.5 : base.x, z = others.length ? base.z + Math.cos(a) * 1.5 : base.z + 1;
      const rot = others.length ? Math.round((Math.atan2(base.x - x, base.z - z) * 180) / Math.PI) : 0;
      w.characters.push({ name: c.name, type: c.type, x: app.round(x), z: app.round(z), rot_y: rot, pose: "stand", color: null, show_label: true });
    }
    if (renamed.size) {
      for (const cam of w.cameras) if (renamed.has(cam.look_at)) cam.look_at = renamed.get(cam.look_at);
      for (const l of w.lights) if (renamed.has(l.look_at)) l.look_at = renamed.get(l.look_at);
    }
    // blocking: seat the planned people when they should be sitting and nobody sits yet
    const cast = w.characters.filter((c) => names.has(c.name));
    const chairs = w.objects.filter((o) => o.kind === "chair" || o.kind === "sofa");
    if (/\b(sit|sits|sitting|seated|baith)/i.test(s.blocking + " " + s.location) && chairs.length && !cast.some((c) => c.pose === "sit")) {
      let pair = chairs;
      for (let i = 0; i < chairs.length; i++) for (let j = i + 1; j < chairs.length; j++)
        if (Math.abs((((chairs[i].rot_y || 0) - (chairs[j].rot_y || 0) + 540) % 360) - 180) < 8) { pair = [chairs[i], chairs[j], ...chairs.filter((c, k) => k !== i && k !== j)]; i = j = 1e9; }
      cast.forEach((c, k) => { const ch = pair[k]; if (ch) Object.assign(c, { x: ch.x, z: ch.z, rot_y: ch.rot_y || 0, pose: "sit" }); });
    } else if (/\b(walk|walks|walking)/i.test(s.blocking + " " + s.location)) cast.forEach((c) => { if (c.pose === "stand") c.pose = "walk"; });
    app.setWorld(w, { keepCamera: true, resetHistory: false });
  }
  // Solve cameras for frames of the active scene.
  function solveFrames(list) {
    const w = app.world;
    const keep = new Set(sceneFrames(st.active).filter((f) => !list.includes(f)).map((f) => f.cam));
    w.cameras = w.cameras.filter((c) => !c.name.startsWith(PREFIX) || keep.has(c.name));
    app.rebuildItems();
    for (const f of list) {
      const name = camName(f);
      const posed = withPoses(f);
      const fc = frameContext(app);
      const { entry: cam, notes: n } = solveFrame({ ...f, aspect: st.aspect, name }, fc);
      posed();
      app.world.cameras = app.world.cameras.filter((c) => c.name !== name && c.name !== f.cam);
      app.world.cameras.push(cam);
      f.cam = name;
      notes.set(f.id, n);
    }
    app.rebuildItems();
  }
  function withPoses(f) {
    const back = [];
    for (const p of f.poses || []) { const c = app.world.characters.find((x) => x.name === p.name); if (c && c.pose !== p.pose) { back.push([c, c.pose]); c.pose = p.pose; } }
    if (back.length) app.rebuildItems();
    return () => { if (back.length) { back.forEach(([c, p]) => (c.pose = p)); app.rebuildItems(); } };
  }
  function refsFor(f, fc) {
    const ctx = app.camCtx();
    const cam = app.world.cameras.find((c) => c.name === f.cam);
    const subject = fc.chars.find((c) => c.name === f.subject) || fc.chars[0] || null;
    return { subject, camP: cam ? camPosition(cam, ctx) : app.viewCam.position.clone(), camT: cam ? lookTarget(cam, ctx) : app.orbit.target.clone(), fc };
  }
  function applySceneLook(i) {
    const s = st.plan.scenes[i];
    const id = s.light || "natural";
    if (s.lookApplied === id) return;
    const first = sceneFrames(i)[0];
    const fc = frameContext(app);
    const refs = first ? refsFor(first, fc) : { subject: fc.chars[0] || null, camP: app.viewCam.position.clone(), camT: app.orbit.target.clone(), fc };
    const w = app.world;
    const n = applyLighting(w, id, refs, { env: true, lights: lightScope(id) !== "subject" });
    app.setWorld(w, { keepCamera: true, resetHistory: false });
    s.lookApplied = id;
    if (n.length) setStatus(n[0]);
  }
  // Per-frame lighting / poses for the render only; the scene is restored afterwards.
  function frameOverrides(f) {
    const s = st.plan.scenes[f.scene];
    const look = s.light || "natural";
    const pattern = f.light && lightScope(f.light) === "subject" ? f.light : !f.light && lightScope(look) === "subject" ? look : null;
    const envLook = f.light && lightScope(f.light) === "scene" && f.light !== look ? f.light : null;
    let snap = null, savedLights = null;
    if (envLook) {
      snap = JSON.stringify(app.world);
      const w = app.world;
      applyLighting(w, envLook, refsFor(f, frameContext(app)), { env: true });
      app.setWorld(w, { keepCamera: true, resetHistory: false });
    }
    const posed = withPoses(f);
    if (pattern) {
      savedLights = clone(app.world.lights);
      applyLighting(app.world, pattern, refsFor(f, frameContext(app)), { env: false, prefix: FRAME_RIG });
      app.rebuildItems();
    }
    return () => {
      if (snap) { app.setWorld(JSON.parse(snap), { keepCamera: true, resetHistory: false }); return; }
      if (savedLights) { app.world.lights = savedLights; app.rebuildItems(); }
      posed();
    };
  }
  function renderFrames(list) {
    for (const f of list) {
      let cam = app.world.cameras.find((c) => c.name === f.cam);
      if (!cam) { solveFrames([f]); cam = app.world.cameras.find((c) => c.name === f.cam); }
      if (!cam) continue;
      const restore = frameOverrides(f);
      cam = app.world.cameras.find((c) => c.name === f.cam) || cam;
      try {
        const c = renderShot({ scene: app.scene, entry: cam, ctx: app.camCtx(), height: 432, labels: st.labels ? app.labelsForRender() : [], exposure: app.renderer.toneMappingExposure });
        renders.set(f.id, c.toDataURL("image/jpeg", 0.85));
      } finally { restore(); }
    }
    drawOverlay();
    refreshThumbs();
  }

  // ---------- overlay: the board itself ----------
  function drawOverlay() {
    if (!overlay) { overlay = h("div", { id: "board" }); app.stageEl.append(overlay); }
    const p = st.plan;
    overlay.hidden = app.ui.mode !== "board" || !st.showBoard || !p || !p.frames.length;
    if (overlay.hidden) return;
    const multi = p.scenes.length > 1;
    overlay.replaceChildren(
      h("div", { className: "boardHead" },
        h("b", {}, `⚡ ${p.title || app.world.title || "Board"}`), h("span", { className: "note" }, `${p.frames.length} frame${p.frames.length === 1 ? "" : "s"} · ${st.aspect}${multi ? ` · ${p.scenes.length} scenes` : ""}`), h("span", { className: "grow" }),
        h("button", { onclick: () => { st.showBoard = false; drawOverlay(); renderPanel(panelEl); } }, "🧊 3D view"),
        h("button", { title: "CSV shot list for a spreadsheet", onclick: exportCSV }, "⬇ Shot list"),
        h("button", { className: "primary", onclick: exportStoryboard }, "⬇ Storyboard")),
      p.logline ? h("div", { className: "boardLog note" }, p.logline) : null,
      ...p.scenes.map((s, i) => {
        const fs = sceneFrames(i);
        if (!fs.length && !multi) return null;
        return h("section", { className: "boardScene" + (i === st.active ? " active" : "") },
          multi ? h("div", { className: "boardSceneHead", onclick: () => switchScene(i) },
            h("b", {}, `Scene ${i + 1} · ${s.title}`), h("span", { className: "note" }, `${entry("light", s.light)?.name || "Scene light"} · ${fs.length} frame${fs.length === 1 ? "" : "s"}`),
            i === st.active ? h("span", { className: "chip on" }, "in 3D now") : s.built ? h("span", { className: "chip" }, "click to open") : h("span", { className: "chip" }, "not built")) : null,
          h("div", { className: "boardGrid" }, fs.map(card)));
      }));
  }
  function card(f) {
    const n = frameNo(f), url = renders.get(f.id), sc = st.plan.scenes[f.scene];
    const warn = notes.get(f.id) || [];
    return h("figure", { className: "boardCard glass" + (st.sel === f.id ? " sel" : ""), "data-id": f.id, onclick: () => selectFrame(f) },
      url ? h("img", { src: url, alt: `Frame ${n}` }) : h("div", { className: "boardEmpty" }, sc.built ? h("button", { onclick: (e) => { e.stopPropagation(); renderScene(f.scene); } }, "⟳ Render") : "Not built yet"),
      h("figcaption", {},
        h("b", {}, `${pad(n)} · ${[label("size", f.size), entry("angle", f.angle)?.name, entry("view", f.view)?.name].filter(Boolean).join(" · ")}`),
        h("span", { className: "note" }, [f.subject ? `${f.subject}${f.other && entry("view", f.view)?.rel ? " ↔ " + f.other : ""}` : "", f.comp !== "auto" ? entry("comp", f.comp)?.name : "", f.light ? entry("light", f.light)?.name : "", f.move !== "static" ? entry("move", f.move)?.name : ""].filter(Boolean).join(" · ")),
        f.beat ? h("span", { className: "beat" }, f.beat) : null,
        f.dialogue ? h("span", { className: "dlg" }, `“${f.dialogue}”`) : null,
        warn.length ? h("span", { className: "warn" }, "⚠ " + warn.join(" ")) : null),
      h("div", { className: "boardBtns" },
        h("button", { title: "Open in the Pre-visualizer and look through it", onclick: (e) => { e.stopPropagation(); openFrame(f); } }, "🎬 Open"),
        h("button", { title: "Re-frame from the shot spec (after you moved people)", onclick: (e) => { e.stopPropagation(); reframe(f); } }, "↻"),
        h("button", { className: "danger", title: "Remove this frame", onclick: (e) => { e.stopPropagation(); removeFrame(f); } }, "✕")));
  }
  function selectFrame(f, { toggle = true } = {}) {
    st.sel = toggle && st.sel === f?.id ? null : f?.id || null;
    if (st.sel && f.scene === st.active) {
      const it = app.items.find((i) => i.entry.name === f.cam);
      if (it) { app.previewItem = it; app.refreshChrome(); }
    }
    markSelection();
    if (st.sel) document.querySelector(`.frameRow[data-id="${f.id}"]`)?.scrollIntoView({ block: "nearest" });
  }
  // Update highlight + search hint in place (keeps focus in the search box / beat field).
  function markSelection() {
    document.querySelectorAll(".frameRow").forEach((r) => r.classList.toggle("on", r.dataset.id === st.sel));
    document.querySelectorAll("#board .boardCard").forEach((c) => c.classList.toggle("sel", c.dataset.id === st.sel));
    searchBox?.refreshHint();
  }
  async function reframe(f) {
    if (f.scene !== st.active) await switchScene(f.scene);
    if (!st.plan.scenes[f.scene].built) return;
    solveFrames([f]); await tick(); renderFrames([f]); app.commit(); save();
  }
  async function openFrame(f) {
    if (f.scene !== st.active) await switchScene(f.scene);
    if (!app.world.cameras.some((c) => c.name === f.cam) && st.plan.scenes[f.scene].built) solveFrames([f]);
    app.setAppMode("previs");
    const it = app.items.find((i) => i.entry.name === f.cam);
    if (it) { app.select(it); app.enterShotView(it); }
  }

  // ---------- exports ----------
  async function exportStoryboard() {
    const p = st.plan;
    if (!p?.frames.length) return app.notify({ title: "Nothing to export yet", body: "Plan or generate a board first." });
    setStatus("Preparing the storyboard…");
    const c = await storyboardCanvas();
    c.toBlob((b) => app.download(`${slugOf(p.title || app.world.title)}-storyboard.png`, b));
    setStatus("Storyboard exported.");
  }
  async function storyboardCanvas() {
    const p = st.plan;
    await renderEverything();
    const aspect = ASPECTS[st.aspect] || 16 / 9;
    const cols = p.frames.length <= 4 ? 2 : 3, W = 560, IH = Math.round(W / aspect), TH = 116, G = 24, M = 36, HEAD = 96;
    const rows = Math.ceil(p.frames.length / cols);
    const c = document.createElement("canvas");
    c.width = M * 2 + cols * W + (cols - 1) * G; c.height = HEAD + M + rows * (IH + TH + G);
    const g = c.getContext("2d");
    g.fillStyle = "#0e1017"; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#ffffff"; g.font = "700 30px Inter, system-ui, sans-serif"; g.fillText(p.title || app.world.title || "Storyboard", M, 50);
    g.fillStyle = "#9aa3b5"; g.font = "16px Inter, system-ui, sans-serif"; g.fillText((p.logline || "").slice(0, 150), M, 78);
    const imgs = await Promise.all(p.frames.map((f) => new Promise((res) => { const u = renders.get(f.id); if (!u) return res(null); const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = u; })));
    p.frames.forEach((f, i) => {
      const x = M + (i % cols) * (W + G), y = HEAD + Math.floor(i / cols) * (IH + TH + G);
      g.fillStyle = "#1a1d28"; g.fillRect(x, y, W, IH + TH - 8);
      if (imgs[i]) g.drawImage(imgs[i], x, y, W, IH); else { g.fillStyle = "#444"; g.fillText("not rendered", x + 20, y + 30); }
      g.fillStyle = "rgba(0,0,0,.6)"; g.fillRect(x + 8, y + 8, 46, 26); g.fillStyle = "#fff"; g.font = "700 16px Inter, system-ui, sans-serif"; g.fillText(pad(i + 1), x + 17, y + 27);
      let ty = y + IH + 24;
      g.fillStyle = "#ffcf8a"; g.font = "600 15px Inter, system-ui, sans-serif";
      g.fillText(`${describeSpec(f)}${f.subject ? " — " + f.subject : ""}`.slice(0, 74), x + 12, ty);
      g.fillStyle = "#e8ebf2"; g.font = "15px Inter, system-ui, sans-serif";
      for (const line of wrap(g, f.beat || "", W - 24).slice(0, 2)) { ty += 21; g.fillText(line, x + 12, ty); }
      if (f.dialogue) { g.fillStyle = "#9fc4ff"; g.font = "italic 14px Inter, system-ui, sans-serif"; ty += 21; g.fillText(`“${f.dialogue}”`.slice(0, 80), x + 12, ty); }
      if (st.plan.scenes.length > 1) { g.fillStyle = "#7c8496"; g.font = "12px Inter, system-ui, sans-serif"; g.fillText(`Scene ${f.scene + 1} · ${f.seconds}s`, x + W - 110, y + IH + 24); }
    });
    return c;
  }
  function wrap(g, text, max) {
    const out = []; let line = "";
    for (const w of text.split(/\s+/)) { const t = line ? line + " " + w : w; if (g.measureText(t).width > max && line) { out.push(line); line = w; } else line = t; }
    if (line) out.push(line);
    return out;
  }
  function exportCSV() {
    const p = st.plan;
    if (!p?.frames.length) return;
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["#", "Scene", "Beat", "Shot size", "Angle", "Viewpoint", "Subject", "Other", "Composition", "Lighting", "Move", "Lens mm", "Seconds", "Dialogue"].map(q).join(",")];
    p.frames.forEach((f, i) => {
      const cam = f.scene === st.active ? app.world.cameras.find((c) => c.name === f.cam) : null;
      rows.push([i + 1, `${f.scene + 1}. ${p.scenes[f.scene]?.title || ""}`, f.beat, entry("size", f.size)?.name, entry("angle", f.angle)?.name, entry("view", f.view)?.name, f.subject, f.other, entry("comp", f.comp)?.name,
        entry("light", f.light || p.scenes[f.scene]?.light)?.name, entry("move", f.move)?.name, f.lens_mm || cam?.focal_mm || "", f.seconds, f.dialogue].map(q).join(","));
    });
    app.download(`${slugOf(p.title || app.world.title)}-shot-list.csv`, new Blob([rows.join("\n")], { type: "text/csv" }));
  }
  function sendToVideo() {
    const fs = sceneFrames(st.active).filter((f) => app.world.cameras.some((c) => c.name === f.cam));
    if (!fs.length) return app.notify({ title: "No frames in this scene yet", body: "Render the board first." });
    let t = 0;
    const cuts = fs.map((f) => { const c = { t: Math.round(t * 100) / 100, camera: f.cam }; t += f.seconds || 3; return c; });
    app.world.timeline = { duration: Math.max(1, Math.round(t * 100) / 100), cuts };
    for (const f of fs) { const cam = app.world.cameras.find((c) => c.name === f.cam); if (cam) cam.move_seconds = f.seconds || 3; }
    app.commit();
    app.setAppMode("video");
    app.notify({ title: "🎞 Board sent to Video", body: `${fs.length} cuts (${Math.round(t)} s) with each frame's camera move. Add character actions, then render.` });
  }

  // ---------- side panel ----------
  function refreshRead() {
    clearTimeout(readTimer);
    readTimer = setTimeout(() => {
      const t = st.text.trim();
      if (!t && !st.images.length) { quickRead = ""; }
      else {
        const p = offlinePlan(t, { frames: st.count, imageCount: st.images.length });
        const names = [...new Set(p.scenes.flatMap((s) => s.characters.map((c) => c.name)))];
        const tags = [...moodTags(t).keys()].slice(0, 4);
        quickRead = `${p.scenes.length} scene${p.scenes.length > 1 ? "s" : ""}${names.length ? " · " + names.join(", ") : ""}${tags.length ? " · " + tags.join(", ") : ""}${st.images.length ? ` · ${st.images.length} image${st.images.length > 1 ? "s" : ""}` : ""}`;
      }
      const el = document.getElementById("quickRead");
      if (el) el.textContent = quickRead ? "Quick read: " + quickRead : "";
    }, 250);
  }
  function refreshThumbs() {
    document.querySelectorAll(".frameRow").forEach((row) => {
      const u = renders.get(row.dataset.id), img = row.querySelector("img.fthumb");
      if (img && u) img.src = u;
    });
  }
  function chip(f, cat, text, title, dim = false) {
    return h("button", { className: "fchip" + (dim ? " dim" : ""), title: title || `${entry(cat, f[FIELD[cat]])?.name || ""}: ${entry(cat, f[FIELD[cat]])?.desc || ""}`, onclick: (e) => {
      e.stopPropagation();
      openPicker(h, e.currentTarget, { cat, current: f[FIELD[cat]], allowNone: cat === "light" ? "Scene look (no override)" : null, onPick: (v) => updateFrame(f, { [FIELD[cat]]: v }) });
    } }, text);
  }
  function frameRow(f) {
    const v = entry("view", f.view);
    const sc = st.plan.scenes[f.scene];
    const people = (sc?.characters || []).map((c) => [c.name, c.name, c.type]);
    const lens = [[null, "Auto lens"], ...[14, 18, 24, 28, 35, 40, 50, 65, 85, 100, 135].map((m) => [m, `${m} mm`])];
    return h("div", { className: "frameRow" + (st.sel === f.id ? " on" : ""), "data-id": f.id, onclick: () => selectFrame(f) },
      h("span", { className: "fnum" }, pad(frameNo(f))),
      renders.get(f.id) ? h("img", { className: "fthumb", src: renders.get(f.id), alt: "" }) : h("span", { className: "fthumb empty" }, "▢"),
      h("div", { className: "fmain" },
        h("input", { className: "fbeat", value: f.beat, placeholder: "What happens in this frame…", onclick: (e) => e.stopPropagation(), onfocus: () => { if (st.sel !== f.id) selectFrame(f, { toggle: false }); }, onchange: (e) => { f.beat = e.target.value; save(); drawOverlay(); } }),
        h("div", { className: "fchips" },
          chip(f, "size", label("size", f.size)), chip(f, "angle", ANGLE_SHORT[f.angle] || f.angle), chip(f, "view", VIEW_SHORT[f.view] || v?.name),
          v?.rel === "two" || v?.rel === "group" ? null : h("button", { className: "fchip who", title: "Who the shot is on", onclick: (e) => { e.stopPropagation(); openPicker(h, e.currentTarget, { options: people, current: f.subject, allowNone: "Nobody (the set / an object)", onPick: (val) => updateFrame(f, { subject: val }) }); } }, "👤 " + (f.subject || "set")),
          v?.rel && v.rel !== "group" && v.rel !== "two" ? h("button", { className: "fchip who", title: v.rel === "pov" ? "Whose eyes we look through" : "The other person", onclick: (e) => { e.stopPropagation(); openPicker(h, e.currentTarget, { options: people.filter((x) => x[0] !== f.subject), current: f.other, onPick: (val) => updateFrame(f, { other: val }) }); } }, (v.rel === "pov" ? "👁 " : "↔ ") + (f.other || "auto")) : null,
          chip(f, "comp", f.comp === "auto" ? "🖼" : "🖼 " + entry("comp", f.comp)?.name, f.comp === "auto" ? "Composition: auto (thirds with lead room for singles). Click to change." : null, f.comp === "auto"),
          chip(f, "light", f.light ? "💡 " + entry("light", f.light)?.name : "💡", f.light ? null : "Lighting: the scene look. Click to light just this frame differently.", !f.light),
          chip(f, "move", f.move === "static" ? "🎞" : "🎞 " + entry("move", f.move)?.name, f.move === "static" ? "Camera move: static. Click to pick a move for video." : null, f.move === "static"),
          h("button", { className: "fchip" + (f.lens_mm ? "" : " dim"), title: "Lens: auto picks the focal length that fits the shot size", onclick: (e) => { e.stopPropagation(); openPicker(h, e.currentTarget, { options: lens, current: f.lens_mm, onPick: (val) => updateFrame(f, { lens_mm: val }) }); } }, f.lens_mm ? `${f.lens_mm}mm` : "mm"))),
      h("div", { className: "fbtns" },
        h("button", { title: "Move up", onclick: (e) => { e.stopPropagation(); moveFrame(f, -1); } }, "↑"),
        h("button", { title: "Move down", onclick: (e) => { e.stopPropagation(); moveFrame(f, 1); } }, "↓"),
        h("button", { className: "danger", title: "Remove", onclick: (e) => { e.stopPropagation(); removeFrame(f); } }, "✕")));
  }
  function onLibPick(r) {
    if (r.cat === "coverage") return addCoverage(r.id);
    const f = selFrame();
    if (f) return updateFrame(f, { [FIELD[r.cat]]: r.id });
    if (r.cat === "size" || r.cat === "angle" || r.cat === "view") return addFrame({ [FIELD[r.cat]]: r.id });
    const p = ensurePlan();
    if (r.cat === "light") {
      p.scenes[st.active].light = r.id; p.scenes[st.active].lookApplied = null;
      for (const g of sceneFrames(st.active)) renders.delete(g.id);
      setStatus(`Scene look: ${r.e.name}.`);
      if (p.scenes[st.active].built && sceneFrames(st.active).length) renderScene(st.active);
      else if (p.scenes[st.active].built) { applySceneLook(st.active); app.commit(); }
      renderPanel(panelEl); save();
      return;
    }
    const fs = sceneFrames(st.active);
    if (!fs.length) return addFrame({ [FIELD[r.cat]]: r.id });
    fs.forEach((g) => { g[FIELD[r.cat]] = r.id; renders.delete(g.id); });
    setStatus(`${r.e.name} on all ${fs.length} frames of this scene.`);
    afterEdit(fs);
  }
  function renderPanel(lib) {
    if (!lib) return;
    panelEl = lib;
    const p = st.plan;
    const w = app.world;
    const seg = h("div", { className: "seg modeSeg" },
      h("button", { className: st.mode === "story" ? "on" : "", onclick: () => { st.mode = "story"; renderPanel(lib); save(); } }, "✍️ Story / prompt / images"),
      h("button", { className: st.mode === "scene" ? "on" : "", onclick: () => { st.mode = "scene"; renderPanel(lib); save(); } }, "🎬 Current scene"));
    const parts = [h("h3", {}, "⚡ Quick Board"), seg];

    if (st.mode === "story") {
      const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", multiple: true, hidden: true, onchange: (e) => { if (e.target.files.length) addImages(e.target.files); e.target.value = ""; } });
      parts.push(
        h("textarea", { className: "promptText storyText", rows: 5, placeholder: "Paste a story, a script, a scene or just a prompt. English or Hinglish.\ne.g. Ravi and Meera sit at a dining table at night. Meera says she is leaving. Later, Meera walks alone on a rainy neon street.", value: st.text, oninput: (e) => { st.text = e.target.value; refreshRead(); save(); } }),
        h("div", { className: "btns imgRow" }, h("button", { onclick: () => file.click(), disabled: st.images.length >= 5 }, "🖼 Add images"), file,
          ...st.images.map((im, i) => h("span", { className: "chip imgChip", title: `Image ${i + 1}: ${im.name}` }, h("img", { src: im.dataUrl }), h("b", { onclick: () => { st.images.splice(i, 1); refreshRead(); renderPanel(lib); } }, "✕"))),
          !st.images.length ? h("span", { className: "note" }, "Locations, characters or mood references (up to 5)") : null),
        h("div", { id: "quickRead", className: "note quickRead" }, quickRead ? "Quick read: " + quickRead : ""),
        h("div", { className: "optRow" }, h("span", { className: "note" }, "Frames"), h("div", { className: "seg small" }, COUNTS.map(([n, l]) => h("button", { className: st.count === n ? "on" : "", onclick: () => { st.count = n; refreshRead(); renderPanel(lib); save(); } }, l)))),
        h("div", { className: "optRow" }, h("span", { className: "note" }, "Sets"), h("div", { className: "seg small" }, ["quick", "detailed"].map((d) => h("button", { className: app.ui.detail === d ? "on" : "", onclick: () => { app.setDetail(d); renderPanel(lib); } }, d === "quick" ? "⚡ Quick" : "▦ Detailed")))),
        h("button", { className: "primary big", style: "width:100%;margin-top:8px", disabled: working || app.busy, onclick: () => planStory({ build: true }) }, "✨ Plan & build board"),
        h("div", { className: "btns", style: "justify-content:space-between" },
          h("button", { className: "link", disabled: working || app.busy, onclick: () => planStory({ build: false }) }, "📝 Plan only (edit before building)"),
          p && p.scenes.some((s) => !s.built) ? h("button", { className: "link", onclick: buildAll }, "🛠 Build board") : null));
    } else {
      const cs = chars();
      const sug = suggest({ text: st.note, world: w });
      parts.push(
        h("div", { className: "note" }, w.title ? `From “${w.title}” · ${cs.length} character${cs.length === 1 ? "" : "s"}${w.crowds?.length ? ` · ${w.crowds.length} crowd${w.crowds.length > 1 ? "s" : ""}` : ""}` : "Build or open a scene first (or switch to Story)."),
        cs.length ? app.selectField("Subject A", cs.map((c) => [c, c]), () => subjects()[0], (v) => { st.subjA = v; save(); }) : null,
        cs.length > 1 ? app.selectField("Subject B", cs.map((c) => [c, c]), () => subjects()[1], (v) => { st.subjB = v; save(); }) : null,
        h("textarea", { className: "promptText", rows: 2, placeholder: "What happens here? (optional, makes suggestions smarter)", value: st.note, oninput: (e) => { st.note = e.target.value; save(); }, onchange: () => renderPanel(lib) }),
        h("div", { className: "sub" }, "✨ Smart picks"),
        h("div", { className: "coverChips" }, [...sug.coverage.slice(0, 4), ...COVERAGE.filter((c) => !sug.coverage.slice(0, 4).includes(c))].map((c, i) =>
          h("button", { className: "coverChip" + (i < Math.min(4, sug.coverage.length) ? " top" : ""), title: c.desc, disabled: !w.title, onclick: () => addCoverage(c.id) }, `${c.icon} ${c.name}`, h("small", {}, ` ${c.frames.length}`)))),
        h("div", { className: "btns" }, h("button", { disabled: working || app.busy || !w.title, onclick: suggestForScene }, app.agent?.mode === "offline" ? "✨ Auto-pick shots" : "✨ Suggest shots with AI")));
    }

    // shared: shot library search + the shot list
    const search = searchBox = makeSearch(h, {
      cats: ["coverage", "size", "angle", "view", "comp", "light", "move"],
      placeholder: "🔎 Search shots, angles, composition, lighting, moves…",
      onPick: onLibPick,
      context: () => ({ text: st.mode === "story" ? st.text : st.note, world: app.world, people: st.plan?.scenes[st.active]?.characters.length ?? app.world.characters.length }),
      hint: () => { const f = selFrame(); return f ? `Applies to frame ${pad(frameNo(f))}. Click it again to deselect.` : "Sizes, angles and views add a frame · lighting sets the scene look · composition and moves apply to every frame of this scene · click a frame to edit only that one."; },
    });
    parts.push(h("div", { className: "sub" }, "Shot library"), search.el);

    if (p?.frames.length) {
      const multi = p.scenes.length > 1;
      const list = h("div", { className: "frameList" });
      p.scenes.forEach((s, i) => {
        const fs = sceneFrames(i);
        if (multi) list.append(h("div", { className: "sceneHead" + (i === st.active ? " on" : ""), onclick: () => switchScene(i) },
          h("b", {}, `Scene ${i + 1} · ${s.title}`),
          h("button", { className: "fchip", title: "Scene lighting look", onclick: (e) => { e.stopPropagation(); openPicker(h, e.currentTarget, { cat: "light", current: s.light, onPick: (v) => { s.light = v || "natural"; s.lookApplied = null; fs.forEach((f) => renders.delete(f.id)); if (i === st.active && s.built) renderScene(i); renderPanel(lib); save(); } }); } }, "💡 " + (entry("light", s.light)?.name || "Scene light")),
          s.built ? null : h("span", { className: "chip" }, "not built")));
        fs.forEach((f) => list.append(frameRow(f)));
      });
      parts.push(
        h("div", { className: "sub" }, `Shot list · ${p.frames.length} frame${p.frames.length > 1 ? "s" : ""}`),
        !multi ? h("div", { className: "btns" }, h("button", { className: "fchip", onclick: (e) => openPicker(h, e.currentTarget, { cat: "light", current: p.scenes[0].light, onPick: (v) => onLibPick({ cat: "light", id: v || "natural", e: entry("light", v || "natural") }) }) }, "💡 Scene look: " + (entry("light", p.scenes[0].light)?.name || "Scene light"))) : null,
        list);
    } else parts.push(h("div", { className: "note emptyList" }, st.mode === "story" ? "Your shots appear here after planning. You can also pick shots from the library above." : "Pick smart coverage or search the library to add shots."));

    parts.push(
      app.selectField("Aspect", [["16:9", "16:9"], ["2.39:1", "2.39:1 scope"], ["4:3", "4:3"], ["1:1", "1:1"], ["9:16", "9:16 vertical"]], () => st.aspect, (v) => { st.aspect = v; for (const f of st.plan?.frames || []) renders.delete(f.id); save(); if (activeScene()?.built && sceneFrames(st.active).length) renderScene(st.active, { resolve: true }); }),
      app.toggleField("Character names on frames", () => st.labels, (v) => { st.labels = v; save(); }));
    if (p?.frames.length && activeScene()?.built) parts.push(h("button", { className: "primary big", style: "width:100%;margin-top:8px", disabled: working, onclick: () => renderScene(st.active, { resolve: true }) }, `⚡ Re-frame & render ${p.scenes.length > 1 ? "this scene" : "board"} (${sceneFrames(st.active).length})`));
    parts.push(h("div", { id: "boardStatus", className: "note", style: "min-height:18px;margin-top:8px" }, st.status));
    if (p?.frames.length) parts.push(
      h("div", { className: "sub" }, "This board"),
      h("div", { className: "btns" },
        h("button", { onclick: () => { st.showBoard = !st.showBoard; drawOverlay(); renderPanel(lib); } }, st.showBoard ? "🧊 Show 3D" : "▦ Show board"),
        h("button", { onclick: exportStoryboard }, "⬇ Storyboard PNG"),
        h("button", { onclick: exportCSV }, "⬇ Shot list CSV"),
        h("button", { onclick: () => app.openPackDialog(sceneFrames(st.active).map((f) => f.cam).filter(Boolean)) }, "🎬 Shot pack"),
        h("button", { onclick: sendToVideo }, "🎞 Send to Video"),
        h("button", { className: "danger", onclick: () => { if (!confirmClear()) return; } }, "🗑 Clear board")));
    lib.replaceChildren(...parts.filter(Boolean));
  }
  let clearArmed = 0;
  function confirmClear() {
    if (Date.now() - clearArmed > 2500) { clearArmed = Date.now(); setStatus("Press 🗑 Clear board again to remove all frames (the 3D set stays)."); return false; }
    const keepWorld = app.world;
    keepWorld.cameras = keepWorld.cameras.filter((c) => !c.name.startsWith(PREFIX));
    app.rebuildItems(); app.commit();
    st.plan = null; st.sel = null; renders.clear(); notes.clear();
    setStatus("Board cleared."); renderPanel(panelEl); drawOverlay(); save();
    return true;
  }

  return {
    get busy() { return working; },
    enter() { drawOverlay(); const fs = sceneFrames(st.active); if (activeScene()?.built && fs.length && fs.some((f) => !renders.has(f.id))) renderScene(st.active); },
    leave() { if (overlay) overlay.hidden = true; },
    renderPanel, refreshPanel() { if (panelEl && app.ui.tab === "board") renderPanel(panelEl); },
    renameCharacter(old, name) {
      for (const sc of st.plan?.scenes || []) for (const c of sc.characters) if (c.name === old) c.name = name;
      for (const f of st.plan?.frames || []) { if (f.subject === old) f.subject = name; if (f.other === old) f.other = name; for (const p of f.poses || []) if (p.name === old) p.name = name; }
      if (st.subjA === old) st.subjA = name; if (st.subjB === old) st.subjB = name;
      save();
    },
    renameCamera(old, name) { for (const f of st.plan?.frames || []) if (f.cam === old) f.cam = name; save(); },
    save, load, restore, snapshot, reset() { load(null); }, remove(pid) { try { localStorage.removeItem(KEY(pid)); } catch {} }, keyOf: KEY,
    planStory, setPlan, buildAll, addCoverage, addFrame, renderScene, exportStoryboard, exportCSV, sendToVideo, switchScene, storyboardCanvas, describeSpec,
    setText(t) { st.text = t; st.mode = "story"; refreshRead(); renderPanel(panelEl); },
    get frames() { return st.plan?.frames || []; }, get plan() { return st.plan; }, renders, state: st,
    // compatibility with older callers
    generate: () => (st.mode === "story" ? planStory({ build: true }) : renderScene(st.active, { resolve: true })),
    exportBoard: exportStoryboard,
  };
}
