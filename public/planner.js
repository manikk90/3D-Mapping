// 🧠 Board planner: story / script / prompt / images (or the current scene) → scenes + a shot list.
// The AI version asks the model for a plan using the shot library's ids; the offline version uses
// keywords and coverage presets so the whole flow works without AI too.
import { LIB, COVERAGE, ids, entry, moodTags, suggest } from "./shotlib.js";

const POSES = ["stand", "sit", "walk", "talk", "wave", "point", "crouch", "lie"];
const TYPES = ["man", "woman", "youth", "child"];
const list = (cat) => LIB[cat].map((e) => `${e.id} (${e.name}${e.short ? ", " + e.short : ""}: ${e.desc.split(":")[0].replace(/\.$/, "")})`).join("; ");

export const PLAN_RULES = `You are a film director and storyboard artist planning a previs board in a 3D previs tool.
Read the INPUT: it can be a story, a script, a scene description, a one-line prompt, or a mix, in English or Hinglish. Attached images are references (a location plate, characters, or mood); use what they show.

Plan it as scenes and frames:
- Scenes: split only where the location or time changes; at most 4 scenes. scene.location is a complete brief for a 3D set builder: the place, interior or exterior, era/style, the key set pieces and how they are arranged, time of day and weather. If an attached image is that location, set scene.image to its index (0-based), else null. scene.time is one of day, night, sunset, dawn, overcast, interior. scene.light is the overall lighting look (from LIGHT).
- scene.characters: everyone who appears in that scene. Keep names identical across scenes; use names from the input, else short role names ("Detective", "Old man"). type is man, woman, youth or child; look is one short visual description.
- scene.blocking: where each person is and what they are doing (e.g. "Ravi and Meera sit facing each other across the dining table").
- Frames: FRAME_COUNT, in story order, spread over the scenes. Each frame is one storyboard panel. beat = what happens, one short present-tense sentence. Pick size, angle, view, comp, light, move from the lists. subject = the character the frame is about (null for pure establishing or object shots); other = the second character for two-shots, OTS, dirty/clean singles and POV (for POV, other is the person whose eyes we look through). light = null to keep the scene look, or a per-shot pattern (rembrandt, split, rim, under…). lens_mm = null unless a specific lens matters. poses = only characters whose pose in this frame differs from the blocking, else null. dialogue = the key line spoken, if any. seconds = screen time, 2–8.
- Direct it well: open each new location with an establishing or wide shot; stay on one side of the action line (180° rule); vary shot sizes; get tighter as emotion rises; cover dialogue with OTS and clean singles; use inserts for important props, POV for discovery, low angles for power, high angles for vulnerability, negative space for isolation; motivate lighting with the time of day and mood; give action a camera move.

LISTS (use the ids exactly):
SIZE: ${list("size")}
ANGLE: ${list("angle")}
VIEW: ${list("view")}
COMP: ${list("comp")}
LIGHT: ${list("light")}
MOVE: ${list("move")}
POSE: ${POSES.join(", ")}`;

export const PLAN_FORMAT = `Reply with ONLY this JSON (no markdown):
{"title": string, "logline": string, "style": {"genre": string, "mood": string, "palette": string},
 "scenes": [{"title": string, "location": string, "time": string, "light": LIGHT, "characters": [{"name": string, "type": "man|woman|youth|child", "look": string}], "blocking": string, "image": number|null}],
 "frames": [{"scene": number, "beat": string, "size": SIZE, "angle": ANGLE, "view": VIEW, "subject": string|null, "other": string|null, "comp": COMP, "light": LIGHT|null, "move": MOVE, "lens_mm": number|null, "poses": [{"name": string, "pose": POSE}]|null, "dialogue": string|null, "seconds": number}]}`;

// The text task sent with PLAN_RULES (+ PLAN_FORMAT for engines without structured outputs).
export function planTask({ text, frames = 0, imageCount = 0, current = null }) {
  const count = frames > 0 ? `exactly ${frames} frames` : "as many frames as the story needs (4 to 12)";
  let task = PLAN_RULES.replace("FRAME_COUNT", count);
  if (current) {
    task += `\n\nCURRENT SCENE (plan frames for this existing 3D set; return exactly one scene that describes it, keep its characters and do not add new ones):\n${JSON.stringify(current)}`;
  }
  task += `\n\nINPUT:\n${text?.trim() || (current ? "Cover this scene with a strong, varied set of shots." : "")}`;
  if (imageCount) task += `\n\n(${imageCount} reference image${imageCount > 1 ? "s are" : " is"} attached, indexed from 0.)`;
  return task;
}

