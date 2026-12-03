// Picks how worlds get built (the "AI engine"):
//  - claude.ai (published artifact): the page's own `sample` capability, on the viewer's Claude account
//  - local Node server (npm start): Claude API (server key) or any OpenAI-compatible model the user points at
//    (Ollama, LM Studio, vLLM…), proxied through the server
//  - offline: the keyword generator
import { SYSTEM, FORMAT } from "./prompt.js";
import { KINDS, POSES, CAMERA_MOVES, sanitizeWorld } from "./catalog.js";
import { offlineWorld } from "./offline.js";
import { PROMPT_RULES, REVIEW_RULES } from "./agent-prompts.js";
import { planTask, PLAN_FORMAT, normalizePlan, offlinePlan, sceneSummary } from "./planner.js";

const SAMPLE_ERRORS = {
  not_granted: "Claude access was not allowed for this page. Using the offline generator instead.",
  sampling_disabled: "Claude isn't available on this account. Using the offline generator instead.",
  rate_limited: "Too many requests right now. Wait a minute and send again.",
  invalid_json: "Claude's reply wasn't a complete world (often it ran too long). Ask for a smaller scene, or send again.",
  images_unavailable: "Images can't be sent to Claude in this view. Describe the location in words instead.",
  image_rejected: "That image couldn't be used. Try a JPEG or PNG under 20 MB.",
  refused: "Claude declined this request. Try describing the scene differently.",
  prompt_too_large: "The current world is too large to send for editing. Start a new world.",
  session_expired: "Your Claude session expired. Sign in again, then send.",
  cancelled: "Stopped.",
};

// What this page can run: { host: "artifact"|"server"|"static", status }
export async function detectHost() {
  if (window.claude?.use) {
    const sample = await window.claude.use("sample").catch(() => null);
    return { host: "artifact", sample };
  }
  try {
    const res = await fetch("/api/status");
    if (res.ok) return { host: "server", status: await res.json() };
  } catch {}
  return { host: "static" };
}

// engine = { type: "default" | "custom" | "offline", base_url, model, api_key }
export function createAgent(env, engine = { type: "default" }) {
  if (engine.type === "offline") return offlineAgent("Offline demo engine (keyword based).");
  if (env.host === "artifact") return env.sample ? sampleAgent(env.sample) : offlineAgent("Offline demo: Claude isn't available in this view.");
  if (env.host === "server") {
    if (engine.type === "custom" || engine.type === "chatgpt") return serverAgent(env.status, engine);
    if (env.status.agent) return serverAgent(env.status, null);
    return offlineAgent("Offline demo: set ANTHROPIC_API_KEY on the server, or pick a local model in ⚙ AI & MCP.");
  }
  return offlineAgent("Offline demo.");
}

function offlineAgent(note) {
  return {
    mode: "offline",
    note,
    models: [{ value: "offline", label: "offline demo" }],
    async build({ prompt, current, image, detail }) {
      await new Promise((r) => setTimeout(r, 250));
      return sanitizeWorld(offlineWorld(prompt, { current, hasImage: Boolean(image), detail }));
    },
    writePrompt: null,
    async review() { throw new Error("The AI review needs Claude (or a local model in ⚙ AI & MCP). The automatic checks work offline."); },
    async plan({ text, images = [], frames = 0, current = null }) {
      await new Promise((r) => setTimeout(r, 150));
      return offlinePlan(text, { frames, world: current, mode: current ? "scene" : "story", imageCount: images.length });
    },
  };
}

