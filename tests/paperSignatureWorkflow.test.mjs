import assert from "node:assert/strict";
import test from "node:test";
import {
  approvePaperBatchWithRecovery,
  createScanApprovalCounts,
  createScanApprovalLock,
  mergeApprovedPaperSupporters,
  runPaperScanApprovalBatch
} from "../src/scanApproval.ts";
import {
  buildPaperCaptureMetadata,
  hasCompletePaperConsent,
  savePrivatePaperReview,
  updatePaperScanDraft
} from "../src/paperScanCapture.ts";

const timestamp = "2026-12-07T04:00:00.000Z";
const campaignId = "campaign-1";

function review(id, extra = {}) {
  return {
    id,
    campaignId,
    fileName: "paper.jpg",
    extractedText: "OCR text",
    parsedSigner: { name: id, phone: "9876543210" },
    status: "Needs review",
    createdAt: timestamp,
    reviewVersion: 1,
    ...extra
  };
}

function result(row, code, supporter) {
  return {
    code,
    reviewItemId: row.id,
    supporterId: supporter?.id,
    supporter,
    blocking: code !== "approval_completed" && code !== "approval_already_completed",
    message: code
  };
}

function supporter(row) {
  return {
    id: `signer-${row.id}`,
    campaignId: row.campaignId,
    sourceScanItemId: row.id
  };
}

test("batch reconciles every committed row with earlier and concurrent supporters after a failed request", async () => {
  const rows = ["one", "lost", "three", "failed", "five"].map((id) => review(id));
  const committed = new Map();
  const submitted = [];
  const outcome = await runPaperScanApprovalBatch(campaignId, rows, async (row) => {
    submitted.push(row.id);
    if (row.id === "failed") throw new Error("request failed before commit");
    const saved = supporter(row);
    committed.set(row.id, saved);
    if (row.id === "lost") throw new Error("response lost after commit");
    return result(row, "approval_completed", saved);
  });

  assert.deepEqual(submitted, rows.map((row) => row.id));
  assert.equal(outcome.counts.approved, 3);
  assert.equal(outcome.counts.failed, 2);
  assert.deepEqual([...outcome.completedSupporterIds], ["signer-one", "signer-three", "signer-five"]);
  assert.deepEqual(outcome.committedSupporters.map((row) => row.id), [...outcome.completedSupporterIds]);

  const otherCampaign = supporter(review("one", { campaignId: "other-campaign" }));
  otherCampaign.id = "other-campaign-signer";
  const earlier = supporter(review("earlier"));
  const concurrent = supporter(review("concurrent"));
  const current = [earlier, concurrent, otherCampaign, ...outcome.committedSupporters];
  const staleLocalCopy = { ...committed.get("three"), id: "stale-local-copy" };
  const merged = mergeApprovedPaperSupporters([...current, staleLocalCopy], [...committed.values()]);
  assert.deepEqual(merged.map(({ id }) => id), [
    "signer-one", "signer-lost", "signer-three", "signer-five",
    "signer-earlier", "signer-concurrent", "other-campaign-signer"
  ]);
  const olderResponse = mergeApprovedPaperSupporters(merged, [committed.get("one")]);
  assert.deepEqual(new Set(olderResponse.map(({ id }) => id)), new Set(merged.map(({ id }) => id)));
});

test("batch transport recovery retries the original rows and skips a committed supporter", async () => {
  const rows = ["one", "unavailable", "three"].map((id) => review(id));
  const ledger = new Map();
  const rpc = async (row) => {
    if (ledger.has(row.id)) return result(row, "approval_already_completed", ledger.get(row.id));
    if (row.id === "unavailable") throw new Error("unavailable");
    const saved = supporter(row);
    ledger.set(row.id, saved);
    return result(row, "approval_completed", saved);
  };

  const approve = async (request) => {
    if (Array.isArray(request)) {
      await rpc(request[0]);
      throw new Error("batch connection lost");
    }
    return (await runPaperScanApprovalBatch(campaignId, [request], rpc)).counts;
  };
  const counts = await approvePaperBatchWithRecovery(rows, approve);
  assert.deepEqual(counts, {
    ...createScanApprovalCounts(), approved: 1, skippedAlreadyApproved: 1, failed: 1
  });
  assert.deepEqual([...ledger.keys()], ["one", "three"]);

  const repeated = await runPaperScanApprovalBatch(campaignId, [rows[0], rows[0]], rpc);
  assert.equal(repeated.counts.skippedAlreadyApproved, 1);
  assert.equal(repeated.counts.skippedDuplicate, 1);
  assert.equal(repeated.completedSupporterIds.size, 0);
  assert.equal(ledger.size, 2);
});

test("stale approvals leave a newer review intact and do not stop the remaining batch", async () => {
  const firstOperator = review("one");
  let resume;
  const waitForOperator = new Promise((resolve) => { resume = resolve; });
  const current = new Map([[firstOperator.id, firstOperator]]);
  const rpc = async (row) => {
    await waitForOperator;
    if (current.has(row.id) && current.get(row.id).reviewVersion !== row.reviewVersion) {
      return result(row, "stale_review_version");
    }
    const saved = supporter(row);
    current.set(row.id, { ...row, status: "Approved" });
    return result(row, "approval_completed", saved);
  };

  const batch = runPaperScanApprovalBatch(campaignId, [firstOperator, review("two")], rpc);
  const edited = { ...firstOperator, status: "Rejected", reviewVersion: 2 };
  current.set(firstOperator.id, edited);
  resume();
  const outcome = await batch;
  assert.equal(outcome.counts.staleConflict, 1);
  assert.equal(outcome.counts.approved, 1);
  assert.equal(current.get(firstOperator.id), edited);
  assert.equal(current.get("two").status, "Approved");
});