// A compact description of the current world for "by scene" planning.
export function sceneSummary(world) {
  return {
    title: world.title, summary: world.summary,
    time: world.environment?.sky, interior: (world.objects || []).some((o) => o.kind === "room"),
    characters: (world.characters || []).map((c) => ({ name: c.name, type: c.type, pose: c.pose, x: c.x, z: c.z, facing_deg: c.rot_y })),
    crowds: (world.crowds || []).map((c) => ({ type: c.type, count: c.count })),
    set_pieces: [...new Set((world.objects || []).map((o) => o.label || o.kind))].slice(0, 30),
  };
}

const oneOf = (v, opts, d) => (opts.includes(v) ? v : d);
// Cut at a word boundary with an ellipsis.
export const shortTitle = (t, n = 48) => { t = (t || "").trim(); if (t.length <= n) return t; const cut = t.slice(0, n); const i = cut.lastIndexOf(" "); return (i > n * 0.5 ? cut.slice(0, i) : cut).replace(/[,;:\-–]+$/, "") + "…"; };
const str = (v, d = "") => (typeof v === "string" ? v : d).trim();
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : d);

// Validate / repair anything a model (or a person) produced.
export function normalizePlan(raw, { frames: want = 0, maxScenes = 4 } = {}) {
  const p = raw && typeof raw === "object" ? raw : {};
  const scenes = (Array.isArray(p.scenes) ? p.scenes : []).slice(0, maxScenes).map((s, i) => ({
    title: str(s?.title, `Scene ${i + 1}`) || `Scene ${i + 1}`,
    location: str(s?.location, str(p.logline, "")),
    time: oneOf(s?.time, ["day", "night", "sunset", "dawn", "overcast", "interior"], "day"),
    light: oneOf(s?.light, ids("light"), "natural"),
    characters: (Array.isArray(s?.characters) ? s.characters : []).slice(0, 8).map((c, j) => ({ name: str(c?.name, `Person ${j + 1}`).slice(0, 24) || `Person ${j + 1}`, type: oneOf(c?.type, TYPES, "man"), look: str(c?.look) })),
    blocking: str(s?.blocking),
    image: Number.isInteger(s?.image) && s.image >= 0 ? s.image : null,
  }));
  if (!scenes.length) scenes.push({ title: "Scene 1", location: str(p.logline), time: "day", light: "natural", characters: [], blocking: "", image: null });
  let frames = (Array.isArray(p.frames) ? p.frames : []).slice(0, 24).map((f) => normalizeFrame(f, scenes));
  if (want > 0 && frames.length > want) frames = frames.slice(0, want);
  return {
    title: shortTitle(str(p.title, scenes[0].title), 60),
    logline: str(p.logline),
    style: { genre: str(p.style?.genre), mood: str(p.style?.mood), palette: str(p.style?.palette) },
    scenes, frames,
  };
}
let fid = 0;
export const newFrameId = () => `f${Date.now().toString(36)}${(fid++).toString(36)}`;
export function normalizeFrame(f, scenes) {
  const scene = Math.max(0, Math.min(scenes.length - 1, Math.round(num(f?.scene, 0))));
  const names = scenes[scene]?.characters.map((c) => c.name) || [];
  const who = (n) => { const s = str(n); if (!s) return null; return names.find((x) => x.toLowerCase() === s.toLowerCase()) || (names.length ? null : s); };
  return {
    id: f?.id || newFrameId(), scene,
    beat: str(f?.beat).slice(0, 160),
    size: oneOf(f?.size, ids("size"), "ms"), angle: oneOf(f?.angle, ids("angle"), "eye"), view: oneOf(f?.view, ids("view"), "three_q"),
    subject: who(f?.subject), other: who(f?.other),
    comp: oneOf(f?.comp, ids("comp"), "auto"), light: f?.light && ids("light").includes(f.light) ? f.light : null,
    move: oneOf(f?.move, ids("move"), "static"), lens_mm: f?.lens_mm ? Math.max(10, Math.min(200, num(f.lens_mm, 35))) : null,
    poses: Array.isArray(f?.poses) ? f.poses.filter((x) => x && POSES.includes(x.pose) && str(x.name)).map((x) => ({ name: who(x.name) || str(x.name), pose: x.pose })).slice(0, 8) : null,
    dialogue: str(f?.dialogue).slice(0, 200) || null,
    seconds: Math.max(1, Math.min(15, num(f?.seconds, 3))),
    ...(Number.isFinite(f?.az) ? { az: f.az } : {}),
  };
}

