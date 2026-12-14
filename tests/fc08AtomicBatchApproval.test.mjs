import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  approvePaperBatchWithRecovery,
  createPaperBatchRowOutcome,
  createScanApprovalCounts,
  createScanApprovalLock,
  mergeApprovedPaperSupporters,
  mergeBatchRowOutcomes,
  retryFailedPaperBatch,
  runPaperScanApprovalBatch,
  selectRetryableBatchRows
} from "../src/scanApproval.ts";
import { paperReviewCopy } from "../src/paperScanCapture.ts";
import { reconcileWorkspaceSaveBaseline } from "../src/workspaceBaselineSync.ts";
import {
  WorkspaceContextSaveQueue,
  WorkspaceEditingContextCoordinator,
  WorkspaceEditingContextError
} from "../src/workspaceEditingContext.ts";

const timestamp = "2026-12-11T10:00:00.000Z";
const campaignId = "campaign-fc08";

function makeScan(id, overrides = {}) {
  return {
    id,
    campaignId,
    fileName: `${id}.jpg`,
    extractedText: `Supporter ${id}`,
    parsedSigner: {
      name: `Supporter ${id}`,
      email: "",
      phone: `98765432${String(id).replace(/\D/g, "").padStart(2, "0").slice(-2)}`,
      whatsappNumber: "",
      telegramHandle: "",
      otpVerified: false,
      selectedAuthorityId: "",
      selectedAuthorityName: "",
      state: "Odisha",
      district: "Puri",
      block: "",
      panchayat: "",
      address: "",
      postalCode: "",
      comment: ""
    },
    status: "Needs review",
    createdAt: timestamp,
    reviewVersion: 1,
    paperConsentRecorded: true,
    consentPurpose: "Paper support confirmation",
    collectorId: "col-1",
    collectorName: "Asha Collector",
    consentCapturedAt: timestamp,
    ...overrides
  };
}

function makeSupporter(scan, id = `sup-${scan.id}`) {
  return {
    id,
    campaignId: scan.campaignId,
    name: scan.parsedSigner.name,
    phone: scan.parsedSigner.phone,
    email: scan.parsedSigner.email,
    source: "scan",
    status: "pending",
    signedAt: timestamp,
    sourceScanItemId: scan.id
  };
}

test("every successfully approved batch record retains its supporter across reloads and concurrent approvals", async () => {
  const batch = ["01", "02", "03", "04", "05"].map((n) => makeScan(`scan-${n}`));
  const progressEvents = [];
  const serverSupporters = new Map();

  const { counts, committedSupporters, outcomes } = await runPaperScanApprovalBatch(
    campaignId,
    batch,
    async (scan) => {
      const sup = makeSupporter(scan);
      serverSupporters.set(scan.id, sup);
      return {
        code: "approval_completed",
        blocking: false,
        message: "Approved safely.",
        reviewItemId: scan.id,
        supporterId: sup.id,
        supporter: sup
      };
    },
    { onProgress: (p) => progressEvents.push(p) }
  );

  assert.equal(counts.approved, 5);
  assert.equal(committedSupporters.length, 5);
  assert.equal(outcomes.length, 5);
  assert.deepEqual(
    progressEvents.map((e) => [e.completed, e.total, e.currentReviewItemId]),
    batch.map((scan, index) => [index + 1, 5, scan.id])
  );

  // Merge with an earlier approved supporter and another authorized reviewer's concurrent approval
  const earlier = makeSupporter(makeScan("scan-earlier"));
  const concurrentReviewer = makeSupporter(makeScan("scan-concurrent"));
  const existingState = [earlier, concurrentReviewer];

  const afterFirst = mergeApprovedPaperSupporters(existingState, [committedSupporters[0]]);
  const afterFull = mergeApprovedPaperSupporters(afterFirst, [...serverSupporters.values()]);
  // Simulates an out-of-order / partial response containing only the last record: must NEVER drop earlier records
  const afterLastOnly = mergeApprovedPaperSupporters(afterFull, [committedSupporters[4]]);

  assert.equal(afterLastOnly.length, 7);
  for (const expectedId of [
    earlier.id,
    concurrentReviewer.id,
    ...batch.map((s) => `sup-${s.id}`)
  ]) {
    assert.ok(afterLastOnly.some((row) => row.id === expectedId), `Missing retained supporter ${expectedId}`);
  }
});

