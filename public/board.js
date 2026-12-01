// ⚡ Quick Board: photo or text → a world → a whole board of camera angles in one go.
import * as THREE from "three";
import { renderShot, shotSheet } from "./render.js";
import { describeShot } from "./export-pack.js";

export const BOARD_SHOTS = [
  ["wide", "front_wide", "Wide master", true], ["two", "front_medium", "Two-shot / medium", true],
  ["ots_a", "ots_a", "OTS on A", true], ["ots_b", "ots_b", "OTS on B", true],
  ["cu_a", "front_close", "Close-up A", true], ["cu_b", "front_close", "Close-up B", false],
  ["high", "high_45", "High angle", false], ["low", "low_angle", "Low angle", false],
  ["top", "top_wide", "Top down", false], ["side", "side_follow", "Profile / side", false],
  ["back", "back_medium", "From behind", false], ["turn", null, "Turnaround · 8 angles of the subject", false],
];
const PREFIX = "▣ ";

export function initBoard(app) {
  const { h } = app;
  const st = {
    prompt: "", image: null, useCurrent: true, aspect: "16:9", labels: true, subject: "",
    shots: new Set(BOARD_SHOTS.filter((s) => s[3]).map((s) => s[0])), frames: [], status: "", showBoard: true,
  };
  let overlay = null, panelEl = null;

  const boardCams = () => app.world.cameras.filter((c) => c.name.startsWith(PREFIX));
  function setStatus(t) { st.status = t; const el = document.getElementById("boardStatus"); if (el) el.textContent = t; }

  async function loadImage(file) {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, 1568 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    st.image = { dataUrl: c.toDataURL("image/jpeg", 0.88), blob: await new Promise((r) => c.toBlob(r, "image/jpeg", 0.88)) };
    st.useCurrent = false;
    if (!st.prompt) st.prompt = "Create a 3D scene from this";
    renderPanel(panelEl);
  }

  function makeCameras() {
    const w = app.world;
    w.cameras = w.cameras.filter((c) => !c.name.startsWith(PREFIX));
    app.rebuildItems();
    const chars = app.items.filter((i) => i.list === "characters");
    const A = chars.find((c) => c.entry.name === st.subject) || chars[0];
    const B = chars.find((c) => c !== A);
    const made = [];
    const push = (entry, label) => { if (!entry) return; entry.name = PREFIX + label; entry.aspect = st.aspect; if (!w.cameras.some((c) => c.name === entry.name)) { w.cameras.push(entry); made.push(entry); } };
    for (const [id, preset, label] of BOARD_SHOTS) {
      if (!st.shots.has(id)) continue;
      if (id === "turn") { turnaround(A).forEach((e) => push(e, e.name)); continue; }
      if ((id === "ots_a" || id === "ots_b" || id === "two") && chars.length < 2) { if (id === "two") push(app.presetFor("front_medium", A?.entry.name), "Medium"); continue; }
      if (id === "cu_a" && !A) continue;
      if (id === "cu_b" && !B) continue;
      const subject = id === "cu_b" || id === "ots_b" ? B?.entry.name : A?.entry.name;
      const name = id === "cu_a" ? `Close-up ${A.entry.name}` : id === "cu_b" ? `Close-up ${B.entry.name}` : id === "ots_a" ? `OTS on ${A.entry.name}` : id === "ots_b" ? `OTS on ${B.entry.name}` : label;
      push(app.presetFor(preset, id === "ots_b" ? A?.entry.name : subject), name);
    }
    app.rebuildItems();
    return made;
  }
  // Eight cameras around the subject at eye level (a character turnaround / object sheet).
  function turnaround(A) {
    const ctx = app.camCtx();
    let center, r, look = null, eye;
    if (app.selected && app.selected.list === "objects") {
      const box = new THREE.Box3().setFromObject(app.selected.obj);
      center = box.getCenter(new THREE.Vector3());
      r = Math.max(1.6, box.getSize(new THREE.Vector3()).length() * 1.1);
      eye = center.y;
    } else if (A) {
      center = ctx.heads.get(A.entry.name).clone().add(new THREE.Vector3(0, -0.6, 0));
      r = 2.6; look = A.entry.name; eye = center.y + 0.5;
    } else { center = app.orbit.target.clone(); r = 6; eye = center.y + 1.6; }
    const base = A ? A.entry.rot_y : 0;
    const names = ["Front", "Front ¾ right", "Right profile", "Back ¾ right", "Back", "Back ¾ left", "Left profile", "Front ¾ left"];
    return names.map((n, i) => {
      const a = THREE.MathUtils.degToRad(base + i * 45);
      const x = center.x + Math.sin(a) * r, z = center.z + Math.cos(a) * r;
      return { name: `Turn · ${n}`, x: app.round(x), y: app.round(eye - app.heightAt(x, z)), z: app.round(z), look_at: look, tx: app.round(center.x), ty: app.round(center.y - app.heightAt(center.x, center.z)), tz: app.round(center.z), focal_mm: 35, aspect: st.aspect, move: "static", move_seconds: 4 };
    });
  }
  function renderFrames() {
    const ctx = app.camCtx();
    const labels = st.labels ? app.labelsForRender() : [];
    const cams = boardCams();
    st.frames = cams.map((entry, i) => {
      const c = renderShot({ scene: app.scene, entry, ctx, height: 360, labels, exposure: app.renderer.toneMappingExposure });
      let type = "";
      try { type = describeShot({ world: app.world, entry, index: i, items: app.items, ctx, envRoot: app.envRoot, w: 1280, h: 720 }).info.shot_type; } catch {}
      return { name: entry.name, url: c.toDataURL("image/jpeg", 0.85), focal: entry.focal_mm, type };
    });
    st.showBoard = true;
    drawOverlay();
  }
  async function generate() {
    try {
      if (!st.useCurrent && (st.prompt.trim() || st.image)) {
        setStatus("Building the world…");
        await app.runAgent({ prompt: st.prompt.trim() || "Create a 3D scene from this", image: st.image, editing: false });
        st.image = null;
      } else if (!app.world.title) {
        setStatus("Describe a scene or attach a photo first.");
        return;
      }
      setStatus("Placing cameras…");
      const made = makeCameras();
      if (!made.length) { setStatus("No angles fit: add characters for close-ups and OTS, or pick wide / high / top / turnaround."); return; }
      app.previewItem = app.items.find((i) => i.entry === made[0]) || app.previewItem;
      app.commit();
      setStatus(`Rendering ${made.length} frames…`);
      await new Promise((r) => setTimeout(r, 30));
      renderFrames();
      setStatus(`${made.length} frames. Click a frame to open it in the Pre-visualizer.`);
      app.notify({ title: "⚡ Board ready", body: `${made.length} angles of “${app.world.title}”. Export the board, a shot pack for AI models, or send it to Video.`, ms: 5000 });
    } catch (err) { setStatus("⚠ " + err.message); }
    renderPanel(panelEl);
  }

  function drawOverlay() {
    if (!overlay) { overlay = h("div", { id: "board" }); app.stageEl.append(overlay); }
    overlay.hidden = !st.showBoard || !st.frames.length;
    overlay.replaceChildren(
      h("div", { className: "boardHead" }, h("b", {}, `⚡ ${app.world.title || "Board"}`), h("span", { className: "note" }, `${st.frames.length} frames · ${st.aspect}`), h("span", { className: "grow" }),
        h("button", { onclick: () => { st.showBoard = false; drawOverlay(); } }, "🧊 3D view"), h("button", { className: "primary", onclick: exportBoard }, "⬇ Board PNG")),
      h("div", { className: "boardGrid" }, st.frames.map((f, i) => h("figure", { className: "boardCard glass" },
        h("img", { src: f.url, alt: f.name, onclick: () => openInPrevis(f.name) }),
        h("figcaption", {}, h("b", {}, `${i + 1} · ${f.name.replace(PREFIX, "")}`), h("span", {}, `${f.focal}mm${f.type ? " · " + f.type : ""}`)),
        h("div", { className: "boardBtns" },
          h("button", { title: "Open in the Pre-visualizer and look through it", onclick: () => openInPrevis(f.name) }, "🎬 Open"),
          h("button", { title: "Re-render", onclick: () => { renderFrames(); } }, "↻"),
          h("button", { className: "danger", title: "Remove this angle", onclick: () => { app.world.cameras = app.world.cameras.filter((c) => c.name !== f.name); app.rebuildItems(); app.commit(); st.frames.splice(i, 1); drawOverlay(); } }, "✕"))))),
    );
  }
  function openInPrevis(name) {
    app.setAppMode("previs");
    const it = app.items.find((i) => i.entry.name === name);
    if (it) { app.select(it); app.enterShotView(it); }
  }
  async function exportBoard() {
    const cams = boardCams().length ? boardCams() : app.world.cameras;
    if (!cams.length) return app.notify({ title: "Nothing to export yet", body: "Generate a board first." });
    const c = shotSheet({ scene: app.scene, cameras: cams, ctx: app.camCtx(), getLabels: () => (st.labels ? app.labelsForRender() : []), exposure: app.renderer.toneMappingExposure });
    c.toBlob((b) => app.download(`${app.slug()}-board.png`, b));
  }
  function sendToVideo() {
    const cams = boardCams();
    if (!cams.length) return;
    app.world.timeline = { duration: cams.length * 3, cuts: cams.map((c, i) => ({ t: i * 3, camera: c.name })) };
    app.commit();
    app.setAppMode("video");
    app.notify({ title: "🎞 Board sent to Video", body: `${cams.length} cuts, 3 s each. Add character actions or camera keys, then render.` });
  }

  function renderPanel(lib) {
    if (!lib) return;
    panelEl = lib;
    const subj = app.world.characters.map((c) => [c.name, c.name]);
    const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true, onchange: (e) => { if (e.target.files[0]) loadImage(e.target.files[0]); } });
    const ta = h("textarea", { className: "promptText", rows: 3, placeholder: "e.g. Two detectives argue across a desk in a rainy 1940s office at night", value: st.prompt, oninput: (e) => { st.prompt = e.target.value; if (e.target.value.trim()) { st.useCurrent = false; useBox.checked = false; } } });
    const useBox = h("input", { type: "checkbox", checked: st.useCurrent, onchange: (e) => { st.useCurrent = e.target.checked; } });
    lib.replaceChildren(
      h("h3", {}, "⚡ Quick Board"),
      h("div", { className: "note" }, "Describe a scene or drop a location photo, pick the angles, and generate a whole board at once."),
      h("div", { className: "sub" }, "Scene"),
      ta,
      h("div", { className: "btns" }, h("button", { onclick: () => file.click() }, "🖼 Attach photo"), file,
        st.image ? h("span", { className: "chip" }, h("img", { src: st.image.dataUrl, style: "height:40px" }), h("b", { onclick: () => { st.image = null; renderPanel(lib); } }, "✕")) : null),
      h("label", { className: "toggle" }, app.world.title ? `Use the current scene (“${app.world.title}”)` : "Use the current scene", useBox),
      h("div", { className: "seg", style: "margin:6px 0" }, ["quick", "detailed"].map((d) => h("button", { className: app.ui.detail === d ? "on" : "", onclick: () => { app.setDetail(d); renderPanel(lib); } }, d === "quick" ? "⚡ Quick build" : "▦ Detailed build"))),
      h("div", { className: "sub" }, "Angles"),
      h("div", { className: "checkGrid" }, BOARD_SHOTS.map(([id, , label]) => h("label", { className: "check" }, h("input", { type: "checkbox", checked: st.shots.has(id), onchange: (e) => (e.target.checked ? st.shots.add(id) : st.shots.delete(id)) }), label))),
      subj.length ? app.selectField("Subject A", [["", "First character"], ...subj], () => st.subject, (v) => (st.subject = v)) : h("div", { className: "note" }, "Close-ups and OTS need characters; the AI adds them when your description has people."),
      app.selectField("Aspect", [["16:9", "16:9"], ["2.39:1", "2.39:1 scope"], ["4:3", "4:3"], ["1:1", "1:1"], ["9:16", "9:16 vertical"]], () => st.aspect, (v) => (st.aspect = v)),
      app.toggleField("Character names on frames", () => st.labels, (v) => (st.labels = v)),
      h("button", { className: "primary big", style: "width:100%;margin-top:10px", disabled: app.busy, onclick: generate }, "⚡ Generate board"),
      h("div", { id: "boardStatus", className: "note", style: "min-height:18px;margin-top:8px" }, st.status),
      st.frames.length ? h("div", {},
        h("div", { className: "sub" }, "This board"),
        h("div", { className: "btns" },
          h("button", { onclick: () => { st.showBoard = !st.showBoard; drawOverlay(); renderPanel(lib); } }, st.showBoard ? "🧊 Show 3D" : "▦ Show board"),
          h("button", { onclick: exportBoard }, "⬇ Board PNG"),
          h("button", { onclick: () => app.openPackDialog(boardCams().map((c) => c.name)) }, "🎬 Shot pack"),
          h("button", { onclick: sendToVideo }, "🎞 Send to Video"))) : null,
    );
  }

  return {
    enter() { drawOverlay(); },
    leave() { if (overlay) overlay.hidden = true; },
    renderPanel, refreshPanel() { if (panelEl && app.ui.tab === "board") renderPanel(panelEl); },
    exportBoard, generate, get frames() { return st.frames; }, state: st,
  };
}
