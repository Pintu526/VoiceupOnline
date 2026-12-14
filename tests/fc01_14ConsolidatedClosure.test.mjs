import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  getCampaignLoginPath,
  getCampaignPublicPath,
  readCampaignAuthContext,
  readPaperActivationTokenFromSearch,
  sanitizeVoiceupLoginReturnPath
} from "../src/campaignAuthContext.ts";
import {
  analyzeBusinessOsDocumentWithProviders,
  computeManualAiConflictPreview,
  createDocumentLanguageRegistry,
  defaultDocumentLanguagePacks,
  englishDocumentLanguagePack,
  extractStructuredDocumentFields,
  hindiDocumentLanguagePack,
  manualAiBatchExtractionPrompt,
  normalizeDocumentText,
  normalizeIndicNumerals,
  odiaDocumentLanguagePack,
  parseManualAiBatchImport,
  preprocessDocumentImage
} from "../src/documentIntelligence/index.ts";
import {
  buildFieldCollectionRoleDashboard,
  paginateFieldCollectionList
} from "../src/fieldCollectionDashboards.ts";
import {
  buildOfflineReviewDraft,
  readOfflineReviewDrafts,
  readResumableBatch,
  reconcileOfflineDraftsWithServer,
  writeOfflineReviewDrafts,
  writeResumableBatch
} from "../src/fieldCollectionRecovery.ts";
import { paperReviewCopy } from "../src/paperScanCapture.ts";

function makeMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) { return store.has(key) ? store.get(key) : null; },
    setItem(key, value) { store.set(key, String(value)); },
    removeItem(key) { store.delete(key); }
  };
}

function makeScan(id, extra = {}) {
  return {
    id,
    campaignId: "camp-1",
    fileName: `${id}.jpg`,
    filePath: `ws-1/camp-1/batch-1/${id}/doc.jpg`,
    extractedText: "",
    parsedSigner: {
      name: "Mina Das",
      email: "",
      phone: "9876543210",
      whatsappNumber: "",
      telegramHandle: "",
      otpVerified: false,
      selectedAuthorityId: "",
      selectedAuthorityName: "",
      country: "India",
      state: "Odisha",
      district: "Puri",
      block: "Pipili",
      panchayat: "Pipili GP",
      address: "Main Road",
      postalCode: "752104",
      comment: ""
    },
    status: "Needs review",
    createdAt: "2026-12-12T05:00:00.000Z",
    reviewVersion: 1,
    sourceBatchId: "batch-2026-12-12",
    collectorId: "col-1",
    collectorName: "Sita Collector",
    paperConsentRecorded: true,
    ...extra
  };
}

// ---- FC01: Image preprocessing validation & contrast/crop/deskew contracts ----

test("FC01: preprocessDocumentImage enforces rotation & deskew bounds cleanly", async () => {
  const sample = new File(["jpgdata"], "sheet.jpg", { type: "image/jpeg" });
  const untouched = await preprocessDocumentImage(sample, 0, { autoEnhanceContrast: false });
  assert.equal(untouched, sample);

  await assert.rejects(
    preprocessDocumentImage(sample, 45),
    /multiple of 90/
  );
  await assert.rejects(
    preprocessDocumentImage(sample, 0, { deskewDegrees: 22 }),
    /within \[-15, \+15\]/
  );
});

// ---- FC03 & FC05 & Business OS Reusability ----