test("repeated approval, retries, and double-clicks never create duplicate supporters", async () => {
  const lock = createScanApprovalLock();
  const scan = makeScan("scan-idem");
  const ledger = new Map();
  let rpcCount = 0;

  assert.equal(lock.startSingle(scan.id), true);
  assert.equal(lock.startSingle(scan.id), false, "Double click single must be blocked");
  assert.equal(lock.startBatch([scan.id]), false, "Concurrent batch on locked item must be blocked");
  lock.finishSingle(scan.id);

  assert.equal(lock.startBatch([scan.id]), true);
  assert.equal(lock.startBatch([scan.id]), false, "Double click batch must be blocked");
  lock.finishBatch();

  const idempotentRpc = async (row) => {
    rpcCount += 1;
    if (ledger.has(row.id)) {
      const existing = ledger.get(row.id);
      return {
        code: "approval_already_completed",
        blocking: false,
        message: "Already approved idempotently.",
        reviewItemId: row.id,
        supporterId: existing.id,
        supporter: existing
      };
    }
    const created = makeSupporter(row);
    ledger.set(row.id, created);
    return {
      code: "approval_completed",
      blocking: false,
      message: "Approved.",
      reviewItemId: row.id,
      supporterId: created.id,
      supporter: created
    };
  };

  const first = await runPaperScanApprovalBatch(campaignId, [scan], idempotentRpc);
  const second = await runPaperScanApprovalBatch(campaignId, [scan, scan], idempotentRpc);

  assert.equal(first.counts.approved, 1);
  assert.equal(second.counts.skippedAlreadyApproved, 1);
  assert.equal(second.counts.skippedDuplicate, 1);
  assert.equal(ledger.size, 1);
  assert.equal(rpcCount, 2);
});

