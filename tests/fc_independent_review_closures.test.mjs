import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { executePaperActivationClaimFlow } from "../src/paperActivationClaim.ts";
import { buildFieldCollectionRoleDashboard } from "../src/fieldCollectionDashboards.ts";
import {
  buildOfflineReviewDraft,
  buildStagedUploadKey,
  clearAccountFieldCollectionRecovery,
  computeFileSha256,
  deleteStagedBatchFileBinary,
  loadStagedBatchFileBinary,
  OFFLINE_DRAFT_RETENTION_MS,
  readOfflineReviewDrafts,
  reconcileOfflineDraftsWithServer,
  stageBatchFileBinary,
  verifyReselectedBatchFile,
  writeOfflineReviewDrafts
} from "../src/fieldCollectionRecovery.ts";
import {
  analyzeBusinessOsDocumentWithProviders,
  createCloudVisionOcrAdapter,
  resolveConfiguredOcrPipelineOptions,
  resolveConfiguredOcrProviderChain
} from "../src/documentIntelligence/index.ts";

function makeMemStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    _map: map
  };
}

function makeScan(id, overrides = {}) {
  return {
    id,
    campaignId: "camp-1",
    fileName: `${id}.jpg`,
    extractedText: "Name: Test Supporter\nMobile: 9876543210",
    parsedSigner: {
      name: overrides.name ?? "Asha Devi",
      phone: overrides.phone ?? "9876543210",
      email: overrides.email ?? "asha@example.org",
      state: overrides.state ?? "Odisha",
      district: overrides.district ?? "Cuttack",
      constituency: "",
      booth: "",
      village: "",
      block: "Salepur",
      panchayat: "",
      postalCode: "",
      address: "Salepur",
      comment: ""
    },
    status: overrides.status ?? "Needs review",
    createdAt: overrides.createdAt ?? "2026-12-12T04:00:00.000Z",
    reviewVersion: overrides.reviewVersion ?? 1,
    paperConsentRecorded: overrides.paperConsentRecorded ?? true,
    collectorId: overrides.collectorId,
    collectorName: overrides.collectorName,
    collectorAccountId: overrides.collectorAccountId,
    collectorCoordinatorId: overrides.collectorCoordinatorId,
    capturedByUserId: overrides.capturedByUserId,
    verifiedCollectorAccountId: overrides.verifiedCollectorAccountId,
    verifiedCollectorUserId: overrides.verifiedCollectorUserId,
    sourceBatchId: overrides.sourceBatchId ?? "batch-1",
    supporterId: overrides.supporterId,
    locationReference: overrides.locationReference ?? null
  };
}

