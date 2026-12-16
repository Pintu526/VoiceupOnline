import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseJurisdictionPath, teamLevel, createFcOpsClient, FcOpsError, PARK_REASONS } from "../src/fieldCollection/fcOpsClient.ts";
import { pipelineCopy, pipelineErrorText } from "../src/fieldCollection/pipelineCopy.ts";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const migration = read("supabase/migrations/20261216065000_fc_teams_allocation_geography_pipeline.sql");

test("every RPC the client calls exists in the migration and is granted to authenticated only", () => {
  const client = read("src/fieldCollection/fcOpsClient.ts");
  const names = [...client.matchAll(/"(voiceup_fc_[a-z_]+_v1)"/g)].map((m) => m[1]);
  assert.ok(names.length >= 8);
  for (const n of new Set(names)) {
    assert.match(migration, new RegExp(`create or replace function public\\.${n}\\(`), `${n} defined`);
    assert.match(migration, new RegExp(`grant execute on function public\\.${n}\\([^)]*\\) to authenticated;`), `${n} granted`);
    assert.match(migration, new RegExp(`revoke all on function public\\.${n}\\([^)]*\\) from public, anon;`), `${n} revoked from anon`);
  }
  assert.doesNotMatch(client, /service_role|SERVICE_ROLE/);
});

test("path parsing and team levels", () => {
  assert.deepEqual(parseJurisdictionPath(" India / Odisha /  Khordha "), ["India", "Odisha", "Khordha"]);
  assert.deepEqual(parseJurisdictionPath("India > Odisha, Puri"), ["India", "Odisha", "Puri"]);
  assert.deepEqual(parseJurisdictionPath(" / "), []);
  assert.deepEqual(["India"], parseJurisdictionPath("India"));
  assert.equal(teamLevel(["India"]), "national");
  assert.equal(teamLevel(["India", "Odisha"]), "state");
  assert.equal(teamLevel(["India", "Odisha", "Khordha"]), "district");
  assert.equal(teamLevel(["India", "Odisha", "Khordha", "Jatni"]), "regional");
});

test("client maps arguments exactly and surfaces database error codes", async () => {
  const calls = [];
  const rpc = async (fn, args) => { calls.push([fn, args]); return fn.includes("park") ? { data: null, error: { message: "voiceup:fc_followup_row_closed" } } : { data: { items: [] }, error: null }; };
  const c = createFcOpsClient(rpc, "w", "c");
  await c.claim({ limit: 10, geography: ["India", "Odisha"] });
  assert.deepEqual(calls[0], ["voiceup_fc_claim_review_work_v1", { p_workspace_id: "w", p_campaign_id: "c", p_limit: 10, p_lease_minutes: 30, p_geography: ["India", "Odisha"] }]);
  await assert.rejects(c.park("r1", ["illegible"]), (e) => e instanceof FcOpsError && e.code === "fc_followup_row_closed");
  assert.deepEqual(PARK_REASONS.length, 6);
});

test("pipeline copy is complete in English, Hindi and Odia and errors map to plain text", () => {
  const keys = Object.keys(pipelineCopy.en);
  for (const lang of ["hi", "or"]) {
    assert.deepEqual(Object.keys(pipelineCopy[lang]), keys);
    for (const k of keys) assert.ok(pipelineCopy[lang][k].length > 0, `${lang}.${k}`);
  }
  assert.equal(pipelineErrorText("fc_team_outside_jurisdiction", pipelineCopy.en), pipelineCopy.en.e_outside);
  assert.equal(pipelineErrorText("fc_claim_forbidden", pipelineCopy.hi), pipelineCopy.hi.e_forbidden);
});

test("portal wires claim, release, park and the pipeline tab; park never deletes", () => {
  const portal = read("src/fieldCollection/FieldCollectionPortal.tsx");
  const review = read("src/fieldCollection/MobileEvidenceReview.tsx");
  assert.match(portal, /id: "pipeline" as const/);
  assert.match(portal, /<PipelineDashboard/);
  assert.match(portal, /claimed: true/);
  assert.match(portal, /fcOps\.claim\(/);
  assert.match(portal, /fcOps\.release\(/);
  assert.match(portal, /fcOps\.park\(/);
  assert.match(review, /onParkRow/);
  assert.doesNotMatch(migration, /delete from public\.voiceup_field_collection_rows/);
  const i18n = read("src/fieldCollection/i18n.ts");
  for (const k of ["parkAction", "claimNext", "releaseClaims", "reasonIllegible"]) assert.equal((i18n.match(new RegExp(`${k}: "`, "g")) ?? []).length, 3, k);
});

test("edge function serves claimed rows through the same signing path as the standard list", () => {
  const edge = read("supabase/functions/voiceup-field-collection/index.ts");
  assert.match(edge, /body\.claimed === true/);
  assert.match(edge, /voiceup_fc_claimed_rows_v1/);
  const list = edge.slice(edge.indexOf('action === "list_review_rows"'), edge.indexOf('action === "upsert_sheet_rows"'));
  assert.ok(list.indexOf("voiceup_fc_claimed_rows_v1") < list.indexOf("createSignedUrl"), "claimed result is signed by the shared code below it");
});

test("migration 06 is part of the generated Development verification and prerequisite report", () => {
  const gen = read("scripts/build-participant-migration-verification.mjs");
  assert.match(gen, /20261216065000_fc_teams_allocation_geography_pipeline\.sql/);
  for (const t of ["voiceup_fc_review_leases", "voiceup_fc_row_followups", "voiceup_fc_row_geography_resolutions"]) assert.match(gen, new RegExp(t));
  assert.match(gen, /voiceup_fc_claimed_rows_v1/);
});

test("assignment, parked and reconciliation: RPCs, edge parked mode, resume UI and translations are wired", () => {
  const client = read("src/fieldCollection/fcOpsClient.ts");
  for (const fn of ["voiceup_fc_reassign_work_v1", "voiceup_fc_batch_reconciliation_v1"]) assert.match(client, new RegExp(fn));
  const edge = read("supabase/functions/voiceup-field-collection/index.ts");
  assert.match(edge, /body\.parked === true[\s\S]{0,120}voiceup_fc_parked_rows_v1/);
  assert.match(migration, /create or replace function public\.voiceup_fc_parked_rows_v1\(/);
  assert.match(migration, /grant execute on function public\.voiceup_fc_parked_rows_v1\(text, text, integer\) to authenticated;/);
  assert.match(migration, /create trigger voiceup_fc_rows_review_lease/);
  const portal = read("src/fieldCollection/FieldCollectionPortal.tsx");
  assert.match(portal, /resolveFollowup\(row\.rowId\)/);
  assert.match(portal, /parked: true/);
  for (const lang of ["en", "hi", "or"]) {
    const t = pipelineCopy[lang];
    for (const k of ["batches", "assign", "d_sheets_without_rows", "e_assignee", "e_lease", "apply"]) assert.ok(t[k] && t[k].length > 1, `${lang}.${k}`);
  }
  assert.equal(pipelineErrorText("fc_assignee_not_eligible", pipelineCopy.en), pipelineCopy.en.e_assignee);
  assert.equal(pipelineErrorText("fc_row_leased_by_another", pipelineCopy.hi), pipelineCopy.hi.e_lease);
  assert.equal(new FcOpsError("fc_assignee_not_eligible").code, "fc_assignee_not_eligible");
});
