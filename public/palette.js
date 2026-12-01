// Command palette (Ctrl+K): type to run any action or jump to any item.
export function openPalette(commands, { placeholder = "Type a command or an item name…" } = {}) {
  closePalette();
  const wrap = document.createElement("div");
  wrap.id = "palette";
  wrap.innerHTML = `<div class="paletteBox glass"><input id="paletteInput" type="text" autocomplete="off" spellcheck="false"><div id="paletteList" role="listbox"></div></div>`;
  document.body.append(wrap);
  const input = wrap.querySelector("input"), list = wrap.querySelector("#paletteList");
  input.placeholder = placeholder;
  let shown = [], idx = 0;
  const score = (c, q) => {
    if (!q) return 1;
    const hay = (c.label + " " + (c.group || "") + " " + (c.hint || "")).toLowerCase();
    let s = 0, pos = 0;
    for (const word of q.toLowerCase().split(/\s+/).filter(Boolean)) {
      const i = hay.indexOf(word, 0);
      if (i < 0) return 0;
      s += i === 0 ? 3 : hay[i - 1] === " " ? 2 : 1;
      pos = i;
    }
    return s + (c.label.toLowerCase().startsWith(q.toLowerCase()) ? 3 : 0) - pos * 0.001;
  };
  const render = () => {
    const q = input.value.trim();
    shown = commands.map((c) => [c, score(c, q)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([c]) => c);
    idx = Math.min(idx, Math.max(0, shown.length - 1));
    list.replaceChildren(...shown.map((c, i) => {
      const row = document.createElement("div");
      row.className = "paletteRow" + (i === idx ? " on" : "");
      row.setAttribute("role", "option");
      const l = document.createElement("span"); l.textContent = (c.icon ? c.icon + "  " : "") + c.label;
      const r = document.createElement("small"); r.textContent = c.keys || c.group || "";
      row.append(l, r);
      row.onmouseenter = () => { if (idx === i) return; idx = i; list.querySelectorAll(".paletteRow").forEach((r, k) => r.classList.toggle("on", k === i)); };
      row.onmousedown = (e) => { e.preventDefault(); run(c); }; // mousedown: the input keeps focus and no re-render can swallow the click
      return row;
    }));
    if (!shown.length) { const e = document.createElement("div"); e.className = "paletteEmpty"; e.textContent = "No matches"; list.append(e); }
    list.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  };
  const run = (c) => { closePalette(); setTimeout(() => c.run(), 0); };
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { idx = Math.min(shown.length - 1, idx + 1); render(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { idx = Math.max(0, idx - 1); render(); e.preventDefault(); }
    else if (e.key === "Enter") { if (shown[idx]) run(shown[idx]); e.preventDefault(); }
    else if (e.key === "Escape") { closePalette(); e.preventDefault(); }
    e.stopPropagation();
  });
  input.addEventListener("input", () => { idx = 0; render(); });
  wrap.addEventListener("pointerdown", (e) => { if (e.target === wrap) closePalette(); });
  escHandler = (e) => { if (e.key === "Escape") { closePalette(); e.preventDefault(); e.stopPropagation(); } else if (document.activeElement !== input && e.key.length === 1) input.focus(); };
  addEventListener("keydown", escHandler, true);
  render();
  input.focus();
}
let escHandler = null;
export function closePalette() {
  if (escHandler) { removeEventListener("keydown", escHandler, true); escHandler = null; }
  document.getElementById("palette")?.remove();
}