test("partial failures keep failed and FC07.2 blocked duplicate records unapproved and allow safe targeted retry", async () => {
  const okScan = makeScan("scan-ok");
  const dupScan = makeScan("scan-dup", { parsedSigner: { ...makeScan("scan-dup").parsedSigner, phone: "9876543201" } });
  const conflictScan = makeScan("scan-conflict");
  const staleScan = makeScan("scan-stale");
  const networkFailScan = makeScan("scan-net");
  const allScans = [okScan, dupScan, conflictScan, staleScan, networkFailScan];

  const ledger = new Map();
  let transientResolved = false;

  const mockApprove = async (target, options) => {
    const items = Array.isArray(target) ? target : [target];
    const counts = createScanApprovalCounts();
    const outcomes = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      let res;
      if (item.id === okScan.id) {
        if (!ledger.has(item.id)) {
          ledger.set(item.id, makeSupporter(item));
          res = { code: "approval_completed", blocking: false, message: "Approved", reviewItemId: item.id, supporterId: `sup-${item.id}` };
          counts.approved += 1;
        } else {
          res = { code: "approval_already_completed", blocking: false, message: "Already approved", reviewItemId: item.id, supporterId: `sup-${item.id}` };
          counts.skippedAlreadyApproved += 1;
        }
      } else if (item.id === dupScan.id) {
        res = {
          code: "exact_phone_duplicate_blocked",
          blocking: true,
          message: "Matched existing supporter phone.",
          reviewItemId: item.id,
          matchedSupporterId: "sup-scan-ok"
        };
        counts.skippedDuplicate += 1;
      } else if (item.id === conflictScan.id) {
        res = {
          code: "conflicting_identity_blocked",
          blocking: true,
          message: "Supporter identifiers conflict with distinct verified account.",
          reviewItemId: item.id,
          matchedSupporterId: "sup-other"
        };
        counts.skippedDuplicate += 1;
      } else if (item.id === staleScan.id) {
        if (item.reviewVersion < 2) {
          res = {
            code: "stale_review_version",
            blocking: true,
            message: "Review changed by another reviewer.",
            reviewItemId: item.id
          };
          counts.staleConflict += 1;
        } else {
          ledger.set(item.id, makeSupporter(item));
          res = { code: "approval_completed", blocking: false, message: "Approved after refresh", reviewItemId: item.id, supporterId: `sup-${item.id}` };
          counts.approved += 1;
        }
      } else if (!transientResolved) {
        res = {
          code: "system_error",
          blocking: true,
          message: "Temporary gateway timeout.",
          reviewItemId: item.id
        };
        counts.failed += 1;
      } else {
        ledger.set(item.id, makeSupporter(item));
        res = { code: "approval_completed", blocking: false, message: "Approved on retry", reviewItemId: item.id, supporterId: `sup-${item.id}` };
        counts.approved += 1;
      }
      outcomes.push(createPaperBatchRowOutcome(item, res));
      options?.onProgress?.({ batchId: "batch-1", completed: i + 1, total: items.length, currentReviewItemId: item.id });
    }
    counts.outcomes = outcomes;
    return counts;
  };

  const firstRun = await approvePaperBatchWithRecovery(allScans, mockApprove);
  assert.equal(firstRun.approved, 1);
  assert.equal(firstRun.skippedDuplicate, 2);
  assert.equal(firstRun.staleConflict, 1);
  assert.equal(firstRun.failed, 1);
  assert.equal(ledger.size, 1);

  const retryCandidates = selectRetryableBatchRows(allScans, firstRun.outcomes);
  assert.deepEqual(retryCandidates.map((r) => r.id), [staleScan.id, networkFailScan.id]);

  // Blocked duplicate/conflict rows remain non-retryable and unapproved
  assert.equal(firstRun.outcomes.find((o) => o.reviewItemId === dupScan.id)?.retryable, false);
  assert.equal(firstRun.outcomes.find((o) => o.reviewItemId === conflictScan.id)?.retryable, false);
  assert.equal(firstRun.outcomes.find((o) => o.reviewItemId === dupScan.id)?.matchedSupporterId, "sup-scan-ok");

  // Simulate reconciling refreshed reviewVersion for stale row & transient recovery
  transientResolved = true;
  const refreshedScans = allScans.map((s) =>
    s.id === okScan.id
      ? { ...s, status: "Approved" }
      : s.id === staleScan.id
        ? { ...s, reviewVersion: 2 }
        : s
  );

  const retryProgress = [];
  const { counts: retryCounts, mergedOutcomes, retriedCount } = await retryFailedPaperBatch(
    refreshedScans,
    firstRun.outcomes,
    mockApprove,
    { onProgress: (p) => retryProgress.push(p) }
  );

  assert.equal(retriedCount, 2);
  assert.equal(retryCounts.approved, 2);
  assert.equal(retryCounts.failed, 0);
  assert.equal(ledger.size, 3);
  assert.equal(retryProgress.length, 2);
  assert.equal(mergedOutcomes.length, 5);
  assert.equal(mergedOutcomes.find((o) => o.reviewItemId === okScan.id)?.status, "approved");
  assert.equal(mergedOutcomes.find((o) => o.reviewItemId === dupScan.id)?.status, "duplicate_blocked");
  assert.equal(mergedOutcomes.find((o) => o.reviewItemId === staleScan.id)?.status, "approved");
  assert.equal(mergedOutcomes.find((o) => o.reviewItemId === networkFailScan.id)?.status, "approved");
});