// Frames from a coverage preset for the given characters (A, B…).
export function framesFromCoverage(id, { scene = 0, chars = [], light = null } = {}) {
  const c = COVERAGE.find((x) => x.id === id);
  if (!c) return [];
  const [A, B] = chars;
  return c.frames.filter((f) => !(f.who === "B" && !B) && !(c.need >= 2 && !B && ["ots", "dirty", "clean", "two_shot", "pov"].includes(f.view)))
    .map((f) => ({
      id: newFrameId(), scene, beat: f.beat.replace(/\bA\b/g, A || "A").replace(/\bB\b/g, B || "B").replace("B's", `${B || "B"}'s`).replace("A's", `${A || "A"}'s`),
      size: f.size, angle: f.angle, view: f.view, subject: f.who === "B" ? B : f.who ? A : null, other: f.who === "B" ? A : f.who ? B || null : null,
      comp: f.comp || "auto", light: f.light || light, move: f.move || "static", lens_mm: null, poses: null, dialogue: null, seconds: 3,
      ...(f.az != null ? { az: f.az } : {}),
    }));
}

// ---------- offline planner (no AI) ----------
const NOT_NAMES = new Set(["The", "A", "An", "She", "He", "They", "Then", "When", "But", "And", "INT", "EXT", "Day", "Night", "Scene", "In", "On", "At", "It", "His", "Her", "Their", "Later", "Suddenly", "Meanwhile", "After", "Before", "Inside", "Outside", "Morning", "Evening", "One", "Two", "Three", "This", "That", "There", "We", "I", "You", "Close", "Wide", "Cut", "Fade", "Camera", "Shot", "With", "As", "Finally", "Phir", "Aur", "Ek", "Do", "Woh", "Wo", "Hai", "Ki", "Ke", "Mein", "Se", "Par", "Raat", "Subah", "Shaam"]);
function namesIn(text) {
  const out = [];
  for (const m of text.matchAll(/\b([A-Z][a-z]{2,12})\b/g)) if (!NOT_NAMES.has(m[1]) && !out.includes(m[1])) out.push(m[1]);
  return out.slice(0, 4);
}
const FEMALE = /\b(she|her|woman|girl|wife|mother|maa|mom|lady|queen|sister|didi|aunty|ladki|aurat|meera|priya|anita|sara|riya|neha|pooja|anjali|kavya|simran|zoya|maya)\b/i;
function guessType(name, text) {
  if (/^(meera|priya|anita|sara|riya|neha|pooja|anjali|kavya|simran|zoya|maya|ananya|isha|aisha|sita|radha|lakshmi|emma|anna|maria|lisa|kate|lucy|julia|sophia|olivia)$/i.test(name)) return "woman";
  const near = new RegExp(`${name}[^.]{0,40}\\b(she|her)\\b`, "i");
  if (near.test(text)) return "woman";
  if (/\b(kid|boy|girl|child|bachcha|baccha)\b/i.test(name)) return "child";
  return "man";
}
function sceneTime(t) {
  if (/\b(night|raat|midnight|moon)\b/i.test(t)) return "night";
  if (/\b(sunset|dusk|shaam|evening|golden)\b/i.test(t)) return "sunset";
  if (/\b(dawn|sunrise|subah|morning)\b/i.test(t)) return "dawn";
  if (/\b(rain\w*|cloud\w*|overcast|storm\w*|baarish)\b/i.test(t)) return "overcast";
  if (/\b(room|kitchen|office|cafe|restaurant|bar|interior|inside|house|ghar|kamra|hall|studio|dining|bedroom)\b/i.test(t)) return "interior";
  return "day";
}
function lookFor(tags, time) {
  if (tags.has("horror")) return "low_key";
  if (tags.has("tension") || tags.has("mystery")) return time === "night" ? "low_key" : "chiaroscuro";
  if (tags.has("cyberpunk")) return "neon";
  if (tags.has("romance") || tags.has("intimate")) return time === "sunset" ? "golden_hour" : time === "night" || time === "interior" ? "practical" : "golden_hour";
  if (tags.has("comedy")) return "high_key";
  if (tags.has("sad")) return time === "interior" ? "window" : "overcast";
  if (time === "sunset") return "golden_hour";
  if (time === "night") return "moonlight";
  if (time === "dawn") return "blue_hour";
  if (time === "overcast") return "overcast";
  return "natural";
}
function coverageFor(tags, people) {
  const order = ["horror", "tension", "romance", "action", "comedy", "crowd", "product", "dialogue", "establishing"];
  for (const t of order) {
    if (!tags.has(t)) continue;
    const id = { tension: "tension", horror: "horror", romance: "romance", action: "action", comedy: "comedy", crowd: "crowd", product: "product", dialogue: "dialogue", establishing: "establishing" }[t];
    const c = COVERAGE.find((x) => x.id === id);
    if (c && c.need <= people) return id;
  }
  return people >= 2 ? "dialogue" : people === 1 ? "monologue" : "establishing";
}

