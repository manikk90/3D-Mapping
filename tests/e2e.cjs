// End-to-end checks for World Builder: `npm test`.
// Starts the server on a spare port, drives the editor in headless Chromium, and probes the server's guards.
// Needs Playwright's Chromium once: npx playwright install chromium
const { spawn } = require("node:child_process");
const path = require("node:path");
let chromium;
try { ({ chromium } = require("playwright")); } catch {
  console.error("Playwright isn't installed. Run: npm install && npx playwright install chromium");
  process.exit(1);
}
const PORT = Number(process.env.TEST_PORT || 5299);
const MOCK_PORT = PORT - 1; // a stand-in for auth.openai.com + api.openai.com (Continue with ChatGPT)
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, "..");
const results = [];
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
function ok(cond, msg) { if (!cond) throw new Error(msg); }

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE + "/")).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("server didn't start");
}
const contexts = []; // closed after each test, so finished tests don't keep rendering in the background
async function openTemplate(browser, name = "Dining room", viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  contexts.push(ctx);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") page.errors.push(m.text()); });
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.waitForFunction(() => window.WB && WB.world, null, { timeout: 90000 });
  await page.click(`#home .card:has-text("${name}")`);
  await page.waitForTimeout(900);
  await page.evaluate(() => document.querySelectorAll("#toasts .toast").forEach((t) => t.remove()));
  return page;
}
// screen position of a world point given by a function evaluated in the page
const screenOf = (page, fnSrc) => page.evaluate((src) => {
  const v = eval(src)();
  const c = document.querySelector("#view canvas").getBoundingClientRect();
  v.project(WB._cam());
  return { x: c.left + ((v.x + 1) / 2) * c.width, y: c.top + ((1 - v.y) / 2) * c.height };
}, fnSrc);
const objOf = (page, kind) => page.evaluate((k) => { const e = WB.world.objects.find((o) => o.kind === k); return e && { x: e.x, z: e.z, y: e.y || 0, rot: e.rot_y }; }, kind);
const cam = (page) => page.evaluate(() => ({ pos: WB._cam().position.toArray().map((v) => +v.toFixed(3)), t: WB.app.orbit.target.toArray().map((v) => +v.toFixed(3)), dist: WB._cam().position.distanceTo(WB.app.orbit.target) }));

// ---------------------------------------------------------------- editor
test("boots, opens every template, and the scene check finds nothing wrong", async (b) => {
  const page = await openTemplate(b);
  const found = await page.evaluate(async () => {
    const { TEMPLATE_LIST, template } = await import("./offline.js");
    const out = {};
    for (const [id] of TEMPLATE_LIST) { WB.setWorld(template(id)); out[id] = WB.app.qcRun().filter((f) => f.sev !== "low").map((f) => f.title); }
    return out;
  });
  for (const [id, f] of Object.entries(found)) ok(!f.length, `${id}: ${f.join("; ")}`);
  ok(!page.errors.length, page.errors.join("\n"));
});

test("a click never nudges; a drag follows the cursor 1:1", async (b) => {
  const page = await openTemplate(b);
  await page.evaluate(() => { WB.setView("top"); });
  await page.waitForTimeout(600);
  await page.evaluate(() => { WB.app.ui.magnet = false; WB.select(WB.items.find((i) => i.entry.kind === "cabinet")); });
  const p0 = await objOf(page, "cabinet");
  const at = await screenOf(page, '() => { const it = WB.items.find((i) => i.entry.kind === "cabinet"); return it.obj.position.clone().setY(it.obj.position.y + 0.7); }');
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 2, at.y + 1); await page.mouse.up();
  ok(JSON.stringify(p0) === JSON.stringify(await objOf(page, "cabinet")), "a 2 px wobble moved the cabinet");
  await page.evaluate(() => WB.select(WB.items.find((i) => i.entry.kind === "cabinet")));
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 60, at.y + 40, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(200);
  const now = await screenOf(page, '() => { const it = WB.items.find((i) => i.entry.kind === "cabinet"); return it.obj.position.clone().setY(it.obj.position.y + 0.7); }');
  const err = Math.hypot(now.x - (at.x + 60), now.y - (at.y + 40));
  ok(err < 8, `the grabbed point drifted ${err.toFixed(1)} px from the cursor`);
});

