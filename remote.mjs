// Remote MCP for web AI apps (ChatGPT developer mode, etc.): an OAuth 2.1 login in front of /mcp.
// The flow is "direct login": the AI app opens our login page, and you either click Allow in the
// World Builder tab or type the 6-digit code shown in ⚙ AI & MCP. Nothing else is reachable through
// the tunnel: the editor, its APIs and the bridge only answer requests from this computer.
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const DIR = process.env.WB_DATA_DIR || join(process.cwd(), ".world-builder"); // tests point this at a temp folder
const FILE = join(DIR, "remote-auth.json");
const DAY = 86400000;
const ACCESS_TTL = DAY;          // AI apps refresh silently with the refresh token
const REFRESH_TTL = 60 * DAY;
const MAX_CLIENTS = 100, MAX_PENDING = 30;
const rnd = (n = 32) => randomBytes(n).toString("base64url");
const sha256 = (s) => createHash("sha256").update(s).digest("base64url");
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function createRemote({ notifyApp, port = 5173 }) {
  let db = { clients: {}, tokens: {}, refresh: {} };
  try { db = { ...db, ...JSON.parse(readFileSync(FILE, "utf8")) }; } catch {}
  const save = () => { try { mkdirSync(DIR, { recursive: true }); writeFileSync(FILE, JSON.stringify(db, null, 1)); } catch {} };
  const codes = new Map();    // authorization codes (short-lived, memory only)
  const pending = new Map();  // login requests waiting for Allow / code
  let pairing = newPairing();
  let publicBase = null;      // last https base seen through a tunnel
  let calls = 0, lastCall = 0;
  let codeFails = 0, codeLockUntil = 0; // brute-force guard for the 6-digit code (across all logins)
  const hits = new Map();     // per-address rate limits for registration / login starts
  function newPairing() { return String(100000 + (randomBytes(4).readUInt32BE() % 900000)); }

  // ---------- who is asking ----------
  const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
  function isLocal(req) {
    const h = req.headers;
    if (h["x-forwarded-for"] || h["forwarded"] || h["cf-connecting-ip"] || h["x-real-ip"] || h["x-forwarded-host"]) return false;
    if (!LOOPBACK.has(req.socket.remoteAddress)) return false;
    return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(h.host || "");
  }
  // A request from another website open in the browser (CSRF / cross-site fetch to localhost).
  function foreignOrigin(req) {
    if (req.headers["sec-fetch-site"] === "cross-site") return true;
    const o = req.headers.origin;
    if (!o) return false;
    try {
      const u = new URL(o);
      return !(/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(u.hostname) && Number(u.port || (u.protocol === "https:" ? 443 : 80)) === port);
    } catch { return true; } // "null" and garbage origins
  }
  function limited(req, key, max, perMs = 60000) {
    const ip = String(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"] || req.socket.remoteAddress || "?").split(",")[0].trim();
    const k = key + ":" + ip, now = Date.now();
    const list = (hits.get(k) || []).filter((t) => now - t < perMs);
    list.push(now);
    hits.set(k, list);
    if (hits.size > 5000) hits.clear();
    return list.length > max;
  }
  function baseOf(req) {
    const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0] || (req.socket.encrypted ? "https" : "http");
    // the Host the tunnel delivered (X-Forwarded-Host is client-controlled, so it's ignored)
    const host = String(req.headers.host || "localhost").split(",")[0];
    const base = `${proto}://${host}`;
    if (!isLocal(req) && proto === "https" && !/^(localhost|127\.|\[::1\])/i.test(host)) publicBase = base;
    return base;
  }
  // Paths a tunnel may reach. Everything else answers only to this computer.
  const PUBLIC = (path) => path === "/mcp" || path.startsWith("/.well-known/") || path.startsWith("/oauth/") || path === "/";

  // ---------- bearer check for /mcp ----------
  function authorize(req) {
    if (isLocal(req) && !foreignOrigin(req)) return { ok: true, local: true };
    baseOf(req);
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "");
    const t = m && db.tokens[sha256(m[1])];
    if (!t || t.exp < Date.now()) return { ok: false };
    t.used = Date.now(); calls++; lastCall = t.used;
    const c = db.clients[t.client];
    if (c) c.used = t.used;
    return { ok: true, client: c?.name || "AI app" };
  }
  const challenge = (req) => `Bearer resource_metadata="${baseOf(req)}/.well-known/oauth-protected-resource"`;

  // ---------- OAuth endpoints ----------
  const json = (res, status, data, headers = {}) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*", ...headers }); res.end(JSON.stringify(data)); };
  const html = (res, status, body) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer" }); res.end(body); };
  const oauthError = (res, status, error, description) => json(res, status, { error, error_description: description });

  function metadata(req) {
    const b = baseOf(req);
    return {
      issuer: b, authorization_endpoint: `${b}/oauth/authorize`, token_endpoint: `${b}/oauth/token`, registration_endpoint: `${b}/oauth/register`,
      response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"], scopes_supported: ["world-builder"],
    };
  }
  function resourceMeta(req) {
    const b = baseOf(req);
    return { resource: `${b}/mcp`, authorization_servers: [b], bearer_methods_supported: ["header"], scopes_supported: ["world-builder"], resource_name: "World Builder" };
  }

  async function handle(req, res, url, readBody) {
    const path = url.pathname;
    if (!isLocal(req)) baseOf(req); // remember the tunnel's public address for ⚙ AI & MCP
    if (req.method === "OPTIONS") {
      if (!(path === "/mcp" || path.startsWith("/oauth/") || path.startsWith("/.well-known/"))) { res.writeHead(405); res.end(); return true; }
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id", "access-control-allow-methods": "GET, POST, DELETE, OPTIONS" }); res.end(); return true;
    }
    if (path.startsWith("/.well-known/oauth-protected-resource")) return json(res, 200, resourceMeta(req)), true;
    if (path.startsWith("/.well-known/oauth-authorization-server") || path.startsWith("/.well-known/openid-configuration")) return json(res, 200, metadata(req)), true;

    if (path === "/oauth/register" && req.method === "POST") {
      if (limited(req, "register", 10)) return oauthError(res, 429, "slow_down", "Too many registrations. Try again in a minute."), true;
      const b = await readBody();
      const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.filter((u) => typeof u === "string" && u.length <= 512 && (/^https:\/\//.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u))).slice(0, 5) : [];
      if (!uris.length) return oauthError(res, 400, "invalid_redirect_uri", "Give at least one https redirect_uri."), true;
      // keep the client list small: drop the oldest clients that hold no live token
      const ids = Object.keys(db.clients);
      if (ids.length >= MAX_CLIENTS) {
        const live = new Set(Object.values(db.tokens).filter((t) => t.exp > Date.now()).map((t) => t.client));
        ids.filter((i) => !live.has(i)).sort((a, b2) => (db.clients[a].used || db.clients[a].created) - (db.clients[b2].used || db.clients[b2].created))
          .slice(0, ids.length - MAX_CLIENTS + 1).forEach((i) => delete db.clients[i]);
        if (Object.keys(db.clients).length >= MAX_CLIENTS) return oauthError(res, 429, "slow_down", "Too many connected apps. Disconnect some in ⚙ AI & MCP."), true;
      }
      const id = "wb_" + rnd(12);
      const method = ["client_secret_post", "client_secret_basic"].includes(b.token_endpoint_auth_method) ? b.token_endpoint_auth_method : "none";
      const secret = method === "none" ? null : rnd(24);
      db.clients[id] = { name: String(b.client_name || "AI app").slice(0, 60), redirect_uris: uris, method, secret: secret ? sha256(secret) : null, created: Date.now() };
      save();
      return json(res, 201, { client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: db.clients[id].name, redirect_uris: uris, token_endpoint_auth_method: method, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}) }), true;
    }

    if (path === "/oauth/authorize" && req.method === "GET") {
      const q = url.searchParams;
      const c = db.clients[q.get("client_id")];
      const redirect = q.get("redirect_uri") || c?.redirect_uris[0];
      if (!c || !c.redirect_uris.includes(redirect)) return html(res, 400, page("Can't connect", "<p>This app isn't registered with World Builder, or its return address doesn't match. Remove the connector in the AI app and add it again.</p>")), true;
      if (q.get("response_type") !== "code" || q.get("code_challenge_method") !== "S256" || !q.get("code_challenge")) return html(res, 400, page("Can't connect", "<p>The app asked for an unsupported login type (PKCE S256 is required).</p>")), true;
      if (limited(req, "authorize", 20)) return html(res, 429, page("Slow down", "<p>Too many login attempts. Wait a minute and try again.</p>")), true;
      // forget old login requests, and never keep more than a handful waiting
      for (const [k, v] of pending) if (Date.now() - v.created > 15 * 60000) pending.delete(k);
      while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value);
      const id = rnd(16);
      pending.set(id, { client: q.get("client_id"), name: c.name, redirect, state: q.get("state") || "", challenge: q.get("code_challenge"), scope: q.get("scope") || "world-builder", status: "pending", tries: 0, created: Date.now() });
      notifyApp({ notify: "remote_login", req: id, client: c.name });
      return html(res, 200, loginPage(id, c.name)), true;
    }
    if (path === "/oauth/authorize/status" && req.method === "GET") {
      const p = pending.get(url.searchParams.get("req"));
      if (!p || Date.now() - p.created > 15 * 60000) return json(res, 404, { status: "expired" }), true;
      return json(res, 200, { status: p.status, redirect: p.status === "approved" || p.status === "denied" ? p.redirectTo : null }), true;
    }
    if (path === "/oauth/authorize/code" && req.method === "POST") {
      const b = await readBody();
      const p = pending.get(String(b.req || ""));
      if (!p || p.status !== "pending") return json(res, 404, { status: "expired" }), true;
      if (Date.now() < codeLockUntil) return json(res, 429, { status: "pending", error: "Too many wrong codes. Wait a minute, then use the new code shown in World Builder." }), true;
      if (++p.tries > 5) { decide(p, false); return json(res, 429, { status: "denied", redirect: p.redirectTo }), true; }
      if (!same(String(b.code || "").replace(/\D/g, ""), pairing)) {
        // a guessing attack spreads tries over many logins: after 10 wrong codes in total, change the code and pause
        if (++codeFails >= 10) { codeFails = 0; pairing = newPairing(); codeLockUntil = Date.now() + 60000; notifyApp({ notify: "remote_code_rotated" }); }
        return json(res, 403, { status: "pending", error: `Wrong code (${5 - p.tries} tries left).` }), true;
      }
      codeFails = 0;
      pairing = newPairing(); // single use
      decide(p, true);
      return json(res, 200, { status: "approved", redirect: p.redirectTo }), true;
    }

    if (path === "/oauth/token" && req.method === "POST") {
      const b = await readBody();
      let clientId = b.client_id, clientSecret = b.client_secret;
      const basic = /^Basic\s+(.+)$/i.exec(req.headers.authorization || "");
      if (basic) {
        try { const [u, s] = Buffer.from(basic[1], "base64").toString().split(":"); clientId = decodeURIComponent(u); clientSecret = decodeURIComponent(s || ""); }
        catch { return oauthError(res, 400, "invalid_request", "Malformed Basic authorization header."), true; }
      }
      const c = db.clients[clientId];
      if (!c) return oauthError(res, 401, "invalid_client", "Unknown client."), true;
      if (c.secret && !same(sha256(clientSecret || ""), c.secret)) return oauthError(res, 401, "invalid_client", "Wrong client secret."), true;
      if (b.grant_type === "authorization_code") {
        const code = codes.get(b.code);
        codes.delete(b.code);
        if (!code || code.client !== clientId || code.exp < Date.now()) return oauthError(res, 400, "invalid_grant", "The login code expired or was already used."), true;
        if (b.redirect_uri && b.redirect_uri !== code.redirect) return oauthError(res, 400, "invalid_grant", "redirect_uri doesn't match."), true;
        if (!b.code_verifier || sha256(b.code_verifier) !== code.challenge) return oauthError(res, 400, "invalid_grant", "PKCE check failed."), true;
        return json(res, 200, issue(clientId, code.scope)), true;
      }
      if (b.grant_type === "refresh_token") {
        const r = db.refresh[sha256(b.refresh_token || "")];
        if (!r || r.client !== clientId || Date.now() - r.created > REFRESH_TTL) return oauthError(res, 400, "invalid_grant", "Unknown or expired refresh token."), true;
        delete db.refresh[sha256(b.refresh_token)];
        if (r.access) delete db.tokens[r.access]; // the old access token stops working once it's refreshed
        return json(res, 200, issue(clientId, r.scope)), true;
      }
      return oauthError(res, 400, "unsupported_grant_type", "Use authorization_code or refresh_token."), true;
    }
    if (path === "/" && !isLocal(req)) return html(res, 200, page("World Builder MCP", `<p>This address is a World Builder MCP endpoint for AI apps.</p><p>In ChatGPT (developer mode) add a connector with the URL <code>${esc(baseOf(req))}/mcp</code> and OAuth login.</p>`)), true;
    return false;
  }
  function issue(client, scope) {
    const access = rnd(32), refresh = rnd(32);
    db.tokens[sha256(access)] = { client, scope, exp: Date.now() + ACCESS_TTL, created: Date.now() };
    db.refresh[sha256(refresh)] = { client, scope, created: Date.now(), access: sha256(access) };
    // drop expired tokens
    for (const [k, t] of Object.entries(db.tokens)) if (t.exp < Date.now()) delete db.tokens[k];
    for (const [k, r] of Object.entries(db.refresh)) if (Date.now() - r.created > REFRESH_TTL) delete db.refresh[k];
    save();
    return { access_token: access, token_type: "Bearer", expires_in: Math.floor(ACCESS_TTL / 1000), refresh_token: refresh, scope };
  }
  function decide(p, allow) {
    if (p.status !== "pending") return;
    let u;
    try { u = new URL(p.redirect); } catch { p.status = "denied"; return; }
    if (allow) {
      const code = rnd(24);
      codes.set(code, { client: p.client, redirect: p.redirect, challenge: p.challenge, scope: p.scope, exp: Date.now() + 5 * 60000 });
      u.searchParams.set("code", code);
    } else u.searchParams.set("error", "access_denied");
    if (p.state) u.searchParams.set("state", p.state);
    p.status = allow ? "approved" : "denied";
    p.redirectTo = u.toString();
    notifyApp({ notify: "remote_login_done", req: [...pending].find(([, v]) => v === p)?.[0], allow, client: p.name });
  }

  // ---------- local controls for the app's ⚙ AI & MCP ----------
  function status() {
    const clients = Object.entries(db.clients).map(([id, c]) => ({ id, name: c.name, created: c.created, used: c.used || null, active: Object.values(db.tokens).some((t) => t.client === id && t.exp > Date.now()) }));
    return { pairing_code: pairing, public_url: publicBase ? `${publicBase}/mcp` : null, clients, calls, last_call: lastCall || null,
      pending: [...pending].filter(([, p]) => p.status === "pending" && Date.now() - p.created < 15 * 60000).map(([id, p]) => ({ req: id, client: p.name })) };
  }
  function approve(reqId, allow) { const p = pending.get(reqId); if (!p) return false; decide(p, Boolean(allow)); return true; }
  function revokeAll() { db = { clients: {}, tokens: {}, refresh: {} }; save(); pairing = newPairing(); }
  function rotatePairing() { pairing = newPairing(); return pairing; }

  return { isLocal, foreignOrigin, PUBLIC, authorize, challenge, handle, status, approve, revokeAll, rotatePairing, baseOf };
}

