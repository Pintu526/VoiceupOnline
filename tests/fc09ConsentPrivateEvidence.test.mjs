import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  executeCoordinatedApprovalReconciliation,
  SerializedApprovalSyncQueue
} from "../src/fieldCollectionApprovalCoordinator.ts";
import { reconcileWorkspaceSaveBaseline } from "../src/workspaceBaselineSync.ts";
import {
  WorkspaceContextSaveQueue,
  WorkspaceEditingContextCoordinator,
  WorkspaceEditingContextError
} from "../src/workspaceEditingContext.ts";
import {
  buildStructuredPaperConsent,
  doesPaperLocationSatisfyCanonicalJurisdiction,
  hasCompletePaperConsent,
  isSafePrivateStorageKey,
  paperReviewCopy,
  resolveCampaignPaperConsentPolicy,
  stripInlinePaperEvidence,
  updatePaperScanDraft,
  uploadPrivatePaperCapture
} from "../src/paperScanCapture.ts";
import {
  sanitizePaperReviewPayload,
  sanitizePaperSupporterFields
} from "../src/scanApproval.ts";

const timestamp = "2026-12-11T15:00:00.000Z";

function makeScan(id = "scan-1", extra = {}) {
  return {
    id,
    campaignId: "camp-1",
    fileName: "form-01.jpg",
    filePath: "ws-1/camp-1/batch-1/scan-1/1700000000-form-01.jpg",
    extractedText: "Name: Mina Das",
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
    createdAt: timestamp,
    reviewVersion: 1,
    collectorId: "col-77",
    collectorName: "Ramesh Collector",
    paperConsentRecorded: true,
    consentPurpose: "Petition submission",
    consentCapturedAt: timestamp,
    smsConsent: true,
    whatsappConsent: false,
    noOngoingCommunications: false,
    ...extra
  };
}

// ---- PART A: Residual FC08 Coordinator & Live Client State Closure Tests ----

test("Part A: executeCoordinatedApprovalReconciliation uses live client state including concurrent edits during async approval and snapshot read", async () => {
  const coordinator = new WorkspaceEditingContextCoordinator();
  const saveQueue = new WorkspaceContextSaveQueue();
  const approvalQueue = new SerializedApprovalSyncQueue();
  const baselines = new Map();
  const identity = {
    workspaceId: "ws-1",
    selectedWorkspaceId: "ws-1",
    principalId: "reviewer-1",
    customerSessionToken: ""
  };
  const ctx = coordinator.activate(coordinator.beginLoad(), identity);

  const initialState = {
    organization: { id: "ws-1", name: "VoiceUp" },
    campaigns: [{ id: "camp-1", title: "Initial Title", goal: 100 }],
    authorities: [],
    signers: [{ id: "sup-existing", campaignId: "camp-1", name: "Existing", source: "online", status: "verified" }],
    scanItems: [makeScan("scan-1"), makeScan("scan-2")],
    locationOverrides: {},
    locationDeletions: {},
    auditLogs: []
  };

  baselines.set(ctx.contextId, {
    serverState: structuredClone(initialState),
    clientState: structuredClone(initialState),
    updatedAt: "2026-12-11T15:00:00.000Z"
  });

  // Live React state ref starts at initialState, then mutates DURING async RPC AND DURING async readSnapshot
  let liveClientState = structuredClone(initialState);
  liveClientState.campaigns[0].title = "Edited During Batch RPC";
  liveClientState.scanItems[1].parsedSigner.name = "Edited Unapproved Scan 2";

  const serverSnapshotState = structuredClone(initialState);
  serverSnapshotState.campaigns[0].goal = 500;
  serverSnapshotState.scanItems[0].status = "Approved";
  serverSnapshotState.scanItems[0].supporterId = "sup-scan-1";
  serverSnapshotState.signers.push({
    id: "sup-scan-1",
    campaignId: "camp-1",
    name: "Mina Das",
    source: "scan",
    status: "pending",
    sourceScanItemId: "scan-1"
  });

  let releaseRead;
  const readGate = new Promise((resolve) => { releaseRead = resolve; });

  const syncPromise = approvalQueue.enqueue("ws-1", () =>
    executeCoordinatedApprovalReconciliation({
      approvalContext: ctx,
      expectedWorkspaceId: "ws-1",
      getActiveContext: () => ctx,
      getLatestClientState: () => structuredClone(liveClientState),
      syncBaseline: (context, clientState) =>
        reconcileWorkspaceSaveBaseline({
          originatingContext: context,
          currentClientState: clientState,
          coordinator,
          saveQueue,
          baselines,
          captureIdentity: async () => identity,
          readSnapshot: async () => {
            await readGate;
            return { state: serverSnapshotState, updatedAt: "2026-12-11T15:02:00.000Z" };
          }
        })
    })
  );

  // User adds a new local manual scan and updates an authority WHILE snapshot fetch is awaiting
  await Promise.resolve();
  liveClientState = structuredClone(liveClientState);
  liveClientState.authorities.push({ id: "auth-late", name: "Added While Syncing" });
  liveClientState.scanItems.push(makeScan("scan-3-created-during-sync"));

  releaseRead();
  const reconciled = await syncPromise;

  assert.ok(reconciled);
  assert.equal(reconciled.reconciledState.campaigns[0].title, "Edited During Batch RPC");
  assert.equal(reconciled.reconciledState.campaigns[0].goal, 500);
  assert.equal(reconciled.reconciledState.authorities.length, 1);
  assert.equal(reconciled.reconciledState.scanItems.find((s) => s.id === "scan-1")?.status, "Approved");
  assert.equal(reconciled.reconciledState.scanItems.find((s) => s.id === "scan-2")?.parsedSigner?.name, "Edited Unapproved Scan 2");
  assert.ok(reconciled.reconciledState.scanItems.some((s) => s.id === "scan-3-created-during-sync"));
  assert.ok(reconciled.reconciledState.signers.some((s) => s.id === "sup-scan-1"));
});

