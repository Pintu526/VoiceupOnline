// Independent review corrections, part B (22 Dec 2026): ENG-IR-007 certification evidence contract, ENG-IR-008
// provisioning idempotency. Native PostgreSQL (NATIVE_PG_DIR, see tests/support/nativePg.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { engineCommands, toEngineError } from "../src/engine/platform/commands.ts";
import { nativeSkip } from "./support/nativePg.mjs";
import { ENGINE_FORWARD_MIGRATIONS, startEngineDb } from "./support/engineDb.mjs";

const ARRAY_PARAMS = new Set(["p_scope_path", "p_offerings"]);
const rpcVia = (client) => async (name, args) => {
  const keys = Object.keys(args);
  const values = keys.map((k) => (args[k] !== null && typeof args[k] === "object" && !ARRAY_PARAMS.has(k)) ? JSON.stringify(args[k]) : args[k]);
  return (await client.query(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) AS r`, values)).rows[0].r;
};
const fails = (status, code, detail) => (e) => {
  const x = toEngineError(e);
  assert.equal(`${x.status} ${x.code}`, `${status} ${code}`, `${e.code} ${e.message} ${e.detail ?? ""}`);
  if (detail !== undefined) assert.equal(x.detail ?? "", detail);
  return true;
};
const GENERIC = ["contract.validation", "authorization.negative", "tenant.isolation"];

// ---------------------------------------------------------------- ENG-IR-007

test("ENG-IR-007: certification requires fresh, passing evidence for the exact release, reviewed by another human administrator", { skip: nativeSkip, timeout: 150000 }, async () => {
  const db = await startEngineDb();
  try {
    const admin1 = await db.user("admin1@ir7.test", { platformAdmin: true });
    const admin2 = await db.user("admin2@ir7.test", { platformAdmin: true });
    const ci = await db.user("ci@ir7.test", { platformAdmin: true });
    const owner = await db.user("owner@ir7.test");
    await db.admin.query("INSERT INTO engine.automation_actor (user_id, label, registered_by) VALUES ($1, 'CI pipeline', $2)", [ci.id, admin1.id]);
    const svc = await db.as("service_role");
    const ctx = (u) => ({ actor: u.id, serviceRpc: rpcVia(svc), userRpc: rpcVia(svc) });
    const contractSha = async (key) => (await db.admin.query("SELECT engine.sha256(contract) s FROM engine.capability_release WHERE contract_key = $1", [key])).rows[0].s;
    const submit = async (u, contractKey, { results = GENERIC.map((caseId) => ({ caseId, status: "passed" })), sha, runId = "run-1" } = {}) =>
      (await engineCommands.submitCertificationEvidence(ctx(u), { contractKey, report: { contractKey, contractSha256: sha ?? await contractSha(contractKey),
        suite: "engine-acceptance", runId, results } })).reportSha256;
    const certify = (u, contractKey, evidenceSha256) => engineCommands.certifyRelease(ctx(u), { contractKey, evidenceSha256 });
    const P = "catalog.preview@1.0.0";
    const C = "catalog.cards@1.0.0";

    // Missing evidence.
    await assert.rejects(certify(admin1, P, "b".repeat(64)), fails(422, "evidence_not_found"));
    // Unauthorized submitter and reviewer.
    await assert.rejects(submit(owner, P), fails(403, "evidence_submitter_required"));
    const good = await submit(ci, P, { runId: "run-good" });
    await assert.rejects(certify(owner, P, good), fails(403, "platform_admin_required"));
    // Evidence for another release cannot be cited.
    await assert.rejects(certify(admin1, C, good), fails(422, "evidence_not_found"));
    // Automated self-certification: the CI account (even with platform-admin rights) can never certify.
    await assert.rejects(certify(ci, P, good), fails(403, "automated_reviewer"));
    // Self-certification by a human administrator of their own evidence.
    const own = await submit(admin1, P, { runId: "run-own" });
    await assert.rejects(certify(admin1, P, own), fails(403, "self_certification"));
    // Stale: newer evidence supersedes older evidence.
    await assert.rejects(certify(admin2, P, good), fails(422, "evidence_stale"));
    // Failed acceptance evidence, and evidence missing a mandatory case.
    const failed = await submit(ci, P, { runId: "run-failed", results: GENERIC.map((caseId, i) => ({ caseId, status: i === 1 ? "failed" : "passed" })) });
    await assert.rejects(certify(admin2, P, failed), fails(422, "acceptance_not_passed", "authorization.negative"));
    const partial = await submit(ci, P, { runId: "run-partial", results: GENERIC.slice(0, 2).map((caseId) => ({ caseId, status: "passed" })) });
    await assert.rejects(certify(admin2, P, partial), fails(422, "acceptance_not_passed", "tenant.isolation"));
    // Incorrect contract hash.
    const wrongHash = await submit(ci, P, { runId: "run-wrong-hash", sha: "c".repeat(64) });
    await assert.rejects(certify(admin2, P, wrongHash), fails(422, "evidence_contract_mismatch"));
    // Malformed reports are refused at submission.
    await assert.rejects(engineCommands.submitCertificationEvidence(ctx(ci), { contractKey: P, report: { contractKey: C } }), fails(400, "invalid_evidence_report"));
    await assert.rejects(submit(ci, P, { results: [{ caseId: "x", status: "maybe" }] }), fails(400, "invalid_evidence_report"));
    // Time-based staleness (evidence older than 30 days): backdated by the test as database owner.
    const old = await submit(ci, P, { runId: "run-old" });
    await db.admin.query("ALTER TABLE engine.certification_evidence DISABLE TRIGGER certification_evidence_append_only");
    await db.admin.query("UPDATE engine.certification_evidence SET submitted_at = now() - interval '31 days' WHERE report_sha256 = $1", [old]);
    await db.admin.query("ALTER TABLE engine.certification_evidence ENABLE TRIGGER certification_evidence_append_only");
    await assert.rejects(certify(admin2, P, old), fails(422, "evidence_stale"));
    // Evidence is immutable.
    await assert.rejects(db.admin.query("UPDATE engine.certification_evidence SET all_passed = true"), (e) => e.code === "EN409");
    // A release-specific mandatory case added after submission is enforced at certification time.
    const valid = await submit(ci, P, { runId: "run-valid" });
    await db.admin.query("INSERT INTO engine.release_acceptance_requirement VALUES ($1, 'GD-02/AC1')", [P]);
    await assert.rejects(certify(admin2, P, valid), fails(422, "acceptance_not_passed", "GD-02/AC1"));
    // Valid evidence: certified, with an audit record naming evidence, submitter and contract hash.
    const complete = await submit(ci, P, { runId: "run-complete", results: [...GENERIC, "GD-02/AC1"].map((caseId) => ({ caseId, status: "passed" })) });
    const done = await certify(admin2, P, complete);
    assert.equal(done.certification, "certified");
    const audit = (await db.admin.query("SELECT detail FROM engine.audit_event WHERE action = 'registry.release_certified' ORDER BY event_id DESC LIMIT 1")).rows[0].detail;
    assert.deepEqual([audit.evidenceSha256, audit.submittedBy, audit.contractSha256], [complete, ci.id, await contractSha(P)]);
    // Dependency certification failure: valid evidence for catalog.cards, whose dependency is revoked here.
    const cards = await submit(ci, C, { runId: "run-cards" });
    await db.admin.query("ALTER TABLE engine.capability_release DISABLE TRIGGER capability_release_guard");
    await db.admin.query("UPDATE engine.capability_release SET certification = 'uncertified' WHERE contract_key = $1", [P]);
    await db.admin.query("ALTER TABLE engine.capability_release ENABLE TRIGGER capability_release_guard");
    await assert.rejects(certify(admin2, C, cards), fails(422, "dependencies_not_certified"));
    // Direct table access stays denied.
    const anon = await db.as("anon");
    await assert.rejects(anon.query("SELECT * FROM engine.certification_evidence"), (e) => e.code === "42501");
  } finally { await db.stop(); }
});

// ---------------------------------------------------------------- ENG-IR-008

const directory = (title) => ({
  schemaVersion: "engine.config/v1", key: "team-handbook", applicationType: "directory", defaultLocale: "en",
  locales: { en: { "catalog.title": title } }, capabilities: [{ key: "catalog.preview@1.0.0", configuration: {} }], services: [],
  pages: [{ slug: "home", titleKey: "catalog.title", components: [{ key: "catalog.cards@1.0.0", labelKey: "catalog.title", props: { columns: 2, sampleTitles: [title] } }] }]
});

async function setup(applyForward = true) {
  const db = await startEngineDb({ applyForward });
  const owner = await db.user("owner@ir8.test");
  const tenantB = await db.user("tenant-b@ir8.test");
  await db.workspace("ws-a", [owner]);
  await db.workspace("ws-b", [tenantB]);
  await db.applicationAdmin(owner, "team-handbook");
  await db.applicationAdmin(tenantB, "team-handbook");
  const svc = await db.as("service_role");
  const a = await db.as("authenticated", owner.id);
  const ctx = { actor: owner.id, serviceRpc: rpcVia(svc), userRpc: rpcVia(a) };
  await engineCommands.createApplication(ctx, { applicationKey: "team-handbook", name: "Handbook" });
  let rev = null;
  for (const title of ["One", "Two"]) {
    const d = await engineCommands.saveDraft(ctx, { applicationKey: "team-handbook", expectedRevision: rev, dna: directory(title) });
    rev = d.revision;
    await engineCommands.publishVersion(ctx, { applicationKey: "team-handbook", expectedDraftRevision: rev, previewSha256: d.sha256 });
  }
  const provision = (client, { version = 1, workspace = "ws-a", slug = "handbook", key = "key-handbook-0001", cls = "preview" } = {}) =>
    rpcVia(client)("voiceup_engine_provision_installation", { p_application_key: "team-handbook", p_version: version, p_workspace_id: workspace,
      p_slug: slug, p_release_class: cls, p_idempotency_key: key });
  return { db, owner, tenantB, a, provision };
}

test("ENG-IR-008: idempotency keys are bound to the original request, replay its result and refuse any difference", { skip: nativeSkip, timeout: 150000 }, async () => {
  const { db, owner, tenantB, a, provision } = await setup();
  try {
    const b = await db.as("authenticated", owner.id);
    const tb = await db.as("authenticated", tenantB.id);
    const first = await provision(a);
    assert.deepEqual([first.status, first.activeVersion, first.replayed], ["active", 1, false]);
    // Identical retry: original result.
    const retry = await provision(b);
    assert.deepEqual([retry.installationId, retry.activeVersion, retry.runId, retry.replayed], [first.installationId, 1, first.runId, true]);
    // Same key, different requested version (the reviewed defect): refused.
    await assert.rejects(provision(a, { version: 2 }), fails(409, "idempotency_key_reused"));
    await assert.rejects(provision(a, { slug: "handbook-2" }), fails(409, "idempotency_key_reused"));
    await assert.rejects(provision(a, { cls: "production" }), fails(409, "idempotency_key_reused"));
    // Retries after an upgrade keep the original contract and report the current state separately.
    await rpcVia(a)("voiceup_engine_set_active_version", { p_installation_id: first.installationId, p_version: 2, p_expected_version: 1, p_reason: "upgrade" });
    const after = await provision(b);
    assert.deepEqual([after.installationId, after.activeVersion, after.currentVersion, after.replayed], [first.installationId, 1, 2, true]);
    await assert.rejects(provision(a, { version: 2 }), fails(409, "idempotency_key_reused"), "the upgrade does not rebind the key");
    // Simultaneous identical requests: one installation, the other replays.
    await a.query("BEGIN");
    const s1 = await provision(a, { key: "key-simultaneous-01", slug: "handbook-sim" });
    const s2 = provision(b, { key: "key-simultaneous-01", slug: "handbook-sim" });
    await new Promise((r) => setTimeout(r, 300));
    await a.query("COMMIT");
    const s2r = await s2;
    assert.deepEqual([s2r.installationId, s2r.replayed], [s1.installationId, true]);
    // Simultaneous conflicting requests: exactly one succeeds, the other gets EN409.
    await a.query("BEGIN");
    await provision(a, { key: "key-conflicting-01", slug: "handbook-con" });
    const c2 = provision(b, { key: "key-conflicting-01", slug: "handbook-con", version: 2 }).then(() => "succeeded", (e) => `${e.code} ${e.message}`);
    await new Promise((r) => setTimeout(r, 300));
    await a.query("COMMIT");
    assert.equal(await c2, "EN409 idempotency_key_reused");
    const count = (await db.admin.query("SELECT count(*)::int n FROM engine.installation WHERE creation_idempotency_key IN ('key-simultaneous-01', 'key-conflicting-01')")).rows[0].n;
    assert.equal(count, 2, "one installation per key");
    // Cross-tenant: the same key in another workspace is independent; another tenant cannot use this workspace's key.
    const other = await provision(tb, { workspace: "ws-b", slug: "handbook-b" });
    assert.notEqual(other.installationId, first.installationId);
    assert.equal(other.replayed, false);
    await assert.rejects(provision(tb), fails(403, "provisioning_forbidden"), "no replay or information for a foreign workspace");
    // Request records are immutable.
    await assert.rejects(db.admin.query("UPDATE engine.provisioning_request SET result = '{}'"), (e) => e.code === "EN409");
  } finally { await db.stop(); }
});

test("ENG-IR-008: historical installations are backfilled from their first provisioning run; incomplete ones stay safe", { skip: nativeSkip, timeout: 150000 }, async () => {
  const before = ENGINE_FORWARD_MIGRATIONS.filter((m) => m < "20261222030000");
  const { db, owner, a, provision } = await setup(before);
  try {
    const old = await provision(a);
    await rpcVia(a)("voiceup_engine_set_active_version", { p_installation_id: old.installationId, p_version: 2, p_expected_version: 1, p_reason: "upgrade" });
    // A historical installation without any provisioning run (incomplete original request information).
    await db.admin.query(`INSERT INTO engine.installation (application_id, workspace_id, slug, release_class, creation_idempotency_key, created_by)
      SELECT application_id, 'ws-a', 'handbook-legacy', 'preview', 'key-legacy-0001', $1 FROM engine.application WHERE application_key = 'team-handbook'`, [owner.id]);
    await db.admin.query(db.migration("20261222030000_engine_part_b_corrections"));
    const rows = (await db.admin.query("SELECT idempotency_key k, request->>'version' v, legacy FROM engine.provisioning_request ORDER BY 1")).rows;
    assert.deepEqual(rows, [{ k: "key-handbook-0001", v: "1", legacy: false }, { k: "key-legacy-0001", v: null, legacy: true }]);
    // Backfilled key: the original version (1), not the upgraded one, is the contract.
    const replay = await provision(a);
    assert.deepEqual([replay.installationId, replay.activeVersion, replay.currentVersion, replay.replayed], [old.installationId, 1, 2, true]);
    await assert.rejects(provision(a, { version: 2 }), fails(409, "idempotency_key_reused"));
    // Reproduces ENG-IR-011 as of this migration: a legacy key replays whatever version is asked for. Corrected by
    // 20261222130000 (tests/engineReviewCorrectionsFinal.test.mjs).
    const legacy = await provision(a, { key: "key-legacy-0001", slug: "handbook-legacy", version: 2 });
    assert.equal(legacy.replayed, true);
    await assert.rejects(provision(a, { key: "key-legacy-0001", slug: "other-slug" }), fails(409, "idempotency_key_reused"));
  } finally { await db.stop(); }
});