test("mergeBatchRowOutcomes preserves non-retried outcomes and updates retried ones", () => {
  const initial = [
    createPaperBatchRowOutcome(makeScan("a"), { code: "approval_completed", blocking: false, message: "OK", supporterId: "s-a" }),
    createPaperBatchRowOutcome(makeScan("b"), { code: "system_error", blocking: true, message: "Timeout" })
  ];
  const updated = mergeBatchRowOutcomes(initial, [
    createPaperBatchRowOutcome(makeScan("b"), { code: "approval_completed", blocking: false, message: "Recovered", supporterId: "s-b" })
  ]);
  assert.equal(updated.length, 2);
  assert.equal(updated[0].supporterId, "s-a");
  assert.equal(updated[1].status, "approved");
  assert.equal(updated[1].supporterId, "s-b");
});

test("FC08 localized paper batch copy covers English, Hindi, and Odia", () => {
  const requiredTopKeys = [
    "validationFailed",
    "consentMissing",
    "staleConflict",
    "reviewChanged",
    "recordConsent",
    "batchProgress",
    "retryFailed",
    "retryingFailed",
    "batchOutcomesHeading",
    "matchedSupporterRef"
  ];
  const requiredOutcomeKeys = [
    "approved",
    "already_approved",
    "duplicate_blocked",
    "validation_failed",
    "consent_missing",
    "stale_conflict",
    "failed"
  ];

  for (const lang of ["en", "hi", "or"]) {
    const copy = paperReviewCopy[lang];
    assert.ok(copy, `Missing copy for ${lang}`);
    for (const key of requiredTopKeys) {
      assert.ok(typeof copy[key] === "string" && copy[key].trim().length > 0, `${lang}.${key}`);
    }
    for (const outcomeKey of requiredOutcomeKeys) {
      assert.ok(
        typeof copy.outcomeLabels[outcomeKey] === "string" && copy.outcomeLabels[outcomeKey].trim().length > 0,
        `${lang}.outcomeLabels.${outcomeKey}`
      );
    }
  }
});

