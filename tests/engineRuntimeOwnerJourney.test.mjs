// R0/R1/R2 increment (21 Dec 2026): Requirement Intelligence contract, owner publish journey (R2) and application
// runtime addressing and projection (R1). Database-free tests always; the full journey on native PostgreSQL when
// NATIVE_PG_DIR is set (tests/support/nativePg.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { acceptanceCases, assessCoverage, catalogFrom, validateRequirements } from "../src/engine/requirements/model.ts";
import { assertCarried, createManufacturingClock, intelligenceStages } from "../src/engine/requirements/intelligence.ts";
import { approvalState, observationsFrom, proposeImprovements } from "../src/engine/requirements/improvement.ts";
import { canonicalRequirementSet, catalogWithFamilies, traceRelease, validateFamilies } from "../src/engine/requirements/traceability.ts";
import { applicationKeyFor, isValidSlug, loadLiveApplications, provisioningKey, publishAndInstall, reservedSlugs, suggestSlug } from "../src/engine/owner/ownerJourney.ts";
import { areaPath, isPlatformHost, shellRoute } from "../src/engine/runtime/route.ts";
import { composeRuntime, offeredAreas, parseRuntimeProjection, pickLocale, registryFor, RuntimeProjectionError } from "../src/engine/runtime/projection.ts";
import { analyzeUpgrade } from "../src/engine/runtime/upgradeImpact.ts";
import { catalogCardProps, rendererFor } from "../src/engine/runtime/renderers.ts";
import { deleteAccountDraft, loadAccountDrafts, mergeDrafts, saveAccountDraft } from "../src/engine/owner/accountDrafts.ts";
import { DraftConflict } from "../src/engine/owner/draftStore.ts";
import { startNative } from "./support/nativePg.mjs";
import { EngineError, engineCommands, toEngineError } from "../src/engine/platform/commands.ts";
import { createEngineRegistry } from "../src/engine/registry.ts";
import { businessContracts } from "../src/engine/businessRegistry.ts";
import { fixtureContracts } from "../src/engine/fixtures.ts";
import { prepareBlueprint } from "../src/engine/owner/drafts.ts";
import { composeBlueprintPreview } from "../src/engine/preview.ts";
import { nativeSkip } from "./support/nativePg.mjs";
import { startEngineDb } from "./support/engineDb.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const registry = createEngineRegistry(businessContracts);

// ---------------------------------------------------------------- Requirement Intelligence

const req = (id, extra = {}) => ({
  id, title: `Requirement ${id}`, source: { document: "Goudhan handover", reference: "A.1" }, origin: "confirmed",
  priority: "must", status: "NOT IMPLEMENTED", capabilities: ["catalog.preview@1.0.0"], acceptance: ["It works"], evidence: [], ...extra
});

test("requirement sets are traceable: stable IDs, sources, acceptance, decisions and evidence-backed statuses", () => {
  assert.deepEqual(validateRequirements([req("GD-02"), req("TW-001"), req("ENG-14b"), req("RI-001")]), []);
  const codes = (list) => validateRequirements(list).map((i) => `${i.id}:${i.code}`);
  assert.deepEqual(codes([req("GD-02"), req("GD-02")]), ["GD-02:duplicate_id"]);
  assert.deepEqual(codes([req("gd-2")]), ["gd-2:invalid_id"]);
  assert.deepEqual(codes([req("GD-03", { acceptance: [] })]), ["GD-03:missing_acceptance"]);
  assert.deepEqual(codes([req("GD-03", { priority: "could", acceptance: [] })]), [], "could-have may wait for acceptance criteria");
  assert.deepEqual(codes([req("GD-03", { source: { document: "", reference: "x" } })]), ["GD-03:missing_source"]);
  assert.deepEqual(codes([req("GD-03", { capabilities: ["catalogue"] })]), ["GD-03:invalid_capability_reference"]);
  // Nothing reads as verified without the matching proof.
  assert.deepEqual(codes([req("GD-04", { status: "NATIVE VERIFIED" })]), ["GD-04:status_without_evidence"]);
  assert.deepEqual(codes([req("GD-04", { status: "NATIVE VERIFIED", evidence: [{ kind: "native", ref: "enginePlatformNative" }] })]), []);
  assert.deepEqual(codes([req("GD-04", { status: "COMPLETE", evidence: [{ kind: "journey", ref: "staging run 1" }] })]), ["GD-04:status_without_evidence"]);
  assert.deepEqual(codes([req("GD-04", { status: "COMPLETE", origin: "proposed", evidence: [{ kind: "journey", ref: "r" }, { kind: "review", ref: "r" }] })]),
    ["GD-04:unconfirmed_scope_complete"]);
  // Exclusions and blocks must be explicit decisions.
  assert.deepEqual(codes([req("GD-07", { status: "BLOCKED" })]), ["GD-07:missing_decision"]);
  assert.deepEqual(codes([req("GD-07", { status: "BLOCKED", decision: { reason: "Legal review pending", by: "owner" } })]), []);
  assert.deepEqual(codes([req("GD-09", { priority: "wont" })]), ["GD-09:missing_decision"]);
  assert.deepEqual(codes([req("GD-05", { dependsOn: ["GD-99"] })]), ["GD-05:unknown_dependency"]);
  assert.ok(codes([req("AA-01", { dependsOn: ["AA-02"] }), req("AA-02", { dependsOn: ["AA-01"] })]).includes("AA-01:dependency_cycle"));
});

test("coverage report keeps every requirement exactly once and labels gaps instead of omitting them", () => {
  const catalog = catalogFrom({ "catalog.preview@1.0.0": "certified", "booking.request@1.0.0": "uncertified", "family:payments@1.0.0": "revoked" });
  const input = [
    req("GD-01"),
    req("GD-02", { capabilities: ["catalog.product-offers@1.0.0"] }),
    req("GD-04", { capabilities: ["family:payments@1.0.0"] }),
    req("TW-022", { capabilities: ["booking.request@1.0.0"] }),
    req("TW-024", { capabilities: [] }),
    req("GD-07", { status: "BLOCKED", decision: { reason: "Legal review", by: "owner" } }),
    req("GD-11", { priority: "wont", origin: "proposed", decision: { reason: "Not approved", by: "owner" } }),
    req("TW-025", { dependsOn: ["TW-022"] }),
    req("CX-01", { origin: "competitive", priority: "should", capabilities: [] })
  ];
  const report = assessCoverage(input, catalog);
  assert.deepEqual(report.entries.map((e) => e.id), input.map((r) => r.id), "same requirements, same order, none dropped");
  assert.deepEqual(Object.fromEntries(report.entries.map((e) => [e.id, e.coverage])), {
    "GD-01": "certified", "GD-02": "gap", "GD-04": "gap", "TW-022": "available", "TW-024": "gap",
    "GD-07": "blocked", "GD-11": "excluded", "TW-025": "available", "CX-01": "gap"
  });
  assert.deepEqual(report.entries.find((e) => e.id === "TW-025").blockedBy, ["TW-022"], "dependency holds certification back");
  assert.deepEqual(report.entries.find((e) => e.id === "GD-02").missing, ["catalog.product-offers@1.0.0"]);
  assert.equal(Object.values(report.totals).reduce((a, b) => a + b, 0), input.length);
  assert.deepEqual(report.openMust, ["GD-02", "GD-04", "TW-022", "TW-024", "GD-07", "TW-025"], "competitive and proposed items never block a confirmed scope");
  assert.equal(report.productionEligible, false);
  assert.equal(assessCoverage([req("GD-01")], catalog).productionEligible, true);
  assert.equal(assessCoverage([req("GD-01"), req("GD-01")], catalog).productionEligible, false, "an invalid register is never production eligible");
  assert.deepEqual(acceptanceCases(req("GD-02", { acceptance: ["Seller uploads a product", "Price shown per region"] })).map((c) => c.caseId),
    ["GD-02/AC1", "GD-02/AC2"]);
});

