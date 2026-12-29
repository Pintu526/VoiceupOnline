// What prepares and checks the hosted Development Engine: the pages, the timeouts, the way back after signing in, and the questions asked afterwards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeSkip } from "./support/nativePg.mjs";
import { composeEngineDevForward, ENGINE_DEV_FORWARD } from "../scripts/engine/compose-engine-dev-apply.mjs";
import { checkPublicSettings, inspectBuild } from "../scripts/engine/pages-package.mjs";
import { engineReturn, signInHref } from "../src/engine/platform/signIn.ts";

const url = "https://ravweavcfrpiykfgtmbf.supabase.co", token = (claims) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.c2lnbmF0dXJlLXRlc3Q`, anon = token({ iss: "supabase", ref: "ravweavcfrpiykfgtmbf", role: "anon" });
test("only Development and only the public key go into the pages", () => {
  assert.equal(checkPublicSettings({ VITE_SUPABASE_URL: `${url}/`, VITE_SUPABASE_ANON_KEY: anon }).url, url);
  assert.ok(checkPublicSettings({ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: "sb_publishable_abcdefghijkl" }));
  const service = token({ ref: "ravweavcfrpiykfgtmbf", role: "service_role" });
  for (const [env, why] of [[{ VITE_SUPABASE_URL: "https://seseeabxmnsrhghthemd.supabase.co", VITE_SUPABASE_ANON_KEY: anon }, /Production/], [{ VITE_SUPABASE_URL: "https://example.com", VITE_SUPABASE_ANON_KEY: anon }, /must be/],
    [{ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: service }, /not the public/], [{ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: "sb_secret_abcdefghijkl" }, /secret key/], [{ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: token({ ref: "other", role: "anon" }) }, /another project/],
    [{ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: "x" }, /neither/], [{ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: anon, VITE_VOICEUP_SHOW_OTP: "1" }, /VITE_VOICEUP_SHOW_OTP/]])
    assert.throws(() => checkPublicSettings(env), (e) => { assert.match(e.message, why); assert.ok(!env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY === "x" || !e.message.includes(env.VITE_SUPABASE_ANON_KEY), "never repeats a key"); return true; });
  const dir = mkdtempSync(join(tmpdir(), "voiceup-pages-")); for (const f of ["index.html", "engine-shell.html", "_redirects", "_headers"]) writeFileSync(join(dir, f), "x"); mkdirSync(join(dir, "assets")); writeFileSync(join(dir, "assets", "a.js"), `const u="${url}",k="${anon}"`);
  assert.deepEqual(inspectBuild(dir, url).problems, []); writeFileSync(join(dir, "assets", "b.js"), `"${service}" "seseeabxmnsrhghthemd"`); assert.equal(inspectBuild(dir, url).problems.length, 2);
});
test("signing in comes back to an Engine page and to nothing else", () => {
  for (const path of ["/engine", "/engine/manufacture", "/engine/utkal-loom/seller"]) {
    assert.equal(engineReturn(signInHref(path + "/").slice(6)), path);
    assert.equal(engineReturn("?return=" + encodeURIComponent(path + "/")), path);
    assert.equal(signInHref(path + "//"), "/login");
  }
  assert.equal(engineReturn(signInHref("/engine/utkal-loom/seller").split("/login")[1]), "/engine/utkal-loom/seller"); assert.equal(engineReturn("?return=/engine"), "/engine");
  for (const x of ["", "?return=", "?return=//evil.example/engine", "?return=https://evil.example/engine", "?return=/engine/../account", "?return=/engine//evil.example", "?return=/engine%5Cevil", "?return=/engine/x?y=1", "?return=/engine/x%23y", "?return=javascript:alert(1)", "?return=/enginex", "?return=/account"]) assert.equal(engineReturn(x), null, x);
});
test("a step waits five seconds for a table and no longer", () => { for (const m of ENGINE_DEV_FORWARD) { const sql = composeEngineDevForward(m.version), begin = sql.indexOf("begin;"); for (const s of ["set local lock_timeout = '5s';", "set local statement_timeout = '120s';"]) assert.ok(sql.indexOf(s) > begin && sql.indexOf(s) < sql.indexOf("$guard$"), s); } });
test("a busy accounts table stops a step without a trace, and it works the next time", { skip: nativeSkip, timeout: 120000 }, async () => {
  const { startEngineDb, ENGINE_FORWARD_MIGRATIONS } = await import("./support/engineDb.mjs"), db = await startEngineDb({ applyForward: ENGINE_FORWARD_MIGRATIONS.filter((n) => n < "20261224") });
  try {
    for (const m of ["20261219010000", "20261219010100", ...ENGINE_DEV_FORWARD.filter((f) => f.version < "20261224").map((f) => f.version)]) await db.admin.query("INSERT INTO supabase_migrations.schema_migrations (version) VALUES ($1)", [m]);
    const step = composeEngineDevForward("20261224090000").replace(/^\\set .*$/gm, ""), other = await db.as("postgres"); await other.query("BEGIN"); await other.query("LOCK TABLE public.voiceup_accounts IN ROW EXCLUSIVE MODE");
    await assert.rejects(db.admin.query(step), { code: "55P03" }); await db.admin.query("ROLLBACK"); assert.equal((await db.admin.query("SELECT to_regclass('engine.saas_business') r")).rows[0].r, null); await other.query("ROLLBACK");
    await db.admin.query(step); assert.equal((await db.admin.query("SELECT count(*)::int n FROM supabase_migrations.schema_migrations WHERE version = '20261224090000'")).rows[0].n, 1);
  } finally { await db.stop(); }
});
test("the questions asked after deployment pass here, and fail where something is open", { skip: nativeSkip, timeout: 120000 }, async () => {
  const [{ startSaas }, { applyCommerce }, { functionCaller, serveEngine }, { hostedSmoke }] = await Promise.all([import("./support/engineSaas.mjs"), import("./support/engineCommerce.mjs"), import("../scripts/engine/runtime-server.mjs"), import("../scripts/engine/hosted-smoke.mjs")]);
  const db = await startSaas(); let front;
  try {
    await applyCommerce(db.admin); const owner = await db.person("owner", { workspace: true }), other = await db.person("other", {}), list = [{ name: "owner", ...owner }, { name: "other", ...other }], rpc = await functionCaller(db.admin), service = await db.as("service_role");
    const ui = mkdtempSync(join(tmpdir(), "voiceup-ui-")); writeFileSync(join(ui, "engine-shell.html"), '<head></head><div id="root"></div>');
    const { http } = serveEngine({ admin: db.admin, service, anon: await db.as("anon"), rpc, people: { list: () => list }, ui, port: 1, home: { title: "t", about: "a" } }); let open = false;
    front = createServer(async (req, res) => { // In front of the local service: what only the real hosting has.
      if (req.url.startsWith("/auth/v1/token")) { let b = ""; for await (const c of req) b += c; const { email, password } = JSON.parse(b), p = list.find((x) => x.email === email && password === "right"); res.writeHead(p ? 200 : 400, { "content-type": "application/json" }); return res.end(JSON.stringify(p ? { access_token: `local.${p.id}` } : { error_code: "invalid_credentials" })); }
      if (req.headers["accept-profile"]) { res.writeHead(open ? 200 : 406); return res.end("[]"); } if (req.url.startsWith("/functions/v1/voiceup-engine") && !/Bearer local/.test(req.headers.authorization ?? "")) { res.writeHead(401); return res.end("{}"); }
      res.setHeader("content-security-policy", "default-src 'self'"); res.setHeader("x-robots-tag", "noindex"); http.emit("request", req, res); });
    await new Promise((r) => front.listen(0, "127.0.0.1", r)); const at = `http://127.0.0.1:${front.address().port}`, env = { ENGINE_SITE: at, ENGINE_KEY: "public", ENGINE_OWNER_EMAIL: owner.email, ENGINE_OWNER_PASSWORD: "right", ENGINE_OTHER_EMAIL: other.email, ENGINE_OTHER_PASSWORD: "right" }, said = [];
    const plan = await rpc(service, "voiceup_engine_run_due", {}); assert.ok(plan); const first = await hostedSmoke(env, { api: at, say: (x) => said.push(x) });
    assert.deepEqual(first.filter((r) => !r.ok).map((r) => r.name), first.some((r) => /something to choose/.test(r.name) && !r.ok) ? ["the owner has something to choose from: offered blueprints and a plan"] : [], said.join("\n")); assert.ok(first.length >= 15); assert.ok(!said.join().includes("right"), "no password is said");
    open = true; const second = await hostedSmoke({ ...env, ENGINE_OTHER_PASSWORD: "wrong" }, { api: at, say: () => {} }); assert.deepEqual(second.filter((r) => !r.ok && !/something to choose/.test(r.name)).map((r) => r.name), ["the inner tables are not offered to the internet", "other signs in"]);
    await assert.rejects(hostedSmoke({ ENGINE_SITE: "https://seseeabxmnsrhghthemd.supabase.co", ENGINE_KEY: "x" }, { say: () => {} }), /Production/);
  } finally { front?.close(); await db.stop(); }
});