test("same-tab single and batch locks prevent overlapping approval of the same draft", () => {
  const lock = createScanApprovalLock();
  assert.equal(lock.startSingle("one"), true);
  assert.equal(lock.isScanLocked("one"), true);
  assert.equal(lock.startBatch(["one", "two"]), false);
  lock.finishSingle("one");
  assert.equal(lock.startBatch(["one", "two"]), true);
  assert.equal(lock.isScanLocked("two"), true);
  assert.equal(lock.startSingle("two"), false);
  lock.finishBatch();
  assert.equal(lock.isScanLocked("two"), false);
});

test("rejected, cross-campaign, and duplicate participation outcomes never count as new", async () => {
  const rows = [
    review("rejected", { status: "Rejected" }),
    review("foreign", { campaignId: "foreign" }),
    review("same-source"),
    review("same-phone")
  ];
  const requests = [];
  const { counts } = await runPaperScanApprovalBatch(campaignId, rows, async (row) => {
    requests.push(row.id);
    return result(row, row.id === "same-source" ? "same_source_row_blocked" : "exact_phone_duplicate_blocked");
  });
  assert.deepEqual(requests, ["same-source", "same-phone"]);
  assert.equal(counts.failed, 2);
  assert.equal(counts.skippedDuplicate, 2);
  assert.equal(counts.approved, 0);
});

test("failed uploads and inline storage replies never create a review or invoke OCR", async () => {
  const file = new File(["private"], "paper.jpg", { type: "image/jpeg" });
  const draft = review("scan");
  const unexpected = () => assert.fail("only a successful private upload may create a review");
  await assert.rejects(
    savePrivatePaperReview(draft, file, async () => { throw new Error("offline"); }, unexpected, unexpected),
    /offline/
  );
  await assert.rejects(
    savePrivatePaperReview(draft, file, async () => ({ path: "  DATA:image/jpeg;base64,cHJpdmF0ZQ==" }), unexpected, unexpected),
    /object key/
  );
  assert.equal(draft.filePath, undefined);
});

test("private upload stores only the object key and keeps a manual draft when OCR returns no result", async () => {
  const file = new File(["private"], "paper.jpg", { type: "image/jpeg" });
  const inline = "data:image/jpeg;base64,cHJpdmF0ZQ==";
  const draft = review("scan", { fileUrl: inline, capturedAt: timestamp });
  const saved = [];
  await savePrivatePaperReview(draft, file, async (actual) => {
    assert.equal(actual, file);
    return { path: "workspace/campaign/batch/scan.jpg" };
  }, async (row) => {
    assert.equal(row.fileUrl, undefined);
    return { ...row, parsedSigner: { ...row.parsedSigner, scanFileUrl: inline } };
  }, (row) => saved.push(row));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].filePath, "workspace/campaign/batch/scan.jpg");
  assert.equal(saved[0].status, "Needs review");
  assert.equal(saved[0].extractedText, draft.extractedText);
  assert.doesNotMatch(JSON.stringify(saved), /base64/);
});

test("paper consent records attribution, allows multiword draft input, and suppresses communication opt-ins", () => {
  const capture = buildPaperCaptureMetadata({
    sourceBatchId: " batch-1 ",
    collectorId: " volunteer-1 ",
    collectorName: " Asha Das ",
    capturedAt: timestamp,
    paperConsentRecorded: true,
    smsConsent: true,
    whatsappConsent: true,
    noOngoingCommunications: true,
    consentPurpose: " Paper support ",
    consentCapturedAt: timestamp
  });
  assert.deepEqual(capture, {
    sourceBatchId: "batch-1",
    collectorId: "volunteer-1",
    collectorName: "Asha Das",
    capturedAt: timestamp,
    paperConsentRecorded: true,
    smsConsent: false,
    whatsappConsent: false,
    noOngoingCommunications: true,
    consentPurpose: "Paper support",
    consentCapturedAt: timestamp,
    consentCapturedBy: "Asha Das"
  });

  const draft = review("one", capture);
  assert.equal(hasCompletePaperConsent(draft), true);
  assert.equal(hasCompletePaperConsent({ ...draft, consentCapturedAt: "invalid" }), false);
  assert.equal(hasCompletePaperConsent({ ...draft, collectorName: "", collectorId: "" }), false);
  assert.equal(updatePaperScanDraft(draft, { consentPurpose: "Paper support " }).consentPurpose, "Paper support ");
  const optedOut = updatePaperScanDraft(draft, { paperConsentRecorded: false, smsConsent: true });
  assert.equal(hasCompletePaperConsent(optedOut), false);
  assert.equal(optedOut.smsConsent, false);
  assert.equal(optedOut.whatsappConsent, false);
  assert.equal(optedOut.consentCapturedAt, undefined);
  assert.equal(optedOut.consentCapturedBy, undefined);
  assert.equal(optedOut.collectorId, "volunteer-1");
});
