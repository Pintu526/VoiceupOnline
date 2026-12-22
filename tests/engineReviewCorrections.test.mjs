// Independent review corrections (21 Dec 2026): ENG-IR-001 concurrent first draft creation, ENG-IR-002 approval spoofing.
// Database tests run on native PostgreSQL when NATIVE_PG_DIR is set (tests/support/nativePg.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileRelease, engineCommands, loadRegistry, sanitizeApproval, toEngineError } from "../src/engine/platform/commands.ts";
import { prepareBlueprint } from "../src/engine/owner/drafts.ts";
import { nativeSkip } from "./support/nativePg.mjs";
import { ENGINE_FORWARD_MIGRATIONS, startEngineDb } from "./support/engineDb.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ARRAY_PARAMS = new Set(["p_scope_path", "p_offerings"]);
const rpcVia = (client) => async (name, args) => {
  const keys = Object.keys(args);
  const values = keys.map((k) => (args[k] !== null && typeof args[k] === "object" && !ARRAY_PARAMS.has(k)) ? JSON.stringify(args[k]) : args[k]);
  return (await client.query(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) AS r`, values)).rows[0].r;
};
const draft = { id: "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b", idea: "Panchagavya products", name: "First browser",
  model: "product", catalogue: true, bookings: false, offerings: ["Bilona ghee"] };
const KEY = `draft-${draft.id}`;
const save = (client, expected, name) => rpcVia(client)("voiceup_engine_save_owner_draft",
  { p_application_key: KEY, p_expected_revision: expected, p_source: { ...draft, name } });
const code = (e) => ({ code: e.code, message: e.message, detail: e.detail });

test("ENG-IR-002: callers can supply only allowlisted approval fields; identity and time never come from the caller", () => {
  assert.deepEqual(sanitizeApproval(undefined), {});
  assert.deepEqual(sanitizeApproval({ note: "Reviewed", requirementsSha256: "a".repeat(64) }), { note: "Reviewed", requirementsSha256: "a".repeat(64) });
  for (const bad of [{ approvedBy: "x" }, { approvedAt: "2000-01-01T00:00:00Z" }, { note: "ok", role: "admin" }, [], "x", { note: 5 }, { requirementsSha256: "abc" }]) {
    assert.throws(() => sanitizeApproval(bad), (e) => e.status === 400 && e.code === "invalid_approval", JSON.stringify(bad));
  }
  const src = read("src/engine/platform/commands.ts");
  assert.match(src, /const approval = sanitizeApproval\(input\.approval\);/);
  assert.match(src, /p_approval: approval\b/);
  assert.doesNotMatch(src, /approvedBy:|approvedAt:/, "the command layer no longer writes identity or time");
});

test("ENG-IR-001 reproduced on 20261221110000: a concurrent first save silently overwrote the other", { skip: nativeSkip, timeout: 120000 }, async () => {
  const db = await startEngineDb({ applyForward: ENGINE_FORWARD_MIGRATIONS.filter((m) => m < "20261221130000") });
  try {
    const owner = await db.user("owner@review.test", { platformAdmin: true });
    const svc = await db.as("service_role");
    const a = await db.as("authenticated", owner.id);
    const b = await db.as("authenticated", owner.id);
    await engineCommands.createApplication({ actor: owner.id, serviceRpc: rpcVia(svc), userRpc: rpcVia(a) }, { applicationKey: KEY, name: "x" });
    await a.query("BEGIN");
    await save(a, null, "First browser");
    const second = save(b, null, "Second browser");
    await new Promise((r) => setTimeout(r, 300));
    await a.query("COMMIT");
    assert.equal((await second).revision, 1, "the second first-save succeeded instead of receiving EN409");
    const stored = (await db.admin.query("SELECT source->>'name' n FROM engine.owner_draft")).rows[0].n;
    assert.equal(stored, "Second browser", "the first browser's draft was overwritten (defect reproduced)");
  } finally { await db.stop(); }
});

test("ENG-IR-001 corrected and ENG-IR-002 enforced by the database (20261221130000)", { skip: nativeSkip, timeout: 150000 }, async () => {
  const db = await startEngineDb();
  try {
    const owner = await db.user("owner@review.test", { platformAdmin: true });
    const outsider = await db.user("outsider@review.test");
    const svc = await db.as("service_role");
    const a = await db.as("authenticated", owner.id);
    const b = await db.as("authenticated", owner.id);
    const x = await db.as("authenticated", outsider.id);
    const ctx = { actor: owner.id, serviceRpc: rpcVia(svc), userRpc: rpcVia(a) };
    await engineCommands.createApplication(ctx, { applicationKey: KEY, name: "x" });
    const stored = async () => (await db.admin.query("SELECT revision::int r, source->>'name' n FROM engine.owner_draft")).rows;

    // Two independent connections create the same draft concurrently: exactly one succeeds, the other gets EN409.
    await a.query("BEGIN");
    assert.equal((await save(a, null, "First browser")).revision, 1);
    const second = save(b, null, "Second browser").then(() => "succeeded", (e) => code(e));
    await new Promise((r) => setTimeout(r, 300));
    await a.query("COMMIT");
    assert.deepEqual(await second, { code: "EN409", message: "draft_revision_conflict", detail: "1" });
    assert.deepEqual(await stored(), [{ r: 1, n: "First browser" }], "the successful draft is unchanged");

    // Ordinary revision conflicts still work; outsiders never get operational access, even while a save is pending.
    assert.equal((await save(b, 1, "Second browser")).revision, 2);
    await assert.rejects(save(a, 1, "Stale"), (e) => e.code === "EN409" && e.detail === "2");
    await assert.rejects(save(x, 2, "Outsider"), (e) => e.code === "EN403");
    await assert.rejects(rpcVia(x)("voiceup_engine_delete_owner_draft", { p_application_key: KEY, p_expected_revision: 2 }), (e) => e.code === "EN403");
    await assert.rejects(x.query("SELECT * FROM engine.owner_draft_revision_floor"), (e) => e.code === "42501");

    // Concurrent save and delete: the delete waits for the save and then conflicts on the new revision.
    await a.query("BEGIN");
    assert.equal((await save(a, 2, "Saved before delete")).revision, 3);
    const del = rpcVia(b)("voiceup_engine_delete_owner_draft", { p_application_key: KEY, p_expected_revision: 2 }).then(() => "deleted", (e) => code(e));
    await new Promise((r) => setTimeout(r, 300));
    await a.query("COMMIT");
    assert.deepEqual(await del, { code: "EN409", message: "draft_revision_conflict", detail: "3" });
    assert.deepEqual(await stored(), [{ r: 3, n: "Saved before delete" }]);

    // Deletion then recreation never reuses a revision, so a client holding a pre-deletion revision always conflicts.
    await rpcVia(b)("voiceup_engine_delete_owner_draft", { p_application_key: KEY, p_expected_revision: 3 });
    await assert.rejects(save(a, 3, "Stale after delete"), (e) => e.code === "EN409" && e.detail === "none");
    assert.equal((await save(a, null, "Recreated")).revision, 4);
    await assert.rejects(save(b, null, "Second recreate"), (e) => e.code === "EN409" && e.detail === "4");
    assert.deepEqual(await stored(), [{ r: 4, n: "Recreated" }]);

    // ENG-IR-002: the database sets approvedBy to the bound actor and approvedAt to database time.
    const dna = prepareBlueprint(draft, "en");
    const saved = await engineCommands.saveDraft(ctx, { applicationKey: KEY, expectedRevision: null, dna });
    const published = await engineCommands.publishVersion(ctx, { applicationKey: KEY, expectedDraftRevision: saved.revision,
      previewSha256: saved.sha256, approval: { note: "Owner reviewed preview" } });
    await assert.rejects(engineCommands.publishVersion(ctx, { applicationKey: KEY, expectedDraftRevision: saved.revision,
      previewSha256: saved.sha256, approval: { approvedBy: outsider.id } }), (e) => toEngineError(e).code === "invalid_approval");
    const approvalOf = async (v) => (await db.admin.query(`SELECT v.approval a, now() - (v.approval->>'approvedAt')::timestamptz age
      FROM engine.application_version v JOIN engine.application p USING (application_id) WHERE p.application_key = $1 AND v.version = $2`, [KEY, v])).rows[0];
    const first = await approvalOf(published.version);
    assert.deepEqual(Object.keys(first.a).sort(), ["approvedAt", "approvedBy", "note"]);
    assert.equal(first.a.approvedBy, owner.id);
    assert.equal(first.a.note, "Owner reviewed preview");

    // Even a caller with service-role access cannot spoof identity or time through the database function.
    const { registry } = await loadRegistry(rpcVia(svc));
    const edited = { ...dna, locales: { en: { ...dna.locales.en, "catalog.title": "Edited" } } };
    const s2 = await engineCommands.saveDraft(ctx, { applicationKey: KEY, expectedRevision: saved.revision, dna: edited });
    const compiled = compileRelease(edited, registry);
    const spoof = (approval) => rpcVia(svc)("voiceup_engine_publish_version", { p_actor: owner.id, p_application_key: KEY,
      p_expected_draft_revision: s2.revision, p_preview_sha256: s2.sha256,
      p_compiled: { pins: compiled.release.pins, roles: compiled.release.roles }, p_approval: approval });
    await assert.rejects(spoof({ approvedBy: outsider.id, approvedAt: "2000-01-01T00:00:00Z", role: "x" }), (e) => e.code === "EN400" && e.detail === "role");
    const v2 = await spoof({ approvedBy: outsider.id, approvedAt: "2000-01-01T00:00:00Z" });
    const second2 = await approvalOf(v2.version);
    assert.equal(second2.a.approvedBy, owner.id, "approvedBy is the publishing actor, not the caller's value");
    assert.ok(Number(second2.age.minutes ?? 0) < 1 && !second2.age.days && !second2.age.years, "approvedAt is database time");
  } finally { await db.stop(); }
});
