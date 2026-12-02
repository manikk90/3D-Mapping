import http from "node:http";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { WorldSchema, PlanSchema, KINDS, normalizeWorld, ReviewSchema } from "./schema.mjs";
import { planTask, PLAN_FORMAT, normalizePlan, offlinePlan } from "./public/planner.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { registerTools, SERVER_INFO, INSTRUCTIONS } from "./mcp-tools.mjs";
import { createRemote } from "./remote.mjs";
import { createChatGPT, callbackPage } from "./chatgpt.mjs";
import { offlineWorld } from "./public/offline.js";
import { SYSTEM, FORMAT } from "./public/prompt.js";
import { PROMPT_RULES, REVIEW_RULES } from "./public/agent-prompts.js";
import { KINDS as ALL_KINDS, POSES, CAMERA_MOVES } from "./public/catalog.js";

const PORT = Number(process.env.PORT || 5173);
// Loopback only by default: the editor and its APIs are for this computer; the tunnel (cloudflared / ngrok)
// connects to localhost anyway. Set HOST=0.0.0.0 only if you really want the LAN to reach it.
const HOST = process.env.HOST || "127.0.0.1";
const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];
const DEFAULT_MODEL = process.env.MODEL || "claude-opus-5-5";
const EFFORT = process.env.EFFORT || "medium";
const PUBLIC = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const hasKey = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const client = hasKey ? new Anthropic() : null;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const JSON_FORMAT = FORMAT.replace("{KINDS}", ALL_KINDS.join(", ")).replace("{POSES}", POSES.join(", ")).replace("{MOVES}", CAMERA_MOVES.join(", "));

