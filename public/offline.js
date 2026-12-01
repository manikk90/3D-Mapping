// Keyword-based world generator used when no ANTHROPIC_API_KEY is set.
// It is deliberately simple: it lets you try the viewer without the agent.

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const has = (p, ...words) => words.some((w) => p.includes(w));

// Dining room like a typical "location plate": table, 4 chairs, window, props.
function diningRoom(title) {
  const o = (kind, x, y, z, rot_y = 0, s = [1, 1, 1], color = null) => ({ kind, x, y, z, sx: s[0], sy: s[1], sz: s[2], rot_y, color, label: null });
  return {
    title,
    summary: "Offline demo: dining room blockout (table, chairs, window, props).",
    environment: { sky: "overcast", background: "#3a3d42", fog: 0, ground: "studio", ground_color: null, size: 30, hilliness: 0, terrain_shape: "open", seed: 11, water_level: null },
    objects: [
      o("room", 0, 0, 0, 0, [8, 3, 6], "#c9c6c0"),
      o("table", 0, 0, -0.6, 0),
      o("chair", -1.25, 0, -0.6, 90), o("chair", 1.25, 0, -0.6, 270),
      o("chair", 0, 0, -1.4, 0), o("chair", 0, 0, 0.2, 180),
      o("window", 0.6, 0.9, -2.95, 0), o("cabinet", -3.3, 0, -2.6, 0),
      o("shelf", 3.4, 0, -1.5, 270), o("candle", -0.3, 0.75, -0.6), o("candle", 0.3, 0.75, -0.6),
      o("plate", -0.6, 0.75, -0.6), o("plate", 0.6, 0.75, -0.6), o("bottle", 0, 0.75, -0.75),
      o("cylinder", -3.4, 0, 1.6, 0, [0.6, 2.2, 0.6], "#bdbab4"), o("rug", 0, 0, -0.6, 0, [1.3, 1, 1.3]),
    ],
    scatter: [], characters: [], cameras: [],
    lights: [{ name: "Candle glow", type: "point", x: 0, y: 1.2, z: -0.6, color: "#ffb860", intensity: 2, distance: 6 }],
    camera: { x: 4.5, y: 3.4, z: 5.5, tx: 0, ty: 0.6, tz: -0.8 },
  };
}

const PALETTE = ["#5fd35f", "#e0905a", "#5aa0e0", "#b07ae0", "#e0d05a", "#e07aa8"];

