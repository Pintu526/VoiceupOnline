// The save function itself, running in Deno, against the repository's real migrations: who can change the commercial terms of a workspace.
// Everything is on this computer: a PGlite database, a small stand-in for the addresses of Supabase the function calls, and Deno.
// Run: PGLITE_DIR=<folder with @electric-sql/pglite> DENO=<deno> node --experimental-strip-types tests/manual/workspace-subscription-edge.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFullChain } from "../support/fullChainDb.mjs";

const PORT = 4391, c = await startFullChain(), uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, ident = (x) => { assert.match(x, /^[a-z_0-9]+$/); return `"${x}"`; };
// One database connection, so requests wait for each other.
let queue = Promise.resolve(); const inTurn = (f) => { const r = queue.then(f); queue = r.catch(() => undefined); return r; };
const operators = { eq: "=", gt: ">", gte: ">=", lt: "<", lte: "<=", neq: "<>" };
const supabase = http.createServer(async (req, res) => {
  const chunks = []; for await (const x of req) chunks.push(x); const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}, url = new URL(req.url, "http://x"), send = (status, value) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
  try {
    if (url.pathname === "/auth/v1/user") { const id = (req.headers.authorization ?? "").split(".")[1]; let sub; try { sub = JSON.parse(Buffer.from(id, "base64url").toString()).sub; } catch { /* no person */ } return sub ? send(200, { id: sub, aud: "authenticated", role: "authenticated", email: "x@example.test", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01" }) : send(401, { message: "no user" }); }
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    // PGlite cannot apply the migration with this function; "nothing configured" is what it answers on a new system.
    if (rpc?.[1] === "voiceup_governance_runtime_policy") return send(200, { applicationId: "campaignos", effective: { "security.mfa_required": null, "security.session_timeout_minutes": null } });
    if (rpc) { const keys = Object.keys(body); const [row] = await inTurn(() => c.as("service_role", null, `select to_json(public.${ident(rpc[1])}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(", ")})) r`, keys.map((k) => body[k]))); return send(200, row.r); }
    const table = url.pathname.match(/^\/rest\/v1\/(\w+)$/); if (!table || req.method !== "GET") return send(404, { message: `${req.method} ${url.pathname}` });
    const args = [], where = [...url.searchParams].filter(([k]) => !["select", "limit", "order"].includes(k)).map(([k, v]) => { const [op, ...rest] = v.split("."), x = rest.join("."); if (op === "is") return `${ident(k)} is ${x === "null" ? "null" : x === "true"}`; if (op === "in") { args.push(x.slice(1, -1).split(",").map((q) => q.replace(/^"|"$/g, ""))); return `${ident(k)}::text = any($${args.length}::text[])`; } args.push(x); return `${ident(k)} ${operators[op]} $${args.length}`; });
    const cols = (url.searchParams.get("select") ?? "*").split(",").map((x) => x === "*" ? "*" : ident(x.trim())).join(", "), rows = (await inTurn(() => c.as("service_role", null, `select coalesce(json_agg(t), '[]') r from (select ${cols} from public.${ident(table[1])} ${where.length ? `where ${where.join(" and ")}` : ""} limit ${Number(url.searchParams.get("limit") ?? 1000)}) t`, args)))[0].r;
    return /pgrst\.object/.test(req.headers.accept ?? "") ? rows.length === 1 ? send(200, rows[0]) : send(406, { code: "PGRST116", message: "not one row", details: `The result contains ${rows.length} rows` }) : send(200, rows);
  } catch (e) { send(400, { code: e.code ?? "XX000", message: e.message, details: e.detail ?? null, hint: null }); }
}).listen(PORT, "127.0.0.1");
const dir = mkdtempSync(join(tmpdir(), "edge-")); writeFileSync(join(dir, "map.json"), JSON.stringify({ imports: { "https://esm.sh/@supabase/supabase-js@2": "npm:@supabase/supabase-js@2" } }));
const deno = spawn(process.env.DENO ?? "deno", ["run", "--no-lock", "--no-check", "--allow-net=127.0.0.1", "--allow-env", "--allow-read", `--import-map=${join(dir, "map.json")}`, new URL("../../supabase/functions/voiceup-workspace-state/index.ts", import.meta.url).pathname], { cwd: dir, env: { ...process.env, DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${PORT + 1}`, SUPABASE_URL: `http://127.0.0.1:${PORT}`, SUPABASE_ANON_KEY: "local", SUPABASE_SERVICE_ROLE_KEY: "local" }, stdio: ["ignore", "inherit", "inherit"] });
const token = (id) => `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify({ sub: id, role: "authenticated", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.x`;
const call = async (user, body) => { const r = await fetch(`http://127.0.0.1:${PORT + 1}`, { method: "POST", headers: { "content-type": "application/json", ...(user ? { authorization: `Bearer ${token(user)}` } : {}) }, body: JSON.stringify(body) }); const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = { text }; } return { status: r.status, ...json }; };
try {
  for (let i = 0; ; i += 1) { try { await fetch(`http://127.0.0.1:${PORT + 1}`, { method: "OPTIONS" }); break; } catch (e) { if (i > 120) throw e; await new Promise((r) => setTimeout(r, 500)); } }
  const [ADMIN, PLATFORM, OUTSIDER] = [uuid(1), uuid(2), uuid(3)], W = "ws-edge", campaign = (n) => ({ id: `c-${n}`, slug: `campaign-${n}`, title: `Campaign ${n}`, status: "Draft", workspaceId: W, organizationId: "org-edge" });
  for (const id of [ADMIN, PLATFORM, OUTSIDER]) await c.all("insert into auth.users (id, email, email_confirmed_at, aud, role) values ($1, $1::text || '@example.test', now(), 'authenticated', 'authenticated')".replace("$1::text", "$2"), [id, id]);
  await c.all("insert into public.voiceup_workspaces (id, data) values ($1, $2)", [W, { organization: { id: "org-edge", name: "River Trust", ownerEmail: "a@example.test", plan: "Starter", subscriptionStatus: "Active", trialEndsAt: "", monthlySignatureLimit: 1000, monthlyScanLimit: 100, monthlyMessageLimit: 500, seats: 2, enabledFeatureKeys: [] }, campaigns: [], signers: [] }]);
  await c.all("insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, email) values ($1, $2, 'workspace_admin', true, 'a@example.test')", [W, ADMIN]); await c.all("insert into public.organization_members (user_id, email, role) values ($1, 'p@example.test', 'platform_owner')", [PLATFORM]);
  const load = async (user) => { const r = await call(user, { workspaceId: W, action: "load" }); assert.equal(r.status, 200, JSON.stringify(r)); return r; }, save = async (user, change) => { const now = await load(user), state = structuredClone(now.state); change(state); return call(user, { workspaceId: W, action: "save", state, baseState: now.state, expectedUpdatedAt: now.updatedAt }); };
  const say = (x) => console.log("ok  " + x), stored = async () => (await c.all("select data from public.voiceup_workspaces where id = $1", [W]))[0].data, terms = (o) => [o.plan, o.subscriptionStatus, o.monthlySignatureLimit, o.seats];
  const steal = (s) => Object.assign(s.organization, { plan: "Enterprise", subscriptionStatus: "Active", monthlySignatureLimit: 500000, seats: 500 });

  let r = await save(ADMIN, (s) => { steal(s); s.organization.name = "River Trust 2"; }); assert.equal(r.status, 200, JSON.stringify(r)); assert.deepEqual(terms(r.state.organization), ["Starter", "Active", 1000, 2]); assert.equal(r.state.organization.name, "River Trust 2"); assert.deepEqual(terms((await stored()).organization), ["Starter", "Active", 1000, 2]); say("an administrator saves the name and gets the terms of the server back, not the ones that were sent");
  let made = 0; for (; made < 60; made += 1) { r = await save(ADMIN, (s) => { steal(s); s.campaigns.push(campaign(made + 1)); }); if (r.status !== 200) break; } assert.equal(r.code, "plan_limit_exceeded", JSON.stringify(r)); const limit = (await stored()).campaigns.length; assert.equal(limit, made); assert.ok(limit > 0 && limit < 50); say(`the number of campaigns follows the real plan: Starter stops at ${limit}, whatever plan is sent`);
  r = await save(PLATFORM, (s) => Object.assign(s.organization, { subscriptionStatus: "Suspended", suspendedReason: "Not paid" })); assert.equal(r.status, 200, JSON.stringify(r)); assert.equal((await stored()).organization.subscriptionStatus, "Suspended"); say("VoiceUp's platform administrator suspends the workspace");
  r = await save(ADMIN, steal); assert.deepEqual([r.status, r.code], [403, "subscription_inactive"]); assert.equal((await stored()).organization.subscriptionStatus, "Suspended"); say("its administrator cannot switch it on again by sending \"Active\"");
  r = await save(PLATFORM, (s) => Object.assign(s.organization, { subscriptionStatus: "Active", suspendedReason: "", plan: "Growth", monthlySignatureLimit: 25000 })); assert.equal(r.status, 200, JSON.stringify(r)); r = await save(ADMIN, (s) => s.campaigns.push(campaign(made + 1))); assert.equal(r.status, 200, JSON.stringify(r)); say("the platform administrator starts it again on a larger plan, and the next campaign can be made");
  r = await call(OUTSIDER, { workspaceId: W, action: "load" }); assert.equal(r.status, 403); r = await call(null, { workspaceId: W, action: "load" }); assert.ok([401, 403].includes(r.status)); say("somebody else and a visitor get nothing");
  assert.deepEqual((await c.all("select source from public.voiceup_workspace_subscription_events where workspace_id = $1 order by event_id", [W])).map((x) => x.source), ["workspace_created", "platform_admin_save", "platform_admin_save"]); say("only the two changes of the platform administrator are in the history"); console.log("PASS");
} catch (e) { console.log("FAILED", e.message, (e.stack ?? "").split("\n").find((x) => x.includes("subscription-edge")) ?? ""); process.exitCode = 1; } finally { deno.kill(); supabase.close(); await c.db.close(); }
process.exit();