const fail = (status, message) => Object.assign(new Error(message), { status });
// Read the whole body as UTF-8 (chunks are joined as bytes first, so Hindi / emoji split across chunks survive).
async function readRaw(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw fail(413, "Request too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
// JSON or form-encoded (OAuth token requests are form-encoded).
async function readAny(req, limit = 1024 * 1024) {
  const raw = await readRaw(req, limit);
  if (!raw) return {};
  if (/application\/x-www-form-urlencoded/i.test(req.headers["content-type"] || "")) return Object.fromEntries(new URLSearchParams(raw));
  try { return JSON.parse(raw); } catch { return Object.fromEntries(new URLSearchParams(raw)); }
}
async function readBody(req, limit = 8 * 1024 * 1024) {
  const body = await readRaw(req, limit);
  if (!body) return {};
  try { return JSON.parse(body); } catch { throw fail(400, "The request body isn't valid JSON."); }
}
function taskText({ prompt, current, image, detail }) {
  const d = detail === "detailed" ? "detailed" : "quick";
  const mode = `BUILD MODE: ${d} (set environment.detail to "${d}").`;
  return current
    ? `${mode}\nCURRENT WORLD JSON:\n${JSON.stringify(current)}\n\nCHANGE REQUEST: ${prompt}`
    : `${mode}\nBUILD A NEW WORLD: ${prompt}${image ? "\n(Use the attached image as the reference/location plate.)" : ""}`;
}
function parseImage(image) {
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(image);
  if (!m) throw fail(400, "Unsupported image format");
  if (m[2].length * 0.75 > MAX_IMAGE_BYTES) throw fail(400, "Image too large (max 5 MB)");
  return { mediaType: m[1], data: m[2] };
}

// ---------- Claude (official SDK, structured outputs) ----------
async function buildWithClaude({ prompt, current, image, model, detail }) {
  const content = [];
  if (image) {
    const { mediaType, data } = parseImage(image);
    content.push({ type: "image", source: { type: "base64", media_type: mediaType, data } });
  }
  content.push({ type: "text", text: taskText({ prompt, current, image, detail }) });
  const stream = client.beta.messages.stream({
    model,
    max_tokens: 64000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: detail === "detailed" ? "high" : EFFORT, format: zodOutputFormat(WorldSchema) },
    system: SYSTEM,
    messages: [{ role: "user", content }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("The model declined this request.");
  if (msg.stop_reason === "max_tokens") throw new Error("World too large — output was cut off. Try a smaller scene.");
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  const parsed = WorldSchema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error("Model returned an invalid world: " + parsed.error.message.slice(0, 300));
  return parsed.data;
}

// ---------- any other model: an OpenAI-compatible chat endpoint (Ollama, LM Studio, vLLM, ...) ----------
function checkEngine(engine) {
  if (!engine?.base_url || !/^https?:\/\//.test(engine.base_url)) throw fail(400, "Set the model endpoint URL in ⚙ AI & MCP (for example http://localhost:11434/v1).");
  if (!engine.model) throw fail(400, "Set the model name in ⚙ AI & MCP.");
}
// engines other than the server's Claude key: "chatgpt" (the user's ChatGPT plan) or "custom" (OpenAI-compatible URL)
const otherEngine = (engine) => engine?.type === "custom" || engine?.type === "chatgpt";
async function customChat(engine, messages, { json = false } = {}) {
  if (engine?.type === "chatgpt") return chatgpt.chat({ model: engine.model || null, messages });
  checkEngine(engine);
  const res = await fetch(engine.base_url.replace(/\/$/, "") + "/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", ...(engine.api_key ? { authorization: `Bearer ${engine.api_key}` } : {}) },
    body: JSON.stringify({ model: engine.model, messages, temperature: 0.3, ...(json ? { response_format: { type: "json_object" } } : {}) }),
  }).catch((e) => { throw fail(502, `Couldn't reach ${engine.base_url}: ${e.message}`); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw fail(502, `Model endpoint error ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  return data.choices?.[0]?.message?.content || "";
}
function looseJson(text) {
  try { return JSON.parse(text); } catch {}
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  if (fence) try { return JSON.parse(fence[1]); } catch {}
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(text.slice(a, b + 1));
  throw new Error("The model's reply wasn't valid JSON.");
}
async function buildWithCustom({ prompt, current, image, detail, engine }) {
  const user = [{ type: "text", text: taskText({ prompt, current, image, detail }) }];
  if (image) user.unshift({ type: "image_url", image_url: { url: image } });
  const text = await customChat(engine, [
    { role: "system", content: `${SYSTEM}\n\n${JSON_FORMAT}` },
    { role: "user", content: image ? user : user[0].text },
  ], { json: true });
  return looseJson(text);
}

async function buildWorld(opts) {
  if (otherEngine(opts.engine)) return buildWithCustom(opts);
  if (!client) return offlineWorld(opts.prompt, { current: opts.current, hasImage: Boolean(opts.image), detail: opts.detail });
  return buildWithClaude(opts);
}

// ---------- board planning: story / prompt / images → scenes + shot list ----------
async function planBoard({ text, images = [], frames = 0, current = null, model, engine }) {
  images = (Array.isArray(images) ? images : []).slice(0, 5);
  const task = planTask({ text, frames, imageCount: images.length, current });
  if (otherEngine(engine)) {
    const user = [...images.map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text: task }];
    const reply = await customChat(engine, [{ role: "system", content: PLAN_FORMAT }, { role: "user", content: images.length ? user : task }], { json: true });
    return normalizePlan(looseJson(reply), { frames });
  }
  if (!client) return offlinePlan(text, { frames, world: current ? { characters: current.characters, title: current.title } : null, mode: current ? "scene" : "story", imageCount: images.length });
  const content = images.map((img) => { const { mediaType, data } = parseImage(img); return { type: "image", source: { type: "base64", media_type: mediaType, data } }; });
  content.push({ type: "text", text: task });
  const stream = client.beta.messages.stream({
    model, max_tokens: 24000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    output_config: { effort: EFFORT, format: zodOutputFormat(PlanSchema) },
    messages: [{ role: "user", content }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("The model declined this request.");
  if (msg.stop_reason === "max_tokens") throw new Error("The plan was too long and got cut off. Ask for fewer frames.");
  return normalizePlan(JSON.parse(msg.content.filter((b) => b.type === "text").map((b) => b.text).join("")), { frames });
}

// ---------- 🩺 AI scene review: screenshot + scene summary → suggestions ----------
async function reviewScene({ image, summary, findings = [], model, engine }) {
  const task = `${REVIEW_RULES}\n\nSCENE SUMMARY:\n${JSON.stringify(summary).slice(0, 60000)}\n\nALREADY FOUND BY THE CHECKER:\n${findings.slice(0, 40).map((f) => "- " + f).join("\n") || "(nothing)"}`;
  if (otherEngine(engine)) {
    const user = [...(image ? [{ type: "image_url", image_url: { url: image } }] : []), { type: "text", text: task }];
    return looseJson(await customChat(engine, [{ role: "user", content: image ? user : task }], { json: true }));
  }
  if (!client) throw fail(400, "The AI review needs Claude: set ANTHROPIC_API_KEY on the server, or pick a local model in ⚙ AI & MCP. The automatic checks above work offline.");
  const content = [];
  if (image) { const { mediaType, data } = parseImage(image); content.push({ type: "image", source: { type: "base64", media_type: mediaType, data } }); }
  content.push({ type: "text", text: task });
  const stream = client.beta.messages.stream({
    model, max_tokens: 8000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    output_config: { effort: EFFORT, format: zodOutputFormat(ReviewSchema) },
    messages: [{ role: "user", content }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("The model declined this request.");
  return JSON.parse(msg.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
}

// ---------- MCP bridge: the MCP server forwards tool calls to the open browser tab ----------
// Each open tab gets a secret when it subscribes; a result is only accepted from the tab the command went to.
const bridge = { clients: new Map(), pending: new Map(), calls: 0 };
function bridgeSend(cmd, args) {
  const target = [...bridge.clients].at(-1);
  if (!target) throw fail(503, `World Builder isn't open. Start it (npm start) and open http://localhost:${PORT} in a browser.`);
  const [res, token] = target;
  const id = randomUUID();
  bridge.calls++;
  res.write(`data: ${JSON.stringify({ id, cmd, args })}\n\n`);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { bridge.pending.delete(id); reject(fail(504, "The app didn't answer in time.")); }, 120000);
    bridge.pending.set(id, { resolve, reject, timer, token });
  });
}
setInterval(() => { for (const c of bridge.clients.keys()) c.write(": keep-alive\n\n"); }, 20000).unref();
async function bridgeCall(cmd, args) {
  const r = await bridgeSend(cmd, args);
  if (!r.ok) throw new Error(r.error || "The app reported an error.");
  return r.result;
}

// ---------- Continue with ChatGPT: the user's ChatGPT plan as the AI engine ----------
const chatgpt = createChatGPT({ port: PORT });

// ---------- remote MCP (ChatGPT developer mode and other web AI apps) ----------
const remote = createRemote({ port: PORT, notifyApp: (msg) => { for (const c of bridge.clients.keys()) c.write(`data: ${JSON.stringify(msg)}\n\n`); } });
async function handleMcp(req, res) {
  const auth = remote.authorize(req);
  if (!auth.ok) {
    res.writeHead(401, { "content-type": "application/json", "www-authenticate": remote.challenge(req), "access-control-allow-origin": "*", "access-control-expose-headers": "www-authenticate" });
    return res.end(JSON.stringify({ error: "unauthorized", error_description: "Log in to World Builder first (OAuth)." }));
  }
  const cors = auth.local ? {} : { "access-control-allow-origin": "*" }; // web AI apps hold a token; local callers need no CORS
  if (req.method !== "POST") { res.writeHead(405, { allow: "POST", ...cors }); return res.end(); }
  const body = await readBody(req, 16 * 1024 * 1024);
  const mcp = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(mcp, bridgeCall);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { transport.close().catch(() => {}); mcp.close().catch(() => {}); });
  if (!auth.local) res.setHeader("access-control-allow-origin", "*");
  await mcp.connect(transport);
  await transport.handleRequest(req, res, body);
  if (!auth.local) console.log(`[mcp] ${auth.client}: ${Array.isArray(body) ? body.map((m) => m.method).join(",") : body?.method}${body?.params?.name ? " " + body.params.name : ""}`);
}

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json" };
const send = (res, status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };

const handler = async (req, res) => {
  try {
    const full = new URL(req.url || "/", "http://localhost");
    let url;
    try { url = normalize(decodeURIComponent(full.pathname)).replace(/\\/g, "/"); } catch { throw fail(400, "Bad address"); }
    // Through a tunnel only the MCP endpoint and its login are reachable; the editor and its APIs stay on this computer.
    if (!remote.isLocal(req) && !remote.PUBLIC(url)) return send(res, 403, { error: "World Builder only shares its MCP endpoint over the network." });
    // Other websites open in your browser must not drive the app (CSRF): its APIs only answer the app's own page,
    // and only JSON posts (a cross-site page can't send those without a preflight, which we never approve).
    if (url.startsWith("/api/")) {
      if (remote.foreignOrigin(req)) return send(res, 403, { error: "Requests from other websites are blocked." });
      if (req.method === "POST" && !/^application\/json\b/i.test(req.headers["content-type"] || "")) return send(res, 415, { error: "Send JSON (content-type: application/json)." });
    }
    if (await remote.handle(req, res, full, () => readAny(req))) return;
    if (url === "/mcp") return await handleMcp(req, res);
    if (req.method === "GET" && url === "/api/status") {
      return send(res, 200, { agent: hasKey, models: hasKey ? MODELS : ["offline-demo"], default_model: hasKey ? DEFAULT_MODEL : "offline-demo", kinds: KINDS, bridge: true, custom_engine: true, remote_mcp: true });
    }
    if (url === "/api/remote/status" && req.method === "GET") return send(res, 200, remote.status());
    // --- Continue with ChatGPT ---
    if (url === "/api/chatgpt/status" && req.method === "GET") {
      const st = chatgpt.status();
      if (st.connected) try { st.models = await chatgpt.models(); } catch (e) { st.models = []; st.error = e.message; if (e.status === 401) st.connected = false; }
      return send(res, 200, st);
    }
    if (url === "/api/chatgpt/login" && req.method === "POST") return send(res, 200, { url: chatgpt.loginUrl() });
    if (url === "/api/chatgpt/logout" && req.method === "POST") { await chatgpt.logout(); return send(res, 200, chatgpt.status()); }
    if (url === "/auth/chatgpt/callback" && req.method === "GET") {
      let page;
      try { const user = await chatgpt.callback(full.searchParams); page = callbackPage({ ok: true, user }); console.log(`[chatgpt] signed in${user?.email ? " as " + user.email : ""}`); }
      catch (e) { page = callbackPage({ ok: false, error: e.message }); }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
      return res.end(page);
    }
    if (url === "/api/remote/approve" && req.method === "POST") { const b = await readBody(req, 4096); return send(res, 200, { ok: remote.approve(String(b.req || ""), Boolean(b.allow)) }); }
    if (url === "/api/remote/revoke" && req.method === "POST") { remote.revokeAll(); return send(res, 200, remote.status()); }
    if (url === "/api/remote/new-code" && req.method === "POST") { remote.rotatePairing(); return send(res, 200, remote.status()); }
    if (req.method === "POST" && url === "/api/build") {
      const { prompt, current, image, model, detail, engine } = await readBody(req);
      if (!prompt || typeof prompt !== "string") throw fail(400, "prompt required");
      const chosen = MODELS.includes(model) ? model : DEFAULT_MODEL;
      const t0 = Date.now();
      const world = normalizeWorld(await buildWorld({ prompt, current: current || null, image: image || null, model: chosen, detail, engine }));
      const who = otherEngine(engine) ? `${engine.type}:${engine.model || "default"}` : hasKey ? chosen : "offline";
      console.log(`[build] ${((Date.now() - t0) / 1000).toFixed(1)}s ${who} ${detail || "quick"} objs=${world.objects.length} chars=${world.characters.length} cams=${world.cameras.length}${image ? " +image" : ""}  "${prompt.slice(0, 60)}"`);
      return send(res, 200, world);
    }
    if (req.method === "POST" && url === "/api/plan") {
      const { text, images, frames, current, model, engine } = await readBody(req, 30 * 1024 * 1024);
      if (!text && !(images || []).length && !current) throw fail(400, "Give a story, a prompt, an image or a scene to plan.");
      const t0 = Date.now();
      const plan = await planBoard({ text: String(text || ""), images, frames: Number(frames) || 0, current, model: MODELS.includes(model) ? model : DEFAULT_MODEL, engine });
      console.log(`[plan] ${((Date.now() - t0) / 1000).toFixed(1)}s scenes=${plan.scenes.length} frames=${plan.frames.length}${(images || []).length ? " +" + images.length + " images" : ""}`);
      return send(res, 200, plan);
    }
    if (req.method === "POST" && url === "/api/review") {
      const { image, summary, findings, model, engine } = await readBody(req);
      const out = await reviewScene({ image: typeof image === "string" ? image : null, summary, findings: Array.isArray(findings) ? findings.map(String) : [], model: MODELS.includes(model) ? model : DEFAULT_MODEL, engine });
      return send(res, 200, out);
    }
    if (req.method === "POST" && url === "/api/prompt") {
      const { shot, engine } = await readBody(req, 1024 * 1024);
      const ask = `${PROMPT_RULES}\n\nSHOT JSON:\n${JSON.stringify(shot)}`;
      if (otherEngine(engine)) return send(res, 200, { text: (await customChat(engine, [{ role: "user", content: ask }])).trim() });
      if (!client) throw fail(400, "No API key on the server");
      const msg = await client.messages.create({ model: DEFAULT_MODEL, max_tokens: 4000, output_config: { effort: "low" }, messages: [{ role: "user", content: ask }] });
      if (msg.stop_reason === "refusal") throw new Error("The model declined to write this prompt.");
      return send(res, 200, { text: msg.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim() });
    }
    if (req.method === "POST" && url === "/api/engine-test") {
      const { engine } = await readBody(req, 64 * 1024);
      const text = await customChat(engine, [{ role: "user", content: "Reply with the single word: ready" }]);
      return send(res, 200, { ok: true, reply: text.slice(0, 80) });
    }
    // --- MCP bridge ---
    if (req.method === "GET" && url === "/api/bridge/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      const token = randomUUID();
      res.write(`data: ${JSON.stringify({ hello: token })}\n\n`);
      bridge.clients.set(res, token);
      req.on("close", () => bridge.clients.delete(res));
      return;
    }
    if (req.method === "GET" && url === "/api/bridge/status") return send(res, 200, { browsers: bridge.clients.size, calls: bridge.calls });
    if (req.method === "POST" && url === "/api/bridge/command") {
      const { cmd, args } = await readBody(req, 16 * 1024 * 1024);
      if (typeof cmd !== "string") throw fail(400, "cmd required");
      return send(res, 200, await bridgeSend(cmd, args || {}));
    }
    if (req.method === "POST" && url === "/api/bridge/result") {
      const { id, ok, result, error, token } = await readBody(req, 40 * 1024 * 1024);
      const p = bridge.pending.get(id);
      if (!p || p.token !== token) return send(res, 404, { error: "No such call." });
      clearTimeout(p.timer); bridge.pending.delete(id); p.resolve(ok ? { ok: true, result } : { ok: false, error });
      return send(res, 200, { ok: true });
    }
    // --- static files ---
    const path = url.replace(/^(\.\.\/)+/, "");
    const file = join(PUBLIC, path === "/" ? "index.html" : path);
    if (!file.startsWith(PUBLIC + sep) && file !== PUBLIC) throw fail(403, "forbidden");
    const data = await readFile(file);
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch (err) {
    const status = err.status || (err.code === "ENOENT" ? 404 : err instanceof Anthropic.APIError ? err.status || 502 : 500);
    console.error("[error]", err.message);
    // never echo file paths or internals; known errors carry a status and a message meant for the user
    const message = err.code === "ENOENT" ? "Not found" : err.status || err instanceof Anthropic.APIError ? err.message : "Server error";
    if (!res.headersSent) send(res, status, { error: message });
  }
};
const server = http.createServer(handler);


server.on("error", (err) => {
  if (err.code === "EADDRINUSE") console.error(`Port ${PORT} is already in use: World Builder may already be running (open http://localhost:${PORT}), or start it on another port with PORT=5174 npm start.`);
  else console.error(err.message);
  process.exit(1);
});
// "localhost" resolves to ::1 first in some browsers and tools: answer on the IPv6 loopback too
if (HOST === "127.0.0.1") { const v6 = http.createServer(handler); v6.on("error", () => {}); v6.listen(PORT, "::1"); }
server.listen(PORT, HOST, () => {
  console.log(`World Builder → http://localhost:${PORT}${HOST === "127.0.0.1" ? "" : `  (listening on ${HOST})`}`);
  console.log(hasKey ? `Agent: ${DEFAULT_MODEL} (effort ${EFFORT})` : "No ANTHROPIC_API_KEY — offline demo, or pick a local model in ⚙ AI & MCP.");
  console.log(`MCP: add "npm run mcp" (node mcp-server.mjs) to your MCP client; it drives the open browser tab through this server.`);
  console.log(`ChatGPT / web AI apps: run "npm run tunnel" and add <tunnel URL>/mcp as a connector with OAuth (details in ⚙ AI & MCP).`);
});