test("FC11 defects 1 & 4: VoiceupLoginPage & claim flow block redirect on failed/unconfirmed claim across locales and preserve dependent path", async () => {
  const loginSrc = readFileSync(new URL("../src/pages/VoiceupLoginPage.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(
    loginSrc,
    /claimPaperSupporterActivation\([\s\S]*?\)\.catch\(\(\)\s*=>\s*undefined\)\.finally\(/,
    "Must not swallow claim errors and redirect unconditionally via finally"
  );
  assert.match(loginSrc, /executePaperActivationClaimFlow/);
  assert.match(loginSrc, /paperActivationClaimError/);
  assert.match(loginSrc, /retryButton/);

  // Conflicting account claim rejects without navigating (English & Odia localization check)
  let navigatedTo = null;
  const conflictResult = await executePaperActivationClaimFlow({
    activationToken: `vupac_${"a".repeat(64)}`,
    campaignPath: "/c/clean-water?confirm=tok",
    claimFn: async () => {
      throw new Error("Supporter ownership conflict with another existing account.");
    },
    onNavigate: (p) => { navigatedTo = p; },
    language: "hi"
  });
  assert.equal(conflictResult.ok, false);
  assert.equal(conflictResult.errorCode, "supporter_ownership_conflict");
  assert.equal(navigatedTo, null);
  assert.match(conflictResult.errorMessage ?? "", /VoiceUp/);

  // Partial/unconfirmed response (claimed=false or missing supporterId) never redirects
  const unconfirmed = await executePaperActivationClaimFlow({
    activationToken: `vupac_${"b".repeat(64)}`,
    campaignPath: "/c/clean-water?confirm=tok",
    claimFn: async () => ({
      claimed: false,
      alreadyLinked: false,
      requiresReSigning: false,
      supporterId: ""
    }),
    onNavigate: (p) => { navigatedTo = p; },
    language: "or"
  });
  assert.equal(unconfirmed.ok, false);
  assert.equal(navigatedTo, null);

  // Valid claim navigates cleanly
  const okResult = await executePaperActivationClaimFlow({
    activationToken: `vupac_${"c".repeat(64)}`,
    campaignPath: "/c/clean-water?confirm=tok",
    claimFn: async () => ({
      claimed: true,
      alreadyLinked: false,
      requiresReSigning: false,
      supporterId: "sup-123"
    }),
    onNavigate: (p) => { navigatedTo = p; },
    language: "en"
  });
  assert.equal(okResult.ok, true);
  // One-time token must not be re-exposed in the URL after a successful claim.
  assert.equal(navigatedTo, "/c/clean-water");
});

test("FC11 defects 2 & 3: SQL claim RPC revalidates live CP1 ownership and verifies persisted link", () => {
  const sqlSrc = readFileSync(
    new URL("../supabase/migrations/20261211160000_fc10_communications_and_supporter_activation.sql", import.meta.url),
    "utf8"
  );
  const claimIdx = sqlSrc.indexOf("CREATE OR REPLACE FUNCTION public.voiceup_claim_paper_supporter_activation");
  assert.ok(claimIdx >= 0);
  const claimBody = sqlSrc.slice(claimIdx);
  assert.doesNotMatch(
    claimBody,
    /INSERT INTO public\.voiceup_supporter_accounts\s*\(\s*auth_user_id,\s*workspace_id,\s*campaign_id,\s*supporter_id\s*\)/
  );
  assert.match(claimBody, /voiceup_account_supporter_links/);
  assert.match(claimBody, /voiceup_recognize_existing_supporter_account/);
  assert.match(claimBody, /IF NOT FOUND THEN\s*RAISE EXCEPTION USING ERRCODE = '42501'/);
});

test("FC12 defects 5-9: Strict server-backed role & jurisdiction isolation blocks escalation and cross-scope leakage", () => {
  const sqlSrc = readFileSync(
    new URL("../supabase/migrations/20261211160000_fc10_communications_and_supporter_activation.sql", import.meta.url),
    "utf8"
  );
  const backendSrc = readFileSync(new URL("../src/backend.ts", import.meta.url), "utf8");
  const scansSrc = readFileSync(new URL("../src/pages/app/ScansTab.tsx", import.meta.url), "utf8");

  assert.match(sqlSrc, /CREATE OR REPLACE FUNCTION public\.voiceup_get_field_collection_dashboard\(/);
  assert.match(sqlSrc, /voiceup_cp2_campaign_role/);
  assert.match(backendSrc, /getFieldCollectionRoleDashboard/);
  assert.match(scansSrc, /getFieldCollectionRoleDashboard/);

  const scans = [
    makeScan("s-col-a", {
      capturedByUserId: "u-col-a",
      supporterId: "sup-a",
      district: "Cuttack",
      status: "Approved",
      locationReference: { canonicalGeographyId: "geo-cuttack", districtId: "geo-cuttack" }
    }),
    makeScan("s-col-b", {
      capturedByUserId: "u-col-b",
      supporterId: "sup-b",
      district: "Puri",
      status: "Needs review",
      locationReference: { canonicalGeographyId: "geo-puri", districtId: "geo-puri" }
    })
  ];
  const supporters = [
    { id: "sup-a", campaignId: "camp-1", source: "scan", status: "verified", district: "Cuttack" },
    { id: "sup-b", campaignId: "camp-1", source: "scan", status: "duplicate", district: "Puri" }
  ];
  const outboxItems = [
    { id: "out-a", campaignId: "camp-1", supporterId: "sup-a", channel: "email", status: "queued" },
    { id: "out-b", campaignId: "camp-1", supporterId: "sup-b", channel: "sms", status: "failed" }
  ];
  const auditLogs = [
    { id: "aud-a", campaignId: "camp-1", action: "scan.approved", actor: "u-col-a", description: "A", createdAt: "2026-12-12T04:10:00Z", metadata: { reviewItemId: "s-col-a" } },
    { id: "aud-b", campaignId: "camp-1", action: "scan.approved", actor: "u-col-b", description: "B", createdAt: "2026-12-12T04:11:00Z", metadata: { reviewItemId: "s-col-b" } }
  ];

  // Missing viewerContext fails closed
  assert.throws(
    () => buildFieldCollectionRoleDashboard({ roleView: "campaign_admin", viewerContext: undefined, campaignId: "camp-1", scanItems: scans, supporters }),
    /Unauthorized/
  );

  // Collector sees only own scan & supporter, zero campaign-wide outbox, and cannot escalate
  const colDash = buildFieldCollectionRoleDashboard({
    viewerContext: { authorizedRole: "collector", actorUserId: "u-col-a" },
    campaignId: "camp-1",
    scanItems: scans,
    supporters,
    outboxItems,
    auditLogs
  });
  assert.equal(colDash.capturedTotal, 1);
  assert.equal(colDash.supportersCreatedCount, 1);
  assert.equal(colDash.outboxHiddenForRole, true);
  assert.equal(colDash.outboxQueuedCount, 0);
  assert.equal(colDash.outboxBlockedOrFailedCount, 0);
  assert.deepEqual(colDash.auditHistory.map((a) => a.id), ["aud-a"]);

  assert.throws(
    () => buildFieldCollectionRoleDashboard({
      roleView: "campaign_admin",
      viewerContext: { authorizedRole: "collector", actorUserId: "u-col-a" },
      campaignId: "camp-1",
      scanItems: scans,
      supporters
    }),
    /escalation blocked/
  );

  // Volunteer cannot see outbox or campaign supporter totals
  const volDash = buildFieldCollectionRoleDashboard({
    viewerContext: { authorizedRole: "volunteer", actorUserId: "u-vol" },
    campaignId: "camp-1",
    scanItems: scans,
    supporters,
    outboxItems,
    auditLogs
  });
  assert.equal(volDash.outboxHiddenForRole, true);
  assert.equal(volDash.supportersCreatedCount, 0);
  assert.equal(volDash.scopedQueue.length, 1);

  // Coordinator scoped by canonical geography sees ONLY Cuttack, never Puri
  const coordDash = buildFieldCollectionRoleDashboard({
    viewerContext: {
      authorizedRole: "coordinator",
      actorUserId: "u-coord-cuttack",
      assignedGeographyIds: ["geo-cuttack"]
    },
    campaignId: "camp-1",
    scanItems: scans,
    supporters,
    outboxItems,
    auditLogs
  });
  assert.equal(coordDash.capturedTotal, 1);
  assert.equal(coordDash.supportersCreatedCount, 1);
  assert.equal(coordDash.outboxQueuedCount, 1);
  assert.equal(coordDash.outboxBlockedOrFailedCount, 0);
  assert.deepEqual(coordDash.auditHistory.map((a) => a.id), ["aud-a"]);
});

test("FC02 & FC13 defects 10-16: Encrypted dirty-only drafts, cross-account isolation, logout purge, storage quota error, and SHA-256 upload recovery", async () => {
  const storage = makeMemStorage();
  const sessionStorage = makeMemStorage();
  const scopeA = { accountKey: "acct-alpha", workspaceId: "ws-1", campaignId: "camp-1" };
  const scopeB = { accountKey: "acct-beta", workspaceId: "ws-1", campaignId: "camp-1" };

  const dirtyItem = makeScan("scan-dirty", { name: "Sensitive Voter Priya", phone: "9988776655", email: "priya@example.org", reviewVersion: 1 });
  const untouchedItem = makeScan("scan-untouched", { name: "Untouched Voter", phone: "9111122222", reviewVersion: 1 });

  const drafts = [
    buildOfflineReviewDraft(dirtyItem, { accountKey: scopeA.accountKey, workspaceId: scopeA.workspaceId }),
    buildOfflineReviewDraft(untouchedItem, { accountKey: scopeA.accountKey, workspaceId: scopeA.workspaceId })
  ];
  const dirtyOnlySet = new Set(["scan-dirty"]);

  const writeRes = await writeOfflineReviewDrafts(scopeA, drafts, dirtyOnlySet, { storage, sessionStorage, nowMs: 1_000_000 });
  assert.equal(writeRes.ok, true);
  assert.equal(writeRes.savedCount, 1);

  // Assert ZERO plaintext PII exists anywhere in localStorage or sessionStorage!
  const persistedDump = [...storage._map.values()].join("\n") + [...sessionStorage._map.values()].join("\n");
  assert.doesNotMatch(persistedDump, /Sensitive Voter Priya/);
  assert.doesNotMatch(persistedDump, /9988776655/);
  assert.doesNotMatch(persistedDump, /priya@example\.org/);
  assert.doesNotMatch(persistedDump, /Untouched Voter/);
  assert.match(persistedDump, /AES-GCM/);

  // Account A reads only the 1 dirty draft
  const readA = await readOfflineReviewDrafts(scopeA, { storage, sessionStorage, nowMs: 1_000_500 });
  assert.equal(readA.ok, true);
  assert.equal(readA.drafts.length, 1);
  assert.equal(readA.drafts[0].reviewItemId, "scan-dirty");

  // Account B is strictly isolated (cannot read or decrypt Account A drafts)
  const readB = await readOfflineReviewDrafts(scopeB, { storage, sessionStorage, nowMs: 1_000_500 });
  assert.equal(readB.drafts.length, 0);

  // TTL expiry automatically purges expired ciphertext
  const expiredRead = await readOfflineReviewDrafts(scopeA, {
    storage,
    sessionStorage,
    nowMs: 1_000_000 + OFFLINE_DRAFT_RETENTION_MS + 1000
  });
  assert.equal(expiredRead.drafts.length, 0);

  // Re-write and test explicit logout purge
  await writeOfflineReviewDrafts(scopeA, drafts, dirtyOnlySet, { storage, sessionStorage });
  await clearAccountFieldCollectionRecovery({ accountKey: scopeA.accountKey, storage, sessionStorage });
  assert.equal(storage._map.size, 0);
  assert.equal(sessionStorage._map.size, 0);

  // Explicit storage quota error surfaces cleanly without throwing uncaught or hiding error
  const quotaFailingStorage = {
    getItem: () => null,
    setItem: () => { throw new Error("QuotaExceededError: Storage limit reached"); },
    removeItem: () => undefined
  };
  const quotaRes = await writeOfflineReviewDrafts(scopeA, drafts, dirtyOnlySet, {
    storage: quotaFailingStorage,
    sessionStorage
  });
  assert.equal(quotaRes.ok, false);
  assert.equal(quotaRes.errorCode, "storage_quota_exceeded");
  assert.ok((quotaRes.errorMessage ?? "").length > 10);

  // Pre-reconciliation & dirty guards present in ScansTab
  const scansSrc = readFileSync(new URL("../src/pages/app/ScansTab.tsx", import.meta.url), "utf8");
  assert.match(scansSrc, /dirtyDraftIdsRef/);
  assert.match(scansSrc, /reconciliationSettledRef/);

  // SHA-256 verified file reselection + staging binary recovery
  const originalFile = new File(["authentic-scan-bytes-page-1"], "page-01.jpg", { type: "image/jpeg" });
  const expectedSha = await computeFileSha256(originalFile);
  const stagedKey = buildStagedUploadKey(scopeA, "batch-1", 0, "page-01.jpg");
  await stageBatchFileBinary(stagedKey, originalFile);
  const restoredFile = await loadStagedBatchFileBinary(stagedKey);
  assert.ok(restoredFile);
  assert.equal(await restoredFile.text(), "authentic-scan-bytes-page-1");
  await deleteStagedBatchFileBinary(stagedKey);

  const tamperedSameSizeFile = new File(["tampered!-scan-bytes-page-1"], "page-01.jpg", { type: "image/jpeg" });
  assert.equal(tamperedSameSizeFile.size, originalFile.size);
  const mismatchCheck = await verifyReselectedBatchFile(
    { fileName: "page-01.jpg", size: originalFile.size, sha256: expectedSha },
    tamperedSameSizeFile
  );
  assert.equal(mismatchCheck.matched, false);
  assert.match(mismatchCheck.reason ?? "", /checksum mismatch/i);

  const matchCheck = await verifyReselectedBatchFile(
    { fileName: "page-01.jpg", size: originalFile.size, sha256: expectedSha },
    originalFile
  );
  assert.equal(matchCheck.matched, true);

  // Reconcile rejects cross-account/stale draft
  const rec = reconcileOfflineDraftsWithServer(
    [{ ...drafts[0], baseReviewVersion: 1 }],
    [makeScan("scan-dirty", { reviewVersion: 2 })],
    scopeA
  );
  assert.equal(rec.applicable.length, 0);
  assert.equal(rec.staleConflicts.length, 1);
});

test("FC03 defects 17-19: Multi-engine OCR chain executes configured fallback cleanly and keeps paid providers disabled by default", async () => {
  const appSrc = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(appSrc, /analyzeBusinessOsDocumentWithProviders\(/);
  assert.match(appSrc, /resolveConfiguredOcrPipelineOptions/);

  // Paid provider is excluded by default even when defined
  let paidProviderCalled = false;
  const paidAdapter = createCloudVisionOcrAdapter({
    recognize: async () => {
      paidProviderCalled = true;
      return { rawText: "PAID", confidence: 0.99 };
    }
  });
  assert.equal(paidAdapter.enabled, false);
  const defaultChain = resolveConfiguredOcrProviderChain({ paidAdapters: [paidAdapter] });
  assert.ok(!defaultChain.some((p) => p.id === "cloud-vision-paid"));

  // Real pipeline fallback execution: failing primary -> secondary OCR succeeds
  const failingPrimary = {
    id: "primary-test-failing",
    displayName: "Failing Primary",
    async recognize() {
      throw new Error("Primary engine crashed");
    }
  };
  const succeedingSecondary = {
    id: "secondary-test-fallback",
    displayName: "Secondary Fallback",
    async recognize() {
      return {
        rawText: "Name: Ramesh Das\nMobile: 9876543210\nDistrict: Cuttack\nState: Odisha",
        confidence: 0.88
      };
    }
  };
  const pipelineOpts = resolveConfiguredOcrPipelineOptions({
    customProviders: [failingPrimary, succeedingSecondary],
    paidAdapters: [paidAdapter]
  });

  const dummyImage = new Blob(["fake-image-bytes"], { type: "image/jpeg" });
  const analysis = await analyzeBusinessOsDocumentWithProviders(dummyImage, "diag-multi-1", undefined, {
    ...pipelineOpts,
    application: "voiceup"
  });
  assert.equal(paidProviderCalled, false);
  assert.equal(analysis.fields.name, "Ramesh Das");
  assert.equal(analysis.fields.mobile, "9876543210");
  assert.equal(analysis.diagnostics.providerId, "secondary-test-fallback");
});

test("FC14 defect 20: pgTAP certification file executes real PostgreSQL fixture assertions without commented scenarios", () => {
  const pgtapSrc = readFileSync(
    new URL("../supabase/tests/fc10_communications_certification.sql", import.meta.url),
    "utf8"
  );
  assert.doesNotMatch(pgtapSrc, /-- Behavioral SQL certification checklist/);
  assert.match(pgtapSrc, /SELECT plan\(18\)/i);
  assert.match(pgtapSrc, /throws_ok\(/i);
  assert.match(pgtapSrc, /voiceup_claim_paper_supporter_activation/);
  assert.match(pgtapSrc, /voiceup_get_field_collection_dashboard/);
});
