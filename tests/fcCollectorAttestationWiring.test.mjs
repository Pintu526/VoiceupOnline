import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const portal = read("src/fieldCollection/FieldCollectionPortal.tsx");
const review = read("src/fieldCollection/MobileEvidenceReview.tsx");
const edge = read("supabase/functions/voiceup-field-collection/index.ts");
const client = read("src/fieldCollection/portalClient.ts");
const i18n = read("src/fieldCollection/i18n.ts");

test("manual entry records the collector attestation after the row is persisted, and reports failure honestly", () => {
  const save = portal.indexOf("await saveReconciledSheetRows(selectedScope.workspaceId");
  const attest = portal.indexOf("await recordRowAttestation(");
  assert.ok(save > 0 && attest > save, "attestation happens only after the row save succeeded");
  const manual = portal.slice(portal.indexOf("async function handleManualSubmit"), attest);
  assert.match(manual, /manualRequestId,/);
  assert.match(manual, /sheetRowIndex: 0,/);
  assert.match(manual, /!result\.manualSlot/);
  assert.doesNotMatch(manual, /sheetRowIndex: 1\b/);
  assert.match(portal.slice(attest, portal.indexOf("attestationNote =", attest)), /sheetRowIndex: result\.manualSlot,/);
  assert.match(portal, /the collector attestation could not be stored/);
  assert.match(portal, /noOngoingCommunications: manualNoOngoing/);
  assert.doesNotMatch(portal, /stays on this device; not saved to the record/);
});

test("collector identity is never sent from the client", () => {
  const fn = client.slice(client.indexOf("export async function recordRowAttestation"), client.indexOf("export async function getRowAttestations"));
  assert.doesNotMatch(fn, /collectorUserId|attestedBy|collectorAccountId/);
  const action = edge.slice(edge.indexOf('action === "record_row_attestation"'), edge.indexOf('action === "get_row_attestations"'));
  assert.doesNotMatch(action, /body\.(collectorUserId|attestedBy|collectorAccountId)/);
  assert.match(action, /voiceup_fc_record_row_attestation_v1/);
  assert.match(action, /voiceup_fc_record_sheet_row_attestation_v1/);
});

test("reviewer prefill is advisory: the reviewer's checkbox stays default off and approval uses reviewer state only", () => {
  assert.match(review, /useState\(false\);[\s\S]{0,40}/);
  assert.match(review, /const \[paperConsentConfirmed, setPaperConsentConfirmed\] = useState\(false\)/);
  const apply = review.slice(review.indexOf("applyCollectorAttestation"), review.indexOf("applyCollectorAttestation") + 200);
  assert.ok(apply.length > 0);
  // Applying the attestation never sets paperConsentConfirmed.
  const block = review.slice(review.indexOf("setSmsConsent(a.smsConsent)") - 120, review.indexOf("setSmsConsent(a.smsConsent)") + 220);
  assert.doesNotMatch(block, /setPaperConsentConfirmed/);
  assert.match(review, /attestationNotAuthoritative/);
  assert.match(portal, /attestations are advisory|advisory/);
});

test("attestation copy exists in English, Hindi and Odia", () => {
  for (const key of ["collectorAttestedTitle", "collectorAttestedSummary", "collectorNoteLabel", "applyCollectorAttestation", "attestationNotAuthoritative"]) {
    assert.equal((i18n.match(new RegExp(`${key}: "`, "g")) ?? []).length, 3, key);
  }
});

test("migration 05 is part of the generated Development verification", () => {
  const gen = read("scripts/build-participant-migration-verification.mjs");
  assert.match(gen, /20261216050000_fc_row_collector_attestation\.sql/);
  assert.match(gen, /voiceup_fc_record_sheet_row_attestation_v1/);
  assert.match(gen, /voiceup_fc_row_collector_attestations/);
});