test("the initial set is locked in place: dragging it turns the view instead", async (b) => {
  const page = await openTemplate(b);
  ok(await page.evaluate(() => WB.world.objects.find((o) => o.kind === "room").locked === true), "the room isn't locked");
  const r0 = await objOf(page, "room"), c0 = await cam(page);
  const at = await screenOf(page, "() => { const v = WB.app.orbit.target.clone(); v.x -= 1.6; v.z += 1.2; v.y = 0.01; return v; }");
  await page.mouse.click(at.x, at.y);
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 140, at.y + 10, { steps: 10 }); await page.mouse.up();
  await page.waitForTimeout(300);
  ok(JSON.stringify(r0) === JSON.stringify(await objOf(page, "room")), "the locked room moved");
  ok(JSON.stringify(c0.pos) !== JSON.stringify((await cam(page)).pos), "the view didn't turn");
  const turned = await page.evaluate(() => { const it = WB.items.find((i) => i.entry.kind === "room"); WB.select(it); WB.turnItem(it, 15); WB.nudge(it, 1, 0, 0); return [it.entry.rot_y, it.entry.x]; });
  ok(turned[0] !== r0.rot && turned[1] === r0.x, "a locked item should turn but not move");
});

test("Option / Cmd / Space navigation never moves anything", async (b) => {
  const page = await openTemplate(b);
  const at = await screenOf(page, '() => WB.items.find((i) => i.entry.kind === "chair").obj.position.clone().setY(0.6)');
  await page.evaluate(() => WB.select(WB.items.find((i) => i.entry.kind === "chair")));
  const chair = await objOf(page, "chair");
  const drag = async (key, dx, dy) => { await page.keyboard.down(key); await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + dx, at.y + dy, { steps: 8 }); await page.mouse.up(); await page.keyboard.up(key); await page.waitForTimeout(250); };
  let a = await cam(page); await drag("Alt", 120, 0);
  ok(JSON.stringify(a.pos) !== JSON.stringify((await cam(page)).pos), "Alt+drag didn't orbit");
  a = await cam(page); await drag("Control", 0, -120);
  ok((await cam(page)).dist < a.dist - 0.05, "Ctrl+drag didn't zoom in");
  a = await cam(page); await drag("Space", 100, 50);
  ok(JSON.stringify(a.t) !== JSON.stringify((await cam(page)).t), "Space+drag didn't pan");
  ok(JSON.stringify(chair) === JSON.stringify(await objOf(page, "chair")), "a navigation drag moved the chair");
});

test("magnetic snap: a wall dragged near another clicks flush", async (b) => {
  const page = await openTemplate(b);
  await page.evaluate(() => {
    WB.world.objects.push({ kind: "wall", label: "Wall A", x: 6, z: 6, sx: 4, sy: 2.5, sz: 0.2, rot_y: 0 }, { kind: "wall", label: "Wall B", x: 8.3, z: 6.6, sx: 4, sy: 2.5, sz: 0.2, rot_y: 90 });
    WB.setWorld(WB.world, { keepCamera: true, resetHistory: false });
    WB.app.orbit.target.set(8, 0, 6); WB._cam().position.set(8, 14, 6.01);
    WB.select(WB.items.find((i) => i.entry.label === "Wall B"));
  });
  await page.waitForTimeout(400);
  const at = await screenOf(page, '() => WB.items.find((i) => i.entry.label === "Wall B").obj.position.clone().setY(2.5)');
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x - 4, at.y - 2, { steps: 4 }); await page.mouse.move(at.x - 7, at.y - 3, { steps: 4 }); await page.mouse.up();
  const gap = await page.evaluate(() => { const A = WB.world.objects.find((o) => o.label === "Wall A"), B = WB.world.objects.find((o) => o.label === "Wall B"); return Math.abs(A.x + 2 - (B.x - 0.1)); });
  ok(gap < 0.011, `walls are ${gap.toFixed(3)} m apart`);
});

test("scene check finds and fixes floating, overlapping and blocked things", async (b) => {
  const page = await openTemplate(b);
  const r = await page.evaluate(() => {
    const t = WB.world.objects.find((o) => o.kind === "table"), cab = WB.world.objects.find((o) => o.kind === "cabinet");
    cab.y = 0.6;
    WB.world.characters.push({ name: "Raj", type: "man", pose: "stand", x: t.x, z: t.z, rot_y: 0 });
    WB.world.objects.push({ kind: "sofa", x: 20, z: 20, rot_y: 0 }, { kind: "sofa", x: 20.3, z: 20.2, rot_y: 30 });
    WB.world.cameras.push({ name: "Cam_Out", x: t.x, y: 1.6, z: t.z - 8, look_at: "Raj", focal_mm: 35, aspect: "16:9", move: "static", move_seconds: 4 });
    WB.setWorld(WB.world, { keepCamera: true, resetHistory: false });
    const before = WB.app.qcRun().map((f) => f.title);
    WB.app.qcFixAll();
    const root = WB.items[0].obj.parent, live = new Set(WB.items.map((i) => i.obj));
    return { before, after: WB.app.qcRun().filter((f) => f.sev !== "low").map((f) => f.title), ghosts: root.children.filter((c) => !live.has(c)).length };
  });
  for (const re of [/floating/, /inside/, /overlap/, /blocked/]) ok(r.before.some((t) => re.test(t)), `missed ${re}: ${r.before.join("; ")}`);
  ok(!r.after.length, "left after Fix all: " + r.after.join("; "));
  ok(!r.ghosts, `${r.ghosts} ghost meshes after Fix all`);
});

