// 🏠 Main menu: the three modes, recent projects, templates and ⚙ AI & MCP settings.
import { listProjects, loadProject, removeProject, duplicateProject } from "./projects.js";
import { TEMPLATE_LIST, template } from "./offline.js";
import { setTipsEnabled, resetTips } from "./toast.js";

const MODES = [
  ["board", "⚡", "Quick Board", "Photo or text → a full board of camera angles in one go. Best for fast ideation and image-model references."],
  ["previs", "🎬", "Pre-visualizer", "Build the set, place characters and crowds, light it, frame every shot, export shot packs for AI models."],
  ["video", "🎞", "Video Render", "Make characters walk, sit, wave and talk, keyframe camera moves, cut between cameras and render video."],
];
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };

export function initHome(app) {
  const { h } = app;
  let el = null;

  function show() {
    el?.remove();
    const w = app.world;
    const projects = listProjects();
    const openMode = (m) => { hide(); app.setAppMode(m); };
    el = h("div", { id: "home" },
      h("div", { className: "homeInner" },
        h("header", { className: "homeHead" },
          h("div", {}, h("h1", {}, "🎬 ", h("b", {}, "World Builder")), h("p", { className: "note" }, "A previs studio: build a world from words or a photo, block it, light it, shoot it.")),
          h("div", { className: "inline" },
            h("button", { onclick: () => settings() }, "⚙ AI & MCP"),
            h("button", { title: "Deleted projects stay here for 30 days", onclick: () => app.openTrash() }, "🗑 Trash"),
            h("button", { title: "Download every project, its history and the Trash as one file", onclick: () => app.downloadBackup() }, "⬇ Backup"),
            h("button", { onclick: () => app.openShortcuts() }, "⌨ Shortcuts"),
            w.title ? h("button", { className: "primary", onclick: () => openMode(app.ui.mode === "home" ? "previs" : app.ui.mode) }, "Back to “" + w.title.slice(0, 28) + "” →") : null)),
        h("div", { className: "sub" }, w.title ? `Continue “${w.title}” in…` : "Start in…"),
        h("div", { className: "modeCards" }, MODES.map(([id, icon, title, text]) =>
          h("button", { className: "modeCard glass", onclick: () => openMode(id) },
            h("span", { className: "modeIcon" }, icon), h("b", {}, title), h("span", { className: "note" }, text),
            h("span", { className: "modeKey" }, `Alt+${MODES.findIndex((m) => m[0] === id) + 1}`)))),
        projects.length ? h("div", {}, h("div", { className: "sub" }, "Recent projects"),
          h("div", { className: "projGrid" }, projects.slice(0, 12).map((p) => projectCard(p)))) : null,
        h("div", { className: "sub" }, "New from a template"),
        h("div", { className: "tplGrid" },
          h("button", { className: "card", onclick: () => { app.tabs.newBlank("previs"); } }, h("span", { className: "ico" }, "＋"), "Blank studio"),
          ...TEMPLATE_LIST.filter((t) => t[0] !== "studio").map(([id, icon, label]) => h("button", { className: "card", onclick: () => app.tabs.openNew(template(id), "previs") }, h("span", { className: "ico" }, icon), label)),
          h("button", { className: "card", onclick: () => { app.tabs.openNew(template("studio"), "board"); } }, h("span", { className: "ico" }, "⚡"), "From text / photo")),
      ));
    document.body.append(el);
    document.body.classList.add("homeOpen");
  }
  function projectCard(p) {
    const del = h("button", { className: "link danger", onclick: (e) => {
      e.stopPropagation();
      if (del.dataset.armed) { app.trashProjectById(p.id).then(() => show()); return; }
      del.dataset.armed = "1"; del.textContent = "To Trash?"; setTimeout(() => { del.dataset.armed = ""; del.textContent = "🗑"; }, 4000);
    } }, "🗑");
    return h("div", { className: "projCard glass" + (app.ui.project === p.id ? " current" : ""), onclick: () => open(p) },
      p.thumb ? h("img", { src: p.thumb, alt: "" }) : h("div", { className: "projNoThumb" }, "🎬"),
      h("div", { className: "projMeta" }, h("b", {}, p.title || "Untitled"), h("span", { className: "note" }, `${ago(p.updated)} · ${p.mode || "previs"}`)),
      h("div", { className: "projBtns" },
        h("button", { className: "link", title: "Duplicate", onclick: (e) => { e.stopPropagation(); duplicateProject(p.id); show(); } }, "⧉"), del));
  }
  function open(p) {
    if (!loadProject(p.id)) { app.notify({ title: "Couldn't open that project", body: "Its data is missing from this browser.", kind: "err" }); return; }
    hide();
    app.tabs.open(p.id); // opens in a tab next to the ones already open
  }
  function hide() { el?.remove(); el = null; document.body.classList.remove("homeOpen"); }

  // ---------- ⚙ AI & MCP ----------
  async function settings() {
    const env = app.hostEnv || { host: "static" };
    const ui = app.ui;
    const eng = { type: "default", base_url: "http://localhost:11434/v1", model: "", api_key: "", ...ui.engine };
    const status = h("span", { className: "note" });
    const radio = (value, label, note, disabled = false) => h("label", { className: "radioRow" + (disabled ? " disabled" : "") },
      h("input", { type: "radio", name: "engine", value, checked: eng.type === value, disabled, onchange: () => { eng.type = value; draw(); } }),
      h("span", {}, h("b", {}, label), note ? h("span", { className: "note" }, note) : null));
    const body = h("div", { className: "full settingsBody" });
    const draw = () => {
      const engines = env.host === "artifact" ? [
        radio("default", "Claude (your claude.ai account)", "Runs inside claude.ai; the page asks once for permission."),
        radio("offline", "Offline demo", "Keyword templates, no AI."),
      ] : env.host === "server" ? [
        radio("default", "Claude API", env.status?.agent ? "Using the server's ANTHROPIC_API_KEY." : "No ANTHROPIC_API_KEY on the server yet.", !env.status?.agent),
        radio("custom", "Local or other model", "Any OpenAI-compatible endpoint: Ollama, LM Studio, vLLM, a hosted gateway…"),
        radio("offline", "Offline demo", "Keyword templates, no AI."),
      ] : [radio("offline", "Offline demo", "Open the app with npm start to use an AI engine.")];
      const custom = eng.type === "custom" ? h("div", { className: "customEngine" },
        app.field("Endpoint", h("input", { type: "text", value: eng.base_url, placeholder: "http://localhost:11434/v1", oninput: (e) => (eng.base_url = e.target.value.trim()) })),
        app.field("Model", h("input", { type: "text", value: eng.model, placeholder: "llama3.1 · qwen2.5 · mistral…", oninput: (e) => (eng.model = e.target.value.trim()) })),
        app.field("API key", h("input", { type: "password", value: eng.api_key, placeholder: "optional", oninput: (e) => (eng.api_key = e.target.value) })),
        h("div", { className: "btns" }, h("button", { onclick: async () => {
          status.textContent = "Testing…";
          try { const r = await fetch("/api/engine-test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ engine: eng }) }); const d = await r.json(); status.textContent = r.ok ? `✓ Replied: “${d.reply}”` : "✕ " + d.error; }
          catch (err) { status.textContent = "✕ " + err.message; }
        } }, "Test connection"), status),
        h("div", { className: "note" }, "Big structured scenes need a capable model (roughly 14B+ with JSON output). The key is kept in this browser and only sent to your local server.")) : null;

      body.replaceChildren(
        h("section", {}, h("div", { className: "sub", style: "margin-top:0" }, "AI engine"), ...engines, custom),
        h("section", {}, h("div", { className: "sub" }, "Build mode"),
          h("div", { className: "seg" }, ["quick", "detailed"].map((d) => h("button", { className: ui.detail === d ? "on" : "", onclick: () => { app.setDetail(d); draw(); } }, d === "quick" ? "⚡ Quick: fast blockout" : "▦ Detailed: bespoke parts, set dressing")))),
        h("section", {}, h("div", { className: "sub" }, "Preferences"),
          app.toggleField("Show tips when I open a tool", () => ui.tips, (v) => { ui.tips = v; setTipsEnabled(v); app.saveUI(); }),
          app.toggleField("Hover to select (H)", () => ui.hoverSelect, (v) => { ui.hoverSelect = v; app.saveUI(); }),
          h("div", { className: "btns" }, h("button", { onclick: () => { resetTips(); app.notify({ title: "Tips reset", body: "You'll see each tip again.", ms: 2500 }); } }, "Show all tips again"))),
        mcpSection(env),
        chatgptSection(env),
        h("div", { className: "btns", style: "justify-content:flex-end" }, h("button", { onclick: app.closeModal }, "Cancel"), h("button", { className: "primary", onclick: () => {
          ui.engine = { ...eng }; app.saveUI(); app.applyAgent(); app.closeModal();
          app.notify({ title: "AI engine updated", body: app.agent.note || (app.agent.mode === "sample" ? "Claude in claude.ai." : "Claude API."), ms: 3000 });
        } }, "Save")),
      );
    };
    app.box.replaceChildren(h("h3", {}, "⚙ AI engine & MCP", h("button", { onclick: app.closeModal }, "✕")), body);
    draw();
    app.modal.classList.add("show");
  }
  function mcpSection(env) {
    const live = h("span", { className: "note" }, env.host === "server" ? "checking…" : "");
    if (env.host === "server") fetch("/api/bridge/status").then((r) => r.json()).then((s) => (live.textContent = `Bridge ready · ${s.browsers} open tab${s.browsers === 1 ? "" : "s"} · ${s.calls} tool calls so far`)).catch(() => (live.textContent = "Bridge not reachable"));
    const snippet = `{
  "mcpServers": {
    "world-builder": {
      "command": "node",
      "args": ["/path/to/world-builder/mcp-server.mjs"],
      "env": { "WB_URL": "http://127.0.0.1:5173" }
    }
  }
}`;
    const copy = (text) => h("button", { className: "link", onclick: async (e) => { try { await navigator.clipboard.writeText(text); e.target.textContent = "Copied"; } catch { e.target.textContent = "Select and copy"; } } }, "Copy");
    return h("section", {}, h("div", { className: "sub" }, "MCP: let any AI app drive World Builder"),
      h("p", { className: "note" }, "World Builder ships an MCP server. Claude Desktop, Claude Code, Cursor or a local-model app can then read the scene, add objects, characters, crowds, lights and cameras, animate characters, lock things and render shots back as images."),
      env.host === "server" ? live : h("div", { className: "callout" }, "MCP works with the local app: download the project, run ", h("code", {}, "npm install"), " and ", h("code", {}, "npm start"), ", and open http://localhost:5173."),
      h("ol", { className: "steps" },
        h("li", {}, "Start the app: ", h("code", {}, "npm start"), " and keep http://localhost:5173 open."),
        h("li", {}, "Claude Code: ", h("code", {}, "claude mcp add world-builder -- node /path/to/world-builder/mcp-server.mjs"), " ", copy("claude mcp add world-builder -- node /path/to/world-builder/mcp-server.mjs")),
        h("li", {}, "Claude Desktop / Cursor / other clients: add this to the MCP config ", copy(snippet), h("pre", {}, snippet))),
      h("div", { className: "note" }, "Tools: plan_board · set_board_plan · storyboard · world_format · board_plan_format · get_scene · set_scene · build_world · add_object · add_character · add_crowd · add_light · add_camera · update_item · remove_item · animate_character · set_lock · check_scene · list_shots · render_shot · render_board."));
  }

  // ChatGPT (developer mode) and other web AI apps: remote MCP over a tunnel, with a one-click login.
  function chatgptSection(env) {
    const head = [h("div", { className: "sub" }, "ChatGPT & web AI apps (remote MCP)"),
      h("p", { className: "note" }, "ChatGPT (developer mode) and other web AI apps can drive World Builder through a tunnel, with a one-click login. They can plan boards, build scenes and render shots, and ChatGPT can turn rendered frames into images in the same chat.")];
    const post = (u) => fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.json());
    const copyBtn = (t) => h("button", { className: "link", onclick: async (e) => { try { await navigator.clipboard.writeText(t); e.target.textContent = "Copied"; } catch { e.target.textContent = "Select and copy"; } } }, "Copy");
    if (env.host !== "server") {
      const setup = "git clone https://github.com/manikk90/3D-Mapping.git\ncd 3D-Mapping\nnpm install\nnpm start";
      return h("section", {}, ...head,
        h("div", { className: "callout" }, "🔐 The ChatGPT login lives in the local app, not on this claude.ai page. ChatGPT connects to World Builder over the internet, so it needs a small server running on your computer, and this page has none."),
        h("ol", { className: "steps" },
          h("li", {}, "Get and start the local app ", copyBtn(setup), h("pre", {}, setup)),
          h("li", {}, "In a second terminal: ", h("code", {}, "npm run tunnel"), " ", copyBtn("npm run tunnel"), " (prints an https address)"),
          h("li", {}, "Open http://localhost:5173 → ⚙ AI & MCP → “ChatGPT & web AI apps”: it shows your connector URL, a login code and the connection status."),
          h("li", {}, "In ChatGPT: Settings → Apps & Connectors → Advanced → Developer mode → Create → paste the URL, Authentication: OAuth. Then click Allow in World Builder.")));
    }
    const box = h("div", { className: "remoteBox" }, h("span", { className: "note" }, "checking…"));
    const draw = (st) => {
      const url = st.public_url || "https://YOUR-TUNNEL-ADDRESS/mcp";
      const active = st.clients.filter((c) => c.active);
      box.replaceChildren(
        h("div", { className: active.length ? "remoteOk" : "note" }, active.length ? `✅ Connected: ${[...new Set(active.map((c) => c.name))].join(", ")}${st.last_call ? ` · last call ${ago(st.last_call)}` : ""} · ${st.calls} calls this session` : "Not connected yet."),
        h("ol", { className: "steps" },
          h("li", {}, "Keep this tab open, then start a tunnel in a second terminal: ", h("code", {}, "npm run tunnel"), " (Cloudflare, no account) or ", h("code", {}, "ngrok http 5173"), ". It prints an https address."),
          h("li", {}, "Connector URL: ", h("code", {}, url), " ", copyBtn(url), st.public_url ? null : h("span", { className: "note" }, " (use your tunnel's address; it shows up here once the tunnel is used)")),
          h("li", {}, "In ChatGPT: Settings → Apps & Connectors → Advanced → turn on Developer mode → Create → paste the URL → Authentication: OAuth → Create."),
          h("li", {}, "A login page opens. Click Allow here in World Builder, or type this code: ", h("b", { className: "pairCode" }, st.pairing_code.replace(/(\d{3})(\d{3})/, "$1 $2")), " ", h("button", { className: "link", onclick: () => post("/api/remote/new-code").then(draw) }, "New code"))),
        h("div", { className: "btns" }, h("button", { onclick: () => fetch("/api/remote/status").then((r) => r.json()).then(draw) }, "↻ Refresh"),
          st.clients.length ? h("button", { className: "danger", onclick: () => post("/api/remote/revoke").then(draw) }, "Disconnect all AI apps") : null),
        h("div", { className: "note" }, "Only the MCP endpoint and its login are reachable through the tunnel; the editor, its APIs and your keys stay on this computer. Stop the tunnel when you're done."));
    };
    fetch("/api/remote/status").then((r) => r.json()).then(draw).catch(() => box.replaceChildren(h("div", { className: "note" }, "Remote MCP isn't available: update and restart the local server.")));
    return h("section", {}, ...head, box);
  }

  return { show, hide, settings, get open() { return Boolean(el); } };
}
