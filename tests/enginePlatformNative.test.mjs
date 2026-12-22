// Engine platform FW1-FW3 acceptance on NATIVE PostgreSQL (opt-in via NATIVE_PG_DIR; see tests/support/nativePg.mjs).
// The Engine migrations are applied verbatim. Commands run through src/engine/platform/commands.ts exactly as the
// voiceup-engine Edge Function runs them, with service_role and authenticated connections standing in for its clients.
import test from "node:test";
import assert from "node:assert/strict";
import { nativeSkip } from "./support/nativePg.mjs";
import { startEngineDb } from "./support/engineDb.mjs";
import { engineCommands, toEngineError, loadRegistry } from "../src/engine/platform/commands.ts";
import { compileBlueprint } from "../src/engine/blueprint.ts";
import { resolveCapabilities, createEngineRegistry } from "../src/engine/registry.ts";
import { businessContracts } from "../src/engine/businessRegistry.ts";
import { goudhanProductFixture } from "../src/engine/fixtures.ts";

const ARRAY_PARAMS = new Set(["p_scope_path", "p_offerings"]);
const rpcVia = (client) => async (name, args) => {
  const keys = Object.keys(args);
  const values = keys.map((k) => (args[k] !== null && typeof args[k] === "object" && !ARRAY_PARAMS.has(k)) ? JSON.stringify(args[k]) : args[k]);
  const sql = `SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) AS r`;
  return (await client.query(sql, values)).rows[0].r;
};
async function rejects(promise, status, code) {
  try { await promise; } catch (error) {
    const e = toEngineError(error);
    assert.equal(e.status, status, `expected ${status} ${code ?? ""}, got ${e.status} ${e.code} (${error.code} ${error.message})`);
    if (code) assert.equal(e.code, code);
    return e;
  }
  assert.fail(`expected EN${status} ${code ?? ""}`);
}
async function denied(promise) {
  try { await promise; } catch (error) { assert.equal(error.code, "42501", `expected permission denied, got ${error.code} ${error.message}`); return; }
  assert.fail("expected permission denied");
}

const directoryDna = (title = "Team") => ({
  schemaVersion: "engine.config/v1", key: "team-handbook", applicationType: "directory", defaultLocale: "en",
  locales: { en: { "catalog.title": title, "role.member": "Member", "role.coordinator": "Coordinator" } },
  capabilities: [{ key: "catalog.preview@1.0.0", configuration: {} }], services: [],
  pages: [{ slug: "home", titleKey: "catalog.title", components: [{ key: "catalog.cards@1.0.0", labelKey: "catalog.title", props: { columns: 2, sampleTitles: ["Handbook"] } }] }],
  access: { roles: [
    { key: "member", labelKey: "role.member", permissions: ["engine.installation.read"] },
    { key: "coordinator", labelKey: "role.coordinator", permissions: ["engine.installation.read", "engine.members.read", "engine.members.manage"] }
  ] }
});
const goudhanDna = (titles = ["Bilona ghee", "Panchagavya soap"]) => ({
  ...structuredClone(goudhanProductFixture), key: "goudhan",
  locales: { en: { "catalog.title": "Panchagavya products", "role.seller": "Seller", "role.regional": "Regional administrator" } },
  pages: [{ slug: "catalog", titleKey: "catalog.title", components: [{ key: "catalog.cards@1.0.0", labelKey: "catalog.title", props: { columns: 2, sampleTitles: titles } }] }],
  access: { roles: [
    { key: "seller", labelKey: "role.seller", permissions: ["catalog.offer.read"] },
    { key: "regional-admin", labelKey: "role.regional", permissions: ["engine.installation.read", "engine.members.read", "engine.members.manage", "catalog.offer.read"] }
  ] }
});