test("AR-02 versioned capability families and AR-01 release-to-requirement trace", () => {
  const families = [
    { key: "family:commerce.catalog@1.0.0", description: "Catalogue", members: ["catalog.preview@1.1.0", "catalog.cards@1.2.0"] },
    { key: "family:services.booking@1.0.0", description: "Booking", members: ["booking.requests@1.1.0", "booking.request@1.0.0"] }
  ];
  assert.deepEqual(validateFamilies(families), []);
  assert.deepEqual(validateFamilies([{ key: "family:catalog", description: "x", members: ["a@1.0.0"] }]).map((i) => i.code), ["invalid_family_key"], "families are versioned");
  assert.deepEqual(validateFamilies([{ key: "family:x@1.0.0", description: "x", members: [] }]).map((i) => i.code), ["invalid_family_members"]);
  assert.deepEqual(validateRequirements([req("GD-03", { capabilities: ["family:commerce.catalog"] })]).map((i) => i.code), ["invalid_capability_reference"]);
  const catalog = catalogWithFamilies({ "catalog.preview@1.1.0": "certified", "catalog.cards@1.2.0": "certified",
    "booking.requests@1.1.0": "certified", "booking.request@1.0.0": "uncertified" }, families);
  assert.equal(catalog.certification("family:commerce.catalog@1.0.0"), "certified");
  assert.equal(catalog.certification("family:services.booking@1.0.0"), "uncertified");
  assert.equal(catalogWithFamilies({ "catalog.preview@1.1.0": "certified" }, families).certification("family:commerce.catalog@1.0.0"), "revoked",
    "a family with a missing member is a gap");
  const requirements = [
    req("GD-03", { capabilities: ["family:commerce.catalog@1.0.0"] }),
    req("TW-022", { capabilities: ["family:services.booking@1.0.0"] }),
    req("GD-10", { priority: "should", capabilities: ["presentation.shell@1.0.0"] })
  ];
  const full = traceRelease({ applicationKey: "goudhan", version: 3, dnaSha256: "a".repeat(64),
    pins: ["catalog.preview@1.1.0", "catalog.cards@1.2.0"], requirements, catalog, families });
  assert.equal(full.schemaVersion, "engine.requirements-trace/v1");
  assert.deepEqual(full.entries.map((e) => [e.id, e.coverage, e.notPinned.length]), [["GD-03", "certified", 0], ["TW-022", "available", 2], ["GD-10", "gap", 1]]);
  assert.deepEqual(full.openMust, ["TW-022"]);
  assert.equal(full.productionEligible, false, "a certified capability the release does not pin is not delivered");
  const onlyCatalogue = traceRelease({ applicationKey: "goudhan", version: 3, dnaSha256: "a".repeat(64),
    pins: ["catalog.preview@1.1.0"], requirements: [requirements[0]], catalog, families });
  assert.deepEqual([onlyCatalogue.entries[0].coverage, onlyCatalogue.productionEligible], ["available", false]);
  assert.deepEqual(canonicalRequirementSet([req("TW-001"), req("GD-02")]).map((r) => r.id), ["GD-02", "TW-001"]);
});

