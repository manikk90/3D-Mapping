// 🎞 Video mode: a timeline with character actions, camera keyframes and cuts, played live
// in the viewport and rendered to WebM.
import * as THREE from "three";
import { ACTION_INFO, DEFAULT_DUR, evalCharacter, evalWalker, poseShotCamera, timelineDuration, cutAt, actionsEnd } from "./anim.js";
import { applyState, restState, gaitState, headPosition } from "./characters.js";
import { renderPass, sizeFor } from "./render.js";
import { ASPECTS } from "./cameras.js";

const SEATS = new Set(["chair", "sofa", "bed"]);
const R2D = THREE.MathUtils.radToDeg, D2R = THREE.MathUtils.degToRad;

export function initVideo(app) {
  const { h, round } = app;
  let t = 0, playing = false, follow = true, pick = null, dirty = true, panel = null, active = false;

  // ---------- evaluation ----------
  function evalCtx() {
    const positions = {};
    for (const c of app.world.characters) positions[c.name] = { x: c.x, z: c.z };
    const seats = app.world.objects.filter((o) => SEATS.has(o.kind));
    return {
      positions,
      seatNear(x, z) {
        let best = null, bd = 1.6;
        for (const s of seats) { const d = Math.hypot(s.x - x, s.z - z); if (d < bd) { bd = d; best = { x: s.x, z: s.z, rot: s.rot_y }; } }
        return best;
      },
    };
  }
  function applyTime(time) {
    const ctx = evalCtx();
    for (const it of app.items) {
      if (it.list === "characters") {
        const e = it.entry, k = it.obj.userData.k;
        const st = evalCharacter(e, time, k, ctx);
        it.obj.position.set(st.x, app.heightAt(st.x, st.z) + (e.y || 0), st.z);
        it.obj.rotation.y = D2R(st.rot);
        applyState(it.obj, st.st || restState(e, k));
      } else if (it.list === "crowds") {
        for (const m of it.obj.userData.members) {
          if (!m.walker) continue;
          const w = evalWalker(m, time, it.entry.radius);
          m.obj.position.set(w.x, app.heightAt(w.x, w.z), w.z);
          m.obj.rotation.y = D2R(w.rot);
          applyState(m.obj, gaitState(w.phase, m.obj.userData.k));
        }
      }
    }
  }
  const duration = () => timelineDuration(app.world);
  const liveCut = (time) => cutAt(app.world, time, app.previewItem?.entry.name);
  function poseLive(time) {
    const { camera, start } = liveCut(time);
    if (!camera) return null;
    const item = app.items.find((i) => i.entry === camera);
    if (app.shotView !== item) app.enterShotView(item);
    poseShotCamera(app.shotCam, camera, app.camCtx(), time, start);
    app.orbit.target.copy(new THREE.Vector3(0, 0, -1).applyQuaternion(app.shotCam.quaternion).multiplyScalar(3).add(app.shotCam.position));
    return item;
  }

  // ---------- transport ----------
  function seek(time) {
    t = Math.max(0, Math.min(duration(), time));
    applyTime(t);
    if (follow && app.world.cameras.length) poseLive(t);
    drawPlayhead();
  }
  function togglePlay() {
    if (!active) return;
    if (playing) { playing = false; drawTransport(); return; }
    if (t >= duration() - 0.01) t = 0;
    playing = true;
    if (follow && app.world.cameras.length) poseLive(t);
    drawTransport();
  }
  function tick(dt) {
    if (!active) return;
    if (playing) {
      t += dt;
      if (t >= duration()) { t = duration(); playing = false; drawTransport(); }
      applyTime(t);
      if (follow && app.world.cameras.length) poseLive(t);
      drawPlayhead();
    } else if (dirty) { dirty = false; applyTime(t); }
  }

  // ---------- picking targets for actions ----------
  function startAction(it, type) {
    const info = ACTION_INFO[type];
    if (!info.needs) return addAction(it, type, {});
    pick = { it, type };
    app.notify({ title: `${info.icon} ${info.label}`, body: info.hint + " Esc cancels.", ms: 4000 });
    app.stageEl.classList.add("picking");
  }
  function cancelPick() { if (!pick) return false; pick = null; app.stageEl.classList.remove("picking"); return true; }
  app.stageEl.addEventListener("pointerdown", (e) => {
    if (!pick || e.button !== 0 || e.target !== app.renderer.domElement) return;
    e.stopPropagation();
    const ray = app.pickAt(e);
    const { it, type } = pick;
    const need = ACTION_INFO[type].needs;
    if (need === "point") {
      const hit = app.surfaceHit(ray, it);
      if (hit) addAction(it, type, { x: round(hit.point.x), z: round(hit.point.z) });
    } else {
      const hits = ray.intersectObjects(app.scene.children, true);
      const owner = hits.map((x) => app.ownerOf(x.object)).find((o) => o && (need === "character" ? o.list === "characters" && o !== it : o.list === "objects" && SEATS.has(o.entry.kind)));
      if (!owner) { app.notify({ title: need === "character" ? "Click a character" : "Click a chair, sofa or bed", ms: 2500 }); return; }
      if (need === "character") addAction(it, type, { target: owner.entry.name });
      else addAction(it, type, { x: owner.entry.x, z: owner.entry.z });
    }
    cancelPick();
  }, true);

  function stateAt(e, time) { const it = app.items.find((i) => i.entry === e); return evalCharacter(e, time, it?.obj.userData.k || 1, evalCtx()); }
  function addAction(it, type, extra) {
    const e = it.entry;
    if (app.isLocked(it)) return app.lockedNote(it);
    e.actions ||= [];
    const start = round(Math.max(t, actionsEnd(e)), 2);
    let dur = DEFAULT_DUR[type] || 2;
    if (type === "walk_to" || type === "run_to") {
      const from = stateAt(e, start);
      dur = round(Math.max(0.6, Math.hypot(extra.x - from.x, extra.z - from.z) / (type === "run_to" ? 3.5 : 1.4)), 2);
    }
    e.actions.push({ type, start, dur, ...extra });
    e.actions.sort((a, b) => a.start - b.start);
    app.commit();
    dirty = true;
    app.notify({ title: `${ACTION_INFO[type].icon} ${ACTION_INFO[type].label} added`, body: `${e.name} · ${start}s → ${round(start + dur, 2)}s. Press Space to play.`, ms: 2500 });
  }

  // ---------- camera keys and cuts ----------
  function keyFrom(it, source) {
    const e = it.entry, ctx = app.camCtx();
    let pos, target, focal = e.focal_mm;
    if (source === "view") { pos = app.viewCam.position.clone(); target = app.orbit.object === app.viewCam ? app.orbit.target.clone() : app.viewCam.position.clone().add(app.viewCam.getWorldDirection(new THREE.Vector3())); }
    else if (app.shotView === it) { pos = app.shotCam.position.clone(); target = app.shotCam.position.clone().add(app.shotCam.getWorldDirection(new THREE.Vector3()).multiplyScalar(4)); }
    else { const cam = poseShotCamera(new THREE.PerspectiveCamera(), e, ctx, t, 0); pos = cam.position.clone(); target = cam.position.clone().add(cam.getWorldDirection(new THREE.Vector3()).multiplyScalar(4)); }
    e.keys ||= [];
    e.keys = e.keys.filter((k) => Math.abs(k.t - t) > 0.05);
    e.keys.push({ t: round(t, 2), x: round(pos.x), y: round(pos.y - app.heightAt(pos.x, pos.z)), z: round(pos.z), tx: round(target.x), ty: round(target.y - app.heightAt(target.x, target.z)), tz: round(target.z), focal });
    e.keys.sort((a, b) => a.t - b.t);
    if (e.keys.length >= 2 && e.look_at) app.notify({ title: "Camera aims at " + e.look_at, body: "Keyframes move the camera; it keeps aiming at the character. Set Look-at to Free point to keyframe the aim too.", ms: 4500 });
    app.commit();
    app.notify({ title: "◆ Camera key", body: `${e.name} at ${round(t, 2)} s (${e.keys.length} keys).`, ms: 2000 });
  }
  function keyAtPlayhead() {
    const it = app.selected?.list === "cameras" ? app.selected : app.shotView || app.previewItem;
    if (!it) return app.notify({ title: "Select a camera first", body: "Add one from the Cameras tab, then press K to keyframe it." });
    keyFrom(it, app.shotView === it ? "shot" : "view");
  }
  function cutTo(it) {
    const tl = (app.world.timeline ||= { duration: null, cuts: [] });
    tl.cuts = tl.cuts.filter((c) => Math.abs(c.t - t) > 0.05);
    tl.cuts.push({ t: round(t, 2), camera: it.entry.name });
    tl.cuts.sort((a, b) => a.t - b.t);
    app.commit();
    app.notify({ title: "✂ Cut", body: `${it.entry.name} is live from ${round(t, 2)} s.`, ms: 2000 });
  }

  // ---------- timeline panel ----------
  function ensurePanel() {
    if (panel) return panel;
    panel = h("div", { id: "timeline", className: "glass" });
    app.stageEl.append(panel);
    return panel;
  }
  let lane = null, playheadEl = null, timeEl = null;
  const pxPerSec = () => (lane ? lane.clientWidth / duration() : 50);
  function drawPlayhead() {
    if (!playheadEl || !lane) return;
    playheadEl.style.left = (t / duration()) * 100 + "%";
    if (timeEl) timeEl.textContent = `${t.toFixed(2)} / ${duration().toFixed(1)} s`;
  }
  function drawTransport() { const b = document.getElementById("tlPlay"); if (b) b.textContent = playing ? "⏸" : "▶"; }
  function refresh() {
    if (!active) return;
    dirty = true;
    const p = ensurePanel();
    const w = app.world, D = duration();
    timeEl = h("span", { className: "tlTime" });
    const camSel = h("select", { title: "Camera to cut to" }, w.cameras.map((c) => h("option", { value: c.name }, c.name)));
    const head = h("div", { className: "tlHead" },
      h("button", { title: "Go to start (Home)", onclick: () => seek(0) }, "⏮"),
      h("button", { id: "tlPlay", className: "primary", title: "Play / pause (Space)", onclick: togglePlay }, playing ? "⏸" : "▶"),
      timeEl,
      h("label", { className: "toggle", style: "margin:0 6px" }, h("input", { type: "checkbox", checked: follow, onchange: (e) => { follow = e.target.checked; if (!follow && app.shotView) app.exitShotView(); else seek(t); } }), "View live camera"),
      h("span", { className: "grow" }),
      w.cameras.length ? h("span", { className: "inline" }, camSel, h("button", { title: "Make this camera live from the playhead", onclick: () => { const it = app.items.find((i) => i.entry.name === camSel.value); if (it) cutTo(it); } }, "✂ Cut here")) : h("span", { className: "note" }, "Add a camera to cut and render"),
      h("button", { className: "primary", onclick: () => openRender() }, "⏺ Render video"),
    );
    lane = h("div", { className: "tlLanes" });
    const ruler = h("div", { className: "tlRuler" });
    const step = D > 30 ? 5 : D > 12 ? 2 : 1;
    for (let s = 0; s <= D + 1e-6; s += step) ruler.append(h("span", { style: `left:${(s / D) * 100}%` }, s + "s"));
    const seekFrom = (e) => { const r = lane.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * D); };
    ruler.onpointerdown = (e) => { seekFrom(e); const mv = (ev) => seekFrom(ev); addEventListener("pointermove", mv); addEventListener("pointerup", () => removeEventListener("pointermove", mv), { once: true }); };
    lane.append(ruler);
    const rowsWrap = h("div", { className: "tlRows" });
    // characters
    for (const it of app.items.filter((i) => i.list === "characters")) {
      const r = h("div", { className: "tlRow" + (app.selected === it ? " sel" : "") }, h("span", { className: "tlLabel", onclick: () => app.select(it) }, "🧍 " + it.entry.name));
      const track = h("div", { className: "tlTrack" });
      for (const [i, a] of (it.entry.actions || []).entries()) {
        const blk = h("div", { className: "tlBlock", title: `${ACTION_INFO[a.type].label} · ${a.start}s → ${round(a.start + a.dur, 2)}s (drag to move)`, style: `left:${(a.start / D) * 100}%;width:${Math.max(0.6, (a.dur / D) * 100)}%` }, ACTION_INFO[a.type].icon + " " + ACTION_INFO[a.type].label);
        blk.onpointerdown = (e) => {
          e.stopPropagation();
          app.select(it, false);
          const x0 = e.clientX, s0 = a.start;
          blk.setPointerCapture(e.pointerId);
          blk.onpointermove = (ev) => { a.start = Math.min(Math.max(0, D - a.dur), Math.max(0, round(s0 + (ev.clientX - x0) / pxPerSec(), 2))); blk.style.left = (a.start / D) * 100 + "%"; dirty = true; };
          blk.onpointerup = () => { blk.onpointermove = null; it.entry.actions.sort((p, q) => p.start - q.start); app.commit(); };
        };
        track.append(blk);
      }
      r.append(track);
      rowsWrap.append(r);
    }
    // cameras (keys) + cuts
    for (const it of app.items.filter((i) => i.list === "cameras")) {
      const r = h("div", { className: "tlRow" + (app.selected === it ? " sel" : "") }, h("span", { className: "tlLabel", onclick: () => app.select(it) }, "🎥 " + it.entry.name));
      const track = h("div", { className: "tlTrack" });
      for (const k of it.entry.keys || []) track.append(h("div", { className: "tlKey", title: `Key at ${k.t}s (click to jump)`, style: `left:${(k.t / D) * 100}%`, onclick: (e) => { e.stopPropagation(); seek(k.t); } }));
      r.append(track);
      rowsWrap.append(r);
    }
    if (w.cameras.length) {
      const r = h("div", { className: "tlRow" }, h("span", { className: "tlLabel" }, "✂ Cuts"));
      const track = h("div", { className: "tlTrack" });
      const cuts = (w.timeline?.cuts || []).filter((c) => w.cameras.some((cam) => cam.name === c.camera));
      const segs = cuts.length ? cuts : [{ t: 0, camera: liveCut(0).camera?.name }];
      segs.forEach((c, i) => { const end = segs[i + 1]?.t ?? D; track.append(h("div", { className: "tlCut", title: `${c.camera} live ${c.t}s → ${round(end, 2)}s`, style: `left:${(c.t / D) * 100}%;width:${((end - c.t) / D) * 100}%` }, c.camera)); });
      r.append(track);
      rowsWrap.append(r);
    }
    if (!rowsWrap.children.length) rowsWrap.append(h("div", { className: "note", style: "padding:6px 4px" }, "Add a character (Characters tab) and give it actions in the inspector, or add a camera and press K to keyframe it."));
    lane.append(rowsWrap);
    playheadEl = h("div", { className: "tlPlayhead" });
    lane.append(playheadEl);
    p.replaceChildren(head, h("div", { className: "tlBody" }, lane));
    drawPlayhead();
    requestAnimationFrame(drawPlayhead);
  }

  // ---------- inspector sections ----------
  function inspect(body, it) {
    const e = it.entry;
    if (it.list === "characters") {
      const list = (e.actions || []);
      body.append(h("section", {}, h("h3", {}, "🎞 Actions", h("span", { className: "note" }, `start at ${round(Math.max(t, actionsEnd(e)), 2)} s`)),
        h("div", { className: "grid small" }, Object.entries(ACTION_INFO).map(([type, info]) => h("button", { className: "card", style: "min-height:50px", title: info.hint || info.label, onclick: () => startAction(it, type) }, h("span", { className: "ico", style: "font-size:16px" }, info.icon), info.label))),
        list.length ? h("div", { className: "list" }, list.map((a, i) => h("div", { className: "row actRow" },
          h("span", {}, `${ACTION_INFO[a.type].icon} ${ACTION_INFO[a.type].label}${a.target ? " " + a.target : ""}`),
          h("input", { type: "number", step: 0.1, value: a.start, title: "start (s)", onchange: (ev) => { a.start = Math.max(0, +ev.target.value || 0); list.sort((p, q) => p.start - q.start); app.commit(); } }),
          h("input", { type: "number", step: 0.1, value: a.dur, title: "duration (s)", onchange: (ev) => { a.dur = Math.max(0.2, +ev.target.value || 1); app.commit(); } }),
          h("button", { className: "link", title: "Jump to it", onclick: () => seek(a.start) }, "⏵"),
          h("button", { className: "link danger", title: "Delete", onclick: () => { list.splice(i, 1); if (!list.length) delete e.actions; app.commit(); } }, "✕")))) : h("div", { className: "note" }, "Pick an action, then click its target in the viewport. Actions queue up one after another."),
      ));
    }
    if (it.list === "cameras") {
      body.append(h("section", {}, h("h3", {}, "🎞 Camera animation"),
        h("div", { className: "btns" },
          h("button", { className: "primary", title: "K", onclick: () => keyFrom(it, app.shotView === it ? "shot" : "view") }, app.shotView === it ? "◆ Key this framing" : "◆ Key from my view"),
          h("button", { onclick: () => cutTo(it) }, "✂ Cut to this camera here")),
        (e.keys || []).length ? h("div", { className: "list" }, e.keys.map((k, i) => h("div", { className: "row actRow" },
          h("span", {}, `◆ ${k.focal}mm`),
          h("input", { type: "number", step: 0.1, value: k.t, title: "time (s)", onchange: (ev) => { k.t = Math.max(0, +ev.target.value || 0); e.keys.sort((p, q) => p.t - q.t); app.commit(); } }),
          h("button", { className: "link", onclick: () => seek(k.t) }, "⏵"),
          h("button", { className: "link danger", onclick: () => { e.keys.splice(i, 1); if (!e.keys.length) delete e.keys; app.commit(); } }, "✕")))) : h("div", { className: "note" }, "Move the playhead, frame the camera (look through it, or use your view), and press K. Two or more keys make a smooth move; without keys the camera uses its Move preset."),
      ));
    }
  }
  function inspectTimeline(body) {
    const tl = (app.world.timeline ||= { duration: null, cuts: [] });
    body.append(h("section", {}, h("h3", {}, "🎞 Timeline"),
      app.field("Length", h("div", { className: "inline" },
        h("input", { type: "number", min: 1, step: 0.5, value: tl.duration ?? "", placeholder: `auto (${duration()} s)`, onchange: (e) => { tl.duration = e.target.value ? Math.max(1, +e.target.value) : null; app.commit(); } }),
        h("span", { className: "note" }, "s"))),
      tl.cuts.length ? h("div", { className: "list" }, tl.cuts.map((c, i) => h("div", { className: "row actRow" }, h("span", {}, `✂ ${c.camera}`), h("input", { type: "number", step: 0.1, value: c.t, onchange: (e) => { c.t = Math.max(0, +e.target.value || 0); tl.cuts.sort((a, b) => a.t - b.t); app.commit(); } }), h("button", { className: "link danger", onclick: () => { tl.cuts.splice(i, 1); app.commit(); } }, "✕")))) : h("div", { className: "note" }, "No cuts yet: the selected preview camera is live the whole time. Use ✂ Cut here in the timeline to switch cameras."),
      h("div", { className: "btns" }, h("button", { className: "primary", onclick: () => openRender() }, "⏺ Render video"))));
  }

  // ---------- render ----------
  function openRender() {
    const w = app.world;
    if (!w.cameras.length) return app.notify({ title: "Add a camera first", body: "Open the Cameras tab and pick a shot preset, then render.", kind: "err" });
    const opts = { res: 720, labels: false };
    const img = h("canvas", { id: "modalImg" });
    const status = h("div", { className: "note", style: "min-height:18px;margin-top:8px" });
    const live = liveCut(t).camera;
    const frame = () => {
      applyTime(t);
      const { camera, start } = liveCut(t);
      const [wd, ht] = sizeFor(camera.aspect, 360);
      const cam = poseShotCamera(new THREE.PerspectiveCamera(), camera, app.camCtx(), t, start);
      cam.layers.set(0);
      const c = renderPass(app.scene, cam, wd, ht, app.renderer.toneMappingExposure);
      img.width = c.width; img.height = c.height; img.getContext("2d").drawImage(c, 0, 0);
    };
    const go = h("button", { className: "primary", onclick: async () => {
      go.disabled = true;
      try {
        const blob = await record(opts, (p) => (status.textContent = `Recording… ${Math.round(p * 100)}%`));
        status.textContent = `Done (${(blob.size / 1048576).toFixed(1)} MB).`;
        await app.download(`${app.slug()}-video.webm`, blob);
      } catch (err) { status.textContent = "Couldn't record: " + err.message; }
      finally { go.disabled = false; }
    } }, "⏺ Record & download (.webm)");
    app.box.replaceChildren(h("h3", {}, "🎞 Render video", h("button", { onclick: app.closeModal }, "✕")), h("div", {}, img),
      h("div", { className: "side" },
        h("div", { className: "note" }, `${duration()} s · starts on ${live?.name || "—"} · ${(w.timeline?.cuts || []).length} cuts · ${w.characters.filter((c) => c.actions?.length).length} animated characters`),
        app.field("Resolution", h("select", { onchange: (e) => (opts.res = +e.target.value) }, [[540, "540p"], [720, "720p"], [1080, "1080p"]].map(([v, l]) => h("option", { value: v, selected: v === opts.res }, l)))),
        app.toggleField("Burn in names", () => opts.labels, (v) => (opts.labels = v)),
        h("div", { className: "note" }, "Recording runs in real time; keep this tab in front."),
        h("div", { className: "grow" }), h("div", { className: "btns" }, h("button", { onclick: app.closeModal }, "Cancel"), go), status));
    app.modal.classList.add("show");
    frame();
  }
  async function record(opts, onProgress) {
    const D = duration();
    const first = liveCut(0).camera;
    const [W, H] = sizeFor(first.aspect, opts.res);
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext("2d");
    const stream = canvas.captureStream(30);
    const type = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((x) => MediaRecorder.isTypeSupported(x));
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: opts.res >= 1080 ? 12e6 : 8e6 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    const cam = new THREE.PerspectiveCamera();
    const drawAt = (time) => {
      applyTime(time);
      const { camera, start } = liveCut(time);
      poseShotCamera(cam, camera, app.camCtx(), time, start);
      cam.aspect = W / H; cam.updateProjectionMatrix(); cam.layers.set(0);
      g.drawImage(renderPass(app.scene, cam, W, H, app.renderer.toneMappingExposure), 0, 0);
      if (opts.labels) {
        g.font = `600 ${Math.round(H / 40)}px system-ui`; g.textAlign = "center";
        for (const it of app.items.filter((i) => i.list === "characters")) {
          const p = headPosition(it.obj).add(new THREE.Vector3(0, 0.4, 0)).project(cam);
          if (p.z > 1) continue;
          const x = (p.x * 0.5 + 0.5) * W, y = (-p.y * 0.5 + 0.5) * H;
          g.fillStyle = "rgba(20,22,36,.75)"; const tw = g.measureText(it.entry.name).width + 16; g.fillRect(x - tw / 2, y - H / 60, tw, H / 30);
          g.fillStyle = "#fff"; g.fillText(it.entry.name, x, y + H / 120);
        }
      }
    };
    drawAt(0);
    rec.start();
    const t0 = performance.now();
    await new Promise((resolve) => {
      const step = () => {
        const time = Math.min(D, (performance.now() - t0) / 1000);
        drawAt(time);
        onProgress?.(time / D);
        if (time < D) requestAnimationFrame(step); else resolve();
      };
      requestAnimationFrame(step);
    });
    rec.stop();
    await done;
    applyTime(t);
    return new Blob(chunks, { type: "video/webm" });
  }

  return {
    enter() { active = true; t = Math.min(t, duration()); refresh(); dirty = true; },
    leave() { active = false; playing = false; cancelPick(); panel?.remove(); panel = null; lane = null; if (app.shotView) app.exitShotView(); app.rebuildItems(); },
    refresh, tick, togglePlay, seek, step: (d) => { playing = false; seek(t + d); drawTransport(); },
    keyAtPlayhead, cancelPick, inspect, inspectTimeline, openRender,
    drivesCamera: () => active && playing && follow,
    get time() { return t; }, get playing() { return playing; },
    record: (o = { res: 360, labels: false }) => record(o),
  };
}