test("Part A: overlapping approval synchronizations serialize and changed editing context rejects reconciliation", async () => {
  const queue = new SerializedApprovalSyncQueue();
  const timeline = [];
  let releaseFirst;
  const gate = new Promise((resolve) => { releaseFirst = resolve; });

  const first = queue.enqueue("ws-1", async () => {
    timeline.push("first:start");
    assert.equal(queue.isInFlight(), true);
    await gate;
    timeline.push("first:end");
    return 1;
  });

  const second = queue.enqueue("ws-1", async () => {
    timeline.push("second:start");
    timeline.push("second:end");
    return 2;
  });

  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(timeline, ["first:start"]);
  releaseFirst();
  assert.deepEqual(await Promise.all([first, second]), [1, 2]);
  assert.deepEqual(timeline, ["first:start", "first:end", "second:start", "second:end"]);
  assert.equal(queue.isInFlight(), false);

  const coordinator = new WorkspaceEditingContextCoordinator();
  const ctxA = coordinator.activate(coordinator.beginLoad(), {
    workspaceId: "ws-a",
    selectedWorkspaceId: "ws-a",
    principalId: "u-1",
    customerSessionToken: ""
  });
  const ctxB = coordinator.activate(coordinator.beginLoad(), {
    workspaceId: "ws-b",
    selectedWorkspaceId: "ws-b",
    principalId: "u-1",
    customerSessionToken: ""
  });

  await assert.rejects(
    executeCoordinatedApprovalReconciliation({
      approvalContext: ctxA,
      expectedWorkspaceId: "ws-a",
      getActiveContext: () => ctxB,
      getLatestClientState: () => ({}),
      syncBaseline: async () => null
    }),
    (err) => err instanceof WorkspaceEditingContextError && err.code === "stale_context"
  );
});

// ---- PART B: FC09 Consent, Private Evidence & Collector Attribution Tests ----

test("FC09 structured paper consent builds deterministic version, source, and deduplicated append-only history", () => {
  const campaign = {
    consentText: "I agree to support this public campaign petition.",
    fieldCollectionConsentConfig: {
      requireExplicitPaperConsent: true,
      requireConsentPurpose: true,
      requireCollectorAttribution: true,
      allowSmsOptIn: true,
      allowWhatsappOptIn: false,
      requireConsentVersionMatch: true
    }
  };
  const policy = resolveCampaignPaperConsentPolicy(campaign);
  assert.match(policy.consentVersion, /^consent-v1-[0-9a-f]{8}$/);
  assert.equal(policy.allowWhatsappOptIn, false);

  const scan = makeScan("scan-hist", { smsConsent: true, whatsappConsent: true });
  const updated = updatePaperScanDraft(scan, { collectorName: "Anita Field" }, campaign);
  assert.equal(updated.consentSource, "paper_field_collection");
  assert.equal(updated.consentVersion, policy.consentVersion);
  assert.equal(updated.smsConsent, true);
  assert.equal(updated.whatsappConsent, false, "Disallowed WhatsApp opt-in must be suppressed by campaign policy");
  assert.equal(updated.consentHistory?.length, 1);
  assert.equal(updated.consentHistory?.[0]?.action, "updated");

  const approved = buildStructuredPaperConsent(updated, {
    campaign,
    action: "approved",
    verifiedActorUserId: "auth-reviewer-99",
    timestamp: "2026-12-11T16:00:00.000Z"
  });
  assert.equal(approved.consentHistory.length, 2);
  assert.equal(approved.consentHistory[0].action, "approved");
  assert.equal(approved.consentHistory[0].verifiedActorUserId, "auth-reviewer-99");
  assert.equal(approved.consentHistory[1].action, "updated");
});