test("reconcileWorkspaceSaveBaseline preserves pending local edits and concurrent remote changes via three-way merge", async () => {
  const coordinator = new WorkspaceEditingContextCoordinator();
  const saveQueue = new WorkspaceContextSaveQueue();
  const baselines = new Map();
  const identityA = {
    workspaceId: "ws-1",
    selectedWorkspaceId: "ws-1",
    principalId: "reviewer-a",
    customerSessionToken: ""
  };
  const ticket = coordinator.beginLoad();
  const context = coordinator.activate(ticket, identityA);

  const baseState = {
    organization: { id: "ws-1", name: "VoiceUp Org" },
    campaigns: [
      { id: "camp-1", title: "Original Campaign 1", goal: 100 },
      { id: "camp-2", title: "Original Campaign 2", goal: 200 }
    ],
    authorities: [{ id: "auth-1", name: "District Collector" }],
    signers: [{ id: "sup-0", campaignId: "camp-1", name: "Existing Supporter", source: "online", status: "verified" }],
    scanItems: [
      makeScan("scan-1", { reviewVersion: 1 }),
      makeScan("scan-2", { reviewVersion: 1 })
    ],
    locationOverrides: {},
    locationDeletions: {},
    auditLogs: []
  };

  baselines.set(context.contextId, {
    serverState: structuredClone(baseState),
    clientState: structuredClone(baseState),
    updatedAt: "2026-12-11T10:00:00.000Z"
  });

  // Reviewer A has pending local edits on Campaign 1 goal and unapproved scan-2, plus local manual scan-3
  const currentClientState = structuredClone(baseState);
  currentClientState.campaigns[0].title = "Pending Local Title Edit";
  currentClientState.scanItems[1].parsedSigner.name = "Locally Edited Supporter 2";
  currentClientState.scanItems.push(makeScan("scan-3-local", { reviewVersion: 1 }));

  // Concurrently on the server: scan-1 was approved, Reviewer B approved scan-b and edited Campaign 2 and authorities
  const serverSnapshotState = structuredClone(baseState);
  serverSnapshotState.campaigns[1].title = "Remote Reviewer B Title Update";
  serverSnapshotState.authorities.push({ id: "auth-2", name: "Added By Reviewer B" });
  serverSnapshotState.scanItems = [
    { ...makeScan("scan-1", { reviewVersion: 2 }), status: "Approved", supporterId: "sup-scan-1" },
    makeScan("scan-2", { reviewVersion: 1 }),
    { ...makeScan("scan-b", { reviewVersion: 2 }), status: "Approved", supporterId: "sup-scan-b" }
  ];
  serverSnapshotState.signers.push(
    makeSupporter(makeScan("scan-1"), "sup-scan-1"),
    makeSupporter(makeScan("scan-b"), "sup-scan-b")
  );

  const result = await reconcileWorkspaceSaveBaseline({
    originatingContext: context,
    currentClientState,
    coordinator,
    saveQueue,
    baselines,
    captureIdentity: async () => identityA,
    readSnapshot: async () => ({
      state: serverSnapshotState,
      updatedAt: "2026-12-11T10:05:00.000Z"
    })
  });

  assert.ok(result);
  assert.equal(result.hasPendingLocalChanges, true);
  assert.equal(result.updatedAt, "2026-12-11T10:05:00.000Z");

  // Pending local edits preserved alongside concurrent remote changes
  assert.equal(result.reconciledState.campaigns.find((c) => c.id === "camp-1")?.title, "Pending Local Title Edit");
  assert.equal(result.reconciledState.campaigns.find((c) => c.id === "camp-2")?.title, "Remote Reviewer B Title Update");
  assert.equal(result.reconciledState.authorities.length, 2);
  assert.equal(result.reconciledState.scanItems.find((s) => s.id === "scan-1")?.status, "Approved");
  assert.equal(result.reconciledState.scanItems.find((s) => s.id === "scan-b")?.status, "Approved");
  assert.equal(result.reconciledState.scanItems.find((s) => s.id === "scan-2")?.parsedSigner?.name, "Locally Edited Supporter 2");
  assert.ok(result.reconciledState.scanItems.some((s) => s.id === "scan-3-local"));
  assert.ok(result.reconciledState.signers.some((s) => s.id === "sup-scan-1"));
  assert.ok(result.reconciledState.signers.some((s) => s.id === "sup-scan-b"));

  // Baseline server snapshot advances without masking pending local edits in next save diff
  const nextBaseline = baselines.get(context.contextId);
  assert.equal(nextBaseline.updatedAt, "2026-12-11T10:05:00.000Z");
  assert.deepEqual(nextBaseline.serverState, serverSnapshotState);
  assert.deepEqual(nextBaseline.clientState, serverSnapshotState);
});

