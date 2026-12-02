// Shot-library UI: a search field with smart suggestions, and a small picker popover for one category.
import { LIB, CATS, COVERAGE, search, suggest, entry } from "./shotlib.js";

const iconOf = (r) => (r.cat === "coverage" ? r.e.icon : CATS[r.cat]?.icon || "•");
const catName = (cat) => (cat === "coverage" ? "Shot list" : CATS[cat]?.label || cat);

// opts: { placeholder, cats, onPick(result), context() → { text, world, people }, hint() → string }
export function makeSearch(h, opts) {
  const cats = opts.cats;
  const input = h("input", { type: "search", className: "libSearch", placeholder: opts.placeholder || "Search shots, angles, composition, lighting…", autocomplete: "off", spellcheck: false });
  const drop = h("div", { className: "libDrop", hidden: true });
  const hint = h("div", { className: "note libHint" });
  const wrap = h("div", { className: "libSearchWrap" }, input, drop, hint);
  let results = [], idx = 0;
  const refreshHint = () => (hint.textContent = opts.hint ? opts.hint() : "");
  function compute() {
    const q = input.value;
    if (q.trim()) return search(q, cats.filter((c) => c !== "coverage"), 30).filter((r) => r.cat !== "coverage" || cats.includes("coverage"));
    const sug = suggest(opts.context ? opts.context() : {});
    const out = [];
    if (cats.includes("coverage")) sug.coverage.slice(0, 3).forEach((c) => out.push({ cat: "coverage", id: c.id, e: c, sug: true }));
    sug.picks.filter((p) => cats.includes(p.cat)).forEach((p) => out.push({ cat: p.cat, id: p.id, e: entry(p.cat, p.id), sug: true }));
    // then a browsable sample of each category
    for (const cat of cats) if (cat !== "coverage") LIB[cat].slice(0, cat === "light" ? 8 : 5).forEach((e) => { if (!out.some((r) => r.cat === cat && r.id === e.id)) out.push({ cat, id: e.id, e }); });
    return out;
  }
  function draw() {
    results = compute();
    idx = Math.min(idx, Math.max(0, results.length - 1));
    drop.replaceChildren();
    if (!results.length) { drop.append(h("div", { className: "libEmpty" }, "Nothing matches. Try “close”, “low”, “ots”, “rembrandt”, “golden hour”, “tense”…")); return; }
    let lastGroup = null;
    results.forEach((r, i) => {
      const group = !input.value.trim() && r.sug ? "✨ Suggested" : catName(r.cat);
      if (group !== lastGroup) { drop.append(h("div", { className: "libGroup" }, group)); lastGroup = group; }
      drop.append(h("div", { className: "libItem" + (i === idx ? " on" : ""), onmousedown: (e) => { e.preventDefault(); pick(i); }, onmousemove: () => { if (idx !== i) { idx = i; mark(); } } },
        h("span", { className: "libIco" }, iconOf(r)),
        h("span", { className: "libTxt" }, h("b", {}, r.e.name), r.e.short ? h("small", {}, " " + r.e.short) : null, h("span", { className: "note" }, r.e.desc)),
        h("span", { className: "libCat" }, catName(r.cat))));
    });
  }
  const mark = () => drop.querySelectorAll(".libItem").forEach((el, i) => el.classList.toggle("on", i === idx));
  function open() { drop.hidden = false; draw(); }
  function close() { drop.hidden = true; }
  function pick(i) {
    const r = results[i];
    if (!r) return;
    input.value = "";
    close();
    input.blur();
    opts.onPick(r);
    refreshHint();
  }
  input.addEventListener("focus", () => { open(); refreshHint(); });
  input.addEventListener("input", () => { idx = 0; open(); });
  input.addEventListener("blur", () => setTimeout(close, 120));
  input.addEventListener("keydown", (e) => {
    if (e.key.startsWith("Arrow")) e.stopPropagation(); // arrows here pick results, they don't nudge the selection
    if (e.key === "ArrowDown") { idx = Math.min(results.length - 1, idx + 1); mark(); drop.querySelector(".libItem.on")?.scrollIntoView({ block: "nearest" }); e.preventDefault(); }
    else if (e.key === "ArrowUp") { idx = Math.max(0, idx - 1); mark(); drop.querySelector(".libItem.on")?.scrollIntoView({ block: "nearest" }); e.preventDefault(); }
    else if (e.key === "Enter") { pick(idx); e.preventDefault(); e.stopPropagation(); } // or the editor would also run its Enter shortcut
    else if (e.key === "Escape") { close(); input.blur(); e.stopPropagation(); }
  });
  refreshHint();
  return { el: wrap, input, refreshHint, close };
}

// Popover listing one category (or custom options) to change a single field.
// options: [[value, label, desc?]] overrides the library list (e.g. characters).
let openPop = null;
export function openPicker(h, anchor, { cat, current, options = null, onPick, allowNone = null }) {
  closePicker();
  const items = options || LIB[cat].map((e) => [e.id, e.name + (e.short ? ` (${e.short})` : ""), e.desc]);
  if (allowNone) items.unshift([null, allowNone, ""]);
  const q = h("input", { type: "search", className: "libSearch", placeholder: `Find ${cat ? CATS[cat].label.toLowerCase() : "…"}`, autocomplete: "off" });
  const listEl = h("div", { className: "popList" });
  const pop = h("div", { className: "picker glass", role: "listbox" }, items.length > 7 ? q : null, listEl);
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    listEl.replaceChildren(...items.filter(([v, l, d]) => !t || l.toLowerCase().includes(t) || (d || "").toLowerCase().includes(t) || (cat && entry(cat, v)?.aka?.some((a) => a.includes(t))))
      .map(([v, l, d]) => h("div", { className: "popItem" + (v === current ? " on" : ""), onmousedown: (e) => { e.preventDefault(); closePicker(); onPick(v); } }, h("b", {}, l), d ? h("span", { className: "note" }, d) : null)));
  };
  q.addEventListener("input", draw);
  q.addEventListener("keydown", (e) => { if (e.key === "Escape") { closePicker(); e.stopPropagation(); } if (e.key === "Enter") { e.stopPropagation(); e.preventDefault(); const first = listEl.querySelector(".popItem"); first?.dispatchEvent(new MouseEvent("mousedown")); } });
  draw();
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const W = Math.min(320, innerWidth - 16);
  pop.style.width = W + "px";
  pop.style.left = Math.max(8, Math.min(innerWidth - W - 8, r.left)) + "px";
  const below = r.bottom + 6, maxH = Math.min(360, innerHeight - 16);
  pop.style.maxHeight = maxH + "px";
  if (below + Math.min(maxH, pop.scrollHeight) > innerHeight - 8) pop.style.top = Math.max(8, r.top - 6 - Math.min(maxH, pop.scrollHeight)) + "px";
  else pop.style.top = below + "px";
  if (items.length > 7) setTimeout(() => q.focus(), 0);
  const off = (e) => { if (!pop.contains(e.target)) closePicker(); };
  setTimeout(() => addEventListener("pointerdown", off, true), 0);
  openPop = { pop, off };
}
export function closePicker() {
  if (!openPop) return false;
  removeEventListener("pointerdown", openPop.off, true);
  openPop.pop.remove();
  openPop = null;
  return true;
}
export { COVERAGE };
