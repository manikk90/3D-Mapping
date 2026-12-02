// MCP bridge client: the local server relays tool calls from mcp-server.mjs to this tab.
import { sanitizeWorld, LOCK_GROUPS } from "./catalog.js";
import { describeShot } from "./export-pack.js";
import { renderShot, shotSheet } from "./render.js";

export function initBridge(app, env) {
  if (env.host !== "server" || typeof EventSource === "undefined") return null;
  let announced = false, token = null; // the server gives this tab a secret; results carry it back
  const es = new EventSource("/api/bridge/events");
  const reply = (body) => fetch("/api/bridge/result", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, token }) }).catch(() => {});

  const find = ({ list, name, index }) => {
    const its = app.items.filter((i) => i.list === list);
    const it = name != null ? its.find((i) => i.entry.name === name || i.entry.label === name) : its[index ?? -1];
    if (!it) throw new Error(`No ${list.slice(0, -1)} called ${name ?? "#" + index}.`);
    return it;
  };
  const clean = (list, entry) => {
    const w = sanitizeWorld({ title: "x", environment: app.world.environment, characters: list === "cameras" || list === "lights" ? app.world.characters : [], [list]: [entry] });
    return w[list][0];
  };
  const summary = () => {
    const w = app.world;
    return { title: w.title, objects: w.objects.length, characters: w.characters.map((c) => c.name), crowds: w.crowds.length, cameras: w.cameras.map((c) => c.name), lights: w.lights.length, locks: w.locks };
  };

  const handlers = {
    get_scene: () => JSON.parse(JSON.stringify(app.world)),
    set_scene: ({ world }) => { const w = sanitizeWorld(world); app.enforceLocks(app.world, w); app.setWorld(w, { keepCamera: true, resetHistory: false }); app.commit(); return summary(); },
    build_world: async ({ prompt, edit = true, detail = "quick" }) => { const { data } = await app.runAgent({ prompt, editing: edit && Boolean(app.world.title), detail, quiet: true }); return { summary: data.summary, ...summary() }; },
    add_item: ({ list, entry, face }) => {
      const e = clean(list, entry);
      if (!e) throw new Error("That entry wasn't valid.");
      if (face && list === "characters") {
        const t = app.world.characters.find((c) => c.name === face);
        if (!t) throw new Error(`No character called ${face} to face.`);
        e.rot_y = Math.round((Math.atan2(t.x - e.x, t.z - e.z) * 180) / Math.PI);
      }
      if (e.name && app.world[list].some((x) => x.name === e.name)) e.name = app.uniqueName(e.name, list);
      app.addItem(list, e, { selectIt: false });
      return e;
    },
    add_camera: (a) => {
      let e;
      if (a.preset) { e = app.presetFor(a.preset, a.subject); if (!e) throw new Error("That preset needs two characters."); }
      else e = clean("cameras", { name: a.name || "Camera", x: a.x ?? 0, y: a.y ?? 1.6, z: a.z ?? 5, look_at: a.look_at || null, tx: a.tx ?? 0, ty: a.ty ?? 1, tz: a.tz ?? 0, focal_mm: a.focal_mm ?? 35, aspect: "16:9", move: "static", move_seconds: 4 });
      if (a.name) e.name = a.name;
      e.name = app.world.cameras.some((c) => c.name === e.name) ? app.uniqueName(e.name, "cameras") : e.name;
      app.addItem("cameras", e, { selectIt: false });
      return e;
    },
    update_item: (a) => {
      const it = find(a);
      if (app.isLocked(it)) throw new Error(`${a.name ?? "That item"} is locked.`);
      const merged = clean(a.list, { ...it.entry, ...a.changes });
      for (const k of Object.keys(it.entry)) delete it.entry[k];
      Object.assign(it.entry, merged);
      app.rebuildItems(); app.commit();
      return it.entry;
    },
    remove_item: (a) => { const it = find(a); if (app.isLocked(it)) throw new Error("That item is locked."); app.removeItem(it); return summary(); },
    set_lock: ({ group, list, name, index, locked }) => {
      if (group === "all") { for (const g of LOCK_GROUPS) app.world.locks[g] = locked; app.commit(); }
      else if (group) { if (!LOCK_GROUPS.includes(group)) throw new Error(`Groups: ${LOCK_GROUPS.join(", ")}, all.`); app.setGroupLock(group, locked); }
      else { const it = find({ list, name, index }); if (Boolean(it.entry.locked) !== locked) app.toggleItemLock(it); }
      return app.world.locks;
    },
    check_scene: ({ fix = false } = {}) => {
      if (fix) app.qcFixAll();
      return app.qcRun().map((f) => ({ severity: f.sev, problem: f.title, detail: f.detail, items: f.items.map((i) => (i.list === "objects" ? i.entry.label || i.entry.kind : i.entry.name)), auto_fix: f.fix?.label || null }));
    },
    list_shots: () => app.world.cameras.map((entry, i) => describeShot({ world: app.world, entry, index: i, items: app.items, ctx: app.camCtx(), envRoot: app.envRoot, w: 1920, h: 1080 }).info),
    render_shot: ({ camera = 0, height = 720, labels = false }) => {
      const entry = typeof camera === "number" ? app.world.cameras[camera] : app.world.cameras.find((c) => c.name === camera);
      if (!entry) throw new Error("No such camera. Call list_shots or add_camera first.");
      const c = renderShot({ scene: app.scene, entry, ctx: app.camCtx(), height, labels: labels ? app.labelsForRender() : [], exposure: app.renderer.toneMappingExposure });
      return { png: c.toDataURL("image/png").split(",")[1], name: entry.name, width: c.width, height: c.height };
    },
    plan_board: async ({ text, frames = 0, aspect = "16:9" }) => {
      const b = app.board;
      app.setAppMode("board");
      b.setText(String(text || ""));
      b.state.count = Number(frames) || 0;
      b.state.aspect = aspect;
      await b.planStory({ build: true });
      const p = b.plan;
      if (!p) throw new Error(b.state.status || "Planning failed.");
      return { title: p.title, logline: p.logline, scenes: p.scenes.map((s, i) => ({ scene: i + 1, title: s.title, light: s.light, characters: s.characters.map((c) => c.name) })),
        frames: p.frames.map((f, i) => ({ frame: i + 1, scene: f.scene + 1, beat: f.beat, shot: b.describeSpec(f), subject: f.subject, other: f.other, dialogue: f.dialogue, seconds: f.seconds })), status: b.state.status };
    },
    storyboard: async () => {
      const b = app.board;
      if (!b.plan?.frames.length) throw new Error("No board yet. Call plan_board first.");
      const c = await b.storyboardCanvas();
      return { png: c.toDataURL("image/png").split(",")[1], frames: b.plan.frames.length };
    },
    set_board_plan: async ({ plan, aspect = "16:9" }) => {
      const b = app.board;
      app.setAppMode("board");
      b.state.aspect = aspect;
      await b.setPlan(plan, { build: true });
      const p = b.plan;
      if (!p) throw new Error(b.state.status || "That plan couldn't be used.");
      return { title: p.title, scenes: p.scenes.map((s, i) => ({ scene: i + 1, title: s.title, built: s.built, light: s.light })), frames: p.frames.length, status: b.state.status };
    },
    render_board: () => {
      if (!app.world.cameras.length) throw new Error("No cameras yet.");
      const c = shotSheet({ scene: app.scene, cameras: app.world.cameras, ctx: app.camCtx(), getLabels: () => app.labelsForRender(), exposure: app.renderer.toneMappingExposure });
      return { png: c.toDataURL("image/png").split(",")[1], shots: app.world.cameras.length };
    },
  };

  es.onmessage = async (msg) => {
    let data;
    try { data = JSON.parse(msg.data); } catch { return; }
    if (data.hello) { token = data.hello; return; }
    if (data.notify) return onNotify(data);
    const { id, cmd, args } = data;
    if (!announced) { announced = true; app.notify({ title: "🤖 An AI app is connected", body: "An MCP client is driving World Builder. You'll see its changes live; Ctrl+Z undoes them.", ms: 6000 }); }
    try {
      const fn = handlers[cmd];
      if (!fn) throw new Error(`Unknown command ${cmd}`);
      reply({ id, ok: true, result: await fn(args || {}) });
    } catch (err) { reply({ id, ok: false, error: err.message }); }
  };
  // A web AI app (e.g. ChatGPT) is logging in through the remote MCP endpoint: ask the person here.
  function onNotify(n) {
    if (n.notify === "remote_login") {
      const decide = (allow) => fetch("/api/remote/approve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ req: n.req, allow }) }).then(() => { app.closeModal(); app.notify({ title: allow ? `✅ ${n.client} connected` : "Login denied", body: allow ? "It can now read and edit your scenes and render shots. Disconnect any time in ⚙ AI & MCP." : "", ms: 5000 }); });
      const { h } = app;
      app.box.replaceChildren(
        h("h3", {}, `🔐 ${n.client} wants to connect`, h("button", { onclick: () => decide(false) }, "✕")),
        h("p", { className: "full" }, `${n.client} is asking to control World Builder through MCP: read and edit your scenes, build boards and render shots. Allow it only if you started this from your own ${n.client} account.`),
        h("div", { className: "btns full", style: "justify-content:flex-end" }, h("button", { onclick: () => decide(false) }, "Deny"), h("button", { className: "primary", onclick: () => decide(true) }, "Allow")));
      app.modal.classList.add("show");
    } else if (n.notify === "remote_code_rotated") {
      app.notify({ title: "🔐 Login code changed", body: "Someone typed a wrong World Builder login code 10 times, so the code was replaced. If that was you, use the new code in ⚙ AI & MCP.", kind: "err", ms: 9000 });
    } else if (n.notify === "remote_login_done" && app.modal.classList.contains("show") && app.box.textContent.includes("wants to connect")) {
      app.closeModal();
      if (n.allow) app.notify({ title: `✅ ${n.client} connected`, body: "Logged in with the code.", ms: 4000 });
    }
  }
  return { es, handlers };
}