test("undo right after a nudge steps back one edit; big scenes survive undo/redo", async (b) => {
  const page = await openTemplate(b);
  const r = await page.evaluate(() => {
    const key = (o) => window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true, ...o }));
    const it = WB.items.find((i) => i.entry.kind === "cabinet");
    it.entry.label = "CAB2"; WB.app.commit();
    const x0 = it.entry.x;
    WB.nudge(it, 0.5, 0, 0); key();
    const c = WB.world.objects.find((o) => o.kind === "cabinet");
    for (let i = 0; i < 60; i++) WB.world.characters.push({ name: "Extra_" + i, type: "man", pose: "stand", x: i % 10, z: 5 + Math.floor(i / 10), rot_y: 0 });
    WB.setWorld(WB.world, { keepCamera: true, resetHistory: false }); WB.app.commit();
    WB.world.title = "renamed"; WB.app.commit(); key(); key({ shiftKey: true });
    return { label: c.label, back: c.x === x0, people: WB.world.characters.length };
  });
  ok(r.label === "CAB2" && r.back, `undo after nudge: label ${r.label}, x back ${r.back}`);
  ok(r.people === 60, `${r.people} of 60 characters survived undo/redo`);
});

test("projects can't be switched while the AI is building into one", async (b) => {
  const page = await openTemplate(b);
  const r = await page.evaluate(async () => {
    WB.world.title = "Project A"; WB.app.commit();
    await new Promise((res) => setTimeout(res, 700));
    const a = WB.app.ui.project;
    WB.app.tabs.newBlank("previs"); await new Promise((res) => setTimeout(res, 300));
    WB.world.title = "Project B"; WB.app.commit(); await new Promise((res) => setTimeout(res, 700));
    const bId = WB.app.ui.project;
    WB.app.tabs.open(a); await new Promise((res) => setTimeout(res, 300));
    const job = WB.runAgent({ prompt: "add a lamp", editing: true });
    WB.app.tabs.open(bId);
    const stayed = WB.app.ui.project === a;
    await job; await new Promise((res) => setTimeout(res, 800));
    const { loadProject } = await import("./projects.js");
    return { stayed, bTitle: loadProject(bId)?.title };
  });
  ok(r.stayed, "switched tabs mid-build");
  ok(r.bTitle === "Project B", `project B was overwritten (title ${r.bTitle})`);
});

