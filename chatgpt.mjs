// "Continue with ChatGPT": the app's AI requests run on the user's own ChatGPT plan, no API key.
// OpenAI's Sign in with ChatGPT for open-source, locally hosted apps (developers.openai.com/siwc):
//  · OAuth 2.0 + PKCE (S256) against auth.openai.com, a public client registered on first sign-in
//    (client_id=dynamic_agent_client + agent_name_hint + ext_agent_host_id → an issued oaiapp_… id)
//  · the redirect comes back to this server on the 127.0.0.1 loopback address
//  · requests go to the Responses API with the user's token: stream: true, store: false, no sampling knobs
// Tokens never reach browser JavaScript; they stay in .world-builder/chatgpt.json (git-ignored).
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const AUTH = (process.env.WB_OPENAI_AUTH || "https://auth.openai.com").replace(/\/$/, "");
const API = (process.env.WB_OPENAI_API || "https://api.openai.com/v1").replace(/\/$/, "");
const RESOURCE = "https://api.openai.com/v1";
const SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const DIR = process.env.WB_DATA_DIR || join(process.cwd(), ".world-builder"); // tests point this at a temp folder
const FILE = join(DIR, "chatgpt.json");
export const MANAGE_USAGE = "https://chatgpt.com/settings/usage";
const b64url = (buf) => buf.toString("base64url");
const fail = (status, message, code) => Object.assign(new Error(message), { status, code });

// friendly messages for the plan-usage errors OpenAI documents
const ERRORS = {
  subscription_sharing_usage_limit_exceeded: [429, `Your ChatGPT plan's usage for World Builder is used up for now. Wait for it to reset, or raise World Builder's limit in ChatGPT: Manage usage → ${MANAGE_USAGE}`],
  subscription_sharing_usage_unavailable: [503, "ChatGPT plan usage is busy right now. Try again in a minute."],
  subscription_sharing_user_not_eligible: [403, "This ChatGPT account can't share its plan with apps. It needs a Go, Plus, Pro or Business plan (Business admins must allow World Builder)."],
  subscription_sharing_unsupported_capability: [400, "ChatGPT plan mode doesn't support part of this request"],
  subscription_sharing_route_not_supported: [403, "ChatGPT plan mode doesn't support this kind of request."],
  subscription_sharing_invalid_user: [401, "Your ChatGPT sign-in is no longer valid. Continue with ChatGPT again in ⚙ AI & MCP."],
};

function decodeJwt(t) {
  try { return JSON.parse(Buffer.from(String(t).split(".")[1], "base64url").toString("utf8")); } catch { return {}; }
}