test("FC09 configurable campaign consent policy blocks missing attribution, disallowed channel opt-in, and version mismatch", () => {
  const strictPolicy = resolveCampaignPaperConsentPolicy({
    consentText: "Updated policy text v2",
    fieldCollectionConsentConfig: {
      requireExplicitPaperConsent: true,
      requireConsentPurpose: true,
      requireCollectorAttribution: true,
      allowSmsOptIn: false,
      allowWhatsappOptIn: true,
      requireConsentVersionMatch: true
    }
  });

  assert.equal(hasCompletePaperConsent(makeScan("ok", {
    smsConsent: false,
    consentVersion: strictPolicy.consentVersion
  }), strictPolicy), true);

  assert.equal(hasCompletePaperConsent(makeScan("no-collector", {
    collectorId: "",
    collectorName: "",
    smsConsent: false,
    consentVersion: strictPolicy.consentVersion
  }), strictPolicy), false);

  assert.equal(hasCompletePaperConsent(makeScan("disallowed-sms", {
    smsConsent: true,
    consentVersion: strictPolicy.consentVersion
  }), strictPolicy), false);

  assert.equal(hasCompletePaperConsent(makeScan("stale-version", {
    smsConsent: false,
    consentVersion: "consent-v1-00000000"
  }), strictPolicy), false);

  const relaxedPolicy = resolveCampaignPaperConsentPolicy({
    consentText: "Relaxed policy",
    fieldCollectionConsentConfig: {
      requireExplicitPaperConsent: true,
      requireConsentPurpose: false,
      requireCollectorAttribution: false,
      allowSmsOptIn: true,
      allowWhatsappOptIn: true
    }
  });
  assert.equal(hasCompletePaperConsent(makeScan("no-purpose-ok", {
    consentPurpose: "",
    collectorId: "",
    collectorName: ""
  }), relaxedPolicy), true);
});