test("reconcileWorkspaceSaveBaseline aborts stale snapshot on workspace switch and prevents autosave races", async () => {
  const coordinator = new WorkspaceEditingContextCoordinator();
  const saveQueue = new WorkspaceContextSaveQueue();
  const baselines = new Map();

  let activeIdentity = {
    workspaceId: "ws-a",
    selectedWorkspaceId: "ws-a",
    principalId: "user-1",
    customerSessionToken: ""
  };
  const ctxA = coordinator.activate(coordinator.beginLoad(), activeIdentity);
  const initialStateA = { organization: { id: "ws-a" }, campaigns: [], signers: [], scanItems: [] };
  baselines.set(ctxA.contextId, {
    serverState: initialStateA,
    clientState: initialStateA,
    updatedAt: "2026-12-11T10:00:00.000Z"
  });

  // Switch workspace while readSnapshot for ws-a is in flight
  let releaseSnapshot;
  const snapshotGate = new Promise((resolve) => { releaseSnapshot = resolve; });

  const syncPromise = reconcileWorkspaceSaveBaseline({
    originatingContext: ctxA,
    currentClientState: initialStateA,
    coordinator,
    saveQueue,
    baselines,
    captureIdentity: async () => activeIdentity,
    readSnapshot: async () => {
      await snapshotGate;
      return {
        state: { ...initialStateA, campaigns: [{ id: "stale-ws-a" }] },
        updatedAt: "2026-12-11T10:01:00.000Z"
      };
    }
  });

  // User switches to workspace B while async read is pending
  await Promise.resolve();
  activeIdentity = {
    workspaceId: "ws-b",
    selectedWorkspaceId: "ws-b",
    principalId: "user-1",
    customerSessionToken: ""
  };
  const ctxB = coordinator.activate(coordinator.beginLoad(), activeIdentity);
  const initialStateB = { organization: { id: "ws-b" }, campaigns: [{ id: "camp-b" }], signers: [], scanItems: [] };
  baselines.set(ctxB.contextId, {
    serverState: initialStateB,
    clientState: initialStateB,
    updatedAt: "2026-12-11T10:02:00.000Z"
  });

  releaseSnapshot();
  await assert.rejects(
    syncPromise,
    (error) => error instanceof WorkspaceEditingContextError
  );

  // Neither workspace A baseline nor workspace B baseline was corrupted by stale response
  assert.equal(baselines.get(ctxA.contextId).updatedAt, "2026-12-11T10:00:00.000Z");
  assert.deepEqual(baselines.get(ctxB.contextId).serverState, initialStateB);

  // Stale older server timestamp for active workspace B is also rejected
  await assert.rejects(
    reconcileWorkspaceSaveBaseline({
      originatingContext: ctxB,
      currentClientState: initialStateB,
      coordinator,
      saveQueue,
      baselines,
      captureIdentity: async () => activeIdentity,
      readSnapshot: async () => ({
        state: initialStateB,
        updatedAt: "2026-12-11T09:59:00.000Z"
      })
    }),
    (error) => error instanceof WorkspaceEditingContextError && error.code === "stale_load"
  );
  assert.equal(baselines.get(ctxB.contextId).updatedAt, "2026-12-11T10:02:00.000Z");
});

test("App, ScansTab, backend, and FC08 SQL migration wire atomic outcomes, three-way baseline sync, and transactional metrics", () => {
  const appSource = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const scansTabSource = readFileSync(new URL("../src/pages/app/ScansTab.tsx", import.meta.url), "utf8");
  const backendSource = readFileSync(new URL("../src/backend.ts", import.meta.url), "utf8");
  const migrationSource = readFileSync(
    new URL("../supabase/migrations/20261211130000_fc08_atomic_idempotent_batch_approval.sql", import.meta.url),
    "utf8"
  );

  assert.match(backendSource, /export function syncWorkspaceSaveBaseline\(/);
  assert.match(backendSource, /reconcileWorkspaceSaveBaseline\(/);
  assert.match(appSource, /mergeApprovedPaperSupporters\(/);
  assert.match(appSource, /syncBaseline:\s*syncWorkspaceSaveBaseline/);
  assert.match(appSource, /approvalSyncInFlightRef\.current/);
  assert.match(appSource, /activeAfterSync\.contextId !== approvalContext\.contextId/);
  assert.match(appSource, /createPaperBatchRowOutcome\(scan,\s*result\)/);
  assert.match(scansTabSource, /retryFailedBatchItems/);
  assert.match(scansTabSource, /batchProgress/);
  assert.match(scansTabSource, /batchOutcomes/);

  assert.match(migrationSource, /create or replace function public\.voiceup_merge_authoritative_field_collection_state\(/);
  assert.match(migrationSource, /create or replace function public\.voiceup_sync_public_campaign_index_v1\(/);
  assert.match(migrationSource, /'paperRecordsDigitised',\s*campaign_paper_digitised/);
  assert.match(migrationSource, /'paperRecordsReceived',\s*campaign_paper_received/);
  assert.match(migrationSource, /'paperRecordsPending',\s*campaign_paper_pending/);
  assert.match(migrationSource, /revoke all on function public\.voiceup_sync_public_campaign_index_v1\(\)[\s\S]*from public, anon, authenticated, service_role;/);
});
