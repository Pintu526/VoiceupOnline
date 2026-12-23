import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  previewSupporterCsvImport,
  buildScanReviewItemsFromCsv
} from "../src/fieldCollection/csvSupporterImport.ts";
import { buildFieldCollectionRoleDashboard } from "../src/fieldCollectionDashboards.ts";

test("FC-UAT-002: CSV preview detects ready, missing phone, duplicates, empty, and bare template labels", () => {
  const csv = [
    "Name,Mobile,Email,State,District,Block,Village,PIN Code",
    "Sita Devi,+91 98765 43210,sita@example.org,Odisha,Khordha,Balianta,Balakati,752101",
    "Dup In File,9876543210,,Odisha,Khordha,Balianta,Balakati,752101",
    "Existing Signer,9000001111,,Odisha,Puri,Pipili,Pipili,752104",
    "No Phone Person,,,Odisha,Cuttack,Tangi,Tangi,754022",
    "Email:,9123456789,,Country:,District:,Block:,Village:,PIN Code:",
    ",,,,,,,"
  ].join("\n");

  const preview = previewSupporterCsvImport({
    content: csv,
    existingSigners: [{ id: "sg-1", campaignId: "cmp-1", phone: "9000001111", name: "Existing" }],
    existingScans: []
  });

  assert.equal(preview.totalRows, 6);
  assert.equal(preview.readyCount, 2);
  assert.equal(preview.duplicateInFileCount, 1);
  assert.equal(preview.duplicateExistingCount, 1);
  assert.equal(preview.missingPhoneCount, 1);
  assert.equal(preview.skippedEmptyCount, 1);

  const labelRow = preview.rows[4];
  assert.equal(labelRow.name, "");
  assert.equal(labelRow.state, "");
  assert.equal(labelRow.district, "");
  assert.equal(labelRow.block, "");
  assert.equal(labelRow.address, "");
  assert.equal(labelRow.postalCode, "");
});

test("FC-UAT-002: buildScanReviewItemsFromCsv never fabricates OTP/ownership and respects includeMissingPhone", () => {
  const csv = [
    "Name,Phone,District,State",
    "Ramesh Behera,9876500001,Khordha,Odisha",
    "Laxmi Das,,Puri,Odisha"
  ].join("\n");

  const preview = previewSupporterCsvImport({ content: csv, existingSigners: [], existingScans: [] });
  const readyOnly = buildScanReviewItemsFromCsv({
    campaignId: "cmp-qa",
    fileName: "sheet.csv",
    preview,
    includeMissingPhone: false,
    consentPurpose: "Paper support confirmation",
    collectorName: "QA Collector"
  });
  assert.equal(readyOnly.length, 1);
  assert.equal(readyOnly[0].parsedSigner.otpVerified, false);
  assert.equal(readyOnly[0].parsedSigner.phoneOwnershipVerified, false);
  assert.equal(readyOnly[0].parsedSigner.emailOwnershipVerified, false);
  assert.equal(readyOnly[0].status, "Needs review");

  const withMissing = buildScanReviewItemsFromCsv({
    campaignId: "cmp-qa",
    fileName: "sheet.csv",
    preview,
    includeMissingPhone: true,
    consentPurpose: "Paper support confirmation"
  });
  assert.equal(withMissing.length, 2);
  assert.equal(withMissing[1].status, "Missing phone");
});

test("FC-UAT-008: ScansTab uses server-backed campaignTargetClient, not localStorage", () => {
  const scans = readFileSync(new URL("../src/pages/app/ScansTab.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(scans, /voiceup:fc-daily-target:/);
  assert.match(scans, /fetchCampaignDailyTarget/);
  assert.match(scans, /saveCampaignDailyTarget/);
});

test("FC-UAT-002: EN/HI/OR spreadsheetSetup accurately reflects CSV live and .xlsx guidance", () => {
  for (const lang of ["en", "hi", "or"]) {
    const loc = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${lang}.json`, import.meta.url), "utf8"));
    assert.match(loc.scans.import.spreadsheetSetup, /CSV/);
    assert.match(loc.scans.import.spreadsheetSetup, /\.xlsx/);
  }
});

test("FC-CRASH-02: buildFieldCollectionRoleDashboard ignores server audit rows without action string", () => {
  const dash = buildFieldCollectionRoleDashboard({
    roleView: "campaign_admin",
    viewerContext: { authorizedRole: "campaign_admin", actorUserId: "u-1" },
    campaignId: "cmp-qa",
    scanItems: [],
    supporters: [],
    outboxItems: [],
    auditLogs: [{ revision: 2, dailyTarget: 25, previousDailyTarget: 60 }],
    dailyTarget: 25
  });
  assert.equal(dash.auditHistory.length, 0);
});

test("CSV geography stays unverified and cannot set jurisdiction or canonical identity", () => {
  const preview = previewSupporterCsvImport({
    content: "Name,Phone,State,District,canonicalNodeId,officialCode,campaignId,selectedAuthorityId\nAsha,9876543210,Odisha,Impossible District,123,456,other,admin",
    existingSigners: [], existingScans: []
  });
  const [item] = buildScanReviewItemsFromCsv({ preview, fileName: "test.csv", campaignId: "qa", includeMissingPhone: false, consentPurpose: "review" });
  assert.equal(item.campaignId, "qa");
  assert.equal(item.status, "Needs review");
  assert.equal(item.parsedSigner.selectedAuthorityId, "");
  assert.equal(item.locationReference.verificationState, "unverified_observation");
  assert.equal(item.locationReference.provenance.source, "csv_import");
  assert.equal(item.locationReference.canonicalNodeId, null);
  assert.equal(item.locationReference.officialCode, null);
  assert.deepEqual(item.parsedSigner.locationReference, item.locationReference);
});