test("FC09 strips unsafe inline base64/URL fallbacks and client-forged reviewer attribution", async () => {
  const dirty = makeScan("scan-dirty", {
    fileUrl: "data:image/png;base64,AAAA",
    filePath: "data:image/jpeg;base64,BBBB",
    verifiedReviewerUserId: "forged-admin",
    reviewedByUserId: "forged-admin",
    reviewedAt: "2026-01-01T00:00:00Z",
    parsedSigner: {
      ...makeScan().parsedSigner,
      scanFileUrl: "https://evil.example/a.png",
      scanFilePath: "../../other-ws/escape.jpg",
      accountId: "forged-acc"
    }
  });

  const stripped = stripInlinePaperEvidence(dirty);
  assert.equal(stripped.fileUrl, undefined);
  assert.equal(stripped.filePath, undefined);
  assert.equal(stripped.parsedSigner.scanFileUrl, undefined);
  assert.equal(stripped.parsedSigner.scanFilePath, undefined);

  const sanitizedReview = sanitizePaperReviewPayload(dirty);
  assert.equal(sanitizedReview.fileUrl, undefined);
  assert.equal(sanitizedReview.filePath, undefined);
  assert.equal(sanitizedReview.verifiedReviewerUserId, undefined);
  assert.equal(sanitizedReview.reviewedByUserId, undefined);
  assert.equal(sanitizedReview.reviewedAt, undefined);
  assert.equal(sanitizedReview.parsedSigner.scanFileUrl, undefined);
  assert.equal(sanitizedReview.parsedSigner.accountId, undefined);

  const sanitizedFields = sanitizePaperSupporterFields({
    name: "Valid Name",
    scanFileUrl: "data:image/png;base64,CCC",
    scanFilePath: "blob:https://app/123",
    verifiedReviewerUserId: "forged",
    reviewedByUserId: "forged",
    reviewedAt: "2026-01-01",
    verifiedCollectorAccountId: "forged-col",
    collectorVerificationStatus: "verified_active_assignment",
    collectorAttribution: { verificationStatus: "verified_active_assignment" },
    consentVersion: "consent-v1-ffffffff",
    consentHistory: [{ action: "approved", verifiedActorUserId: "spoof" }],
    serverRecordedAt: "2020-01-01T00:00:00Z",
    otpVerified: true
  });
  assert.equal("scanFileUrl" in sanitizedFields, false);
  assert.equal("scanFilePath" in sanitizedFields, false);
  assert.equal("verifiedReviewerUserId" in sanitizedFields, false);
  assert.equal("reviewedByUserId" in sanitizedFields, false);
  assert.equal("reviewedAt" in sanitizedFields, false);
  assert.equal("verifiedCollectorAccountId" in sanitizedFields, false);
  assert.equal("collectorVerificationStatus" in sanitizedFields, false);
  assert.equal("collectorAttribution" in sanitizedFields, false);
  assert.equal("consentVersion" in sanitizedFields, false);
  assert.equal("consentHistory" in sanitizedFields, false);
  assert.equal("serverRecordedAt" in sanitizedFields, false);
  assert.equal(sanitizedFields.otpVerified, false);

  assert.equal(isSafePrivateStorageKey("ws-1/camp-1/batch/scan/img.jpg", "ws-1", "camp-1"), true);
  assert.equal(isSafePrivateStorageKey("ws-2/camp-1/batch/scan/img.jpg", "ws-1", "camp-1"), false);
  assert.equal(isSafePrivateStorageKey("ws-1/camp-2/batch/scan/img.jpg", "ws-1", "camp-1"), false);
  assert.equal(isSafePrivateStorageKey("data:image/png;base64,abc", "ws-1", "camp-1"), false);
  assert.equal(isSafePrivateStorageKey("ws-1/camp-1/../escape.jpg", "ws-1", "camp-1"), false);

  await assert.rejects(
    uploadPrivatePaperCapture(new File(["x"], "scan.jpg", { type: "image/jpeg" }), async () => ({
      path: "data:image/jpeg;base64,bad"
    }))
  );
});

test("FC09 localized labels support English, Hindi, and Odia", () => {
  const keys = [
    "collectorAttributionLabel",
    "verifiedCollectorBadge",
    "reportedCollectorBadge",
    "reportedTimeLabel",
    "serverTimeLabel",
    "verifiedReviewerLabel",
    "consentVersionLabel",
    "consentSourcePaper",
    "consentHistoryHeading",
    "privateStorageOnly",
    "consentPolicyHeading",
    "requireConsentLabel",
    "requirePurposeLabel",
    "requireCollectorLabel",
    "requireVerifiedCollectorLabel",
    "allowSmsOptInLabel",
    "allowWhatsappOptInLabel"
  ];
  for (const lang of ["en", "hi", "or"]) {
    for (const key of keys) {
      assert.ok(typeof paperReviewCopy[lang][key] === "string" && paperReviewCopy[lang][key].trim().length > 0, `${lang}.${key}`);
    }
  }
});