test("FC03 & FC05: normalizes Hindi/Odia numerals and mixed-language OCR labels and reuses multi-engine Document Intelligence", async () => {
  assert.equal(normalizeIndicNumerals("९८७६५४३२१०"), "9876543210");
  assert.equal(normalizeIndicNumerals("୯୮୭୬୫୪୩୨୧୦"), "9876543210");

  const normMixed = normalizeDocumentText(
    "नाम: आशा देवी\nମୋବାଇଲ୍: ୯୮୭୬୫୪୩୨୧୦\nDistrict: Puri\nState: Odisha",
    [...defaultDocumentLanguagePacks]
  );
  assert.equal(normMixed.changes.includes("normalized_indic_numerals"), true);

  const registry = createDocumentLanguageRegistry();
  assert.ok(registry.en && registry.hi && registry.or);

  const extracted = extractStructuredDocumentFields(normMixed.normalizedText, {
    languagePacks: [englishDocumentLanguagePack, hindiDocumentLanguagePack, odiaDocumentLanguagePack],
    referenceData: { states: ["Odisha"], districtsByState: { Odisha: ["Puri"] } },
    providerConfidence: 88
  });
  assert.equal(extracted.fields.name, "आशा देवी");
  assert.equal(extracted.fields.mobile, "9876543210");
  assert.equal(extracted.fields.district, "Puri");
  assert.equal(extracted.fields.state, "Odisha");

  // Multi-engine fallback + Engine/TopicWise/Goudhan profile reuse without paid API dependency
  const imgBlob = new Blob(["test-image"], { type: "image/png" });
  const failingEngine = {
    id: "primary-offline",
    displayName: "Primary Offline OCR",
    async recognize() { throw new Error("Primary engine unavailable"); }
  };
  const workingEngine = {
    id: "fallback-local",
    displayName: "Fallback Local OCR",
    async recognize() {
      return {
        rawText: "Name: Ramesh Behera\nMobile: 9876543211\nVillage: Pipili\nDistrict: Puri\nState: Odisha",
        confidence: 91
      };
    }
  };

  for (const appName of ["voiceup", "topicwise", "goudhan", "engine"]) {
    const analysis = await analyzeBusinessOsDocumentWithProviders(imgBlob, `diag-${appName}`, undefined, {
      provider: failingEngine,
      fallbackProviders: [workingEngine],
      application: appName
    });
    assert.equal(analysis.fields.name, "Ramesh Behera");
    assert.equal(analysis.fields.mobile, "9876543211");
    assert.equal(analysis.diagnostics.providerId, "fallback-local");
  }
});

// ---- FC04: Free ChatGPT / Gemini Batch Structured Extraction ----

test("FC04: free ChatGPT/Gemini single and batch JSON import enforces schema, 30-row cap, and conflict preview", () => {
  assert.match(manualAiBatchExtractionPrompt, /up to 30/i);

  const batchJson = JSON.stringify([
    { name: "Rani Patra", mobile: "9876543210", village: "Pipili", district: "Puri", state: "Odisha" },
    { name: "Hari Sahu", mobile: "9876501234", village: "", district: "Puri", state: "Odisha" }
  ]);
  const parsed = parseManualAiBatchImport(batchJson);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, "Rani Patra");
  assert.equal(parsed[1].village, undefined);

  assert.throws(
    () => parseManualAiBatchImport(JSON.stringify(Array.from({ length: 31 }, () => ({ name: "X" })))),
    /1 to 30/
  );
  assert.throws(
    () => parseManualAiBatchImport(JSON.stringify([{ name: "X", consentAccepted: true }])),
    /Invalid extraction/
  );

  const preview = computeManualAiConflictPreview(
    { name: "Existing Human Name", mobile: "" },
    parsed[0]
  );
  assert.equal(preview.find((entry) => entry.field === "name")?.action, "conflict");
  assert.equal(preview.find((entry) => entry.field === "mobile")?.action, "fill");
});

// ---- FC02 & FC13: Resumable Batch, Offline Recovery & Concurrent Version Protection ----

test("FC02 & FC13: offline drafts strip unsafe base64 evidence and never overwrite newer server review revisions", async () => {
  const storage = makeMemoryStorage();
  const dirtyScan = makeScan("scan-1", {
    reviewVersion: 1,
    parsedSigner: {
      ...makeScan("scan-1").parsedSigner,
      scanFileUrl: "data:image/jpeg;base64,SECRET",
      scanFilePath: "../../escape.jpg"
    }
  });
  const scope = { accountKey: "acct-1", workspaceId: "ws-1", campaignId: "camp-1" };
  const draft = buildOfflineReviewDraft(dirtyScan, {
    accountKey: scope.accountKey,
    workspaceId: scope.workspaceId,
    now: "2026-12-12T05:10:00.000Z"
  });
  assert.equal(draft.parsedSigner.scanFileUrl, undefined);
  assert.equal(draft.parsedSigner.scanFilePath, undefined);

  const storageMap = new Map();
  const encryptedStore = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => { storageMap.set(k, String(v)); },
    removeItem: (k) => { storageMap.delete(k); },
    get length() { return storageMap.size; },
    key: (i) => [...storageMap.keys()][i] ?? null
  };
  const sessionStore = {
    _m: new Map(),
    getItem: (k) => sessionStore._m.get(k) ?? null,
    setItem: (k, v) => { sessionStore._m.set(k, String(v)); },
    removeItem: (k) => { sessionStore._m.delete(k); },
    get length() { return sessionStore._m.size; },
    key: (i) => [...sessionStore._m.keys()][i] ?? null
  };

  const writeRes = await writeOfflineReviewDrafts(
    scope,
    [draft],
    new Set(["scan-1"]),
    { storage: encryptedStore, sessionStorage: sessionStore }
  );
  assert.equal(writeRes.ok, true);
  assert.equal(writeRes.savedCount, 1);

  const readRes = await readOfflineReviewDrafts(scope, { storage: encryptedStore, sessionStorage: sessionStore });
  assert.equal(readRes.ok, true);
  assert.equal(readRes.drafts.length, 1);

  const serverItems = [
    makeScan("scan-1", { reviewVersion: 2 }), // Concurrent edit bumped version on server!
    makeScan("scan-2", { reviewVersion: 1 })
  ];
  const draft2 = buildOfflineReviewDraft(
    makeScan("scan-2", { reviewVersion: 1 }),
    { accountKey: scope.accountKey, workspaceId: scope.workspaceId, now: "2026-12-12T05:11:00.000Z" }
  );
  const reconciled = reconcileOfflineDraftsWithServer([draft, draft2], serverItems, scope);
  assert.equal(reconciled.applicable.length, 1);
  assert.equal(reconciled.applicable[0].reviewItemId, "scan-2");
  assert.equal(reconciled.staleConflicts.length, 1);
  assert.equal(reconciled.staleConflicts[0].reviewItemId, "scan-1");
  assert.equal(reconciled.staleConflicts[0].serverVersion, 2);

  // Resumable batch queue persists cleanly
  writeResumableBatch(scope, {
    accountKey: scope.accountKey,
    workspaceId: scope.workspaceId,
    campaignId: "camp-1",
    sourceBatchId: "batch-daily-1",
    paused: true,
    updatedAt: "2026-12-12T05:12:00.000Z",
    files: [{ fileName: "page-01.jpg", size: 12345, sha256: "abc", stagedInIndexedDb: false, recoveryMode: "reselect_required", status: "pending" }]
  }, storage);
  const restoredBatch = readResumableBatch(scope, storage);
  assert.equal(restoredBatch?.paused, true);
  assert.equal(restoredBatch?.files.length, 1);
});

