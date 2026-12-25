// Independent review corrections, part A (22 Dec 2026): ENG-IR-003 Edge request validation, ENG-IR-004 pinned Supabase
// CLI, ENG-IR-005 server-side breaking-change acknowledgement. Database tests need NATIVE_PG_DIR (tests/support/nativePg.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { commandActions, dispatchCommand, EngineError, engineCommands, parseCommandRequest, toEngineError } from "../src/engine/platform/commands.ts";
import { DEVELOPMENT_REF, SUPABASE_CLI, verifyArchive, verifyProject, versionMatches } from "../scripts/engine/supabase-cli.mjs";
import { prepareBlueprint } from "../src/engine/owner/drafts.ts";
import { publishAndInstall } from "../src/engine/owner/ownerJourney.ts";
import { nativeSkip } from "./support/nativePg.mjs";
import { startEngineDb } from "./support/engineDb.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const SHA = "a".repeat(64);
const bad = (body, detail) => {
  try { parseCommandRequest(body); } catch (e) {
    assert.ok(e instanceof EngineError && e.status === 400, `${JSON.stringify(body)} -> ${e.status} ${e.code}`);
    if (detail) assert.equal(e.detail, detail);
    return e.code;
  }
  assert.fail(`accepted ${JSON.stringify(body)}`);
};

// ---------------------------------------------------------------- ENG-IR-003

test("ENG-IR-003: only allowlisted own actions dispatch; inherited names, malformed bodies and inputs are HTTP 400", () => {
  for (const action of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf", "unknown", "", "createApplication", "SAVE_DRAFT"]) {
    assert.equal(bad({ action, input: {} }), "unknown_action", action);
  }
  const proto = JSON.parse('{"action":"create_application","input":{"applicationKey":"a","name":"A"},"__proto__":{"x":1}}');
  assert.equal(bad(proto, "unexpected_field"), "invalid_request");
  for (const body of [null, [], "x", 1, true, [{ action: "save_draft", input: {} }], Object.create({ action: "save_draft" })]) {
    assert.equal(bad(body), "invalid_request", JSON.stringify(body));
  }
  for (const input of [undefined, null, [], "x", 5, [1, 2]]) {
    assert.equal(bad({ action: "create_application", ...(input === undefined ? {} : { input }) }), "invalid_input");
  }
  assert.equal(bad({ action: "create_application", input: { applicationKey: "goudhan" } }, "missing:name"), "invalid_input");
  assert.equal(bad({ action: "create_application", input: { applicationKey: "Goudhan", name: "G" } }, "invalid:applicationKey"), "invalid_input");
  assert.equal(bad({ action: "create_application", input: { applicationKey: "goudhan", name: "G", admin: true } }, "unexpected:admin"), "invalid_input");
  // Invalid revisions.
  for (const expectedRevision of [0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 2, NaN, {}]) {
    assert.equal(bad({ action: "save_draft", input: { applicationKey: "goudhan", expectedRevision, dna: {} } }, "invalid:expectedRevision"), "invalid_input");
  }
  assert.equal(bad({ action: "save_draft", input: { applicationKey: "goudhan", expectedRevision: null, dna: [] } }, "invalid:dna"), "invalid_input");
  for (const expectedDraftRevision of [0, "2", null]) {
    assert.equal(bad({ action: "publish_version", input: { applicationKey: "goudhan", expectedDraftRevision, previewSha256: SHA } }), "invalid_input");
  }
  assert.equal(bad({ action: "publish_version", input: { applicationKey: "goudhan", expectedDraftRevision: 1, previewSha256: "abc" } }), "invalid_input");
  // Approval payloads must be plain objects here; their fields are allowlisted by sanitizeApproval and the database.
  for (const approval of [[], "x", null, 1]) {
    assert.equal(bad({ action: "publish_version", input: { applicationKey: "goudhan", expectedDraftRevision: 1, previewSha256: SHA, approval } }, "invalid:approval"), "invalid_input");
  }
  // Invalid registry kinds and contracts.
  for (const kind of ["capabilities", "Component", "toString", "", null, 1]) {
    assert.equal(bad({ action: "register_release", input: { kind, contract: { key: "x@1.0.0" } } }, "invalid:kind"), "invalid_input");
  }
  assert.equal(bad({ action: "register_release", input: { kind: "component", contract: [] } }, "invalid:contract"), "invalid_input");
  assert.equal(bad({ action: "certify_release", input: { contractKey: "Bad Key", evidenceSha256: SHA } }, "invalid:contractKey"), "invalid_input");
  // Legitimate requests.
  assert.deepEqual(parseCommandRequest({ action: "save_draft", input: { applicationKey: "goudhan", expectedRevision: null, dna: { a: 1 } } }).command, "saveDraft");
  assert.deepEqual(parseCommandRequest({ action: "publish_version", input: { applicationKey: "goudhan", expectedDraftRevision: 3, previewSha256: SHA,
    approval: { note: "ok" } } }).command, "publishVersion");
  assert.deepEqual([...commandActions.keys()], ["create_application", "save_draft", "publish_version", "register_release", "certify_release",
    "submit_certification_evidence"]);
  assert.deepEqual([...commandActions.values()].sort(), Object.keys(engineCommands).sort());
});