// Role nouns ("a detective", "the suspect", "ladka", "maa") when a text has no names.
const ROLES = [["detective", "man"], ["suspect", "man"], ["officer", "man"], ["policeman", "man"], ["inspector", "man"], ["doctor", "man"], ["patient", "man"], ["teacher", "woman"], ["student", "youth"],
  ["boss", "man"], ["waiter", "man"], ["king", "man"], ["queen", "woman"], ["soldier", "man"], ["thief", "man"], ["villain", "man"], ["hero", "man"], ["stranger", "man"], ["old man", "man"], ["old woman", "woman"],
  ["mother", "woman"], ["father", "man"], ["son", "youth"], ["daughter", "youth"], ["wife", "woman"], ["husband", "man"], ["girlfriend", "woman"], ["boyfriend", "man"], ["girl", "youth"], ["boy", "youth"], ["child", "child"], ["kid", "child"],
  ["woman", "woman"], ["man", "man"], ["maa", "woman"], ["papa", "man"], ["beta", "youth"], ["beti", "youth"], ["ladka", "youth"], ["ladki", "youth"], ["aadmi", "man"], ["aurat", "woman"], ["bachcha", "child"], ["dost", "man"]];
function rolesIn(text) {
  const t = " " + text.toLowerCase().replace(/[^a-z\s]/g, " ") + " ";
  const hits = [];
  for (const [w, type] of ROLES) {
    const i = t.indexOf(` ${w} `);
    if (i >= 0 && !hits.some((h) => h.w.includes(w) || w.includes(h.w))) hits.push({ w, type, i });
  }
  return hits.sort((a, b) => a.i - b.i).slice(0, 4).map((h) => ({ name: h.w.replace(/\b\w/g, (c) => c.toUpperCase()), type: h.type, look: "" }));
}