test("Engine platform FW1-FW3 on native PostgreSQL", { skip: nativeSkip, timeout: 170000 }, async (t) => {
  let publicCatalogBefore;
  const catalogSql = `SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) t, a.attnotnull FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1, 2`;
  const db = await startEngineDb({ beforeEngine: async (admin) => {
    await admin.query("INSERT INTO public.voiceup_engine_applications (application_key, name, status, capabilities) VALUES ('legacy-one', 'Legacy one', 'draft', '{}'), ('legacy-two', 'Legacy two', 'active', '{catalog}')");
    publicCatalogBefore = (await admin.query(catalogSql)).rows;
  } });
  const timings = {};
  try {
    const platform = await db.user("platform@engine.test", { platformAdmin: true });
    const owner = await db.user("owner@engine.test");
    const tenantB = await db.user("tenant-b@engine.test");
    const seller = await db.user("seller@engine.test");
    const regional = await db.user("regional@engine.test");
    const outsider = await db.user("outsider@engine.test");
    await db.workspace("ws-a", [owner]);
    await db.workspace("ws-b", [owner, tenantB]);
    await db.applicationAdmin(owner, "goudhan");
    await db.applicationAdmin(owner, "team-handbook");
    const svc = await db.as("service_role");
    const svc2 = await db.as("service_role");
    const anon = await db.as("anon");
    const conn = {};
    for (const u of [platform, owner, tenantB, seller, regional, outsider]) conn[u.email] = await db.as("authenticated", u.id);
    const owner2 = await db.as("authenticated", owner.id);
    const ctx = (u, service = svc) => ({ actor: u.id, serviceRpc: rpcVia(service), userRpc: rpcVia(conn[u.email]) });
    const userRpc = (u) => rpcVia(conn[u.email]);

    await t.test("FW1 migration preserves existing objects and copies legacy Engine applications", async () => {
      assert.deepEqual((await db.admin.query(catalogSql)).rows, publicCatalogBefore, "no existing public table or column changed");
      const legacy = (await db.admin.query("SELECT count(*)::int n FROM public.voiceup_engine_applications")).rows[0].n;
      const copied = (await db.admin.query("SELECT count(*)::int n FROM engine.application WHERE legacy_engine_application_id IS NOT NULL")).rows[0].n;
      assert.equal(copied, legacy);
      assert.equal(legacy, 2);
    });

    await t.test("FW1 registry persisted from the kernel contracts; nothing certified by seeding", async () => {
      const { registry, snapshot } = await loadRegistry(rpcVia(svc));
      const kernel = createEngineRegistry(businessContracts);
      for (const kind of ["applicationTypes", "capabilities", "services", "components"]) {
        assert.deepEqual([...registry[kind].keys()].sort(), [...kernel[kind].keys()].sort(), kind);
      }
      assert.ok(Object.values(snapshot.certification).every((c) => c === "uncertified"));
      // Readiness is part of the immutable contract: clients cannot write it and registration cannot change it.
      await denied(conn[owner.email].query("UPDATE engine.capability_release SET declared_readiness = 'READY'"));
      const changed = { ...businessContracts.capabilities.find((c) => c.key === "catalog.product-offers@1.0.0"), readiness: "READY" };
      await rejects(engineCommands.registerRelease(ctx(platform), { kind: "capability", contract: changed }), 409, "release_immutable");
      await rejects(engineCommands.registerRelease(ctx(owner), { kind: "capability", contract: { ...changed, key: "catalog.other@1.0.0" } }), 403, "platform_admin_required");
      await rejects(engineCommands.registerRelease(ctx(platform), { kind: "capability", contract: { ...changed, key: "catalog.bad@1.0.0", dependencies: ["missing.dep@1.0.0"] } }), 422, "invalid_contract");
    });

    await t.test("FW1 server validation repeats the kernel exactly and keeps invalid drafts with their issues", async () => {
      await engineCommands.createApplication(ctx(owner), { applicationKey: "goudhan", name: "Goudhan" });
      await rejects(engineCommands.createApplication(ctx(outsider), { applicationKey: "goudhan-x", name: "X" }), 403, "application_admin_required");
      const invalid = goudhanDna();
      invalid.access.roles[0].permissions = ["booking.request.create"]; // not provided by any pinned service
      invalid.pages[0].components[0].props.columns = 9; // outside the component's schema
      const { registry } = await loadRegistry(rpcVia(svc));
      const kernel = compileBlueprint(invalid, registry);
      assert.equal(kernel.ok, false);
      const saved = await engineCommands.saveDraft(ctx(owner), { applicationKey: "goudhan", expectedRevision: null, dna: invalid });
      assert.deepEqual(saved.issues, kernel.issues);
      assert.equal(saved.issueCount, kernel.issues.length);
      const stored = await userRpc(owner)("voiceup_engine_get_draft", { p_application_key: "goudhan" });
      assert.deepEqual(stored.issues, kernel.issues);
      await rejects(engineCommands.publishVersion(ctx(owner), { applicationKey: "goudhan", expectedDraftRevision: 1, previewSha256: saved.sha256 }), 422, "draft_has_issues");
      await rejects(engineCommands.saveDraft(ctx(owner), { applicationKey: "goudhan", expectedRevision: 1, dna: { ...goudhanDna(), scope: { workspace: "ws-a" } } }), 400, "scope_is_server_derived");
    });

    let goudhanV1;
    await t.test("FW1 drafts use expected revisions: concurrent saves produce one revision and one conflict (QA-04)", async () => {
      const results = await Promise.allSettled([
        engineCommands.saveDraft(ctx(owner, svc), { applicationKey: "goudhan", expectedRevision: 1, dna: goudhanDna(["Tab A"]) }),
        engineCommands.saveDraft(ctx(owner, svc2), { applicationKey: "goudhan", expectedRevision: 1, dna: goudhanDna(["Tab B"]) })
      ]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      const conflict = results.find((r) => r.status === "rejected").reason;
      assert.equal(conflict.status, 409);
      assert.equal(conflict.code, "draft_revision_conflict");
      assert.equal(results.find((r) => r.status === "fulfilled").value.revision, 2);
    });

    await t.test("FW1 publication requires the previewed hash and creates an immutable release (QA-08)", async () => {
      const previewed = await engineCommands.saveDraft(ctx(owner), { applicationKey: "goudhan", expectedRevision: 2, dna: goudhanDna() });
      const later = await engineCommands.saveDraft(ctx(owner), { applicationKey: "goudhan", expectedRevision: 3, dna: goudhanDna(["Changed after preview"]) });
      await rejects(engineCommands.publishVersion(ctx(owner), { applicationKey: "goudhan", expectedDraftRevision: 3, previewSha256: previewed.sha256 }), 409, "draft_revision_conflict");
      await rejects(rpcVia(svc)("voiceup_engine_publish_version", { p_actor: owner.id, p_application_key: "goudhan", p_expected_draft_revision: 4, p_preview_sha256: previewed.sha256, p_compiled: { pins: [], roles: {} }, p_approval: {} }), 409, "preview_hash_mismatch");
      // A tampered compiled summary is refused by the database even when the hash matches.
      await rejects(rpcVia(svc)("voiceup_engine_publish_version", { p_actor: owner.id, p_application_key: "goudhan", p_expected_draft_revision: 4, p_preview_sha256: later.sha256, p_compiled: { pins: ["catalog.preview@1.0.0"], roles: {} }, p_approval: {} }), 422);
      goudhanV1 = await engineCommands.publishVersion(ctx(owner), { applicationKey: "goudhan", expectedDraftRevision: 4, previewSha256: later.sha256 });
      assert.equal(goudhanV1.version, 1);
      assert.equal(goudhanV1.sha256, later.sha256);
      const again = await engineCommands.publishVersion(ctx(owner), { applicationKey: "goudhan", expectedDraftRevision: 4, previewSha256: later.sha256 });
      assert.deepEqual([again.version, again.reused], [1, true], "the same configuration is the same release (ENG-IR-013)");
      await rejects(db.admin.query("UPDATE engine.application_version SET approval = '{}' WHERE version = 1"), 409, "release_immutable");
      await rejects(db.admin.query("DELETE FROM engine.application_version"), 409, "release_immutable");
      await denied(conn[owner.email].query("SELECT * FROM engine.application_version"));
    });

    await t.test("FW1 effective readiness is computed by the server and matches the kernel", async () => {
      const { registry } = await loadRegistry(rpcVia(svc));
      const dna = goudhanDna();
      const kernel = resolveCapabilities(registry, registry.applicationTypes.get(dna.applicationType),
        dna.capabilities.map((c) => c.key), new Set(dna.services.map((s) => s.key)), []);
      const server = goudhanV1.readiness.map((r) => [r.key, r.effective]).sort();
      assert.deepEqual(server, kernel.map((r) => [r.key, r.effective]).sort());
      assert.deepEqual(Object.fromEntries(server), { "catalog.preview@1.0.0": "READY", "catalog.product-offers@1.0.0": "PARTIAL" });
    });

    let instA;
    await t.test("FW2 provisioning is idempotent under concurrency and within the time budget", async () => {
      const args = { p_application_key: "goudhan", p_version: 1, p_workspace_id: "ws-a", p_slug: "goudhan-odisha", p_release_class: "preview", p_idempotency_key: "provision-goudhan-odisha-1" };
      const started = Date.now();
      const [first, second] = await Promise.all([rpcVia(conn[owner.email])("voiceup_engine_provision_installation", args),
        rpcVia(owner2)("voiceup_engine_provision_installation", args)]);
      timings.concurrentProvisionMs = Date.now() - started;
      assert.equal(first.installationId, second.installationId);
      assert.deepEqual([first.replayed, second.replayed].sort(), [false, true]);
      assert.equal((await db.admin.query("SELECT count(*)::int n FROM engine.installation WHERE slug = 'goudhan-odisha'")).rows[0].n, 1);
      instA = first.installationId;
      assert.equal(first.status === "active" ? first.status : second.status, "active");
      await rejects(rpcVia(conn[owner.email])("voiceup_engine_provision_installation", { ...args, p_slug: "goudhan-other" }), 409, "idempotency_key_reused");
      const t0 = Date.now();
      const b = await rpcVia(conn[owner.email])("voiceup_engine_provision_installation", { ...args, p_workspace_id: "ws-b", p_slug: "goudhan-bharat", p_idempotency_key: "provision-goudhan-bharat-1" });
      timings.secondProvisionMs = Date.now() - t0;
      assert.equal(b.status, "active");
      assert.ok(timings.concurrentProvisionMs < 30000 && timings.secondProvisionMs < 30000);
      await rejects(rpcVia(conn[owner.email])("voiceup_engine_provision_installation", { ...args, p_workspace_id: "ws-b", p_idempotency_key: "provision-goudhan-dup-slug" }), 409, "slug_taken");
    });

    await t.test("FW2 provisioning authority: application admin who is also a workspace admin of the target", async () => {
      const args = { p_application_key: "goudhan", p_version: 1, p_workspace_id: "ws-b", p_slug: "goudhan-b2", p_release_class: "preview", p_idempotency_key: "provision-forbidden-0001" };
      await rejects(rpcVia(conn[tenantB.email])("voiceup_engine_provision_installation", args), 403, "provisioning_forbidden");
      await rejects(rpcVia(conn[outsider.email])("voiceup_engine_provision_installation", args), 403, "provisioning_forbidden");
      // Engine owner routes cannot be taken as application paths; reference application names can.
      for (const slug of ["create", "manufacture", "apps", "admin"]) {
        await rejects(rpcVia(conn[owner.email])("voiceup_engine_provision_installation", { ...args, p_workspace_id: "ws-a", p_slug: slug, p_idempotency_key: `reserved-${slug}-0001` }), 400, "invalid_slug");
      }
      await denied(rpcVia(anon)("voiceup_engine_provision_installation", args));
    });

    await t.test("FW2 production refuses uncertified capabilities and leaves no orphaned access", async () => {
      const failed = await rpcVia(conn[owner.email])("voiceup_engine_provision_installation", { p_application_key: "goudhan", p_version: 1, p_workspace_id: "ws-a", p_slug: "goudhan-live", p_release_class: "production", p_idempotency_key: "provision-goudhan-live-1" });
      assert.equal(failed.status, "failed");
      assert.deepEqual(failed.checks.filter((c) => !c.passed).map((c) => c.check).sort(), ["capabilities_ready", "pins_certified"]);
      assert.equal((await db.admin.query("SELECT count(*)::int n FROM engine.membership WHERE installation_id = $1", [failed.installationId])).rows[0].n, 0);
      assert.equal((await db.admin.query("SELECT status FROM engine.provisioning_run WHERE installation_id = $1", [failed.installationId])).rows[0].status, "failed");
      // The failed attempt releases its slug.
      const retry = await rpcVia(conn[owner.email])("voiceup_engine_provision_installation", { p_application_key: "goudhan", p_version: 1, p_workspace_id: "ws-a", p_slug: "goudhan-live", p_release_class: "preview", p_idempotency_key: "provision-goudhan-live-2" });
      assert.equal(retry.status, "active");
      // Activation without a passed run is refused by the database itself.
      await rejects(db.admin.query("UPDATE engine.installation SET status = 'active' WHERE installation_id = $1", [failed.installationId]), 422, "activation_requires_passed_run");
    });

    let handbook;
    await t.test("FW2 production activation with certified capabilities; audited upgrade and rollback (QA-08)", async () => {
      await engineCommands.createApplication(ctx(owner), { applicationKey: "team-handbook", name: "Team handbook" });
      const d1 = await engineCommands.saveDraft(ctx(owner), { applicationKey: "team-handbook", expectedRevision: null, dna: directoryDna() });
      await engineCommands.publishVersion(ctx(owner), { applicationKey: "team-handbook", expectedDraftRevision: 1, previewSha256: d1.sha256 });
      // Certification cites recorded verification evidence (20261222030000): submitted here by a CI automation account,
      // certified by a different, human platform administrator.
      const ci = await db.user("ci@engine.test");
      await db.admin.query("INSERT INTO engine.automation_actor (user_id, label, registered_by) VALUES ($1, 'CI', $2)", [ci.id, platform.id]);
      const evidenceFor = async (contractKey) => {
        const contractSha256 = (await db.admin.query("SELECT engine.sha256(contract) s FROM engine.capability_release WHERE contract_key = $1", [contractKey])).rows[0].s;
        const report = { contractKey, contractSha256, suite: "engine-native", runId: `run-${contractKey}`,
          results: ["contract.validation", "authorization.negative", "tenant.isolation"].map((caseId) => ({ caseId, status: "passed" })) };
        return (await engineCommands.submitCertificationEvidence({ actor: ci.id, serviceRpc: rpcVia(svc), userRpc: rpcVia(svc) }, { contractKey, report })).reportSha256;
      };
      const previewEvidence = await evidenceFor("catalog.preview@1.0.0");
      const cardsEvidence = await evidenceFor("catalog.cards@1.0.0");
      await rejects(engineCommands.certifyRelease(ctx(owner), { contractKey: "catalog.preview@1.0.0", evidenceSha256: previewEvidence }), 403);
      await rejects(engineCommands.certifyRelease(ctx(platform), { contractKey: "catalog.product-offers@1.0.0", evidenceSha256: previewEvidence }), 422, "release_not_ready");
      await rejects(engineCommands.certifyRelease(ctx(platform), { contractKey: "catalog.cards@1.0.0", evidenceSha256: cardsEvidence }), 422, "dependencies_not_certified");
      await engineCommands.certifyRelease(ctx(platform), { contractKey: "catalog.preview@1.0.0", evidenceSha256: previewEvidence });
      await engineCommands.certifyRelease(ctx(platform), { contractKey: "catalog.cards@1.0.0", evidenceSha256: cardsEvidence });
      handbook = await rpcVia(conn[owner.email])("voiceup_engine_provision_installation", { p_application_key: "team-handbook", p_version: 1, p_workspace_id: "ws-a", p_slug: "handbook", p_release_class: "production", p_idempotency_key: "provision-handbook-0001" });
      assert.equal(handbook.status, "active");
      const d2 = await engineCommands.saveDraft(ctx(owner), { applicationKey: "team-handbook", expectedRevision: 1, dna: directoryDna("Team handbook") });
      const v2 = await engineCommands.publishVersion(ctx(owner), { applicationKey: "team-handbook", expectedDraftRevision: 2, previewSha256: d2.sha256 });
      const set = (version, expected, reason) => rpcVia(conn[owner.email])("voiceup_engine_set_active_version", { p_installation_id: handbook.installationId, p_version: version, p_expected_version: expected, p_reason: reason });
      assert.equal((await set(2, 1, "upgrade to handbook title")).changed, true);
      await rejects(set(2, 1, "stale"), 409, "active_version_conflict");
      assert.equal((await set(1, 2, "rollback after review")).activeVersion, 1);
      await rejects(set(2, 1, ""), 400, "reason_required");
      const detail = await rpcVia(conn[owner.email])("voiceup_engine_installation", { p_installation_id: handbook.installationId });
      assert.deepEqual(detail.deployments.map((e) => [e.fromVersion, e.toVersion, e.reason]),
        [[2, 1, "rollback after review"], [1, 2, "upgrade to handbook title"], [null, 1, "provisioned"]]);
      assert.equal(v2.version, 2);
    });

    await t.test("FW2 runtime resolves a public-safe projection by slug or verified host; suspension is enforced", async () => {
      const projection = await rpcVia(anon)("voiceup_engine_runtime", { p_slug: "goudhan-odisha", p_host: null });
      // Since 20261222110000 the public digest covers public content only; the release's DNA hash is not disclosed.
      assert.match(projection.etag, /^[0-9a-f]{64}$/);
      assert.notEqual(projection.etag, goudhanV1.sha256);
      assert.equal(projection.readinessLabel, "persistent_application");
      assert.equal(projection.configuration.access, undefined);
      assert.ok(!JSON.stringify(projection).includes(owner.id));
      await rejects(rpcVia(anon)("voiceup_engine_runtime", { p_slug: "no-such-app", p_host: null }), 404, "installation_not_found");
      const live = await rpcVia(anon)("voiceup_engine_runtime", { p_slug: "goudhan-live", p_host: null });
      assert.equal(live.releaseClass, "preview", "the failed production attempt is never served; its retry is");
      await rejects(rpcVia(conn[owner.email])("voiceup_engine_register_domain", { p_installation_id: instA, p_hostname: "goudhan.example.com" }), 403);
      await rpcVia(conn[platform.email])("voiceup_engine_register_domain", { p_installation_id: instA, p_hostname: "Goudhan.Example.com" });
      assert.equal((await rpcVia(anon)("voiceup_engine_runtime", { p_slug: null, p_host: "goudhan.example.com" })).installationId, instA);
      await rpcVia(conn[owner.email])("voiceup_engine_set_installation_status", { p_installation_id: instA, p_status: "suspended", p_expected_status: "active", p_reason: "maintenance" });
      await rejects(rpcVia(anon)("voiceup_engine_runtime", { p_slug: "goudhan-odisha", p_host: null }), 503, "installation_unavailable");
      assert.equal(await rpcVia(conn[owner.email])("voiceup_engine_can", { p_installation_id: instA, p_action: "engine.installation.read", p_scope_path: [] }), false);
      await rejects(rpcVia(conn[owner.email])("voiceup_engine_list_members", { p_installation_id: instA }), 404);
      await rpcVia(conn[owner.email])("voiceup_engine_set_installation_status", { p_installation_id: instA, p_status: "active", p_expected_status: "suspended", p_reason: "maintenance complete" });
      assert.equal((await rpcVia(anon)("voiceup_engine_runtime", { p_slug: "goudhan-odisha", p_host: null })).version, 1);
    });

    await t.test("FW3 direct table access is denied for anon and authenticated on every Engine table", async () => {
      const tables = (await db.admin.query(`SELECT c.table_name, min(c.column_name) col FROM information_schema.columns c
        WHERE c.table_schema = 'engine' GROUP BY 1 ORDER BY 1`)).rows;
      // 11 foundation tables, owner_draft (20261221110000), owner_draft_revision_floor (20261221130000), and
      // automation_actor, release_acceptance_requirement, certification_evidence, provisioning_request (20261222030000).
      assert.equal(tables.length, 18);
      assert.ok(tables.some((r) => r.table_name === "owner_draft"));
      let cases = 0;
      for (const client of [anon, conn[owner.email], conn[platform.email]]) {
        for (const { table_name: table, col } of tables) {
          for (const sql of [`SELECT * FROM engine.${table}`, `INSERT INTO engine.${table} DEFAULT VALUES`,
                             `UPDATE engine.${table} SET ${col} = ${col}`, `DELETE FROM engine.${table}`]) {
            await denied(client.query(sql));
            cases += 1;
          }
        }
      }
      timings.directAccessDeniedCases = cases;
    });

    await t.test("FW3 function grants: anon only the runtime projection; p_actor commands only service_role", async () => {
      const rows = (await db.admin.query(`SELECT p.proname, has_function_privilege('anon', p.oid, 'execute') anon,
          has_function_privilege('authenticated', p.oid, 'execute') auth, has_function_privilege('service_role', p.oid, 'execute') svc,
          pg_get_function_identity_arguments(p.oid) args
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'voiceup\\_engine\\_%'
          AND p.proname NOT IN ('voiceup_engine_applications', 'voiceup_engine_save_application') ORDER BY 1`)).rows;
      assert.deepEqual(rows.filter((r) => r.anon).map((r) => r.proname), ["voiceup_engine_runtime"]);
      for (const r of rows.filter((r) => r.args.startsWith("p_actor"))) assert.deepEqual([r.anon, r.auth, r.svc], [false, false, true], r.proname);
      // A service-role request already carrying a user identity cannot act for a different actor.
      const svcAsOwner = await db.as("service_role", owner.id);
      await rejects(rpcVia(svcAsOwner)("voiceup_engine_create_application", { p_actor: platform.id, p_application_key: "impersonated", p_name: "X" }), 403, "actor_mismatch");
      const engineFns = (await db.admin.query("SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'engine' AND (has_function_privilege('authenticated', p.oid, 'execute') OR has_function_privilege('anon', p.oid, 'execute'))")).rows[0].n;
      assert.equal(engineFns, 0);
    });

    await t.test("FW3 every installation-scoped function denies a member of another installation", async () => {
      // tenant-b administers an installation of its own and has no membership in instA.
      await rpcVia(conn[owner.email])("voiceup_engine_grant_membership", { p_installation_id: handbook.installationId, p_account_id: tenantB.accountId, p_role_key: "coordinator", p_scope_path: [] });
      const asB = rpcVia(conn[tenantB.email]);
      const probes = {
        "voiceup_engine_installation/1": () => rejects(asB("voiceup_engine_installation", { p_installation_id: instA }), 404),
        "voiceup_engine_list_members/1": () => rejects(asB("voiceup_engine_list_members", { p_installation_id: instA }), 404),
        "voiceup_engine_grant_membership/4": () => rejects(asB("voiceup_engine_grant_membership", { p_installation_id: instA, p_account_id: tenantB.accountId, p_role_key: "seller", p_scope_path: [] }), 404),
        "voiceup_engine_revoke_membership/2": () => rejects(asB("voiceup_engine_revoke_membership", { p_installation_id: instA, p_membership_id: "00000000-0000-4000-8000-000000000999" }), 404),
        "voiceup_engine_set_active_version/4": () => rejects(asB("voiceup_engine_set_active_version", { p_installation_id: instA, p_version: 1, p_expected_version: 1, p_reason: "x" }), 404),
        "voiceup_engine_set_installation_status/4": () => rejects(asB("voiceup_engine_set_installation_status", { p_installation_id: instA, p_status: "suspended", p_expected_status: "active", p_reason: "x" }), 404),
        "voiceup_engine_register_domain/2": () => rejects(asB("voiceup_engine_register_domain", { p_installation_id: instA, p_hostname: "steal.example.com" }), 403),
        // Forward migration 20261222010000 (ENG-IR-005).
        "voiceup_engine_set_active_version/5": () => rejects(asB("voiceup_engine_set_active_version", { p_installation_id: instA, p_version: 1, p_expected_version: 1, p_reason: "x", p_acknowledgement: "x" }), 404),
        "voiceup_engine_portal/2": () => rejects(asB("voiceup_engine_portal", { p_installation_id: instA, p_portal: "seller" }), 403, "portal_forbidden"),
        "voiceup_engine_portal_review/1": () => rejects(asB("voiceup_engine_portal_review", { p_installation_id: instA }), 404, "installation_not_found"),
        "voiceup_engine_confirm_portal_access/5": () => rejects(asB("voiceup_engine_confirm_portal_access", { p_installation_id: instA, p_membership_id: "00000000-0000-4000-8000-000000000999", p_portal: "seller", p_confirmed: true, p_reason: "x" }), 404, "installation_not_found"),
        "voiceup_engine_upgrade_impact/2": () => rejects(asB("voiceup_engine_upgrade_impact", { p_installation_id: instA, p_version: 1 }), 404),
        "voiceup_engine_can/3": async () => assert.equal(await asB("voiceup_engine_can", { p_installation_id: instA, p_action: "engine.members.read", p_scope_path: [] }), false)
      };
      // One probe per overload (name/argument count), so a new signature can never escape the negative probes.
      const scoped = (await db.admin.query(`SELECT p.proname || '/' || p.pronargs AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname LIKE 'voiceup\\_engine\\_%' AND 'p_installation_id' = ANY(p.proargnames) ORDER BY 1`)).rows.map((r) => r.sig);
      assert.deepEqual(scoped, Object.keys(probes).sort(), "every installation-scoped function has a negative probe");
      for (const name of scoped) await probes[name]();
      assert.equal(await asB("voiceup_engine_can", { p_installation_id: handbook.installationId, p_action: "engine.members.read", p_scope_path: [] }), true);
    });

    await t.test("FW3 one account across installations sees only its own memberships", async () => {
      const mine = await rpcVia(conn[owner.email])("voiceup_engine_my_installations", {});
      assert.deepEqual(mine.map((i) => i.slug).sort(), ["goudhan-bharat", "goudhan-live", "goudhan-odisha", "handbook"]);
      await rpcVia(conn[owner.email])("voiceup_engine_grant_membership", { p_installation_id: instA, p_account_id: seller.accountId, p_role_key: "seller", p_scope_path: [] });
      const sellers = await rpcVia(conn[seller.email])("voiceup_engine_my_installations", {});
      assert.deepEqual(sellers.map((i) => [i.slug, i.roles[0].role]), [["goudhan-odisha", "seller"]]);
      const bharat = mine.find((i) => i.slug === "goudhan-bharat").installationId;
      assert.equal(await rpcVia(conn[seller.email])("voiceup_engine_can", { p_installation_id: bharat, p_action: "catalog.offer.read", p_scope_path: [] }), false);
      assert.equal(await rpcVia(conn[seller.email])("voiceup_engine_can", { p_installation_id: instA, p_action: "catalog.offer.read", p_scope_path: [] }), true);
      await rejects(rpcVia(conn[seller.email])("voiceup_engine_list_members", { p_installation_id: instA }), 404);
    });

    await t.test("FW3 geographic scope and non-escalation", async () => {
      const grant = (who, account, role, scope) => rpcVia(conn[who.email])("voiceup_engine_grant_membership", { p_installation_id: instA, p_account_id: account, p_role_key: role, p_scope_path: scope });
      const can = (who, action, scope) => rpcVia(conn[who.email])("voiceup_engine_can", { p_installation_id: instA, p_action: action, p_scope_path: scope });
      await grant(owner, regional.accountId, "regional-admin", ["IN", "OD"]);
      assert.equal(await can(regional, "catalog.offer.read", ["IN", "OD", "KHORDHA"]), true);
      assert.equal(await can(regional, "catalog.offer.read", ["IN", "MH"]), false);
      assert.equal(await can(regional, "catalog.offer.read", []), false);
      assert.equal(await can(regional, "engine.installation.manage", ["IN", "OD"]), false);
      await grant(regional, outsider.accountId, "seller", ["IN", "OD", "PURI"]);
      assert.equal(await can(outsider, "catalog.offer.read", ["IN", "OD", "PURI", "WARD-1"]), true);
      await rejects(grant(regional, outsider.accountId, "seller", ["IN", "MH"]), 404);
      await rejects(grant(regional, outsider.accountId, "seller", ["IN"]), 404);
      await rejects(grant(regional, outsider.accountId, "installation-admin", ["IN", "OD"]), 403, "role_escalation_forbidden");
      await rejects(grant(regional, outsider.accountId, "not-a-role", ["IN", "OD"]), 422, "role_not_defined");
      const members = await rpcVia(conn[owner.email])("voiceup_engine_list_members", { p_installation_id: instA });
      const admin = members.find((m) => m.role === "installation-admin");
      await rejects(rpcVia(conn[owner.email])("voiceup_engine_revoke_membership", { p_installation_id: instA, p_membership_id: admin.membershipId }), 422, "last_installation_admin");
      const audit = (await db.admin.query("SELECT action, count(*)::int n FROM engine.audit_event WHERE installation_id = $1 GROUP BY 1 ORDER BY 1", [instA])).rows;
      assert.ok(audit.some((a) => a.action === "membership.granted" && a.n >= 3));
    });

    console.log(`  [engine-measure] ${JSON.stringify(timings)}`);
  } finally {
    await db.stop();
  }
});