// Very small rule-based editor so the offline mode can demo the shot workflow.
function offlineEdit(w, p) {
  w = structuredClone(w);
  w.characters ||= []; w.cameras ||= [];
  let did = [];
  const addMatch = /add (\w+|\d+) (characters?|people|persons?|log)/.exec(p) || (has(p, "character", "admi") && has(p, "add", "daalo", "dalo") ? [0, "1"] : null);
  if (addMatch) {
    const words = { one: 1, two: 2, three: 3, four: 4, ek: 1, do: 2, teen: 3 };
    const n = Math.min(6, Number(addMatch[1]) || words[addMatch[1]] || 2);
    for (let i = 0; i < n; i++) {
      const k = w.characters.length;
      const type = k % 2 ? "woman" : "man", label = type === "man" ? "Man" : "Woman";
      const name = `${label}_${w.characters.filter((c) => c.type === type).length + 1}`;
      w.characters.push({ name, type, x: -1 + k * 0.8, z: 1.5, rot_y: 180, pose: "stand", color: PALETTE[k % PALETTE.length], show_label: true });
    }
    did.push(`added ${n} character(s)`);
  }
  if (has(p, "crowd", "audience", "bheed", "log ")) {
    w.crowds ||= [];
    w.crowds.push({ name: `Crowd_${w.crowds.length + 1}`, type: has(p, "audience", "seated") ? "seated" : has(p, "walk") ? "walking" : "standing", count: 24, cx: 0, cz: 2, radius: 3, face_x: 0, face_z: -2, seed: 7, palette: "muted", with_seats: true });
    did.push("added a crowd");
  }
  if (has(p, "sit", "baith")) {
    const chairs = w.objects.filter((o) => o.kind === "chair");
    // prefer two chairs that face each other
    let pair = chairs;
    for (let i = 0; i < chairs.length; i++) for (let j = i + 1; j < chairs.length; j++)
      if (Math.abs(((chairs[i].rot_y - chairs[j].rot_y + 540) % 360) - 180) < 5) { pair = [chairs[i], chairs[j]]; i = j = 99; }
    if (!w.characters.length) did.push("there's nobody to seat yet (add characters first)");
    else if (!chairs.length) did.push("there are no chairs to sit on (add chairs first)");
    else {
      w.characters.forEach((c, i) => { const ch = pair[i % Math.max(1, pair.length)]; if (!ch) return; Object.assign(c, { x: ch.x, z: ch.z, rot_y: ch.rot_y, pose: "sit" }); });
      did.push("seated the characters on the chairs");
    }
  }
  if (has(p, "shot", "camera", "ots", "coverage", "wide")) {
    const [a, b] = w.characters;
    if (a && b) {
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
      let nx = -(b.z - a.z), nz = b.x - a.x; const L = Math.hypot(nx, nz) || 1; nx /= L; nz /= L;
      if (nz < 0) { nx = -nx; nz = -nz; } // keep cameras on the open (+Z) side: 180-degree rule
      const cam = (name, x, y, z, look_at, focal) => ({ name, x, y, z, look_at, tx: mx, ty: 1, tz: mz, focal_mm: focal, aspect: "16:9", move: "static", move_seconds: 4 });
      const ots = (from, to) => { const dx = from.x - to.x, dz = from.z - to.z, d = Math.hypot(dx, dz) || 1; return [from.x + (dx / d) * 0.6 + nx * 0.45, from.z + (dz / d) * 0.6 + nz * 0.45]; };
      const [ox1, oz1] = ots(b, a), [ox2, oz2] = ots(a, b);
      w.cameras.push(cam("Wide", mx + nx * 4, 1.5, mz + nz * 4, null, 24), cam(`OTS on ${a.name}`, ox1, 1.25, oz1, a.name, 40), cam(`OTS on ${b.name}`, ox2, 1.25, oz2, b.name, 40));
      did.push("added a wide + two OTS shots on one side of the action line");
    } else did.push("need two characters before adding coverage");
  }
  w.summary = did.length ? "Offline edit: " + did.join(", ") + "." : "Offline mode can only add characters, seat them, add a crowd or add shots. The AI agent can make any edit.";
  return w;
}

// Extra set dressing for "detailed" builds: bespoke parts and small props.
function detailRoom(w) {
  const part = (shape, p, s, color, r = [0, 0, 0]) => ({ shape, p, r, s, color });
  const obj = (kind, x, y, z, rot_y, s, color, extra_parts) => ({ kind, x, y, z, sx: s[0], sy: s[1], sz: s[2], rot_y, color, label: null, extra_parts });
  w.environment.detail = "detailed";
  const table = w.objects.find((o) => o.kind === "table");
  if (table) table.extra_parts = [part("box", [0, 0.76, 0], [1.4, 0.01, 0.35], "#a0412d"), part("box", [0, 0.66, 0.42], [1.7, 0.08, 0.03], "#b8a890")];
  w.objects.push(
    obj("box", -1.8, 1.2, -2.93, 0, [0.9, 0.7, 0.05], "#6a5a48", [part("box", [0, 0, 0.6], [0.85, 0.85, 0.2], "#c9b48a")]),
    obj("box", 2.2, 1.3, -2.93, 0, [0.7, 0.9, 0.05], "#4a5a6a", null),
    obj("box", 0.6, 0.9, -2.85, 0, [1.5, 1.6, 0.04], "#8a3a3a", [part("box", [-0.35, 0.02, 0], [0.32, 1, 1], "#7a2f2f"), part("box", [0.35, 0.02, 0], [0.32, 1, 1], "#7a2f2f")]),
    obj("cylinder", -0.5, 0.75, -0.45, 0, [0.08, 0.1, 0.08], "#e8e4dc", null),
    obj("cylinder", 0.5, 0.75, -0.75, 0, [0.08, 0.1, 0.08], "#e8e4dc", null),
    obj("box", 3.35, 1.42, -1.5, 270, [0.6, 0.2, 0.25], "#5a3a2a", null),
  );
  w.summary = "Offline demo: detailed dining room (curtains, frames, cups, table runner).";
  return w;
}