// ---- FC11: Supporter Activation Login & Ownership Claim Continuity Without Re-Signing ----

test("FC11: campaign auth context safely carries valid vupac activation tokens across login without open redirects", () => {
  const token = `vupac_${"f".repeat(64)}`;
  const ctx = readCampaignAuthContext(`?campaign=clean-water&campaignId=camp-1&confirm=${token}`);
  assert.deepEqual(ctx, { campaignId: "camp-1", campaignSlug: "clean-water", confirmToken: token });

  const loginUrl = getCampaignLoginPath(ctx);
  assert.equal(readPaperActivationTokenFromSearch(loginUrl.split("?")[1]), token);
  assert.equal(getCampaignPublicPath(ctx), `/c/clean-water?confirm=${token}`);
  assert.equal(sanitizeVoiceupLoginReturnPath(loginUrl), loginUrl);

  // Reject malformed token or extra open-redirect parameter
  assert.equal(sanitizeVoiceupLoginReturnPath(`/login?campaign=clean-water&campaignId=camp-1&next=https://evil.test`), "/login");
  assert.equal(readPaperActivationTokenFromSearch("?confirm=invalid"), "");
});

// ---- FC12 & FC14: Collector, Volunteer, Coordinator, Admin Dashboards & Pagination & Parity ----