export function createChatGPT({ port }) {
  let st = { host_id: null, client_id: null, tokens: null, user: null };
  try { st = { ...st, ...JSON.parse(readFileSync(FILE, "utf8")) }; } catch {}
  const save = () => { try { mkdirSync(DIR, { recursive: true }); writeFileSync(FILE, JSON.stringify(st, null, 1), { mode: 0o600 }); } catch {} };
  if (!st.host_id) { st.host_id = "urn:uuid:" + randomUUID(); save(); } // stable, opaque id for this computer
  const pending = new Map(); // state → { verifier, nonce, created }
  let modelsCache = null;
  const redirectUri = () => `http://127.0.0.1:${port}/auth/chatgpt/callback`;

  // ---------- sign in ----------
  function loginUrl() {
    for (const [k, v] of pending) if (Date.now() - v.created > 15 * 60000) pending.delete(k);
    const verifier = b64url(randomBytes(48)), state = b64url(randomBytes(16)), nonce = b64url(randomBytes(16));
    pending.set(state, { verifier, nonce, created: Date.now() });
    const q = new URLSearchParams({
      response_type: "code",
      client_id: st.client_id || "dynamic_agent_client",
      redirect_uri: redirectUri(),
      scope: SCOPES,
      resource: RESOURCE,
      code_challenge: b64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      state, nonce,
      prompt: "consent",
    });
    if (!st.client_id) { q.set("agent_name_hint", "World Builder"); q.set("ext_agent_host_id", st.host_id); }
    if (st.user?.email) q.set("login_hint", st.user.email);
    return `${AUTH}/api/accounts/authorize?${q}`;
  }
  async function tokenRequest(fields) {
    const res = await fetch(`${AUTH}/api/accounts/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(fields) })
      .catch((e) => { throw fail(502, `Couldn't reach OpenAI sign-in (${e.message}).`); });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw fail(res.status === 400 || res.status === 401 ? 401 : 502, data.error_description || data.error || `OpenAI sign-in error ${res.status}`, data.error);
    return data;
  }
  function keep(tok, nonce) {
    const claims = tok.id_token ? decodeJwt(tok.id_token) : {};
    if (nonce && claims.nonce && claims.nonce !== nonce) throw fail(401, "The sign-in response didn't match this request. Try again.");
    st.tokens = { access: tok.access_token, refresh: tok.refresh_token || st.tokens?.refresh || null, expires_at: Date.now() + (Number(tok.expires_in) || 3600) * 1000 };
    if (claims.email || claims.name) st.user = { email: claims.email || st.user?.email || null, name: claims.name || st.user?.name || null };
    modelsCache = null;
    save();
  }
  // The browser comes back here from auth.openai.com with ?code&state(&client_id on first sign-in).
  async function callback(params) {
    if (params.get("error")) throw fail(400, params.get("error_description") || params.get("error"));
    const p = pending.get(params.get("state") || "");
    if (!p) throw fail(400, "This sign-in link expired or was already used. Start again from World Builder → ⚙ AI & MCP.");
    pending.delete(params.get("state"));
    const clientId = params.get("client_id") || st.client_id;
    if (!clientId) throw fail(400, "OpenAI didn't return a client id for World Builder.");
    const tok = await tokenRequest({ grant_type: "authorization_code", client_id: clientId, code: params.get("code") || "", code_verifier: p.verifier, redirect_uri: redirectUri(), resource: RESOURCE });
    st.client_id = clientId;
    keep(tok, p.nonce);
    return st.user;
  }
  async function access() {
    if (!st.tokens) throw fail(401, "Not signed in to ChatGPT. Open ⚙ AI & MCP → ChatGPT → Continue with ChatGPT.");
    if (st.tokens.access && Date.now() < st.tokens.expires_at - 60000) return st.tokens.access;
    if (!st.tokens.refresh) { st.tokens = null; save(); throw fail(401, "Your ChatGPT sign-in expired. Continue with ChatGPT again in ⚙ AI & MCP."); }
    try { keep(await tokenRequest({ grant_type: "refresh_token", client_id: st.client_id, refresh_token: st.tokens.refresh, resource: RESOURCE })); }
    catch (e) {
      if (e.status === 401) { st.tokens = null; save(); throw fail(401, "Your ChatGPT sign-in expired. Continue with ChatGPT again in ⚙ AI & MCP."); }
      throw e;
    }
    return st.tokens.access;
  }
  async function logout() {
    const refresh = st.tokens?.refresh;
    st.tokens = null; modelsCache = null; save();
    if (refresh && st.client_id) fetch(`${AUTH}/api/accounts/oauth/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: refresh, token_type_hint: "refresh_token", client_id: st.client_id }) }).catch(() => {});
  }

  // ---------- models ----------
  async function models() {
    if (modelsCache) return modelsCache;
    const res = await fetch(`${API}/models`, { headers: { authorization: `Bearer ${await access()}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw apiError(res.status, data);
    const list = (Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [])
      .filter((m) => !m.visibility || m.visibility === "list")
      .map((m) => ({ value: m.slug || m.id, label: m.display_name || m.slug || m.id }))
      .filter((m) => m.value);
    modelsCache = list;
    return list;
  }

  // ---------- inference (Responses API, streamed) ----------
  function apiError(status, data) {
    const err = data?.error || data?.response?.error || {};
    const code = err.code || null;
    if (ERRORS[code]) {
      const [s, msg] = ERRORS[code];
      if (code === "subscription_sharing_invalid_user") { st.tokens = null; save(); }
      return fail(s, code === "subscription_sharing_unsupported_capability" && err.param ? `${msg}: ${err.param}.` : msg, code);
    }
    if (status === 401) { st.tokens = null; save(); return fail(401, "Your ChatGPT sign-in expired. Continue with ChatGPT again in ⚙ AI & MCP."); }
    return fail(status >= 400 && status < 600 ? status : 502, err.message || data?.detail || `ChatGPT request failed (${status}).`, code);
  }
  // messages: [{ role: "system"|"user"|"assistant", content: string | [{type:"text"|"image_url", …}] }]
  async function chat({ model, messages, onText }) {
    const instructions = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n") || undefined;
    const input = messages.filter((m) => m.role !== "system").map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: typeof m.content === "string"
        ? [{ type: m.role === "assistant" ? "output_text" : "input_text", text: m.content }]
        : m.content.map((c) => (c.type === "image_url" ? { type: "input_image", image_url: c.image_url?.url || c.image_url } : { type: "input_text", text: c.text || "" })),
    }));
    if (!model) model = (await models())[0]?.value;
    if (!model) throw fail(400, "No ChatGPT model is available for this account.");
    const res = await fetch(`${API}/responses`, {
      method: "POST",
      headers: { authorization: `Bearer ${await access()}`, "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({ model, instructions, input, stream: true, store: false }),
    }).catch((e) => { throw fail(502, `Couldn't reach ChatGPT (${e.message}).`); });
    if (!res.ok) throw apiError(res.status, await res.json().catch(() => ({})));
    // read the event stream
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = "", text = "", done = false;
    const handle = (ev) => {
      if (ev.type === "response.output_text.delta") { text += ev.delta || ""; onText?.(text.length); }
      else if (ev.type === "response.completed") done = true;
      else if (ev.type === "response.failed") throw apiError(502, ev);
      else if (ev.type === "response.incomplete") throw fail(502, `ChatGPT stopped before finishing (${ev.response?.incomplete_details?.reason || "incomplete"}). Ask for a smaller scene, or try again.`);
      else if (ev.type === "error") throw apiError(502, { error: ev.error || ev });
    };
    while (!done) {
      const { value, done: end } = await reader.read();
      if (end) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = chunk.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        if (!data || data === "[DONE]") continue;
        let ev;
        try { ev = JSON.parse(data); } catch { continue; }
        handle(ev);
        if (done) break;
      }
    }
    reader.cancel().catch(() => {});
    if (!done) throw fail(502, "The ChatGPT reply was interrupted. Try again.");
    return text;
  }

  function status() {
    return { connected: Boolean(st.tokens?.refresh || (st.tokens?.access && Date.now() < st.tokens.expires_at)), user: st.user, registered: Boolean(st.client_id), manage_usage: MANAGE_USAGE };
  }
  return { loginUrl, callback, logout, models, chat, status };
}

export function callbackPage({ ok, user, error }) {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${ok ? "Connected" : "Couldn't connect"} · World Builder</title>
<style>:root{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 20% 10%,#2a2250,#080a12 60%);color:#eef0f6;font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
.card{width:min(440px,calc(100vw - 32px));padding:28px;border-radius:20px;background:rgba(24,27,42,.72);border:1px solid rgba(255,255,255,.1)}h1{font-size:20px;margin:0 0 8px}p{color:#b8bdcc}</style></head>
<body><div class="card"><h1>${ok ? "✅ ChatGPT connected" : "⚠ Couldn't connect ChatGPT"}</h1>
<p>${ok ? `Signed in${user?.email ? " as <b>" + esc(user.email) + "</b>" : ""}. World Builder now runs on your ChatGPT plan. You can close this tab.` : esc(error)}</p></div>
<script>try{window.opener&&window.opener.postMessage({wb:"chatgpt",ok:${ok ? "true" : "false"}},"*")}catch(e){}${ok ? "setTimeout(function(){window.close()},1800)" : ""}</script></body></html>`;
}
