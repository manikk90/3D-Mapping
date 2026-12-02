// Small glass notifications. Tips explain a mode / tool the first time you meet it.
const KEY = "world-builder:tips-off";
let off = new Set();
try { off = new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch {}
let enabled = true;
export function setTipsEnabled(v) { enabled = v; }
export function resetTips() { off = new Set(); try { localStorage.removeItem(KEY); } catch {} }

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

export function notify({ title, body = "", keys = [], tip = null, ms = 6000, kind = "info", actions = [] }) {
  if (tip && (!enabled || off.has(tip))) return;
  const host = document.getElementById("toasts");
  if (!host) return;
  // one toast per tip / title at a time, and only one tip on screen (tips are optional reading)
  for (const t of [...host.children]) if (t.dataset.id === (tip || title) || (tip && t.dataset.tip)) t.remove();
  const t = el("div", `toast glass ${kind}`);
  t.dataset.id = tip || title;
  if (tip) t.dataset.tip = "1";
  t.setAttribute("role", "status");
  t.append(el("b", null, title));
  if (body) t.append(el("p", null, body));
  if (keys.length) {
    const row = el("div", "toastKeys");
    for (const [k, label] of keys) { const s = el("span"); s.append(el("kbd", null, k), document.createTextNode(" " + label)); row.append(s); }
    t.append(row);
  }
  const bar = el("div", "toastActions");
  // optional action buttons: [[label, fn], …]
  for (const [label, fn] of actions) {
    const b = el("button", "toastDo", label);
    b.onclick = () => { t.remove(); fn(); };
    bar.append(b);
  }
  if (tip) {
    const never = el("button", "link", "Don't show again");
    never.onclick = () => { off.add(tip); try { localStorage.setItem(KEY, JSON.stringify([...off])); } catch {} ; t.remove(); };
    bar.append(never);
  }
  const close = el("button", "link", "Close");
  close.onclick = () => t.remove();
  bar.append(close);
  t.append(bar);
  host.append(t);
  while (host.children.length > 2) host.firstChild.remove(); // at most two cards at once: they cover the inspector
  let timer = setTimeout(() => t.remove(), ms);
  t.onmouseenter = () => clearTimeout(timer);
  t.onmouseleave = () => { timer = setTimeout(() => t.remove(), 2500); };
}
