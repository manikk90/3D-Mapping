// Rebindable shortcuts. Each action has a default combo like "KeyG", "Ctrl+KeyZ", "Shift+KeyL".
// "free" actions ignore Shift / Alt (they use them as modifiers, e.g. nudge step size).
const KEY = "world-builder:keymap";
let overrides = {};
try { overrides = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch {}

export function comboOf(e) {
  const p = [];
  if (e.ctrlKey || e.metaKey) p.push("Ctrl");
  if (e.altKey) p.push("Alt");
  if (e.shiftKey) p.push("Shift");
  p.push(e.code);
  return p.join("+");
}
const NAMES = { BracketLeft: "[", BracketRight: "]", Slash: "/", Backslash: "\\", Period: ".", Comma: ",", Semicolon: ";", Quote: "'", Minus: "-", Equal: "=", Backquote: "`", Space: "Space", Escape: "Esc", Delete: "Del", Backspace: "⌫", Enter: "Enter", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", PageUp: "PgUp", PageDown: "PgDn", End: "End", Home: "Home", Tab: "Tab" };
export function pretty(combo) {
  if (!combo) return "—";
  return combo.split("+").map((p) => NAMES[p] || p.replace(/^Key/, "").replace(/^Digit/, "").replace(/^Numpad/, "Num")).join("+");
}
export function comboFor(action) { return overrides[action.id] ?? action.key; }
export function setOverride(id, combo) { if (combo === null) delete overrides[id]; else overrides[id] = combo; save(); }
export function resetAll() { overrides = {}; save(); }
function save() { try { localStorage.setItem(KEY, JSON.stringify(overrides)); } catch {} }
export function conflicts(actions, id, combo) { return actions.filter((a) => a.id !== id && comboFor(a) === combo).map((a) => a.label); }

// Find the action for a key event in the current context.
export function match(actions, e, ctx) {
  const full = comboOf(e);
  const ctrl = e.ctrlKey || e.metaKey;
  for (const a of actions) {
    const c = comboFor(a);
    if (!c || (a.when && !a.when(ctx))) continue;
    if (c === full) return a;
    if (a.free) { const parts = c.split("+"); if (parts.at(-1) === e.code && parts.includes("Ctrl") === ctrl && (!parts.includes("Shift") || e.shiftKey)) return a; }
  }
  return null;
}