// ---------- pages ----------
function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · World Builder</title>
<style>:root{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 20% 10%,#2a2250,#080a12 60%);color:#eef0f6;font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
.card{width:min(440px,calc(100vw - 32px));padding:28px;border-radius:20px;background:rgba(24,27,42,.72);border:1px solid rgba(255,255,255,.1);box-shadow:0 20px 60px rgba(0,0,0,.45)}
h1{font-size:20px;margin:0 0 6px}p{color:#b8bdcc;margin:8px 0}code{background:rgba(255,255,255,.08);padding:2px 6px;border-radius:6px;font-size:13px;word-break:break-all}
.wait{display:flex;align-items:center;gap:10px;margin:18px 0;padding:12px 14px;border-radius:14px;background:rgba(139,124,255,.12);border:1px solid rgba(139,124,255,.35)}
.dot{width:10px;height:10px;border-radius:50%;background:#8b7cff;animation:p 1.2s infinite}@keyframes p{50%{opacity:.3}}
form{display:flex;gap:8px;margin-top:6px}input{flex:1;font:600 20px ui-monospace,monospace;letter-spacing:.3em;text-align:center;padding:10px;border-radius:12px;border:1px solid rgba(255,255,255,.18);background:rgba(0,0,0,.3);color:#fff}
button{padding:10px 16px;border-radius:12px;border:0;background:linear-gradient(135deg,#8b7cff,#4fd1c5);color:#fff;font-weight:600;cursor:pointer}.err{color:#ff8a9a;min-height:20px}small{color:#6b7286}</style></head>
<body><div class="card"><h1>🎬 ${esc(title)}</h1>${body}</div></body></html>`;
}
function loginPage(id, clientName) {
  return page(`Connect ${clientName} to World Builder`, `
<p><b>${esc(clientName)}</b> wants to read and edit your 3D scenes and render shots in World Builder.</p>
<div class="wait"><span class="dot"></span><span id="msg">Open World Builder on your computer and click <b>Allow</b>.</span></div>
<p>Or type the 6-digit login code from World Builder → ⚙ AI &amp; MCP:</p>
<form id="f"><input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="••••••"><button>Connect</button></form>
<p class="err" id="err"></p><small>Only someone at your World Builder can approve this. You can disconnect any time in ⚙ AI &amp; MCP.</small>
<script>
const req=${JSON.stringify(id)};const go=(u)=>{if(u)location.replace(u)};
async function poll(){try{const r=await fetch('/oauth/authorize/status?req='+encodeURIComponent(req));const d=await r.json();
if(d.status==='approved'){document.getElementById('msg').textContent='Approved. Returning to the app…';go(d.redirect);return}
if(d.status==='denied'){document.getElementById('msg').textContent='Denied in World Builder.';go(d.redirect);return}
if(d.status==='expired'){document.getElementById('msg').textContent='This login expired. Start again from the AI app.';return}}catch(e){}setTimeout(poll,1500)}poll();
document.getElementById('f').onsubmit=async(e)=>{e.preventDefault();const r=await fetch('/oauth/authorize/code',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({req,code:document.getElementById('code').value})});
const d=await r.json();if(d.redirect){go(d.redirect)}else document.getElementById('err').textContent=d.error||'Not accepted.'};
</script>`);
}