test("ENG-IR-003: invalid requests never reach the database; valid ones do; the Edge Function dispatches only through validation", async () => {
  const calls = [];
  const rpc = async (name, args) => { calls.push([name, args]); return { applicationId: "x" }; };
  const ctx = { actor: "00000000-0000-4000-8000-000000000001", serviceRpc: rpc, userRpc: rpc };
  for (const body of [{ action: "__proto__", input: {} }, { action: "create_application", input: [] }, { action: "register_release", input: { kind: "x", contract: {} } }]) {
    await assert.rejects(dispatchCommand(ctx, body), (e) => toEngineError(e).status === 400);
  }
  await assert.rejects(engineCommands.registerRelease(ctx, { kind: "widget", contract: {} }), (e) => e.code === "invalid_release_kind", "the command re-checks the kind");
  assert.equal(calls.length, 0, "no database call for any invalid request");
  await dispatchCommand(ctx, { action: "create_application", input: { applicationKey: "goudhan", name: "Goudhan" } });
  assert.deepEqual(calls, [["voiceup_engine_create_application", { p_actor: ctx.actor, p_application_key: "goudhan", p_name: "Goudhan" }]]);
  const edge = read("supabase/functions/voiceup-engine/index.ts");
  assert.match(edge, /dispatchCommand\(ctx, body\)/);
  assert.doesNotMatch(edge, /commands\[/, "no plain-object lookup");
  assert.ok(edge.indexOf("auth.getUser()") < edge.indexOf("dispatchCommand(ctx, body)"), "authentication still first");
});

// ---------------------------------------------------------------- ENG-IR-004

test("ENG-IR-004: pinned CLI archive integrity and version checks", () => {
  assert.equal(SUPABASE_CLI.version, "2.109.1");
  assert.equal(SUPABASE_CLI.sha256, "36d87b7fe6b4bcfe89ac47a4354e526cff22480224de426d7b370f6934556976");
  assert.match(SUPABASE_CLI.url, /^https:\/\/github\.com\/supabase\/cli\/releases\/download\/v2\.109\.1\/supabase_2\.109\.1_linux_amd64\.tar\.gz$/);
  const dir = mkdtempSync(join(tmpdir(), "cli-"));
  const file = join(dir, SUPABASE_CLI.asset);
  assert.deepEqual(verifyArchive(file), { ok: false, reason: "missing" }, "missing CLI");
  writeFileSync(file, "tampered");
  assert.deepEqual(verifyArchive(file), { ok: false, reason: "digest_mismatch" });
  assert.deepEqual(verifyArchive(file, createHash("sha256").update("tampered").digest("hex")), { ok: true });
  const cli = (args, input) => spawnSync(process.execPath, ["scripts/engine/supabase-cli.mjs", ...args], { input, encoding: "utf8", cwd: new URL("..", import.meta.url) });
  assert.equal(cli(["verify", join(dir, "absent.tar.gz")]).status, 2);
  assert.equal(cli(["verify", file]).status, 3, "tampered archive refused");
  assert.equal(cli(["check-version"], "2.109.1\n").status, 0);
  assert.equal(cli(["check-version"], "A new version of Supabase CLI is available: v2.120.0\n2.109.1\n").status, 0);
  for (const v of ["2.110.0\n", "", "2.109.10\n", "v2.109\n"]) assert.equal(cli(["check-version"], v).status, 3, JSON.stringify(v));
  assert.ok(versionMatches("v2.109.1"));
  assert.deepEqual(JSON.parse(cli(["info"]).stdout), SUPABASE_CLI);
});

test("ENG-IR-004: deployment script uses the pinned CLI, checks it before any database change and resumes safely", () => {
  const ps = read("scripts/engine/deploy-engine-dev.ps1");
  assert.doesNotMatch(ps, /supabase\/cli:latest/);
  assert.match(ps, /node scripts\/engine\/supabase-cli\.mjs verify \$archive/);
  assert.match(ps, /\$runner = if \(\$env:SUPABASE_CLI_RUNNER_IMAGE\) \{ \$env:SUPABASE_CLI_RUNNER_IMAGE \} else \{ 'postgres:17' \}/, "Debian-based runner, not Alpine");
  assert.match(ps, /-v "\$\{Root\}:\/workspace:ro" -v "\$\(\$script:SupabaseCliDir\):\/cli:ro"/, "repository and CLI mounted read-only");
  assert.match(ps, /-e SUPABASE_ACCESS_TOKEN `/, "token forwarded by name only");
  assert.doesNotMatch(ps, /SUPABASE_ACCESS_TOKEN=/);
  assert.match(ps, /check-version/);
  assert.match(ps, /node scripts\/engine\/supabase-cli\.mjs verify-project \$ProjectRef\r?\n/);
  assert.match(ps, /\$ProjectRef = 'ravweavcfrpiykfgtmbf'/);
  assert.doesNotMatch(ps, /projects list|check-project/, "no account-wide project listing");
  for (const [, args] of ps.matchAll(/^.*Invoke-Supabase(?:Raw)? ([a-z-][^\n]*)$/gm)) {
    assert.ok(/^--version/.test(args) || /--project-ref \$ProjectRef/.test(args), `CLI call names the project: ${args}`);
  }
  assert.match(ps, /if \(\$identity -eq 4\) \{ throw [^\n]*token is kept/, "a network failure keeps the token");
  assert.match(ps, /if \(\$identity -ne 0\) \{\r?\n\s+Remove-Item Env:SUPABASE_ACCESS_TOKEN/, "a refused token is cleared");
  assert.match(ps, /VOICEUP_SUPABASE_CMD/);
  assert.match(ps, /SUPABASE_CLI_IMAGE/);
  const deploy = ps.slice(ps.indexOf("  'Deploy' {"));
  assert.ok(deploy.indexOf("Initialize-SupabaseCli") >= 0 && deploy.indexOf("Initialize-SupabaseCli") < deploy.indexOf("Invoke-Apply"), "CLI before any migration");
  assert.match(deploy, /functions deploy voiceup-engine --project-ref \$ProjectRef --use-api/);
  assert.match(deploy, /will not be re-applied; run the same command again to resume/);
  const init = ps.slice(ps.indexOf("function Initialize-SupabaseCli"), ps.indexOf("function Invoke-Supabase {"));
  assert.doesNotMatch(init, /Invoke-Psql|Invoke-Apply/, "CLI checks never touch the database");
  assert.ok(init.indexOf("verify $archive") < init.indexOf("tar -xzf"), "only a verified archive is extracted");
});

const TOKEN = "sbp_scoped_test_token_0123456789";
const PROD = "seseeabxmnsrhghthemd";
const reply = (status, body) => ({ status, text: async () => typeof body === "string" ? body : JSON.stringify(body) });

test("project-scoped token: one read-only request for exactly the Development project; the project list is never used", async () => {
  const calls = [];
  // A project-scoped token as seen on Windows: the list answers 403, the project itself answers 200.
  const scoped = async (url, init) => {
    calls.push([url, init]);
    return url.endsWith(`/v1/projects/${DEVELOPMENT_REF}`) ? reply(200, { id: DEVELOPMENT_REF, name: "VoiceUp Development", status: "ACTIVE_HEALTHY" }) : reply(403, {});
  };
  assert.deepEqual(await verifyProject(DEVELOPMENT_REF, TOKEN, { fetchImpl: scoped }), { ok: true });
  assert.equal(calls.length, 1);
  const [url, init] = calls[0];
  assert.equal(url, "https://api.supabase.com/v1/projects/ravweavcfrpiykfgtmbf");
  assert.deepEqual([init.method, init.redirect, init.body, init.headers.Authorization], ["GET", "error", undefined, `Bearer ${TOKEN}`]);
  assert.ok(!url.includes(TOKEN));
  // Any other project, Production included, and malformed tokens are refused before a request is made.
  for (const ref of [PROD, "", undefined, `${DEVELOPMENT_REF}/../${PROD}`]) assert.equal((await verifyProject(ref, TOKEN, { fetchImpl: scoped })).reason, "project_not_allowed");
  for (const token of [undefined, "", `${TOKEN}\n`, `a ${TOKEN}`]) assert.equal((await verifyProject(DEVELOPMENT_REF, token, { fetchImpl: scoped })).reason, "token_invalid");
  assert.equal(calls.length, 1);
});

test("project check: 401, 403, wrong identity, service and network failures are told apart without exposing the token", async () => {
  const dev = { id: DEVELOPMENT_REF };
  const cases = [
    [reply(401, { message: TOKEN }), "unauthorized", false], [reply(403, { message: TOKEN }), "forbidden", false], [reply(404, {}), "not_found", false],
    [reply(200, { id: PROD }), "wrong_project", false], [reply(200, { ...dev, ref: PROD }), "wrong_project", false], [reply(200, { ref: DEVELOPMENT_REF }), "wrong_project", false],
    [reply(200, [dev]), "wrong_project", false], [reply(200, "null"), "wrong_project", false], [reply(200, `<html>${TOKEN}</html>`), "unexpected_response", true],
    [reply(429, {}), "unavailable", true], [reply(503, TOKEN), "unavailable", true],
    [new TypeError(`fetch failed ${TOKEN}`), "network", true], [new DOMException("timed out", "TimeoutError"), "network", true]
  ];
  for (const [outcome, reason, retry] of cases) {
    const result = await verifyProject(DEVELOPMENT_REF, TOKEN, { fetchImpl: async () => { if (outcome instanceof Error) throw outcome; return outcome; } });
    assert.deepEqual([result.ok, result.reason, result.retry], [false, reason, retry]);
    assert.ok(!JSON.stringify(result).includes(TOKEN), `${reason} does not expose the token`);
  }
  const hanging = (_url, { signal }) => new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason)));
  const keepAlive = setTimeout(() => {}, 5000);
  assert.equal((await verifyProject(DEVELOPMENT_REF, TOKEN, { fetchImpl: hanging, timeoutMs: 20 })).reason, "network");
  clearTimeout(keepAlive);
});

test("project check command: exit codes for the deployment script, token only from the environment and never printed", () => {
  const run = (stub, { ref = DEVELOPMENT_REF, token = TOKEN } = {}) => {
    const preload = `data:text/javascript,${encodeURIComponent(`globalThis.fetch = async (url) => { ${stub} };`)}`;
    const out = spawnSync(process.execPath, ["--import", preload, "scripts/engine/supabase-cli.mjs", "verify-project", ref],
      { encoding: "utf8", cwd: new URL("..", import.meta.url), env: { ...process.env, SUPABASE_ACCESS_TOKEN: token } });
    assert.ok(!`${out.stdout}${out.stderr}`.includes(TOKEN), "token never printed");
    return out;
  };
  const http = (status, body) => `return new Response(${JSON.stringify(JSON.stringify(body))}, { status: ${status} });`;
  assert.equal(run(http(200, { id: DEVELOPMENT_REF })).status, 0);
  assert.match(run(http(401, {})).stderr, /HTTP 401/);
  assert.equal(run(http(401, {})).status, 3);
  assert.equal(run(http(403, {})).status, 3);
  assert.equal(run(http(200, { id: PROD })).status, 3);
  assert.equal(run(http(200, { id: DEVELOPMENT_REF }), { ref: PROD }).status, 3, "Production refused");
  assert.equal(run(http(200, { id: DEVELOPMENT_REF }), { token: "" }).status, 3);
  assert.equal(run(`throw new TypeError("fetch failed ${TOKEN}");`).status, 4, "network failure");
  assert.equal(run(http(503, {})).status, 4);
});

// ---------------------------------------------------------------- ENG-IR-005

const ARRAY_PARAMS = new Set(["p_scope_path", "p_offerings"]);
const rpcVia = (client) => async (name, args) => {
  const keys = Object.keys(args);
  const values = keys.map((k) => (args[k] !== null && typeof args[k] === "object" && !ARRAY_PARAMS.has(k)) ? JSON.stringify(args[k]) : args[k]);
  return (await client.query(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) AS r`, values)).rows[0].r;
};

test("ENG-IR-005: breaking activation needs the database's acknowledgement for exactly the current and target releases", { skip: nativeSkip, timeout: 150000 }, async () => {
  const db = await startEngineDb();
  try {
    const owner = await db.user("owner@ir5.test", { platformAdmin: true });
    const outsider = await db.user("outsider@ir5.test");
    await db.workspace("ws-5", [owner]);
    const svc = await db.as("service_role");
    const a = await db.as("authenticated", owner.id);
    const b = await db.as("authenticated", owner.id);
    const x = await db.as("authenticated", outsider.id);
    const ctx = { actor: owner.id, serviceRpc: rpcVia(svc), userRpc: rpcVia(a) };
    const call = async (fn) => { try { return await fn(); } catch (e) { throw toEngineError(e); } };
    const platform = {
      createApplication: (k, n) => engineCommands.createApplication(ctx, { applicationKey: k, name: n }),
      getDraft: (k) => call(() => rpcVia(a)("voiceup_engine_get_draft", { p_application_key: k })),
      saveDraft: (k, r, dna) => engineCommands.saveDraft(ctx, { applicationKey: k, expectedRevision: r, dna }),
      publishVersion: (k, r, sha) => engineCommands.publishVersion(ctx, { applicationKey: k, expectedDraftRevision: r, previewSha256: sha }),
      provisionInstallation: (i) => call(() => rpcVia(a)("voiceup_engine_provision_installation", { p_application_key: i.applicationKey, p_version: i.version,
        p_workspace_id: i.workspaceId, p_slug: i.slug, p_release_class: i.releaseClass, p_idempotency_key: i.idempotencyKey })),
      setActiveVersion: (id, v, e, r, ack) => call(() => rpcVia(a)("voiceup_engine_set_active_version",
        { p_installation_id: id, p_version: v, p_expected_version: e, p_reason: r, ...(ack ? { p_acknowledgement: ack } : {}) })),
      upgradeImpact: (id, v) => call(() => rpcVia(a)("voiceup_engine_upgrade_impact", { p_installation_id: id, p_version: v })),
      listVersions: (k) => call(() => rpcVia(a)("voiceup_engine_list_versions", { p_application_key: k })),
      myInstallations: () => call(() => rpcVia(a)("voiceup_engine_my_installations", {}))
    };
    const draft = { id: "5a5a5a5a-1b1b-4c4c-8d8d-9e9e9e9e9e9e", idea: "Ghee", name: "Ghee shop", model: "product", catalogue: true, bookings: false, offerings: ["Ghee"] };
    const v1dna = prepareBlueprint(draft, "en");
    const first = await publishAndInstall(platform, { name: draft.name, blueprint: v1dna, workspaceId: "ws-5", slug: "ghee-shop" });
    assert.equal(first.ok, true, JSON.stringify(first));
    const inst = first.installationId;
    // v2 removes the catalogue: breaking. Published, but the journey stops before activation.
    const v2dna = { ...v1dna, capabilities: v1dna.capabilities.filter((c) => !c.key.startsWith("catalog.")),
      pages: v1dna.pages.map((p) => ({ ...p, components: p.components.filter((c) => !c.key.startsWith("catalog.")) })) };
    const stopped = await publishAndInstall(platform, { name: draft.name, blueprint: v2dna, workspaceId: "ws-5", slug: "ghee-shop" });
    assert.deepEqual([stopped.ok, stopped.code, stopped.version, stopped.impact.breaking], [false, "upgrade_requires_confirmation", 2, true]);
    assert.deepEqual(stopped.impact.removed.sort(), ["catalog.cards@1.2.0", "catalog.preview@1.1.0"]);

    // Direct RPC bypass of the browser: refused by the database.
    await assert.rejects(rpcVia(a)("voiceup_engine_set_active_version", { p_installation_id: inst, p_version: 2, p_expected_version: 1, p_reason: "direct" }),
      (e) => e.code === "EN409" && e.message === "breaking_change_unacknowledged");
    await assert.rejects(platform.setActiveVersion(inst, 2, 1, "forged", "v1:x>v2:y"), (e) => e.code === "acknowledgement_mismatch");
    const impact12 = await platform.upgradeImpact(inst, 2);
    assert.match(impact12.acknowledgement, /^v1:[0-9a-f]{64}>v2:[0-9a-f]{64}$/);
    await assert.rejects(rpcVia(x)("voiceup_engine_upgrade_impact", { p_installation_id: inst, p_version: 2 }), (e) => e.code === "EN404", "outsider");

    // Stale acknowledgement: the active release changes (non-breaking v1 -> v3) before the ack is used.
    const v3 = await publishAndInstall(platform, { name: draft.name, blueprint: prepareBlueprint({ ...draft, offerings: ["Ghee", "Soap"] }, "en"), workspaceId: "ws-5", slug: "ghee-shop" });
    assert.deepEqual([v3.ok, v3.version, v3.upgraded, v3.impact.breaking, v3.impact.acknowledgement], [true, 3, true, false, null], "normal upgrade needs no acknowledgement");
    await assert.rejects(platform.setActiveVersion(inst, 2, 3, "stale", impact12.acknowledgement), (e) => e.code === "acknowledgement_mismatch");

    // Confirmed breaking upgrade through the journey, with the server-issued acknowledgement.
    const confirmed = await publishAndInstall(platform, { name: draft.name, blueprint: v2dna, workspaceId: "ws-5", slug: "ghee-shop", acceptBreaking: true });
    assert.deepEqual([confirmed.ok, confirmed.version], [true, 2], JSON.stringify(confirmed));
    const audit = (await db.admin.query(`SELECT detail FROM engine.audit_event WHERE action = 'installation.version_changed' ORDER BY event_id DESC LIMIT 1`)).rows[0].detail;
    assert.equal(audit.breaking, true);
    assert.match(audit.acknowledgement, /^v3:[0-9a-f]{64}>v2:[0-9a-f]{64}$/);

    // Rollback v2 -> v3 adds the catalogue back: not breaking, audited, no acknowledgement needed.
    const rolled = await platform.setActiveVersion(inst, 3, 2, "rollback: restore catalogue");
    assert.deepEqual([rolled.changed, rolled.breaking], [true, false]);

    // Concurrent activation: two administrators move from v3 at once; exactly one wins.
    await a.query("BEGIN");
    await rpcVia(a)("voiceup_engine_set_active_version", { p_installation_id: inst, p_version: 1, p_expected_version: 3, p_reason: "admin A" });
    const raced = rpcVia(b)("voiceup_engine_set_active_version", { p_installation_id: inst, p_version: 1, p_expected_version: 3, p_reason: "admin B" })
      .then(() => "won", (e) => `${e.code} ${e.message}`);
    await new Promise((r) => setTimeout(r, 300));
    await a.query("COMMIT");
    assert.equal(await raced, "EN409 active_version_conflict");

    // Customer data untouched; runtime serves the active release.
    const counts = (await db.admin.query("SELECT (SELECT count(*) FROM engine.membership)::int m, (SELECT count(*) FROM engine.application_version)::int v")).rows[0];
    assert.deepEqual(counts, { m: 1, v: 3 });
    const anon = await db.as("anon");
    assert.equal((await rpcVia(anon)("voiceup_engine_runtime", { p_slug: "ghee-shop" })).version, 1);
  } finally { await db.stop(); }
});