const TEMPLATES = {
  dining: () => diningRoom("Candle-lit dining room"),
  street: () => offlineWorld("cyberpunk city at night", {}),
  forest: () => offlineWorld("forest village with hills at sunset", {}),
  island: () => offlineWorld("tropical island with palms", {}),
  castle: () => offlineWorld("medieval castle with forest and hills", {}),
  studio: () => ({
    title: "Studio stage", summary: "An empty studio floor for blocking.",
    environment: { sky: "overcast", background: "#30333a", fog: 0, ground: "studio", ground_color: null, size: 30, hilliness: 0, terrain_shape: "open", seed: 5, water_level: null },
    objects: [], scatter: [], characters: [], cameras: [], lights: [],
    camera: { x: 6, y: 4.5, z: 8, tx: 0, ty: 0.8, tz: 0 },
  }),
};
export const TEMPLATE_LIST = [
  ["dining", "🍽", "Dining room"], ["street", "🌃", "Night city"], ["forest", "🌲", "Forest village"],
  ["island", "🏝", "Island"], ["castle", "🏰", "Castle"], ["studio", "🎬", "Studio stage"],
];
export function template(name) { const w = (TEMPLATES[name] || TEMPLATES.studio)(); w.title = TEMPLATE_LIST.find((t) => t[0] === name)?.[2] || w.title; return w; }

// How many people a new-world description asks for ("two detectives", "a couple", "do log"...).
function peopleIn(p) {
  const words = { one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ek: 1, do: 2, teen: 3, char: 4 };
  const m = /\b(\d+|one|two|three|four|five|six|ek|do|teen|char)\s+(people|persons|men|women|friends|characters|log|detectives|kids|actors|strangers|lovers|brothers|sisters)\b/.exec(p);
  if (m) return Math.min(6, Number(m[1]) || words[m[1]] || 2);
  if (/\b(couple|man and (a )?woman|woman and (a )?man|conversation|dialogue|talking|argue|arguing|interview|baat|date)\b/.test(p)) return 2;
  if (/\b(a|one|ek) (man|woman|person|girl|boy|detective|kid|child)\b/.test(p)) return 1;
  return 0;
}
// New worlds with people in the description get blocked characters (seated at a table when there is one).
function populate(w, p) {
  const n = w.characters?.length ? 0 : peopleIn(p);
  if (!n) return w;
  const sit = w.objects.some((o) => o.kind === "chair") && (has(p, "sit", "seated", "table", "dining", "dinner", "baith") || !has(p, "stand", "walk"));
  const out = offlineEdit(w, `add ${n} characters${sit ? " sit" : ""}`);
  out.summary = w.summary + ` Blocked ${n} character${n > 1 ? "s" : ""}${sit ? " at the table" : ""}.`;
  return out;
}

export function offlineWorld(prompt, opts = {}) {
  const p = prompt.toLowerCase();
  if (opts.current) return offlineEdit(opts.current, p);
  return populate(newOfflineWorld(prompt, p, opts), p);
}