test("FC09 canonical jurisdiction enforces dataset and canonicalNodeId containment rather than name labels", () => {
  const scopeDistrict = {
    schemaVersion: "voiceup.location-reference/v1",
    authority: "india_lgd",
    sourceDataset: "odisha-lgd",
    datasetVersion: "2026.1",
    level: "district",
    entityKind: "district",
    canonicalNodeId: "dist-puri",
    officialCode: "386",
    labelSnapshot: "Puri",
    verificationState: "canonical_verified",
    lineageSnapshot: [
      { level: "state", entityKind: "state", canonicalNodeId: "state-odisha", officialCode: "21", labelSnapshot: "Odisha" }
    ]
  };
  const insideBlock = {
    schemaVersion: "voiceup.location-reference/v1",
    authority: "india_lgd",
    sourceDataset: "odisha-lgd",
    datasetVersion: "2026.1",
    level: "block",
    entityKind: "block",
    canonicalNodeId: "blk-pipili",
    officialCode: "4001",
    labelSnapshot: "Pipili",
    verificationState: "canonical_verified",
    lineageSnapshot: [
      { level: "state", entityKind: "state", canonicalNodeId: "state-odisha", officialCode: "21", labelSnapshot: "Odisha" },
      { level: "district", entityKind: "district", canonicalNodeId: "dist-puri", officialCode: "386", labelSnapshot: "Puri" }
    ]
  };
  const spoofedLabelOtherNode = {
    ...insideBlock,
    canonicalNodeId: "blk-other",
    lineageSnapshot: [
      { level: "state", entityKind: "state", canonicalNodeId: "state-odisha", officialCode: "21", labelSnapshot: "Odisha" },
      // Display label says Puri, canonical node ID belongs to another district
      { level: "district", entityKind: "district", canonicalNodeId: "dist-khordha", officialCode: "385", labelSnapshot: "Puri" }
    ]
  };
  const unverifiedClaim = {
    ...insideBlock,
    verificationState: "unverified"
  };

  const restrictedCampaign = {
    signerLocationRestrictionLevel: "district",
    locationReference: scopeDistrict,
    geographyMode: "india_detailed",
    country: "India"
  };

  assert.equal(doesPaperLocationSatisfyCanonicalJurisdiction(restrictedCampaign, undefined, insideBlock), true);
  assert.equal(
    doesPaperLocationSatisfyCanonicalJurisdiction(restrictedCampaign, undefined, spoofedLabelOtherNode),
    false,
    "Name-only label match with wrong canonicalNodeId must be rejected"
  );
  assert.equal(
    doesPaperLocationSatisfyCanonicalJurisdiction(restrictedCampaign, undefined, unverifiedClaim),
    false,
    "Unverified location claim cannot satisfy restricted campaign jurisdiction"
  );
});

test("FC09 SQL migration, backend, App, CampaignsTab, and ScansTab enforce surgical security closures 1-4", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261211150000_fc09_consent_private_evidence_attribution.sql", import.meta.url),
    "utf8"
  );
  const backend = readFileSync(new URL("../src/backend.ts", import.meta.url), "utf8");
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const campaignsTab = readFileSync(new URL("../src/pages/app/CampaignsTab.tsx", import.meta.url), "utf8");
  const scansTab = readFileSync(new URL("../src/pages/app/ScansTab.tsx", import.meta.url), "utf8");

  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_is_safe_private_evidence_path\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_create_consent_version\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_sanitize_paper_consent_input\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_resolve_verified_paper_collector\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_validate_paper_canonical_jurisdiction\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_can_read_campaign_private_evidence\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_can_upload_campaign_private_evidence\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_can_update_campaign_private_evidence\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_can_delete_campaign_private_evidence\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_authorize_private_scan_evidence\(/);
  assert.match(sql, /public\.voiceup_create_consent_version\(v_consent_text_snapshot\)/);
  assert.match(sql, /when jsonb_typeof\(review\.consent -> 'consentHistory'\) = 'array' then review\.consent -> 'consentHistory'/);
  assert.match(sql, /'reportedCaptureAt',\s*v_reported_capture_at/);
  assert.match(sql, /'serverRecordedAt',\s*v_server_now::text/);
  assert.match(sql, /public\.voiceup_validate_persisted_location_reference_v1\(/);
  assert.match(sql, /public\.voiceup_cp1_location_contains_node\(/);
  assert.match(sql, /'action',\s*'scan\.private_evidence_accessed'/);
  assert.match(sql, /'verifiedReviewerUserId',\s*actor_id::text/);

  assert.match(backend, /export async function authorizePrivateScanEvidence\(/);
  assert.match(backend, /export async function openAuthorizedPrivateScanEvidence\(/);
  assert.match(app, /latestRemoteStateInputsRef\.current/);
  assert.match(app, /executeCoordinatedApprovalReconciliation/);
  assert.match(app, /SerializedApprovalSyncQueue/);
  assert.match(app, /openAuthorizedPrivateScanEvidence\(workspaceId,\s*activeCampaign\.id,\s*scan,\s*300\)/);
  assert.doesNotMatch(app, /scanFileUrl:\s*scan\.fileUrl/);
  assert.match(campaignsTab, /resolveCampaignPaperConsentPolicy\(campaignDraft\)/);
  assert.match(campaignsTab, /requireVerifiedCollector/);
  assert.match(scansTab, /hasCompletePaperConsent\(item,\s*consentPolicy\)/);
  assert.match(scansTab, /reportedCollectorBadge/);
  assert.match(scansTab, /setPrivateEvidence\(undefined\)/);
});