export function offlinePlan(text = "", { frames: want = 0, world = null, mode = "story", imageCount = 0 } = {}) {
  const t = text.trim();
  if (mode === "scene" && world) {
    const chars = (world.characters || []).map((c) => c.name);
    const tags = moodTags(t);
    const cov = t ? coverageFor(tags, chars.length) : suggest({ world }).coverage[0].id;
    let frames = framesFromCoverage(cov, { chars });
    frames = fitCount(frames, want, chars);
    return { title: world.title || "Board", logline: t, style: { genre: "", mood: [...tags.keys()].join(", "), palette: "" },
      scenes: [{ title: world.title || "Scene 1", location: world.title || "", time: "day", light: "natural", characters: (world.characters || []).map((c) => ({ name: c.name, type: c.type, look: "" })), blocking: "", image: null, current: true }],
      frames };
  }
  // split into scenes: screenplay headings, blank lines, or "later / next day / phir" transitions
  let chunks = t.split(/\n\s*\n|(?=\b(?:INT\.|EXT\.)\s)/).map((x) => x.trim()).filter(Boolean);
  if (chunks.length === 1) chunks = t.split(/(?<=[.!?])\s+(?=(?:Later|Next day|The next day|Meanwhile|Years later|Phir|Agle din|Baad mein)\b)/i).map((x) => x.trim()).filter(Boolean);
  if (!chunks.length) chunks = [imageCount ? "The location in the photo" : "A simple studio set"];
  chunks = chunks.slice(0, 4);
  const allNames = namesIn(t);
  const scenes = chunks.map((chunk, i) => {
    const time = sceneTime(chunk);
    const tags = moodTags(chunk);
    let names = namesIn(chunk);
    if (!names.length && allNames.length && i > 0) names = allNames.slice(0, 2);
    let characters = names.map((n) => ({ name: n, type: guessType(n, t), look: "" }));
    if (!characters.length) characters = rolesIn(chunk);
    if (!characters.length) {
      const m = /\b(\d+|two|three|four|do|teen|char)\s+(people|persons|men|women|friends|log|detectives|kids)\b/i.exec(chunk);
      const words = { two: 2, three: 3, four: 4, do: 2, teen: 3, char: 4 };
      const count = m ? Math.min(4, Number(m[1]) || words[m[1].toLowerCase()] || 2) : /\b(couple|man and (a )?woman|conversation|talking|argue|dialogue|baat)\b/i.test(chunk) ? 2 : /\b(a|one|ek) (man|woman|person|girl|boy|detective)\b/i.test(chunk) ? 1 : 0;
      const noun = m && !/^(people|persons|log)$/i.test(m[2]) ? m[2].toLowerCase().replace(/(men|women)$/, (x) => (x === "men" ? "man" : "woman")).replace(/s$/, "") : null;
      const roleType = noun === "woman" ? "woman" : noun === "kid" ? "child" : "man";
      for (let k = 0; k < count; k++) {
        if (noun) characters.push({ name: `${noun[0].toUpperCase() + noun.slice(1)} ${k + 1}`, type: roleType, look: "" });
        else characters.push({ name: k % 2 ? (FEMALE.test(chunk) ? "Woman" : "Man 2") : "Man", type: k % 2 && FEMALE.test(chunk) ? "woman" : "man", look: "" });
      }
    }
    return { title: shortTitle(chunk.split(/[.!?\n]/)[0], 48) || `Scene ${i + 1}`, location: chunk.slice(0, 400), time, light: lookFor(tags, time), characters,
      blocking: /\b(sit|sitting|seated|table|dinner|baith)\b/i.test(chunk) ? "seated at the table" : "", image: imageCount ? Math.min(i, imageCount - 1) : null, _tags: tags };
  });
  const total = want > 0 ? want : Math.min(12, Math.max(4, scenes.reduce((a, s) => a + Math.min(6, 3 + s.characters.length), 0)));
  const frames = [];
  scenes.forEach((s, i) => {
    const share = Math.max(2, Math.round(total / scenes.length) + (i === 0 ? total - Math.round(total / scenes.length) * scenes.length : 0));
    const chars = s.characters.map((c) => c.name);
    let fs = framesFromCoverage(coverageFor(s._tags, chars.length), { scene: i, chars });
    if (fs[0] && !["ews", "ws"].includes(fs[0].size)) fs.unshift({ ...framesFromCoverage("establishing", { scene: i, chars })[0], id: newFrameId() });
    fs = fitCount(fs, share, chars, i);
    const sentences = s.location.split(/(?<=[.!?])\s+/).filter((x) => x.length > 8);
    fs.forEach((f, k) => { if (sentences[k]) f.beat = sentences[k].slice(0, 120); });
    frames.push(...fs);
  });
  scenes.forEach((s) => delete s._tags);
  const tags = moodTags(t);
  return normalizePlan({ title: scenes[0].title, logline: t.split(/[.!?\n]/)[0], style: { genre: [...tags.keys()][0] || "drama", mood: [...tags.keys()].join(", "), palette: "" }, scenes, frames: frames.slice(0, total) }, { frames: 0 });
}
// Trim or extend a frame list to n (extending with tighter singles).
function fitCount(frames, n, chars, scene = 0) {
  if (!n || frames.length === n) return frames;
  if (frames.length > n) return frames.slice(0, n);
  const extra = ["mcu", "cu", "ecu", "ms", "insert"];
  const out = [...frames];
  for (let i = 0; out.length < n; i++) {
    const who = chars.length ? chars[i % chars.length] : null;
    out.push({ id: newFrameId(), scene, beat: who ? `${who}, closer` : "Detail", size: extra[i % extra.length], angle: i % 3 === 2 ? "low" : "eye", view: chars.length > 1 ? "clean" : "three_q", subject: who, other: chars.find((c) => c !== who) || null, comp: "auto", light: null, move: "static", lens_mm: null, poses: null, dialogue: null, seconds: 3 });
  }
  return out;
}

// Characters a scene build should contain, as a sentence for the set builder.
export function sceneBrief(s) {
  const people = s.characters.length ? ` Characters: ${s.characters.map((c) => `${c.name} (${c.type}${c.look ? ", " + c.look : ""})`).join(", ")}.` : "";
  const block = s.blocking ? ` Blocking: ${s.blocking}.` : "";
  const time = s.time && s.time !== "interior" ? ` Time: ${s.time}.` : "";
  return `${s.location}${time}${people}${block} Name the characters exactly as given.`;
}
export { entry as libEntry };