test("competitive and non-functional requirement register is complete, traceable and never silently omitted", () => {
  const list = JSON.parse(read("docs/engine/requirements/COMPETITIVE_REQUIREMENTS.json"));
  assert.deepEqual(validateRequirements(list), [], "every record is a valid traceable requirement");
  for (const id of ["CX-01", "CX-02", "CX-03", "CX-04", "CX-05", "CX-06", "CX-07", "CX-08", "CX-09", "NF-01", "NF-02", "NF-03", "NF-04", "NF-05"]) {
    assert.ok(list.some((r) => r.id === id), `${id} retained`);
  }
  for (const r of list) {
    for (const field of ["family", "subfamily", "businessOs", "engine", "reuse", "gap", "improvement"]) assert.ok(typeof r[field] === "string" && r[field].trim(), `${r.id}.${field}`);
    assert.ok(["functional", "non-functional"].includes(r.kind), `${r.id}.kind`);
    assert.match(r.workPackage, /^R(?:[0-9]|1[0-9]|2[0-4])$/, `${r.id}.workPackage`);
    assert.ok(r.acceptance.length > 0, `${r.id} has acceptance criteria`);
    for (const e of r.competitorEvidence) {
      assert.ok(["D", "C", "T", "H", "U"].includes(e.evidence), `${r.id} evidence class`);
      assert.match(e.source, /^https:\/\//, `${r.id} evidence source`);
    }
    if (r.origin === "competitive") assert.ok(r.competitorEvidence.length > 0, `${r.id} competitive requirement cites evidence`);
    assert.ok(r.competitorEvidence.every((e) => e.evidence !== "H"), "no hands-on evidence has been gathered yet; none may be claimed");
  }
  const report = assessCoverage(list, catalogFrom({}));
  assert.deepEqual(report.entries.map((e) => e.id), list.map((r) => r.id));
  assert.equal(report.productionEligible, false, "nothing is certified, so nothing is production eligible");
});

test("manufacturing clock measures each milestone and separates external waits; stages never drop requirements", async () => {
  let t = 1000;
  const clock = createManufacturingClock(() => t);
  t += 5000; clock.mark("blueprint");
  t += 1000; clock.mark("preview");
  clock.waitExternal("owner-approval"); t += 60000; clock.resumeEngine();
  await clock.stage("provisioning", async () => { t += 250; });
  clock.mark("persistent_installation");
  const r = clock.report();
  assert.deepEqual(Object.fromEntries(Object.entries(r.milestones).map(([k, v]) => [k, [v.elapsedMs, v.engineMs]])),
    { blueprint: [5000, 5000], preview: [6000, 6000], persistent_installation: [66250, 6250] });
  assert.deepEqual(r.externalMs, { "owner-approval": 60000 });
  assert.deepEqual(r.stages, [{ stage: "provisioning", ms: 250 }]);
  assert.throws(() => clock.mark("preview"), /already reached/);
  assert.throws(() => clock.mark("blueprint"), /already reached/);
  assert.throws(() => createManufacturingClock(() => 0).resumeEngine(), /no external wait/);
  const ordered = createManufacturingClock(() => 0);
  ordered.mark("verified_application");
  assert.throws(() => ordered.mark("preview"), /out of order/);
  assert.equal(intelligenceStages.length, 7);
  assert.doesNotThrow(() => assertCarried("gap", ["GD-02", "TW-022"], ["TW-022", "GD-02", "CX-01"]));
  assert.throws(() => assertCarried("solution", ["GD-02", "TW-022"], ["GD-02"]), /dropped requirements: TW-022/);
});

test("taxonomy: every register ID and every competitive family maps to exactly one of the twelve domains; no duplicates", () => {
  const taxonomy = JSON.parse(read("docs/engine/requirements/TAXONOMY.json"));
  const list = JSON.parse(read("docs/engine/requirements/COMPETITIVE_REQUIREMENTS.json"));
  assert.deepEqual(taxonomy.domains.map((d) => d.name), ["Platform foundation", "Product commerce", "Service commerce", "Hybrid commerce",
    "Financial management", "Business transactions", "Identity and governance", "Application manufacturing", "No-code customization",
    "Growth and engagement", "Integration and portability", "Enterprise quality"]);
  const familyDomain = new Map();
  for (const d of taxonomy.domains) for (const f of d.families) { assert.ok(!familyDomain.has(f), `${f} in one domain only`); familyDomain.set(f, d.id); }
  for (const r of list) assert.ok(familyDomain.has(r.family), `${r.id} family ${r.family} has a domain`);
  const register = read("docs/engine/ENGINE_REQUIREMENTS_REGISTER.md");
  const ids = [...new Set([...register.matchAll(/^\| ((?:ENG|QA|GD|TW|RI|AR)-[0-9]{2,4}[a-z]?(?:–[0-9]+)?) \|/gm)].map((m) => m[1]))];
  for (const id of ids) assert.ok(taxonomy.registerMap[id], `${id} mapped to a domain`);
  const covered = new Set([...Object.values(taxonomy.registerMap), ...list.map((r) => familyDomain.get(r.family))]);
  assert.equal(covered.size, 12, "every domain has requirements");
  const titles = list.map((r) => r.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
  assert.equal(new Set(titles).size, titles.length, "no duplicate competitive requirements");
  assert.equal(new Set(list.map((r) => r.id)).size, list.length);
});

test("continuous improvement: deterministic proposals, human approvals by risk, no self-approval or self-certification", () => {
  const obs = (id, family, customer, confirmed = true) => ({ requirementId: id, family, customer, confirmed, priority: "must" });
  const proposals = proposeImprovements([
    { family: "family:services.booking@1.0.0", observations: [obs("TW-022", "family:services.booking@1.0.0", "topicwise"), obs("CX-03", "family:services.booking@1.0.0", "cateringhub")],
      evidence: ["D", "C"], reuseTargets: ["education", "catering", "repair"], effortAgentHours: 20, unresolvedDependencies: [], risks: [], breakingUpgrade: false },
    { family: "family:finance.payments@1.0.0", observations: [obs("GD-04", "family:finance.payments@1.0.0", "goudhan")],
      evidence: ["T", "C"], reuseTargets: ["retail"], effortAgentHours: 19, unresolvedDependencies: ["merchant-onboarding"], risks: ["payments", "external-cost"], breakingUpgrade: false },
    { family: "family:growth.referral@1.0.0", observations: [obs("GD-07", "family:growth.referral@1.0.0", "goudhan", false)],
      evidence: [], reuseTargets: ["retail"], effortAgentHours: 9, unresolvedDependencies: [], risks: ["mlm"], breakingUpgrade: true }
  ]);
  assert.deepEqual(proposals.map((p) => p.family), ["family:services.booking@1.0.0", "family:finance.payments@1.0.0", "family:growth.referral@1.0.0"]);
  assert.deepEqual(proposeImprovements([]), []);
  assert.ok(proposals.every((p) => p.status === "proposed" && p.certificationRequired === true));
  assert.deepEqual(proposals[1].requiredApprovals, ["owner", "security", "finance"]);
  assert.deepEqual(proposals[2].requiredApprovals, ["owner", "legal"]);
  assert.deepEqual(proposals[0].requirementIds, ["CX-03", "TW-022"]);
  const self = approvalState(proposals[1], [{ role: "owner", approver: "agent:claude", at: "t" }, { role: "security", approver: "system", at: "t" }]);
  assert.deepEqual([self.approved, self.missing, self.rejected.length], [false, ["owner", "security", "finance"], 2], "automated actors cannot approve");
  const human = approvalState(proposals[1], [{ role: "owner", approver: "owner@voiceup", at: "t" }, { role: "security", approver: "reviewer@voiceup", at: "t" }]);
  assert.deepEqual([human.approved, human.missing], [false, ["finance"]]);
  const report = assessCoverage([req("GD-02", { capabilities: ["family:commerce.catalog@1.0.0"] }), req("GD-01")], catalogFrom({ "catalog.preview@1.0.0": "certified" }));
  assert.deepEqual(observationsFrom(report, [req("GD-02", { capabilities: ["family:commerce.catalog@1.0.0"] }), req("GD-01")], "goudhan").map((o) => o.requirementId), ["GD-02"]);
});

test("every requirement ID in the Engine register is unique", () => {
  const register = read("docs/engine/ENGINE_REQUIREMENTS_REGISTER.md");
  const ids = [...register.matchAll(/^\| ((?:ENG|QA|GD|TW|RI|CX|NF|AR)-[0-9]{2,4}[a-z]?(?:–[0-9]+)?) \|/gm)].map((m) => m[1]);
  assert.ok(ids.length > 70, `register parsed (${ids.length} IDs)`);
  assert.equal(new Set(ids).size, ids.length, ids.filter((id, i) => ids.indexOf(id) !== i).join(","));
});

// ---------------------------------------------------------------- R2 owner journey

const pinsOf = (dna) => [...new Set([...dna.capabilities.map((c) => c.key), ...dna.services.map((c) => c.key),
  ...dna.pages.flatMap((p) => p.components.map((c) => c.key))])].sort();
function fakePlatform({ installations = [], issues = 0, failPublish } = {}) {
  const calls = [];
  const drafts = new Map();
  const versions = [];
  const p = {
    calls, versions,
    async createApplication(key, name) { calls.push(["create", key, name]); drafts.set(key, { revision: null, sha256: null }); return { applicationId: "a" }; },
    async getDraft(key) { calls.push(["getDraft", key]); if (!drafts.has(key)) throw { code: "EN404", message: "application_not_found" }; return drafts.get(key); },
    async saveDraft(key, expected, dna) {
      calls.push(["save", key, expected, dna.key]);
      const cur = drafts.get(key);
      if (cur.revision !== expected) throw new EngineError(409, "draft_revision_conflict");
      const sha = JSON.stringify(dna).length.toString(16).padStart(64, "0");
      const next = { revision: (cur.revision ?? 0) + 1, sha256: sha, pins: pinsOf(dna) };
      drafts.set(key, next);
      return { revision: next.revision, sha256: sha, issueCount: issues };
    },
    async listVersions(key) { calls.push(["versions", key]); return versions.map((v) => ({ ...v })).reverse(); },
    async publishVersion(key, revision, sha) {
      calls.push(["publish", key, revision, sha]);
      if (failPublish) throw failPublish;
      versions.push({ version: versions.length + 1, sha256: sha, pins: drafts.get(key).pins });
      return { version: versions.length, sha256: sha };
    },
    async provisionInstallation(input) { calls.push(["provision", input]); return { installationId: "11111111-1111-4111-8111-111111111111", status: "active", replayed: false }; },
    async setActiveVersion(id, version, expected, reason, ack) {
      const inst = installations.find((i) => i.installationId === id);
      const impact = await p.upgradeImpact(id, version, true);
      if (impact.breaking && ack !== impact.acknowledgement) throw { code: "EN409", message: ack ? "acknowledgement_mismatch" : "breaking_change_unacknowledged" };
      calls.push(ack ? ["activate", id, version, expected, reason, ack] : ["activate", id, version, expected, reason]);
      if (inst) inst.activeVersion = version;
      return { changed: true };
    },
    async upgradeImpact(id, version, internal) {
      if (!internal) calls.push(["impact", id, version]);
      const inst = installations.find((i) => i.installationId === id);
      const pins = (n) => versions.find((v) => v.version === n).pins;
      const a = analyzeUpgrade(pins(inst.activeVersion), pins(version));
      return { fromVersion: inst.activeVersion, toVersion: version, breaking: a.breaking, removed: a.removed,
        majorChanged: a.changed.filter((c) => c.level === "major").map((c) => c.from),
        acknowledgement: a.breaking ? `v${inst.activeVersion}>v${version}` : null };
    },
    async myInstallations() { calls.push(["mine"]); return installations; }
  };
  return p;
}
const draft = { id: "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b", idea: "Panchagavya products from Odisha goshalas", name: "Goudhan Odisha",
  model: "product", catalogue: true, bookings: false, offerings: ["Bilona ghee", "Gau ark"] };

test("slugs follow the database rule and reserved list exactly", () => {
  const sql = read("supabase/migrations/20261219010000_engine_platform_foundation.sql");
  const list = /v_reserved text\[\] := array\[([^\]]+)\]/.exec(sql)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  assert.deepEqual([...reservedSlugs].sort(), list.sort(), "client list mirrors the database");
  assert.match(sql, /p_slug !~ '\^\[a-z\]\[a-z0-9-\]\{1,62\}\[a-z0-9\]\$' or p_slug ~ '--'/, "database slug rule unchanged");
  for (const ok of ["goudhan", "goudhan-odisha", "abc", "a1b"]) assert.ok(isValidSlug(ok), ok);
  for (const bad of ["ab", "admin", "apps", "create", "manufacture", "Goudhan", "1abc", "abc-", "a--b", "a_b", "x".repeat(65)]) assert.ok(!isValidSlug(bad), bad);
  assert.equal(suggestSlug("Goudhan Odisha", draft.id), "goudhan-odisha");
  assert.equal(suggestSlug("Admin", draft.id), "admin-3f2a9c1e");
  assert.equal(suggestSlug("गौधन", draft.id), "app-3f2a9c1e");
  for (const name of ["", "--", "Æ", "123 Shop", "A".repeat(90), "apps"]) assert.ok(isValidSlug(suggestSlug(name, draft.id)), name);
  assert.equal(provisioningKey("draft-x", 3, "goudhan"), "draft-x:v3:goudhan");
});

test("R2 publish journey: first run creates, saves, publishes the saved hash and provisions idempotently", async () => {
  const p = fakePlatform();
  const blueprint = prepareBlueprint(draft, "en");
  assert.equal(blueprint.key, applicationKeyFor(draft.id), "DNA key equals the server application key");
  const outcome = await publishAndInstall(p, { name: draft.name, blueprint, workspaceId: "ws-a", slug: "goudhan-odisha" });
  assert.deepEqual(outcome, { ok: true, applicationKey: blueprint.key, draftRevision: 1, version: 1,
    installationId: "11111111-1111-4111-8111-111111111111", slug: "goudhan-odisha", replayed: false, upgraded: false });
  assert.deepEqual(p.calls.map((c) => c[0]), ["mine", "getDraft", "create", "save", "versions", "publish", "provision"]);
  assert.deepEqual(p.calls.find((c) => c[0] === "save").slice(2), [null, blueprint.key], "first save expects no revision");
  assert.deepEqual(p.calls.find((c) => c[0] === "provision")[1], { applicationKey: blueprint.key, version: 1, workspaceId: "ws-a",
    slug: "goudhan-odisha", releaseClass: "preview", idempotencyKey: `${blueprint.key}:v1:goudhan-odisha` });
});

test("R2 publish journey: compatible upgrade in place, breaking upgrade waits for confirmation, foreign address refused", async () => {
  const blueprint = prepareBlueprint(draft, "en");
  const mine = { installationId: "22222222-2222-4222-8222-222222222222", slug: "goudhan-odisha", status: "active", releaseClass: "preview",
    activeVersion: 1, application: blueprint.key, roles: [{ role: "installation-admin", scope: [] }] };
  const p = fakePlatform({ installations: [mine] });
  await p.createApplication(blueprint.key, draft.name);
  const first = await p.saveDraft(blueprint.key, null, blueprint);
  await p.publishVersion(blueprint.key, 1, first.sha256);
  p.calls.length = 0;
  // Same configuration again: the existing release is reused, nothing moves.
  const same = await publishAndInstall(p, { name: draft.name, blueprint, workspaceId: "ws-a", slug: "goudhan-odisha" });
  assert.deepEqual([same.ok, same.version, same.upgraded], [true, 1, true]);
  assert.ok(!p.calls.some((c) => c[0] === "publish" || c[0] === "activate" || c[0] === "provision"), "no duplicate release");
  // Edited content, same contracts: compatible, upgraded in place.
  const edited = prepareBlueprint({ ...draft, offerings: ["Bilona ghee", "Gau ark", "Soap"] }, "en");
  const compatible = await publishAndInstall(p, { name: draft.name, blueprint: edited, workspaceId: "ws-a", slug: "goudhan-odisha" });
  assert.deepEqual([compatible.ok, compatible.version, compatible.impact?.breaking], [true, 2, false]);
  assert.deepEqual(p.calls.find((c) => c[0] === "activate"), ["activate", mine.installationId, 2, 1, "owner_publish"], "compatible: no acknowledgement");
  // Catalogue removed: breaking. The release is published but the live installation does not move until confirmed.
  p.calls.length = 0;
  const withoutCatalogue = { ...edited, key: blueprint.key, capabilities: edited.capabilities.filter((c) => !c.key.startsWith("catalog.")),
    pages: edited.pages.map((pg) => ({ ...pg, components: pg.components.filter((c) => !c.key.startsWith("catalog.")) })) };
  const breaking = await publishAndInstall(p, { name: draft.name, blueprint: withoutCatalogue, workspaceId: "ws-a", slug: "goudhan-odisha" });
  assert.equal(breaking.ok, false);
  assert.equal(breaking.code, "upgrade_requires_confirmation");
  assert.equal(breaking.impact.breaking, true);
  assert.ok(breaking.impact.removed.length > 0);
  assert.ok(!p.calls.some((c) => c[0] === "activate"), "live installation untouched");
  const confirmed = await publishAndInstall(p, { name: draft.name, blueprint: withoutCatalogue, workspaceId: "ws-a", slug: "goudhan-odisha", acceptBreaking: true });
  assert.deepEqual([confirmed.ok, confirmed.version], [true, breaking.version], "confirmation reuses the reviewed release");
  assert.deepEqual(p.calls.filter((c) => c[0] === "activate").at(-1), ["activate", mine.installationId, breaking.version, 2, "owner_publish", `v2>v${breaking.version}`],
    "the server-issued acknowledgement is passed back for exactly this move");

  const foreign = fakePlatform({ installations: [{ ...mine, application: "goudhan" }] });
  assert.deepEqual(await publishAndInstall(foreign, { name: draft.name, blueprint, workspaceId: "ws-a", slug: "goudhan-odisha" }),
    { ok: false, stage: "install", code: "slug_taken", status: 409 });
  assert.deepEqual(foreign.calls.map((c) => c[0]), ["mine"], "nothing created or published");
  assert.deepEqual(await publishAndInstall(fakePlatform(), { name: draft.name, blueprint, workspaceId: "ws-a", slug: "admin" }),
    { ok: false, stage: "install", code: "invalid_slug", status: 400 });
});

test("AR-03 upgrade impact: removed contracts and major versions are breaking; minor and patch are compatible", () => {
  assert.deepEqual(analyzeUpgrade(["a@1.0.0", "b@1.2.0", "c@2.0.0"], ["a@1.0.0", "b@1.3.0", "c@3.0.0", "d@1.0.0"]), {
    added: ["d@1.0.0"], removed: [], unchanged: 1, breaking: true,
    changed: [{ name: "b", from: "b@1.2.0", to: "b@1.3.0", level: "minor" }, { name: "c", from: "c@2.0.0", to: "c@3.0.0", level: "major" }]
  });
  assert.equal(analyzeUpgrade(["a@1.0.0"], ["a@1.0.1", "b@1.0.0"]).breaking, false);
  assert.deepEqual(analyzeUpgrade(["a@1.0.0", "b@1.0.0"], ["a@1.0.0"]).removed, ["b@1.0.0"]);
  assert.equal(analyzeUpgrade(["a@1.0.0", "b@1.0.0"], ["a@1.0.0"]).breaking, true, "rollback to fewer features is reported too");
  assert.throws(() => analyzeUpgrade(["bad"], []), TypeError);
});

test("R2 publish journey reports the failing stage with the stable error code", async () => {
  const blueprint = prepareBlueprint(draft, "en");
  const withIssues = await publishAndInstall(fakePlatform({ issues: 2 }), { name: draft.name, blueprint, workspaceId: "ws-a", slug: "goudhan" });
  assert.deepEqual(withIssues, { ok: false, stage: "draft", code: "draft_has_issues", status: 422 });
  const forbidden = await publishAndInstall(fakePlatform({ failPublish: { code: "EN403", message: "application_admin_required" } }),
    { name: draft.name, blueprint, workspaceId: "ws-a", slug: "goudhan" });
  assert.deepEqual(forbidden, { ok: false, stage: "publish", code: "application_admin_required", status: 403 });
  const internal = await publishAndInstall(fakePlatform({ failPublish: new Error("socket hang up") }), { name: draft.name, blueprint, workspaceId: "ws-a", slug: "goudhan" });
  assert.deepEqual(internal, { ok: false, stage: "publish", code: "internal_error", status: 500 }, "internal details never reach the UI");
  const live = await loadLiveApplications(fakePlatform({ installations: [
    { installationId: "33333333-3333-4333-8333-333333333333", slug: "goudhan", status: "active", releaseClass: "preview", activeVersion: 2,
      application: "goudhan", roles: [{ role: "installation-admin", scope: [] }] },
    { installationId: "x", slug: "admin", status: "active", releaseClass: "preview", activeVersion: 1, application: "x", roles: [] }] }));
  assert.deepEqual(live.map((l) => [l.slug, l.href, l.administrator]), [["goudhan", "/engine/goudhan", true]], "invalid rows are dropped");
});

// ---------------------------------------------------------------- R1 runtime addressing and projection

test("R1 shell routing: owner console, application areas by path and by verified host", () => {
  const at = (pathname, hostname = "voiceup.live") => shellRoute({ hostname, pathname });
  for (const owner of ["/engine", "/engine/", "/engine/create", "/engine/apps", "/engine/apps/x/edit", "/engine/admin", "/engine/manufacture", "/engine/manufacture/application/goudhan"]) {
    assert.deepEqual(at(owner), { kind: "owner" }, owner);
  }
  assert.deepEqual(at("/engine/goudhan"), { kind: "runtime", target: { slug: "goudhan" }, area: "public", base: "/engine/goudhan" });
  assert.deepEqual(at("/engine/goudhan/catalog/"), { kind: "runtime", target: { slug: "goudhan" }, area: "public", page: "catalog", base: "/engine/goudhan" });
  assert.deepEqual(at("/engine/goudhan/seller"), { kind: "runtime", target: { slug: "goudhan" }, area: "seller", base: "/engine/goudhan" });
  assert.deepEqual(at("/engine/goudhan/admin/members"), { kind: "runtime", target: { slug: "goudhan" }, area: "admin", page: "members", base: "/engine/goudhan" });
  for (const bad of ["/engine/account", "/engine/Goudhan", "/engine/goudhan/a/b/c", "/engine/goudhan/%E0%A4", "/engine/goudhan/Bad_Page", "/other"]) {
    assert.equal(at(bad).kind, "invalid", bad);
  }
  assert.equal(at("/engine/goudhan", "voiceup-staging.pages.dev").kind, "runtime");
  assert.deepEqual(at("/provider", "Shop.Example.org."), { kind: "runtime", target: { host: "shop.example.org" }, area: "provider", base: "" });
  assert.deepEqual(at("/", "goudhan.voiceup.live"), { kind: "runtime", target: { host: "goudhan.voiceup.live" }, area: "public", base: "" });
  for (const host of ["localhost", "voiceup.live", "www.voiceup.live", "x.vercel.app", "voiceup-staging.pages.dev", "engine-staging.netlify.app", "seller.localhost"]) assert.ok(isPlatformHost(host), host);
  assert.equal(areaPath("/engine/goudhan", "public"), "/engine/goudhan");
  assert.equal(areaPath("/engine/goudhan", "admin", "members"), "/engine/goudhan/admin/members");
  assert.equal(areaPath("", "public"), "/");
  assert.equal(areaPath("", "seller", "x"), "/seller/x");
});

const projection = (overrides = {}) => {
  const dna = prepareBlueprint(draft, "en");
  return {
    installationId: "44444444-4444-4444-8444-444444444444", slug: "goudhan-odisha", releaseClass: "preview", readinessLabel: "persistent_application",
    application: { key: dna.key, name: "Goudhan Odisha" }, version: 1, etag: "a".repeat(64),
    configuration: { schemaVersion: dna.schemaVersion, key: dna.key, applicationType: dna.applicationType, defaultLocale: "en",
      locales: dna.locales, pages: dna.pages, capabilities: dna.capabilities.map((c) => c.key) },
    ...overrides
  };
};

test("R1 runtime projection is validated and composed with the shared kernel", () => {
  const p = parseRuntimeProjection(projection());
  const composed = composeRuntime(p, "en", registry);
  assert.equal(composed.ok, true);
  assert.deepEqual(composed.pages[0].components.flatMap((c) => c.props.sampleTitles ?? []), ["Bilona ghee", "Gau ark"]);
  assert.ok(composed.pages.every((page) => page.components.every((c) => c.events.every((e) => e.enabled === false))), "no transactional action enabled");
  for (const bad of [null, projection({ installationId: "x" }), projection({ etag: "short" }), projection({ releaseClass: "preview", readinessLabel: "production_certified" }),
    projection({ version: 0 }), projection({ configuration: { pages: [] } })]) {
    assert.throws(() => parseRuntimeProjection(bad), RuntimeProjectionError);
  }
  const tampered = parseRuntimeProjection(projection({ configuration: { ...projection().configuration, capabilities: ["unknown.cap@9.9.9"] } }));
  assert.equal(composeRuntime(tampered, "en", registry).ok, false, "unknown capabilities are refused, not rendered");
  assert.deepEqual(offeredAreas(["product"]), ["public", "account", "seller", "admin"]);
  assert.deepEqual(offeredAreas(["service"]), ["public", "account", "provider", "admin"]);
  assert.deepEqual(offeredAreas(["product", "service"]), ["public", "account", "seller", "provider", "admin"]);
  assert.deepEqual(offeredAreas([]), ["public", "account", "admin"]);
  assert.equal(pickLocale(p, "hi"), "en", "unknown locale falls back to the application's default");
  assert.equal(pickLocale(p, "en"), "en");
});

test("R1/R2 wiring: the shell renders runtime routes; the owner list offers publishing; the client matches supabase-js", () => {
  const main = read("src/engine/owner/main.tsx");
  assert.match(main, /shellRoute\(window\.location\)/);
  assert.match(main, /shell\.kind === "runtime"/);
  const owner = read("src/engine/owner/OwnerApplication.tsx");
  assert.match(owner, /<LiveApplications drafts=\{drafts\} locale=\{locale\} t=\{t\} \/>/);
  const runtime = read("src/engine/runtime/RuntimeApplication.tsx");
  assert.match(runtime, /api\.client\.portal\(projection\.installationId, area\)/, "areas admitted by the database");
  assert.doesNotMatch(runtime, /localStorage|dangerouslySetInnerHTML/);
  assert.match(read("src/engine/platform/client.ts"), /options: \{ body: Record<string, unknown> \}/);
});

test("R2 account drafts: first save creates the application, stale saves conflict, unreadable records are reported", async () => {
  const calls = [];
  const store = new Map();
  const platform = {
    async createApplication(key, name) { calls.push(["create", key]); if (store.has(key)) throw { code: "EN409", message: "application_exists" }; store.set(key, null); },
    async saveOwnerDraft(key, expected, source) {
      calls.push(["save", key, expected]);
      const cur = store.get(key);
      if ((cur?.revision ?? null) !== expected) throw { code: "EN409", message: "draft_revision_conflict", detail: String(cur?.revision ?? "none") };
      const next = { revision: (cur?.revision ?? 0) + 1, source };
      store.set(key, next);
      return { revision: next.revision };
    },
    async ownerDrafts() {
      return [...[...store].filter(([, v]) => v).map(([k, v]) => ({ applicationKey: k, name: v.source.name, revision: v.revision, source: v.source, updatedAt: "2026-12-21T10:00:00Z", latestVersion: null })),
        { applicationKey: "draft-broken", name: "x", revision: 1, source: { id: "nope" }, updatedAt: "2026-12-21T10:00:00Z", latestVersion: null }];
    },
    async deleteOwnerDraft(key, expected) { if (store.get(key)?.revision !== expected) throw { code: "EN409", message: "draft_revision_conflict" }; store.delete(key); }
  };
  const first = await saveAccountDraft(platform, draft, null);
  assert.equal(first.revision, 1);
  assert.deepEqual(calls.map((c) => c[0]), ["create", "save"]);
  const second = await saveAccountDraft(platform, { ...draft, name: "Goudhan Odisha Store" }, 1);
  assert.equal(second.revision, 2);
  // Another browser still holding revision 1 cannot overwrite revision 2.
  await assert.rejects(saveAccountDraft(platform, { ...draft, name: "Stale" }, 1), DraftConflict);
  assert.equal(store.get(`draft-${draft.id}`).source.name, "Goudhan Odisha Store", "conflict left the server unchanged");
  const { drafts, unreadable } = await loadAccountDrafts(platform);
  assert.deepEqual(drafts.map((d) => [d.id, d.revision, d.origin]), [[draft.id, 2, "account"]]);
  assert.deepEqual(unreadable, ["draft-broken"], "unreadable records are reported, not silently dropped");
  const browserOnly = { ...draft, id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", revision: 3 };
  assert.deepEqual(mergeDrafts(drafts, [{ ...draft, revision: 9 }, browserOnly]).map((d) => [d.id, d.origin]),
    [[draft.id, "account"], [browserOnly.id, "browser"]], "same identity shown once, from the account");
  await assert.rejects(deleteAccountDraft(platform, draft.id, 1), DraftConflict);
  await deleteAccountDraft(platform, draft.id, 2);
  assert.equal(store.has(`draft-${draft.id}`), false);
});

test("AR-03 renderer compatibility: every shipped component version has its renderer; unknown majors use the generic renderer", () => {
  for (const c of [...businessContracts.components, ...fixtureContracts.components]) {
    assert.equal(rendererFor(c.key).compatible, true, c.key);
  }
  assert.deepEqual(rendererFor("catalog.cards@1.9.3"), { kind: "catalog-cards", compatible: true }, "minor upgrades keep the renderer");
  assert.deepEqual(rendererFor("catalog.cards@2.0.0"), { kind: "generic", compatible: false }, "a new major never reuses an old renderer");
  assert.deepEqual(rendererFor("loyalty.badge@1.0.0"), { kind: "generic", compatible: false });
  assert.deepEqual(rendererFor("bad"), { kind: "generic", compatible: false });
  assert.deepEqual(catalogCardProps({ sampleTitles: ["a", 3, "b"], columns: 2, script: "x" }), { titles: ["a", "b"], columns: 2 });
  assert.deepEqual(catalogCardProps(null), { titles: [], columns: 1 });
});

test("R2 closure wiring: account drafts, account saving, persistent list, rollback control with safety notice", () => {
  const owner = read("src/engine/owner/OwnerApplication.tsx");
  assert.match(owner, /useOwnerAccount\(\)/);
  assert.match(owner, /saveAccountDraft\(account\.platform!, next, expected\)/);
  assert.match(owner, /mergeDrafts\(account\.drafts, stored\.drafts\)/);
  assert.match(read("src/engine/owner/CreateApplication.tsx"), /if \(save\) await save\(next, expected\);/);
  const runtime = read("src/engine/runtime/RuntimeApplication.tsx");
  assert.match(runtime, /api\.client\.setActiveVersion\(projection\.installationId, target, active, `rollback: \$\{reason\.trim\(\)\}`, ack\)/);
  assert.match(runtime, /api\.client\.upgradeImpact\(projection\.installationId, version\)/);
  assert.match(runtime, /t\("rollbackSafety"\)/);
  assert.match(runtime, /rendererFor\(component\.key\)/);
});

// ---------------------------------------------------------------- native journey

const ARRAY_PARAMS = new Set(["p_scope_path", "p_offerings"]);
const rpcVia = (client) => async (name, args) => {
  const keys = Object.keys(args);
  const values = keys.map((k) => (args[k] !== null && typeof args[k] === "object" && !ARRAY_PARAMS.has(k)) ? JSON.stringify(args[k]) : args[k]);
  return (await client.query(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) AS r`, values)).rows[0].r;
};

test("R2 to R1 on native PostgreSQL: owner draft published, installed, upgraded and served by the anonymous runtime", { skip: nativeSkip, timeout: 120000 }, async () => {
  const db = await startEngineDb();
  try {
    const owner = await db.user("owner@runtime.test", { platformAdmin: true });
    const outsider = await db.user("outsider@runtime.test");
    await db.workspace("ws-r", [owner]);
    const svc = await db.as("service_role");
    const user = await db.as("authenticated", owner.id);
    const other = await db.as("authenticated", outsider.id);
    const anon = await db.as("anon");
    const ctx = { actor: owner.id, serviceRpc: rpcVia(svc), userRpc: rpcVia(user) };
    const userRpc = rpcVia(user);
    const call = async (fn) => { try { return await fn(); } catch (error) { throw toEngineError(error); } };
    const platform = {
      createApplication: (applicationKey, name) => engineCommands.createApplication(ctx, { applicationKey, name }),
      getDraft: (key) => call(() => userRpc("voiceup_engine_get_draft", { p_application_key: key })),
      saveDraft: (applicationKey, expectedRevision, dna) => engineCommands.saveDraft(ctx, { applicationKey, expectedRevision, dna }),
      publishVersion: (applicationKey, expectedDraftRevision, previewSha256) => engineCommands.publishVersion(ctx, { applicationKey, expectedDraftRevision, previewSha256 }),
      provisionInstallation: (i) => call(() => userRpc("voiceup_engine_provision_installation", { p_application_key: i.applicationKey, p_version: i.version,
        p_workspace_id: i.workspaceId, p_slug: i.slug, p_release_class: i.releaseClass, p_idempotency_key: i.idempotencyKey })),
      setActiveVersion: (id, version, expected, reason, ack) => call(() => userRpc("voiceup_engine_set_active_version",
        { p_installation_id: id, p_version: version, p_expected_version: expected, p_reason: reason, ...(ack ? { p_acknowledgement: ack } : {}) })),
      upgradeImpact: (id, version) => call(() => userRpc("voiceup_engine_upgrade_impact", { p_installation_id: id, p_version: version })),
      listVersions: (key) => call(() => userRpc("voiceup_engine_list_versions", { p_application_key: key })),
      myInstallations: () => call(() => userRpc("voiceup_engine_my_installations", {}))
    };
    const clock = createManufacturingClock();
    const blueprint = prepareBlueprint(draft, "en");
    clock.mark("blueprint");
    assert.equal(composeBlueprintPreview(blueprint, "en", registry).ok, true);
    clock.mark("preview");
    const first = await publishAndInstall(platform, { name: draft.name, blueprint, workspaceId: "ws-r", slug: "goudhan-odisha", clock });
    const timing = clock.report();
    const elapsed = timing.milestones.persistent_installation.engineMs;
    assert.deepEqual(timing.stages.map((st) => st.stage), ["server_draft", "release", "provisioning"]);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.version, 1);
    const live = await loadLiveApplications(platform);
    assert.deepEqual(live.map((l) => [l.slug, l.activeVersion, l.administrator]), [["goudhan-odisha", 1, true]]);

    const served = parseRuntimeProjection(await rpcVia(anon)("voiceup_engine_runtime", { p_slug: "goudhan-odisha" }));
    assert.equal(served.application.key, applicationKeyFor(draft.id));
    assert.equal(served.readinessLabel, "persistent_application", "a preview installation is never labelled production");
    const composed = composeRuntime(served, "en", registry);
    assert.equal(composed.ok, true);
    assert.deepEqual(composed.pages[0].components.flatMap((c) => c.props.sampleTitles ?? []), ["Bilona ghee", "Gau ark"]);

    // Edit and publish again: same address, upgraded release, audited.
    const edited = { ...draft, offerings: ["Bilona ghee", "Gau ark", "Panchagavya soap"] };
    const second = await publishAndInstall(platform, { name: draft.name, blueprint: prepareBlueprint(edited, "en"), workspaceId: "ws-r", slug: "goudhan-odisha" });
    assert.deepEqual([second.ok, second.version, second.upgraded, second.installationId], [true, 2, true, first.installationId]);
    const after = parseRuntimeProjection(await rpcVia(anon)("voiceup_engine_runtime", { p_slug: "goudhan-odisha" }));
    assert.equal(after.version, 2);
    assert.notEqual(after.etag, served.etag);
    assert.equal(composeRuntime(after, "en", registry).pages[0].components.flatMap((c) => c.props.sampleTitles ?? []).length, 3);

    // Areas: the owner administers; an outsider is refused by the database.
    assert.equal(await rpcVia(user)("voiceup_engine_can", { p_installation_id: first.installationId, p_action: "engine.installation.manage" }), true);
    assert.equal(await rpcVia(other)("voiceup_engine_can", { p_installation_id: first.installationId, p_action: "engine.installation.read" }), false);
    assert.equal(await rpcVia(anon)("voiceup_engine_can", { p_installation_id: first.installationId, p_action: "engine.installation.read" }).catch((e) => e.code), "42501",
      "anonymous callers cannot even ask");
    const history = await rpcVia(user)("voiceup_engine_installation", { p_installation_id: first.installationId });
    assert.deepEqual(history.deployments.map((d) => [d.toVersion, d.reason]), [[2, "owner_publish"], [1, "provisioned"]]);

    // AR-03: the projection carries the contracts the release pinned; rendering does not depend on the frontend bundle.
    assert.deepEqual(after.contracts.components.map((c) => c.key).sort(), ["catalog.cards@1.2.0", "presentation.header@1.0.0"]);
    // A frontend bundle that ships other contract versions than the release pinned (older or newer build).
    const emptyBundle = createEngineRegistry(fixtureContracts);
    assert.ok(!emptyBundle.components.has("catalog.cards@1.2.0"));
    assert.equal(registryFor({ ...after, contracts: undefined }, emptyBundle).source, "bundled");
    assert.equal(composeRuntime({ ...after, contracts: undefined }, "en", emptyBundle).ok, false, "without release contracts an unknown pin is refused");
    const pinned = registryFor(after, emptyBundle);
    assert.equal(pinned.source, "release");
    assert.equal(composeRuntime(after, "en", pinned.registry).ok, true, "renders with the release's own contracts");

    // AR-04: ETag header on every projection; matching If-None-Match gets 304 with no body.
    const probe = async (headers) => {
      await anon.query("BEGIN");
      try {
        await anon.query("SELECT set_config('request.headers', $1, true)", [JSON.stringify(headers)]);
        const body = (await anon.query("SELECT public.voiceup_engine_runtime(p_slug => 'goudhan-odisha') AS r")).rows[0].r;
        const out = (await anon.query("SELECT current_setting('response.headers', true) h, current_setting('response.status', true) s")).rows[0];
        return { body, headers: JSON.parse(out.h), status: out.s };
      } finally { await anon.query("COMMIT"); }
    };
    const fresh = await probe({});
    const etag = fresh.headers.find((h) => h.ETag).ETag;
    assert.match(etag, /^"[0-9a-f]{64}"$/);
    assert.deepEqual(fresh.headers.find((h) => h["Cache-Control"]), { "Cache-Control": "private, no-cache" });
    assert.ok(fresh.body && !fresh.status, "200 with body");
    const cached = await probe({ "if-none-match": etag });
    assert.deepEqual([cached.body, cached.status], [null, "304"]);
    const stale = await probe({ "if-none-match": '"' + "0".repeat(64) + '"' });
    assert.ok(stale.body, "a stale ETag gets the full projection");

    // Audited rollback to v1 restores the earlier release exactly; v1 still renders with its own contracts.
    await rpcVia(user)("voiceup_engine_set_active_version", { p_installation_id: first.installationId, p_version: 1, p_expected_version: 2, p_reason: "rollback_acceptance" });
    const rolledBack = parseRuntimeProjection(await rpcVia(anon)("voiceup_engine_runtime", { p_slug: "goudhan-odisha" }));
    assert.deepEqual([rolledBack.version, rolledBack.etag], [1, served.etag]);
    assert.equal(composeRuntime(rolledBack, "en", registryFor(rolledBack, emptyBundle).registry).pages[0].components.flatMap((c) => c.props.sampleTitles ?? []).length, 2);
    const audit = await rpcVia(user)("voiceup_engine_installation", { p_installation_id: first.installationId });
    assert.deepEqual(audit.deployments.map((d) => [d.toVersion, d.reason]), [[1, "rollback_acceptance"], [2, "owner_publish"], [1, "provisioned"]]);

    // R2 owner drafts on the server: two browsers (connections) of the same owner see one draft; stale saves conflict.
    const browser2 = rpcVia(await db.as("authenticated", owner.id));
    const key = first.applicationKey;
    const saved1 = await rpcVia(user)("voiceup_engine_save_owner_draft", { p_application_key: key, p_expected_revision: null, p_source: draft });
    assert.equal(saved1.revision, 1);
    const seen = await browser2("voiceup_engine_owner_drafts", {});
    assert.deepEqual(seen.map((d) => [d.applicationKey, d.revision, d.source.name, d.latestVersion]), [[key, 1, draft.name, 2]]);
    await browser2("voiceup_engine_save_owner_draft", { p_application_key: key, p_expected_revision: 1, p_source: { ...draft, name: "Second browser" } });
    await assert.rejects(rpcVia(user)("voiceup_engine_save_owner_draft", { p_application_key: key, p_expected_revision: 1, p_source: { ...draft, name: "Stale tab" } }),
      (e) => e.code === "EN409" && e.message === "draft_revision_conflict" && e.detail === "2");
    await assert.rejects(rpcVia(user)("voiceup_engine_save_owner_draft", { p_application_key: key, p_expected_revision: 2, p_source: { ...draft, id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" } }),
      (e) => e.code === "EN422");
    assert.deepEqual(await rpcVia(other)("voiceup_engine_owner_drafts", {}), [], "an outsider sees no drafts");
    await assert.rejects(rpcVia(other)("voiceup_engine_save_owner_draft", { p_application_key: key, p_expected_revision: 2, p_source: draft }), (e) => e.code === "EN403");
    await assert.rejects(rpcVia(anon)("voiceup_engine_owner_drafts", {}), (e) => e.code === "42501");
    await assert.rejects(anon.query("SELECT * FROM engine.owner_draft"), (e) => e.code === "42501");

    // AR-04 refinements: private caching, If-None-Match lists, weak tags and "*"; tags never cross installations.
    const other2 = await publishAndInstall(platform, { name: "Other shop", blueprint: prepareBlueprint({ ...draft, id: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff", name: "Other shop" }, "en"),
      workspaceId: "ws-r", slug: "other-shop" });
    assert.equal(other2.ok, true);
    const probeSlug = async (slug, headers) => {
      await anon.query("BEGIN");
      try {
        await anon.query("SELECT set_config('request.headers', $1, true)", [JSON.stringify(headers)]);
        const body = (await anon.query("SELECT public.voiceup_engine_runtime(p_slug => $1) AS r", [slug])).rows[0].r;
        const out = (await anon.query("SELECT current_setting('response.headers', true) h, current_setting('response.status', true) s")).rows[0];
        return { body, headers: JSON.parse(out.h), status: out.s };
      } finally { await anon.query("COMMIT"); }
    };
    const a = await probeSlug("goudhan-odisha", {});
    const b = await probeSlug("other-shop", {});
    const tagA = a.headers.find((h) => h.ETag).ETag;
    const tagB = b.headers.find((h) => h.ETag).ETag;
    assert.notEqual(tagA, tagB);
    assert.deepEqual(a.headers.find((h) => h["Cache-Control"]), { "Cache-Control": "private, no-cache" });
    assert.equal((await probeSlug("other-shop", { "if-none-match": tagA })).status, "", "another installation's tag never matches");
    assert.equal((await probeSlug("goudhan-odisha", { "if-none-match": `"x", W/${tagA}` })).status, "304", "list with weak tag");
    assert.equal((await probeSlug("goudhan-odisha", { "if-none-match": "*" })).status, "304");

    // Rollback changes only the active-release pointer and its audit trail: business and configuration rows are untouched.
    const counts = async () => Object.fromEntries((await db.admin.query(`SELECT 'application' t, count(*)::int n FROM engine.application
      UNION ALL SELECT 'application_version', count(*) FROM engine.application_version UNION ALL SELECT 'application_draft', count(*) FROM engine.application_draft
      UNION ALL SELECT 'owner_draft', count(*) FROM engine.owner_draft UNION ALL SELECT 'membership', count(*) FROM engine.membership
      UNION ALL SELECT 'installation', count(*) FROM engine.installation UNION ALL SELECT 'installation_domain', count(*) FROM engine.installation_domain
      UNION ALL SELECT 'capability_release', count(*) FROM engine.capability_release`)).rows.map((r) => [r.t, r.n]));
    const before = await counts();
    const draftsBefore = (await db.admin.query("SELECT source, revision FROM engine.owner_draft ORDER BY application_id")).rows;
    await rpcVia(user)("voiceup_engine_set_active_version", { p_installation_id: first.installationId, p_version: 2, p_expected_version: 1, p_reason: "forward again" });
    await rpcVia(user)("voiceup_engine_set_active_version", { p_installation_id: first.installationId, p_version: 1, p_expected_version: 2, p_reason: "rollback: data check" });
    assert.deepEqual(await counts(), before, "no business or configuration rows created or removed by rollback");
    assert.deepEqual((await db.admin.query("SELECT source, revision FROM engine.owner_draft ORDER BY application_id")).rows, draftsBefore, "owner drafts untouched");
    // Re-checked on 24 Dec 2026: 20261224093000 adds engine.trade_order. That a release change leaves its rows as they
    // are is asserted on real orders in engineMarketplaceOperations.test.mjs; no other transaction table exists.
    // 20261224150000 and 20261224151000 add five more, and 20261224160000 to 20261224164000 seven; a release change cannot reach any of them, because the functions that make it never name one.
    const trade = ["booking", "booking_way", "drop_order", "ledger_entry", "order_detail", "order_from", "order_mark", "order_pay_choice", "order_payment", "order_refund", "order_time", "partner_order", "partner_payment", "payment_account", "payment_event", "payment_intent", "payment_refund", "purchase_order", "repeat_order", "trade_order"];
    assert.deepEqual((await db.admin.query("SELECT tablename FROM pg_tables WHERE schemaname IN ('engine', 'public') AND tablename ~ '(order|payment|ledger|booking)' ORDER BY 1")).rows.map((r) => r.tablename), trade);
    const changers = (await db.admin.query("SELECT prosrc FROM pg_proc WHERE proname IN ('set_active_version', 'voiceup_engine_set_active_version', 'voiceup_engine_saas_set_release')")).rows;
    assert.ok(changers.length >= 4); for (const { prosrc } of changers) assert.doesNotMatch(prosrc, new RegExp(`engine\\.(${trade.join("|")})\\b`));

    // An outsider cannot publish over the owner's draft.
    const outsiderCtx = { actor: outsider.id, serviceRpc: rpcVia(svc), userRpc: rpcVia(other) };
    await assert.rejects(engineCommands.saveDraft(outsiderCtx, { applicationKey: first.applicationKey, expectedRevision: 2, dna: prepareBlueprint(draft, "en") }),
      (e) => toEngineError(e).status === 403);
    console.log(`MANUFACTURING TIMING (native): ${JSON.stringify(Object.fromEntries(Object.entries(timing.milestones).map(([k, v]) => [k, v.elapsedMs])))} stages ${timing.stages.map((st) => `${st.stage} ${st.ms} ms`).join(", ")}`);
  } finally { await db.stop(); }
});