test("info labels, auto-hiding panels and a pinned inspector", async (b) => {
  const page = await openTemplate(b);
  await page.keyboard.press("KeyI"); await page.waitForTimeout(300);
  const labels = await page.evaluate(() => [...document.querySelectorAll(".ilabel")].map((e) => e.textContent));
  ok(labels.some((t) => t.includes("Dining room")) && labels.includes("table"), "info labels missing: " + labels.join(", "));
  await page.evaluate(() => WB.select(WB.items.find((i) => i.entry.kind === "table")));
  ok(await page.evaluate(() => document.body.classList.contains("insp-open")), "selecting didn't bring the inspector");
  await page.mouse.move(400, 300); await page.mouse.down(); await page.mouse.move(470, 320, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(200);
  ok(await page.evaluate(() => !document.body.classList.contains("insp-open") && document.getElementById("chat").classList.contains("mini")), "panels didn't tuck away");
  await page.click("#inspHandle"); await page.click("#inspPin"); await page.waitForTimeout(300);
  ok(await page.evaluate(() => getComputedStyle(document.getElementById("insp")).position !== "fixed"), "pinned inspector isn't docked");
  ok(!page.errors.length, page.errors.join("\n"));
});

// ---------------------------------------------------------------- server guards
test("other websites can't drive the app (CORS / CSRF guards)", async () => {
  const evil = { origin: "https://evil.example" };
  const mcp = await fetch(BASE + "/mcp", { method: "POST", headers: { ...evil, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
  ok(mcp.status === 401, `cross-site /mcp answered ${mcp.status}`);
  const local = await fetch(BASE + "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
  ok(local.status === 200, `local MCP answered ${local.status}`);
  const csrf = await fetch(BASE + "/api/remote/new-code", { method: "POST", headers: { ...evil, "content-type": "text/plain" }, body: "{}" });
  ok(csrf.status === 403, `cross-site POST answered ${csrf.status}`);
  const plain = await fetch(BASE + "/api/remote/new-code", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
  ok(plain.status === 415, `non-JSON POST answered ${plain.status}`);
  const tunnel = await fetch(BASE + "/index.html", { headers: { "x-forwarded-for": "203.0.113.9" } });
  ok(tunnel.status === 403, `the editor was reachable through a tunnel (${tunnel.status})`);
  const missing = await (await fetch(BASE + "/nope.js")).json();
  ok(!/\//.test(missing.error), "a 404 leaked a file path: " + missing.error);
});


// ---------------------------------------------------------------- mock OpenAI (sign-in + Responses API)
const http = require("node:http");
const crypto = require("node:crypto");
const mock = { codes: new Map(), lastResponse: null, limit: false };
function startMock() {
  const jwt = (claims) => ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    let body = "";
    for await (const c of req) body += c;
    const json = (code, data) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
    if (u.pathname === "/api/accounts/authorize") {
      const q = u.searchParams;
      const ok = ["dynamic_agent_client", "oaiapp_mock"].includes(q.get("client_id")) && /resource\.invoke/.test(q.get("scope")) && /chatgpt\.tokens\.use\.direct/.test(q.get("scope"))
        && q.get("code_challenge_method") === "S256" && /^http:\/\/127\.0\.0\.1:\d+\//.test(q.get("redirect_uri")) && q.get("resource") === "https://api.openai.com/v1"
        && (q.get("client_id") !== "dynamic_agent_client" || (q.get("agent_name_hint") && /^urn:uuid:/.test(q.get("ext_agent_host_id"))));
      if (!ok) return json(400, { error: "invalid_request" });
      const code = "code_" + crypto.randomBytes(6).toString("hex");
      mock.codes.set(code, { challenge: q.get("code_challenge"), redirect: q.get("redirect_uri"), nonce: q.get("nonce") });
      res.writeHead(302, { location: `${q.get("redirect_uri")}?code=${code}&state=${encodeURIComponent(q.get("state"))}&client_id=oaiapp_mock` });
      return res.end();
    }
    if (u.pathname === "/api/accounts/oauth/token") {
      const f = new URLSearchParams(body);
      if (f.get("grant_type") === "authorization_code") {
        const c = mock.codes.get(f.get("code"));
        mock.codes.delete(f.get("code"));
        const pkce = c && crypto.createHash("sha256").update(f.get("code_verifier") || "").digest("base64url") === c.challenge;
        if (!c || !pkce || f.get("client_id") !== "oaiapp_mock" || f.get("redirect_uri") !== c.redirect || !f.get("resource")) return json(400, { error: "invalid_grant" });
        return json(200, { access_token: "at_1", refresh_token: "rt_1", expires_in: 3600, id_token: jwt({ email: "meera@example.com", name: "Meera", nonce: c.nonce }) });
      }
      if (f.get("grant_type") === "refresh_token" && f.get("refresh_token") === "rt_1") return json(200, { access_token: "at_2", refresh_token: "rt_2", expires_in: 3600 });
      return json(400, { error: "invalid_grant" });
    }
    if (u.pathname === "/api/accounts/oauth/revoke") return json(200, {});
    const authed = /^Bearer at_\d$/.test(req.headers.authorization || "");
    if (u.pathname === "/v1/models") {
      if (!authed) return json(401, { error: { message: "no" } });
      return json(200, { data: [{ slug: "gpt-mock", display_name: "GPT Mock", visibility: "list" }, { slug: "internal", display_name: "Internal", visibility: "hidden" }] });
    }
    if (u.pathname === "/v1/responses") {
      if (!authed) return json(401, { error: { message: "no" } });
      const b = JSON.parse(body || "{}");
      mock.lastResponse = b;
      if (mock.limit) return json(429, { error: { code: "subscription_sharing_usage_limit_exceeded", message: "limit" } });
      const { offlineWorld } = await import(path.join(ROOT, "public", "offline.js"));
      const world = { ...offlineWorld("a small kitchen with a table and two chairs", {}), title: "GPT kitchen" };
      const text = JSON.stringify(world);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`event: response.created\ndata: ${JSON.stringify({ type: "response.created" })}\n\n`);
      for (let i = 0; i < text.length; i += 700) res.write(`event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", delta: text.slice(i, i + 700) })}\n\n`);
      res.write(`event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { status: "completed" } })}\n\n`);
      return res.end();
    }
    json(404, {});
  });
  return new Promise((r) => server.listen(MOCK_PORT, "127.0.0.1", () => r(server)));
}

test("Continue with ChatGPT: sign in, pick a model, build on the ChatGPT plan", async (b) => {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  contexts.push(ctx);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.waitForFunction(() => window.WB && WB.world && WB.app.hostEnv, null, { timeout: 90000 });
  await page.click('#home button:has-text("AI & MCP")');
  await page.click('label.radioRow:has-text("ChatGPT (your ChatGPT plan)") input');
  await page.waitForSelector(".siwcBtn[data-oai-siwc-button]");
  const [popup] = await Promise.all([ctx.waitForEvent("page"), page.click(".siwcBtn")]);
  await popup.waitForLoadState("domcontentloaded");
  ok(/ChatGPT connected/.test(await popup.textContent("h1")), "the callback page didn't confirm the sign-in");
  await page.waitForSelector('.gptPanel select', { timeout: 15000 });
  const panel = await page.textContent(".gptPanel");
  ok(/meera@example\.com/.test(panel), "signed-in email not shown: " + panel);
  ok(await page.$$eval(".gptPanel option", (o) => o.map((x) => x.value).join(",")) === "gpt-mock", "hidden models should be filtered out");
  await page.click('#modal .btns button.primary:has-text("Save")');
  await page.waitForSelector('#modal h3:has-text("using your ChatGPT plan")');
  await page.click('#modal button:has-text("Got it")');
  ok(/Using ChatGPT plan/.test(await page.textContent("#status")), "the composer doesn't say it uses the ChatGPT plan");
  // the world is built by "ChatGPT"
  await page.evaluate(() => WB.home.hide());
  await page.evaluate(() => WB.send("a small kitchen with a table and two chairs"));
  await page.waitForFunction(() => WB.world.title === "GPT kitchen", null, { timeout: 90000 })
    .catch(async () => { throw new Error("the ChatGPT build never landed; chat says: " + (await page.evaluate(() => [...document.querySelectorAll("#history .msg")].slice(-2).map((m) => m.textContent).join(" | ") + " · status: " + document.getElementById("status").textContent))); });
  const r = mock.lastResponse;
  ok(r.stream === true && r.store === false && r.model === "gpt-mock" && typeof r.instructions === "string" && r.instructions.length > 100, "bad Responses request: " + JSON.stringify({ stream: r.stream, store: r.store, model: r.model }));
  for (const k of ["temperature", "max_output_tokens", "top_p", "metadata", "user"]) ok(!(k in r), `sent an unsupported field: ${k}`);
  ok(!JSON.stringify(r.input).includes('"role":"system"'), "sent a system-role message");
  // plan limit reached: the fix is one click away
  mock.limit = true;
  await page.evaluate(() => WB.send("add a fridge").catch(() => {}));
  await page.waitForSelector('#toasts .toast:has-text("ChatGPT plan limit reached") .toastDo', { timeout: 30000 });
  mock.limit = false;
  ok(!page.errors.length, page.errors.join("\n"));
  await ctx.close();
});

// ---------------------------------------------------------------- runner
(async () => {
  const mockServer = await startMock();
  const server = spawn(process.execPath, ["server.mjs"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), WB_OPENAI_AUTH: `http://127.0.0.1:${MOCK_PORT}`, WB_OPENAI_API: `http://127.0.0.1:${MOCK_PORT}/v1`, WB_DATA_DIR: require("node:fs").mkdtempSync(path.join(require("node:os").tmpdir(), "wb-test-")) }, stdio: ["ignore", "ignore", "pipe"] });
  let serverErr = "";
  server.stderr.on("data", (d) => (serverErr += d));
  let browser;
  try {
    await waitForServer();
    browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
    const only = process.argv[2];
    for (const t of tests) {
      if (only && !t.name.includes(only)) continue;
      const t0 = Date.now();
      try { await t.fn(browser); results.push([true, t.name, Date.now() - t0]); console.log(`✓ ${t.name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`); }
      catch (err) { results.push([false, t.name]); console.log(`✗ ${t.name}\n    ${err.message.split("\n").join("\n    ")}`); }
      await Promise.all(contexts.splice(0).map((c) => c.close().catch(() => {})));
    }
  } catch (err) {
    console.error("Test run failed:", err.message, serverErr.slice(-500));
    process.exitCode = 1;
  } finally {
    await browser?.close();
    server.kill();
    mockServer.close();
  }
  const failed = results.filter((r) => !r[0]).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
})();