test("FC12 & FC14: builds scoped Collector/Volunteer/Coordinator/Admin dashboards, audit slices, pagination, and EN/HI/OR parity", () => {
  const scans = [
    makeScan("s1", { status: "Approved", collectorId: "col-a", collectorName: "Asha", capturedByUserId: "u-col-a", collectorCoordinatorId: "coord-1", district: "Cuttack", collectorVerificationStatus: "verified_authenticated_collector", sourceBatchId: "b1", createdAt: "2026-12-12T04:00:00Z" }),
    makeScan("s2", { status: "Needs review", collectorId: "col-b", collectorName: "Bikash", capturedByUserId: "u-col-b", collectorCoordinatorId: "coord-1", district: "Cuttack", collectorVerificationStatus: "reviewer_attested_collector_assignment", sourceBatchId: "b1", createdAt: "2026-12-12T04:05:00Z", paperConsentRecorded: false }),
    makeScan("s3", { status: "Rejected", collectorId: "col-a", collectorName: "Asha", capturedByUserId: "u-col-a", collectorCoordinatorId: "coord-1", district: "Cuttack", collectorVerificationStatus: "reported_unverified", sourceBatchId: "b2", createdAt: "2026-12-11T04:00:00Z" })
  ];
  const supporters = [
    { id: "sup-1", campaignId: "camp-1", source: "scan", status: "verified" },
    { id: "sup-2", campaignId: "camp-1", source: "scan", status: "duplicate" }
  ];
  const auditLogs = [
    { id: "a1", action: "scan.approved", actor: "u1", campaignId: "camp-1", description: "Approved s1", createdAt: "2026-12-12T04:10:00Z" },
    { id: "a2", action: "auth.login", actor: "u1", description: "Login", createdAt: "2026-12-12T04:00:00Z" }
  ];

  const collectorDash = buildFieldCollectionRoleDashboard({
    roleView: "collector",
    viewerContext: { authorizedRole: "collector", actorUserId: "u-col-a" },
    campaignId: "camp-1",
    scanItems: scans,
    supporters,
    auditLogs,
    collectorFilter: "col-a",
    nowIso: "2026-12-12T06:00:00Z"
  });
  assert.equal(collectorDash.capturedTotal, 2);
  assert.equal(collectorDash.todayCapturedCount, 1);

  const volunteerDash = buildFieldCollectionRoleDashboard({
    roleView: "volunteer",
    viewerContext: { authorizedRole: "volunteer", actorUserId: "u1" },
    campaignId: "camp-1",
    scanItems: scans,
    supporters,
    auditLogs,
    nowIso: "2026-12-12T06:00:00Z"
  });
  assert.equal(volunteerDash.scopedQueue.length, 1);
  assert.equal(volunteerDash.auditHistory.length, 1);
  assert.equal(volunteerDash.auditHistory[0].id, "a1");

  const coordDash = buildFieldCollectionRoleDashboard({
    roleView: "coordinator",
    viewerContext: { authorizedRole: "coordinator", coordinatorId: "coord-1", assignedJurisdiction: { district: "Cuttack" } },
    campaignId: "camp-1",
    scanItems: scans,
    supporters,
    auditLogs,
    nowIso: "2026-12-12T06:00:00Z"
  });
  assert.equal(coordDash.collectorBreakdown.length, 2);
  assert.equal(coordDash.batchBreakdown.length, 2);
  assert.equal(coordDash.verifiedCollectorCount, 1);
  assert.equal(coordDash.reviewerAttestedCount, 1);

  // Pagination handles 100+ items in 25-row pages cleanly
  const page2 = paginateFieldCollectionList(Array.from({ length: 60 }, (_, i) => i + 1), 2, 25);
  assert.equal(page2.page, 2);
  assert.equal(page2.totalPages, 3);
  assert.equal(page2.items.length, 25);
  assert.equal(page2.items[0], 26);

  // Complete EN / HI / OR copy parity for FC01-FC14 additions
  const requiredKeys = [
    "offlineBanner", "restoreDraftsLabel", "discardDraftsLabel", "staleDraftSkippedLabel",
    "autoEnhanceLabel", "rotateLeftLabel", "pauseBatchLabel", "resumeBatchLabel",
    "sideBySideHeading", "keyboardShortcutsHint", "conflictAlertLabel",
    "roleDashboardHeading", "collectorViewLabel", "volunteerViewLabel",
    "coordinatorViewLabel", "adminViewLabel", "dailyTargetLabel", "auditHistoryHeading"
  ];
  for (const lang of ["en", "hi", "or"]) {
    for (const k of requiredKeys) {
      assert.ok(typeof paperReviewCopy[lang][k] === "string" && paperReviewCopy[lang][k].length > 0, `${lang}.${k}`);
    }
  }
});

test("FC01-FC14 integrated UI & routing checks (ScansTab, AppShell, PublicCampaignPage, VoiceupLoginPage)", () => {
  const scansTab = readFileSync(new URL("../src/pages/app/ScansTab.tsx", import.meta.url), "utf8");
  const shell = readFileSync(new URL("../src/layouts/AppShell.tsx", import.meta.url), "utf8");
  const publicPage = readFileSync(new URL("../src/pages/PublicCampaignPage.tsx", import.meta.url), "utf8");
  const loginPage = readFileSync(new URL("../src/pages/VoiceupLoginPage.tsx", import.meta.url), "utf8");

  assert.match(scansTab, /field-collection-split-review/);
  assert.match(scansTab, /handleReviewKeyboard/);
  assert.match(scansTab, /autoEnhanceContrast/);
  assert.match(scansTab, /parseManualAiBatchImport/);
  assert.match(scansTab, /buildFieldCollectionRoleDashboard/);
  assert.match(scansTab, /reconcileOfflineDraftsWithServer/);
  assert.match(scansTab, /files\.length > 30/);
  assert.match(shell, /auditLogs=\{auditLogs\}/);
  assert.match(publicPage, /confirmToken: paperActivationToken/);
  assert.match(loginPage, /executePaperActivationClaimFlow/);
  assert.match(loginPage, /claimFn:\s*claimPaperSupporterActivation/);
});
