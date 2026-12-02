// 🗂 Project tabs under the top bar: keep several projects open, switch instantly, ＋ for new / open.
// Each open project keeps its camera view and undo history while you switch; saved projects load
// from storage, a brand-new untouched one lives in memory until its first change.
import { listProjects, loadProject } from "./projects.js";
import { TEMPLATE_LIST, template } from "./offline.js";
import { openPicker } from "./libui.js";

const MODE_ICON = { board: "⚡", previs: "🎬", video: "🎞" };
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };

export function initTabs(app) {
  const { h, ui } = app;
  const stash = new Map(); // id → { history, view, world (only while never saved), mode }
  const bar = document.getElementById("tabs");
  ui.tabs = Array.isArray(ui.tabs) ? ui.tabs : [];
  let dragFrom = null;

  let metaCache = null;
  const metas = () => (metaCache ||= new Map(listProjects().map((p) => [p.id, p])));
  const meta = (id) => metas().get(id) || null;
  const invalidate = () => { metaCache = null; };
  const exists = (id) => Boolean(meta(id)) || Boolean(stash.get(id)?.world);
  function titleOf(id) {
    if (id === ui.project) return app.world?.title || (app.pristine ? "New project" : "Untitled");
    return meta(id)?.title || stash.get(id)?.world?.title || "New project";
  }

  // ---------- open / switch / close ----------
  function remember(id = ui.project) {
    if (!id) return;
    stash.set(id, { history: app.historyState(), view: app.viewState(), world: app.pristine || !meta(id) ? JSON.parse(JSON.stringify(app.world)) : null, mode: ui.mode });
  }
  function add(id, { after = ui.project } = {}) {
    if (!id || ui.tabs.includes(id)) return;
    const i = ui.tabs.indexOf(after);
    ui.tabs.splice(i < 0 ? ui.tabs.length : i + 1, 0, id);
    app.saveUI();
  }
  // While the AI is building into this project, switching would send its result to the wrong one.
  function busy() {
    if (!app.busy) return false;
    app.notify({ title: "⏳ Still building", body: "Wait for the AI to finish (or press Stop) before switching projects.", ms: 3000 });
    return true;
  }
  // Open a stored project in a tab (or switch to it if it's already open).
  function open(id) {
    if (id === ui.project) { if (app.home.open) app.home.hide(); return; } // no repaint: keeps double-click to rename working
    if (busy()) return;
    const w = id && (stash.get(id)?.world || loadProject(id));
    if (!w) { app.notify({ title: "Couldn't open that project", body: "Its data is missing from this browser.", kind: "err" }); drop(id); return; }
    app.flushSaves();
    remember();
    add(id);
    const s = stash.get(id);
    app.home.hide?.();
    app.openWorld(id, w, s?.mode || meta(id)?.mode || "previs");
    if (s?.world && !meta(id)) app.pristine = true; // still never saved
    if (s) { app.restoreHistoryState(s.history); app.setViewState(s.view); }
    render();
  }
  // A new project in a new tab (templates, blank, story boards, new AI builds, loaded files).
  function openNew(world, mode = ui.mode === "home" ? "previs" : ui.mode) {
    if (busy()) return;
    app.flushSaves();
    const prev = ui.project;
    remember();
    app.home.hide?.();
    app.newProject(world, mode); // assigns a fresh id and marks it untouched
    if (prev && !meta(prev) && !stash.get(prev)?.world?.title) drop(prev); // replace an empty, never-saved tab
    add(ui.project, { after: prev });
    render();
  }
  // Called by the app when it starts a new project id itself (e.g. a new world from chat).
  function adopt(newId, prevId) {
    if (prevId && prevId !== newId && ui.tabs.includes(prevId)) {
      const prevMeta = meta(prevId);
      if (!prevMeta) drop(prevId); // the previous tab never got saved: the new project replaces it
    }
    add(newId, { after: prevId });
    render();
  }
  function drop(id) {
    ui.tabs = ui.tabs.filter((t) => t !== id);
    stash.delete(id);
    app.saveUI();
  }
  // Close a tab (the project stays in your projects; an untouched new one is simply discarded).
  function close(id) {
    const i = ui.tabs.indexOf(id);
    if (i < 0) return;
    if (id === ui.project && busy()) return;
    if (id !== ui.project) { drop(id); render(); return; }
    app.flushSaves();
    const next = ui.tabs[i + 1] || ui.tabs[i - 1];
    drop(id);
    if (next && exists(next)) open(next);
    else { app.blankProject(); app.home.show(); }
    render();
  }
  function cycle(d) {
    if (ui.tabs.length < 2) return;
    const i = Math.max(0, ui.tabs.indexOf(ui.project));
    open(ui.tabs[(i + d + ui.tabs.length) % ui.tabs.length]);
  }
  // On boot: keep the tabs that still exist and make sure the open project is one of them.
  function restore() {
    invalidate();
    ui.tabs = ui.tabs.filter((id) => meta(id));
    if (ui.project && meta(ui.project)) add(ui.project);
    app.saveUI();
    render();
  }

  // A blank studio with a name no open or saved project uses yet ("Untitled 2"…).
  function blank() {
    invalidate();
    const taken = new Set([...listProjects().map((p) => p.title), app.world?.title, ...[...stash.values()].map((s) => s.world?.title)]);
    let n = 1;
    while (taken.has(`Untitled ${n}`)) n++;
    return { ...template("studio"), title: `Untitled ${n}` };
  }
  // ---------- ＋ menu ----------
  function plusMenu(anchor) {
    const openIds = new Set(ui.tabs);
    invalidate();
    const recent = listProjects().filter((p) => !openIds.has(p.id)).slice(0, 40);
    const options = [
      ["new:studio", "＋ Blank project", "An empty studio floor"],
      ["new:board", "⚡ New Quick Board", "Plan a storyboard from a story, prompt or images"],
      ...TEMPLATE_LIST.filter((t) => t[0] !== "studio").map(([id, icon, label]) => [`tpl:${id}`, `${icon} ${label}`, "Template"]),
      ...recent.map((p) => [`open:${p.id}`, `${MODE_ICON[p.mode] || "🎬"} ${p.title || "Untitled"}`, `Open · ${ago(p.updated)}`]),
      ["home", "🏠 All projects…", "The main menu: recent projects, templates, Trash"],
    ];
    openPicker(h, anchor, { options, onPick: (v) => {
      if (v === "new:studio") openNew(blank(), "previs");
      else if (v === "new:board") openNew(blank(), "board");
      else if (v?.startsWith("tpl:")) openNew(template(v.slice(4)), "previs");
      else if (v?.startsWith("open:")) open(v.slice(5));
      else if (v === "home") app.home.show();
    } });
  }

  // ---------- rendering ----------
  function render() {
    if (!bar) return;
    // drop tabs whose project vanished (deleted elsewhere), but never the open one
    ui.tabs = ui.tabs.filter((id) => id === ui.project || exists(id));
    const tabs = ui.tabs.map((id, i) => {
      const active = id === ui.project;
      const m = active ? ui.mode : stash.get(id)?.mode || meta(id)?.mode || "previs";
      const name = titleOf(id);
      const unsaved = active && (app.pristine || app.savePending);
      const label = h("span", { className: "tabName" }, name);
      const tab = h("div", {
        className: "ptab" + (active ? " on" : "") + (active && app.pristine ? " fresh" : ""), role: "tab", "aria-selected": String(active), title: `${name} (${m === "board" ? "Quick Board" : m === "video" ? "Video" : "Pre-visualizer"})${active ? "" : " · click to switch"}`, draggable: true,
        onclick: () => open(id),
        onauxclick: (e) => { if (e.button === 1) { e.preventDefault(); close(id); } },
        ondblclick: () => { if (active) rename(label); },
        ondragstart: (e) => { dragFrom = i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/x-wb-tab", id); },
        ondragover: (e) => { if (dragFrom !== null) { e.preventDefault(); tab.classList.add("dropHere"); } },
        ondragleave: () => tab.classList.remove("dropHere"),
        ondrop: (e) => { e.preventDefault(); if (dragFrom === null || dragFrom === i) return; const [moved] = ui.tabs.splice(dragFrom, 1); ui.tabs.splice(i, 0, moved); dragFrom = null; app.saveUI(); render(); },
        ondragend: () => { dragFrom = null; render(); },
      },
        h("span", { className: "tabIco" }, MODE_ICON[m] || "🎬"), label,
        unsaved ? h("span", { className: "tabDot", title: app.pristine ? "Not saved yet (saves on your first change)" : "Saving…" }, "•") : null,
        h("button", { className: "tabX", title: "Close tab (Alt+W) · the project stays in your projects", onclick: (e) => { e.stopPropagation(); close(id); } }, "✕"));
      return tab;
    });
    const plus = h("button", { className: "tabPlus", title: "New or open a project (Alt+T for a blank one)", onclick: (e) => plusMenu(e.currentTarget) }, "＋");
    bar.replaceChildren(h("div", { className: "tabList", role: "tablist" }, ...tabs), plus);
    bar.querySelector(".ptab.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function rename(label) {
    const input = h("input", { className: "tabRename", value: app.world.title || "", onkeydown: (e) => { if (e.key === "Enter") input.blur(); if (e.key === "Escape") { input.value = app.world.title; input.blur(); } e.stopPropagation(); },
      onblur: () => { const v = input.value.trim(); if (v && v !== app.world.title) app.renameProject(v); render(); } });
    label.replaceWith(input);
    input.focus(); input.select();
  }

  return { render, open, openNew, newBlank: (mode = "previs") => openNew(blank(), mode), close, cycle, adopt, add, restore, drop, invalidate, plusMenu: () => plusMenu(bar.querySelector(".tabPlus")), get ids() { return ui.tabs.slice(); } };
}