function newOfflineWorld(prompt, p, { hasImage = false, detail = "quick" } = {}) {
  if (hasImage || has(p, "room", "dining", "kitchen", "interior", "kamra", "table", "office", "cafe", "restaurant")) { const w = diningRoom(prompt.slice(0, 40) || "Dining room"); return detail === "detailed" ? detailRoom(w) : w; }
  const seed = [...p].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const r = rng(seed);

  const env = {
    background: null,
    sky: has(p, "night", "raat") ? "night" : has(p, "sunset", "shaam") ? "sunset" : has(p, "alien", "mars") ? "alien" : "day",
    fog: has(p, "fog", "mist", "kohra") ? 0.6 : 0.15,
    ground: has(p, "desert", "beach", "registan") ? "sand" : has(p, "snow", "barf", "winter") ? "snow" : has(p, "city", "shehar") ? "asphalt" : has(p, "volcano", "lava") ? "lava" : "grass",
    ground_color: null,
    size: 240,
    hilliness: has(p, "hill", "mountain", "pahad", "valley") ? 0.7 : has(p, "city", "shehar") ? 0 : 0.25,
    terrain_shape: has(p, "island", "beach", "tapu") ? "island" : has(p, "valley", "ghati") ? "valley" : "open",
    seed,
    water_level: has(p, "lake", "island", "river", "nadi", "sea", "jheel") ? 0.4 : null,
  };

  const objects = [];
  const scatter = [];
  const lights = [];
  const characters = [];
  const O = (kind, x, z, s = 1, extra = {}) =>
    objects.push({ kind, x, y: 0, z, sx: s, sy: s, sz: s, rot_y: Math.round(r() * 360), color: null, label: null, ...extra });

  if (has(p, "city", "shehar", "town", "street", "road", "alley", "neon", "traffic", "sadak", "gali")) {
    for (let gx = -4; gx <= 4; gx++)
      for (let gz = -4; gz <= 4; gz++) {
        if (gx === 0 || gz === 0) continue;
        O("skyscraper", gx * 22, gz * 22, 0.4 + r() * 1.1, { rot_y: 0 });
      }
    objects.push({ kind: "road", x: 0, y: 0, z: 0, sx: 12, sy: 1, sz: 220, rot_y: 0, color: null, label: null });
    objects.push({ kind: "road", x: 0, y: 0, z: 0, sx: 12, sy: 1, sz: 220, rot_y: 90, color: null, label: null });
    for (let i = -4; i <= 4; i++) {
      O("lamp", 8, i * 22, 1, { rot_y: 0 });
      O("car", -3, i * 22 + 6, 1, { rot_y: 0 });
    }
  }
  if (has(p, "village", "gaon", "gaav")) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2, d = 25 + r() * 15;
      O(r() > 0.5 ? "house" : "hut", Math.cos(a) * d, Math.sin(a) * d, 0.8 + r() * 0.5, { rot_y: (-a * 180) / Math.PI + 90 });
    }
    O("tower", 0, 0, 1);
    for (let i = 0; i < 6; i++) characters.push({ name: `Villager_${i + 1}`, type: ["man", "woman", "child"][i % 3], x: (r() - 0.5) * 30, z: (r() - 0.5) * 30, rot_y: Math.round(r() * 360), pose: i % 2 ? "walk" : "talk", color: null, show_label: false });
  }
  if (has(p, "castle", "qila", "fort")) {
    for (const [x, z] of [[-20, -20], [20, -20], [-20, 20], [20, 20]]) O("tower", x, z, 1.6, { rot_y: 0 });
    for (const [x, z, rot] of [[0, -20, 0], [0, 20, 0], [-20, 0, 90], [20, 0, 90]])
      objects.push({ kind: "wall", x, y: 0, z, sx: 40, sy: 8, sz: 2, rot_y: rot, color: null, label: null });
  }
  if (has(p, "mountain", "pahad")) for (let i = 0; i < 6; i++) O("mountain", (r() - 0.5) * 200, -80 - r() * 30, 1 + r());
  if (has(p, "forest", "jungle", "jangal", "trees", "ped")) {
    scatter.push({ kind: env.ground === "snow" ? "pine" : "tree", count: 120, cx: 0, cz: 0, radius: 110, min_scale: 0.7, max_scale: 1.4, color: null });
    scatter.push({ kind: "bush", count: 60, cx: 0, cz: 0, radius: 110, min_scale: 0.6, max_scale: 1.2, color: null });
  }
  if (has(p, "desert", "registan", "beach", "island")) scatter.push({ kind: "palm", count: 25, cx: 0, cz: 0, radius: 60, min_scale: 0.8, max_scale: 1.3, color: null });
  if (has(p, "alien", "crystal", "fantasy")) scatter.push({ kind: "crystal", count: 40, cx: 0, cz: 0, radius: 90, min_scale: 0.5, max_scale: 2.5, color: null });
  scatter.push({ kind: "rock", count: 30, cx: 0, cz: 0, radius: 110, min_scale: 0.5, max_scale: 2, color: null });
  if (env.sky === "day") for (let i = 0; i < 6; i++) objects.push({ kind: "cloud", x: (r() - 0.5) * 200, y: 70 + r() * 20, z: (r() - 0.5) * 200, sx: 2, sy: 1, sz: 1.5, rot_y: 0, color: null, label: null });
  if (objects.length === 0 && scatter.length === 1) {
    O("house", 0, 0, 1.2);
    scatter.push({ kind: "tree", count: 40, cx: 0, cz: 0, radius: 80, min_scale: 0.8, max_scale: 1.3, color: null });
  }

  return {
    title: prompt.slice(0, 40) || "Untitled world",
    summary: "Offline demo world (keyword based). The AI agent builds much richer worlds.",
    environment: env,
    objects,
    scatter,
    lights,
    characters,
    cameras: [],
    camera: has(p, "city", "shehar", "town", "street", "road", "alley", "neon", "traffic", "sadak", "gali") ? { x: 170, y: 130, z: 170, tx: 0, ty: 10, tz: 0 } : { x: 90, y: 60, z: 90, tx: 0, ty: 0, tz: 0 },
  };
}
