// Engine platform command layer and DNA access validation (no database). Database behaviour is certified in
// tests/enginePlatformNative.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { compileBlueprint, allowedActions, CORE_ACTIONS, INSTALLATION_ADMIN_ROLE } from "../src/engine/blueprint.ts";
import { createEngineRegistry } from "../src/engine/registry.ts";
import { businessContracts } from "../src/engine/businessRegistry.ts";
import { goudhanProductFixture, topicwiseServiceFixture } from "../src/engine/fixtures.ts";
import { compileRelease, EngineError, publishVersion, saveDraft, toEngineError } from "../src/engine/platform/commands.ts";
import { createEnginePlatformClient } from "../src/engine/platform/client.ts";

const registry = createEngineRegistry(businessContracts);
const snapshot = { ...structuredClone(businessContracts), certification: {} };
const withAccess = (roles) => ({
  ...structuredClone(goudhanProductFixture),
  locales: { en: { "catalog.title": "Products", "role.seller": "Seller" } },
  access: { roles }
});
const codes = (result) => result.ok ? [] : result.issues.map((i) => `${i.path}:${i.code}`);

test("existing configurations without access still compile (backward compatible envelope)", () => {
  assert.equal(compileBlueprint(goudhanProductFixture, registry).ok, true);
  assert.equal(compileBlueprint(topicwiseServiceFixture, registry).ok, true);
});

test("access roles may grant only core actions or actions required by pinned services", () => {
  assert.deepEqual(allowedActions(registry, ["catalog.offer-read@1.0.0"]), [...CORE_ACTIONS, "catalog.offer.read"].sort());
  const ok = compileBlueprint(withAccess([{ key: "seller", labelKey: "role.seller", permissions: ["catalog.offer.read", "engine.installation.read"] }]), registry);
  assert.equal(ok.ok, true);
  const bad = compileBlueprint(withAccess([{ key: "seller", labelKey: "role.seller", permissions: ["booking.request.create", "catalog.offer.read", "catalog.offer.read", "Bad Action"] }]), registry);
  assert.deepEqual(codes(bad), ["$.access.roles[0].permissions[0]:dependency", "$.access.roles[0].permissions[2]:duplicate", "$.access.roles[0].permissions[3]:invalid"]);
});

test("the installation administrator role is reserved; role keys are unique and labelled", () => {
  const result = compileBlueprint(withAccess([
    { key: INSTALLATION_ADMIN_ROLE, labelKey: "role.seller", permissions: [] },
    { key: "seller", labelKey: "role.missing", permissions: [] },
    { key: "seller", labelKey: "role.seller", permissions: [] }
  ]), registry);
  assert.deepEqual(codes(result), ["$.access.roles[0].key:invalid", "$.access.roles[1].labelKey:invalid", "$.access.roles[2].key:duplicate"]);
  assert.deepEqual(codes(compileBlueprint({ ...withAccess([]), scope: { workspace: "w" } }, registry)), ["$.scope:unknown"]);
});

test("compileRelease reports exactly the pins and roles the database re-checks", () => {
  const result = compileRelease(withAccess([{ key: "seller", labelKey: "role.seller", permissions: ["catalog.offer.read"] }]), registry);
  assert.equal(result.ok, true);
  assert.deepEqual(result.release.pins, ["catalog.cards@1.0.0", "catalog.offer-read@1.0.0", "catalog.preview@1.0.0", "catalog.product-offers@1.0.0"]);
  assert.deepEqual(result.release.roles, { seller: ["catalog.offer.read"] });
});

test("database errors map to stable statuses without leaking internals", () => {
  const conflict = toEngineError({ code: "EN409", message: "draft_revision_conflict", detail: "3" });
  assert.deepEqual([conflict.status, conflict.code, conflict.detail], [409, "draft_revision_conflict", "3"]);
  const postgrest = toEngineError({ code: "EN404", message: "installation_not_found", details: "" });
  assert.deepEqual([postgrest.status, postgrest.detail], [404, undefined]);
  const internal = toEngineError({ code: "23505", message: "duplicate key value violates unique constraint secret_idx" });
  assert.deepEqual([internal.status, internal.code, internal.message], [500, "internal_error", "internal_error"]);
  assert.equal(toEngineError({ code: "EN999", message: "x" }).status, 500);
});

test("saveDraft compiles with the shared kernel and forwards issues; malformed input never reaches the database", async () => {
  const calls = [];
  const serviceRpc = async (name, args) => {
    calls.push(name);
    if (name === "voiceup_engine_registry_snapshot") return snapshot;
    if (name === "voiceup_engine_save_draft") return { revision: 1, sha256: "f".repeat(64), issueCount: args.p_issues.length };
    throw new Error(name);
  };
  const ctx = { actor: "u", serviceRpc, userRpc: async () => { throw new Error("unused"); } };
  await assert.rejects(saveDraft(ctx, { applicationKey: "goudhan", expectedRevision: null, dna: [] }), (e) => e instanceof EngineError && e.status === 400);
  assert.deepEqual(calls, []);
  const invalid = { ...structuredClone(goudhanProductFixture), applicationType: "unknown-type" };
  const saved = await saveDraft(ctx, { applicationKey: "goudhan", expectedRevision: null, dna: invalid });
  assert.deepEqual(saved.issues, compileBlueprint(invalid, registry).issues);
  assert.equal(saved.issueCount, saved.issues.length);
});

test("publishVersion refuses a stale revision or a changed draft before calling publication", async () => {
  const draft = { revision: 4, dna: goudhanProductFixture, sha256: "b".repeat(64) };
  const published = [];
  const ctx = {
    actor: "u",
    userRpc: async () => draft,
    serviceRpc: async (name, args) => {
      if (name === "voiceup_engine_registry_snapshot") return snapshot;
      published.push(args);
      return { version: 1, sha256: draft.sha256 };
    }
  };
  await assert.rejects(publishVersion(ctx, { applicationKey: "goudhan", expectedDraftRevision: 3, previewSha256: draft.sha256 }), (e) => e.status === 409 && e.code === "draft_revision_conflict");
  await assert.rejects(publishVersion(ctx, { applicationKey: "goudhan", expectedDraftRevision: 4, previewSha256: "c".repeat(64) }), (e) => e.status === 409 && e.code === "preview_hash_mismatch");
  assert.equal(published.length, 0);
  assert.equal((await publishVersion(ctx, { applicationKey: "goudhan", expectedDraftRevision: 4, previewSha256: draft.sha256 })).version, 1);
  assert.deepEqual(published[0].p_compiled.pins, ["catalog.cards@1.0.0", "catalog.offer-read@1.0.0", "catalog.preview@1.0.0", "catalog.product-offers@1.0.0"]);
});

test("browser client surfaces Edge Function and database errors as EngineError", async () => {
  const client = createEnginePlatformClient({
    rpc: async () => ({ data: null, error: { code: "EN404", message: "installation_not_found" } }),
    functions: { invoke: async () => ({ data: null, error: { context: { status: 409, json: async () => ({ ok: false, error: "draft_revision_conflict", detail: "2" }) } } }) }
  });
  await assert.rejects(client.myInstallations(), (e) => e instanceof EngineError && e.status === 404 && e.code === "installation_not_found");
  await assert.rejects(client.saveDraft("goudhan", 1, goudhanProductFixture), (e) => e.status === 409 && e.detail === "2");
});