function serverAgent(status, engine) {
  const custom = Boolean(engine);
  const gpt = engine?.type === "chatgpt";
  // the engine sent with each request; for ChatGPT the model picked in the chat bar wins
  const engineFor = (model) => (!custom ? null : gpt ? { type: "chatgpt", model: model || engine.model || null } : { type: "custom", ...engine });
  return {
    mode: gpt ? "chatgpt" : custom ? "custom" : "server",
    note: gpt ? "Using your ChatGPT plan" : custom ? `Engine: ${engine.model} at ${engine.base_url}` : "",
    models: gpt ? (engine.models?.length ? engine.models : [{ value: engine.model || "", label: engine.model || "ChatGPT (default model)" }])
      : custom ? [{ value: engine.model, label: engine.model }] : status.models.map((m) => ({ value: m, label: m.replace("claude-", "").replace(/-(\d+)-(\d+)$/, " $1.$2") })),
    defaultModel: custom ? engine.model || "" : status.default_model,
    async build({ prompt, current, image, model, signal, detail }) {
      const res = await fetch("/api/build", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt, current, image: image?.dataUrl || null, model, detail, engine: engineFor(model) }),
        signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.statusText);
      return sanitizeWorld(data);
    },
    async plan({ text, images = [], frames = 0, current = null, model, signal }) {
      const res = await fetch("/api/plan", {
        method: "POST", headers: { "content-type": "application/json" }, signal,
        body: JSON.stringify({ text, images: images.map((i) => i.dataUrl), frames, current: current ? sceneSummary(current) : null, model, engine: engineFor(model) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.statusText);
      return normalizePlan(data, { frames });
    },
    async review({ image, summary, findings, model, signal }) {
      const res = await fetch("/api/review", {
        method: "POST", headers: { "content-type": "application/json" }, signal,
        body: JSON.stringify({ image: image?.dataUrl || null, summary, findings, model, engine: engineFor(model) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.statusText);
      return data;
    },
    async writePrompt(shot) {
      const res = await fetch("/api/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ shot, engine: engineFor() }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.statusText);
      return data.text;
    },
  };
}

function sampleAgent(sample) {
  let degraded = null; // after a permanent refusal, fall back to offline for the rest of the view
  const offline = offlineAgent("");
  const format = FORMAT.replace("{KINDS}", KINDS.join(", ")).replace("{POSES}", POSES.join(", ")).replace("{MOVES}", CAMERA_MOVES.join(", "));
  return {
    mode: "sample",
    note: "",
    models: [
      { value: "default", label: "Claude (balanced)" },
      { value: "complex", label: "Claude (most capable)" },
      { value: "quick", label: "Claude (fast)" },
    ],
    defaultModel: "default",
    async build({ prompt, current, image, model, signal, onProgress, detail }) {
      if (degraded) return offline.build({ prompt, current, image, detail });
      const d = detail === "detailed" ? "detailed" : "quick";
      const task = current
        ? `BUILD MODE: ${d}\nCURRENT WORLD JSON:\n${JSON.stringify(current)}\n\nCHANGE REQUEST: ${prompt}`
        : `BUILD MODE: ${d}\nBUILD A NEW WORLD: ${prompt}${image ? "\n(The attached image is the reference / location plate. Recreate it.)" : ""}`;
      const input = `${SYSTEM}\n\n${format}\n\n${task}`;
      try {
        const value = await sample.json(input, {
          modelTier: ["default", "complex", "quick"].includes(model) ? model : d === "detailed" ? "complex" : "default",
          images: image?.blob ? [image.blob] : undefined,
          cache: false,
          signal,
          onText: ({ text }) => onProgress?.(text.length),
        });
        return sanitizeWorld(value);
      } catch (e) {
        if (e?.code === "not_granted" || e?.code === "sampling_disabled") degraded = true;
        throw new Error(SAMPLE_ERRORS[e?.code] || `Claude couldn't build this (${e?.code || "error"}). Send again.`);
      }
    },
    async plan({ text, images = [], frames = 0, current = null, model, signal, onProgress }) {
      if (degraded) return offline.plan({ text, images, frames, current });
      const task = planTask({ text, frames, imageCount: images.length, current: current ? sceneSummary(current) : null });
      try {
        const value = await sample.json(`${task}\n\n${PLAN_FORMAT}`, {
          modelTier: ["default", "complex", "quick"].includes(model) ? model : "default",
          images: images.length ? images.map((i) => i.blob).filter(Boolean) : undefined,
          cache: false, signal, onText: ({ text: t }) => onProgress?.(t.length),
        });
        return normalizePlan(value, { frames });
      } catch (e) {
        if (e?.code === "not_granted" || e?.code === "sampling_disabled") degraded = true;
        throw new Error(SAMPLE_ERRORS[e?.code] || `Claude couldn't plan this (${e?.code || "error"}). Send again.`);
      }
    },
    async review({ image, summary, findings, model, signal }) {
      if (degraded) return offline.review();
      const task = `${REVIEW_RULES}\n\nSCENE SUMMARY:\n${JSON.stringify(summary).slice(0, 60000)}\n\nALREADY FOUND BY THE CHECKER:\n${findings.map((f) => "- " + f).join("\n") || "(nothing)"}`;
      try {
        return await sample.json(task, { modelTier: ["default", "complex", "quick"].includes(model) ? model : "default", images: image?.blob ? [image.blob] : undefined, cache: false, signal });
      } catch (e) {
        if (e?.code === "not_granted" || e?.code === "sampling_disabled") degraded = true;
        throw new Error(SAMPLE_ERRORS[e?.code] || `Claude couldn't review this (${e?.code || "error"}).`);
      }
    },
    async writePrompt(shot) {
      if (degraded) return null;
      try {
        const { text } = await sample(`${PROMPT_RULES}\n\nSHOT JSON:\n${JSON.stringify(shot)}`, { modelTier: "default", cache: false });
        return text.trim().replace(/^"|"$/g, "");
      } catch (e) {
        throw new Error(SAMPLE_ERRORS[e?.code] || `Claude couldn't write the prompt (${e?.code || "error"}).`);
      }
    },
  };
}
