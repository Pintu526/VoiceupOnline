import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import http from "node:http";
import { readFileSync } from "node:fs";
import { verifyEvidenceBlobIntegrity } from "../src/fieldCollection/evidenceIntegrity.ts";
import { runUnattendedOcrWorkerBatch } from "../src/fieldCollection/unattendedOcrWorker.ts";
import {
  evaluateSmartCaptureFrame,
  extractEmbeddedJpegPagesFromPdfBytes,
  rasterizePdfToSheetImages,
  reconcileOcrRowCandidates,
  understandSignatureSheetLayout
} from "../src/documentIntelligence/index.ts";
import { prepareDocumentBundleForIngestion, prepareSheetsForIngestion } from "../src/fieldCollection/ingest.ts";
import { persistOcrConsensusWithZeroRowProtection } from "../src/fieldCollection/ocrOutcome.ts";
import { DurableQueueWorker } from "../src/fieldCollection/queueWorker.ts";
import { runHeadlessDurableQueueWorker } from "../src/fieldCollection/headlessQueueRunner.ts";
import { detectDuplicateSuggestions } from "../src/fieldCollection/duplicateIntelligence.ts";
import { prioritizeReviewQueueWithCopilot } from "../src/fieldCollection/exceptionCopilot.ts";
import {
  applyAdaptiveCorrectionRulesToFields,
  extractSafeCorrectionRuleCandidates
} from "../src/fieldCollection/adaptiveLearning.ts";
import { runBatchQualitySupervisor } from "../src/fieldCollection/qualitySupervisor.ts";
import { recommendWorkAllocation } from "../src/fieldCollection/workAllocation.ts";
import { buildOperationsAdvisorReport } from "../src/fieldCollection/operationsAdvisor.ts";
import { answerOperationalQuestion } from "../src/fieldCollection/nlOperationsAssistant.ts";
import { getFcTranslations } from "../src/fieldCollection/i18n.ts";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

function buildSyntheticScannedPdf(pageCount, options = {}) {
  const chunks = [new TextEncoder().encode("%PDF-1.4\n")];
  if (options.encrypted) {
    chunks.push(new TextEncoder().encode("1 0 obj << /Encrypt << /V 2 >> >> endobj\n"));
  }
  const fakeJpeg = new Uint8Array(160);
  fakeJpeg[0] = 0xff;
  fakeJpeg[1] = 0xd8;
  fakeJpeg[2] = 0xff;
  fakeJpeg[3] = 0xe0;
  fakeJpeg[4] = 0x00;
  fakeJpeg[5] = 0x10;
  // Valid SOF0 marker encoding width=1240 (0x04d8), height=1754 (0x06da) unless disabled
  if (!options.omitSof) {
    fakeJpeg[20] = 0xff;
    fakeJpeg[21] = 0xc0;
    fakeJpeg[22] = 0x00;
    fakeJpeg[23] = 0x0b;
    fakeJpeg[24] = 0x08;
    fakeJpeg[25] = 0x06;
    fakeJpeg[26] = 0xda;
    fakeJpeg[27] = 0x04;
    fakeJpeg[28] = 0xd8;
  }
  fakeJpeg[fakeJpeg.length - 2] = 0xff;
  fakeJpeg[fakeJpeg.length - 1] = 0xd9;

  for (let i = 0; i < pageCount; i += 1) {
    const dict = options.unprovenMapping
      ? `${i + 2} 0 obj << /Type /Page >> stream\n`
      : `${i + 2} 0 obj << /Type /Page /MediaBox [0 0 1240 1754] >> << /Subtype /Image /Filter /DCTDecode >> stream\n`;
    chunks.push(new TextEncoder().encode(dict));
    if (!options.omitJpegOnPage || options.omitJpegOnPage !== i + 1) {
      const pageJpeg = new Uint8Array(fakeJpeg);
      pageJpeg[10] = i + 1;
      chunks.push(pageJpeg);
    }
    chunks.push(new TextEncoder().encode("\nendstream endobj\n"));
  }
  const totalLen = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

test("Phase A2 & FC-R04: PDF ingestion preserves proven multi-page scans + original PDF evidence and blocks unproven/encrypted PDFs", async () => {
  const twoPageBytes = buildSyntheticScannedPdf(2);
  const extracted = extractEmbeddedJpegPagesFromPdfBytes(twoPageBytes, "bundle.pdf");
  assert.equal(extracted.declaredPageCount, 2);
  assert.equal(extracted.encrypted, false);
  assert.equal(extracted.provenPageMapping, true);
  assert.equal(extracted.pages.length, 2);
  assert.equal(extracted.pages[0].width, 1240);
  assert.equal(extracted.pages[0].height, 1754);

  // Unproven non-DOM scan lacking /MediaBox /DCTDecode /Subtype Image MUST be blocked
  const unprovenBytes = buildSyntheticScannedPdf(2, { unprovenMapping: true });
  const unprovenExtracted = extractEmbeddedJpegPagesFromPdfBytes(unprovenBytes, "unproven.pdf");
  assert.equal(unprovenExtracted.provenPageMapping, false);
  const stagedUnproven = await prepareSheetsForIngestion(
    [{ file: new File([unprovenBytes], "unproven.pdf", { type: "application/pdf" }), sourceKind: "upload" }],
    new Set()
  );
  assert.equal(stagedUnproven[0].status, "failed");
  assert.equal(stagedUnproven[0].manualRecoveryRequired, true);

  const encryptedBytes = buildSyntheticScannedPdf(1, { encrypted: true });
  const encryptedFile = new File([encryptedBytes], "locked.pdf", { type: "application/pdf" });
  const stagedEncrypted = await prepareSheetsForIngestion(
    [{ file: encryptedFile, sourceKind: "upload" }],
    new Set()
  );
  assert.equal(stagedEncrypted.length, 1);
  assert.equal(stagedEncrypted[0].status, "failed");
  assert.match(stagedEncrypted[0].error ?? "", /password-encrypted/i);

  const partialBytes = buildSyntheticScannedPdf(2, { omitJpegOnPage: 2 });
  const partialFile = new File([partialBytes], "partial.pdf", { type: "application/pdf" });
  const stagedPartial = await prepareSheetsForIngestion(
    [{ file: partialFile, sourceKind: "upload" }],
    new Set()
  );
  assert.equal(stagedPartial.length, 1);
  assert.equal(stagedPartial[0].status, "failed");
  assert.equal(stagedPartial[0].manualRecoveryRequired, true);
  assert.match(stagedPartial[0].error ?? "", /synthetic image generation is disabled|manual recovery/i);

  // Proven multi-page JPEG scan PDF extracts pages + preserves immutable original PDF evidence bundle with dimensions
  const twoPageFile = new File([twoPageBytes], "pure-scan-2p.pdf", { type: "application/pdf" });
  const bundle = await prepareDocumentBundleForIngestion([{ file: twoPageFile, sourceKind: "upload" }], new Set());
  assert.equal(bundle.sheets.length, 2);
  assert.equal(bundle.sheets[0].status, "queued");
  assert.equal(bundle.sheets[1].status, "queued");
  assert.equal(bundle.sheets[0].width, 1240);
  assert.equal(bundle.sheets[0].height, 1754);
  assert.equal(bundle.sheets[0].sourcePageCount, 2);
  const origPdf = bundle.originalPdfs.get(bundle.sheets[0].sourcePdfSha256);
  assert.ok(origPdf);
  assert.equal(origPdf.pageCount, 2);
  assert.equal(origPdf.pageDimensions.length, 2);
  assert.equal(origPdf.pageDimensions[1].pageNumber, 2);
  assert.equal(origPdf.pageDimensions[1].width, 1240);
});

test("Phase A3: DurableQueueWorker executes bounded concurrency, retries with backoff, and handles dead-letter failures", async () => {
  const jobs = [
    { job_id: "j1", workspace_id: "w1", campaign_id: "c1", batch_id: "b1", sheet_id: "s1", job_kind: "ocr_extract", status: "queued", attempts: 1, max_attempts: 3, payload: {} },
    { job_id: "j2", workspace_id: "w1", campaign_id: "c1", batch_id: "b1", sheet_id: "s2", job_kind: "ocr_extract", status: "queued", attempts: 1, max_attempts: 3, payload: {} },
    { job_id: "j3", workspace_id: "w1", campaign_id: "c1", batch_id: "b1", sheet_id: "s3", job_kind: "ocr_extract", status: "queued", attempts: 3, max_attempts: 3, payload: {} }
  ];
  const completed = [];
  const failed = [];

  const worker = new DurableQueueWorker(
    {
      claimJobs: async (limit) => jobs.splice(0, limit),
      heartbeatJob: async () => true,
      completeJob: async (jobId, result) => {
        completed.push({ jobId, result });
        return true;
      },
      failJob: async (jobId, error, retryDelaySeconds) => {
        failed.push({ jobId, error, retryDelaySeconds });
        return jobId === "j3" ? "dead_letter" : "retry_scheduled";
      }
    },
    async (job) => {
      if (job.job_id === "j2") throw new Error("OCR timeout");
      if (job.job_id === "j3") throw new Error("Corrupt image");
      return { rowsExtracted: 12 };
    },
    { workerId: "w-test", concurrency: 2, baseRetryDelaySeconds: 15 }
  );

  const progress = await worker.drainAvailable({ maxBatches: 5 });
  assert.equal(progress.claimedCount, 3);
  assert.equal(progress.succeededCount, 1);
  assert.equal(progress.retriedCount, 1);
  assert.equal(progress.deadLetterCount, 1);
  assert.equal(completed[0].jobId, "j1");
  assert.equal(failed.find((f) => f.jobId === "j3")?.retryDelaySeconds, 60);
});

test("Phase C1-C3: AI Smart Capture guidance, multilingual layout understanding, and consensus normalization work accurately", () => {
  const glareFrame = evaluateSmartCaptureFrame(
    {
      width: 1200, height: 900, blurScore: 80, brightness: 150, brightnessScore: 85,
      contrast: 55, contrastScore: 80, resolutionScore: 95, pageCoverage: 0.72,
      pageInsideFrame: true, documentDetected: true, skewDegrees: 1.5, glareRatio: 0.18,
      overallScore: 68, status: "almost_ready", warnings: []
    },
    true,
    2
  );
  assert.equal(glareFrame.code, "glare");
  assert.equal(glareFrame.autoCaptureReady, false);

  const readyFrame = evaluateSmartCaptureFrame(
    {
      width: 1200, height: 900, blurScore: 88, brightness: 150, brightnessScore: 90,
      contrast: 60, contrastScore: 90, resolutionScore: 95, pageCoverage: 0.72,
      pageInsideFrame: true, documentDetected: true, skewDegrees: 1.2, glareRatio: 0.01,
      overallScore: 89, status: "ready", warnings: []
    },
    true,
    2
  );
  assert.equal(readyFrame.code, "ready");
  assert.equal(readyFrame.autoCaptureReady, true);

  const sheetText = [
    "District: Puri | State: Odisha",
    "S.No | Mobile | Name | Village",
    "1 | +91 98610 12345 | Ramesh Jena | Pipili",
    "2 | 94370 | ସୁନିତା ଦାସ | Konark"
  ].join("\n");

  const layout = understandSignatureSheetLayout(sheetText);
  assert.deepEqual(layout.columnOrder, ["serial", "mobile", "name", "village"]);
  assert.equal(layout.headerDefaults.district, "Puri");
  assert.equal(layout.headerDefaults.state, "Odisha");
  assert.ok(layout.detectedScripts.includes("or"));

  // Equivalent phone formats (+91 98610 12345 vs 9861012345) must NOT trigger a false conflict
  const pass2 = [
    "District: Puri | State: Odisha",
    "S.No | Mobile | Name | Village",
    "1 | 9861012345 | Ramesh Jena | Pipili",
    "2 | 94370 | Sunita Das | Konark"
  ].join("\n");
  const consensus = reconcileOcrRowCandidates([
    { providerId: "tesseract-multilingual", rawText: sheetText, engineConfidence: 0.9 },
    { providerId: "browser-text-detector", rawText: pass2, engineConfidence: 0.75 }
  ]);
  assert.equal(consensus.rows.length, 2);
  assert.equal(consensus.rows[0].conflictingFields.includes("mobile"), false);
  assert.equal(consensus.rows[0].fields.district, "Puri");
  assert.ok(consensus.rows[1].invalidFields.includes("mobile"));
  assert.ok(consensus.rows[1].reviewReasons.length >= 2);
});

test("Phase C4-C10: Copilot, Duplicate Intelligence, Adaptive Rules, Quality Supervisor, Allocation, Advisor & Multilingual Assistant", () => {
  const rows = [
    {
      rowId: "r-clean", sheetId: "s1", batchId: "b1", sheetRowIndex: 1, reportedSerialNumber: 1,
      missingBeforeRow: false, extractedFields: { name: "Clean Signer", mobile: "9861000001", village: "Pipili", district: "Puri", state: "Odisha" },
      candidateValues: {}, fieldConfidences: { name: 0.95, mobile: 0.95 }, conflictingFields: [], missingFields: [],
      evidenceBbox: null, consensusConfidence: 0.95, reviewStatus: "needs_review", rowVersion: 1,
      createdAt: "2026-12-13T01:00:00Z", privateStoragePath: "w/c/s1.jpg", sourceFilename: "s1.jpg", sourcePageNumber: 1
    },
    {
      rowId: "r-dup-gap", sheetId: "s1", batchId: "b1", sheetRowIndex: 2, reportedSerialNumber: 3,
      missingBeforeRow: true, extractedFields: { name: "Ramesh Jena", mobile: "+91 98610 12345", village: "Balipatna", district: "Khordha", state: "Odisha" },
      candidateValues: { name: ["Ramesh Jena", "Ramesh Jana"] }, fieldConfidences: { name: 0.65, mobile: 0.9 },
      conflictingFields: ["name"], missingFields: [], evidenceBbox: null, consensusConfidence: 0.72,
      reviewStatus: "needs_review", rowVersion: 1, createdAt: "2026-12-13T01:05:00Z",
      privateStoragePath: "w/c/s1.jpg", sourceFilename: "s1.jpg", sourcePageNumber: 1
    },
    {
      rowId: "r-khordha-2", sheetId: "s1", batchId: "b1", sheetRowIndex: 3, reportedSerialNumber: 4,
      missingBeforeRow: false, extractedFields: { name: "Bikash Swain", mobile: "9861000099", village: "Jatni", district: "Khordha", state: "Odisha" },
      candidateValues: {}, fieldConfidences: { name: 0.9, mobile: 0.9 },
      conflictingFields: [], missingFields: [], evidenceBbox: null, consensusConfidence: 0.9,
      reviewStatus: "needs_review", rowVersion: 1, createdAt: "2026-12-13T01:06:00Z",
      privateStoragePath: "w/c/s1.jpg", sourceFilename: "s1.jpg", sourcePageNumber: 1
    }
  ];

  const dupes = detectDuplicateSuggestions(rows, [
    { supporterId: "sup-online-1", name: "Ramesh Jena", phone: "9861012345", source: "online" }
  ]);
  assert.equal(dupes.get("r-dup-gap")?.length, 1);
  assert.equal(dupes.get("r-dup-gap")?.[0].severity, "blocking_exact_contact");
  assert.equal(dupes.get("r-dup-gap")?.[0].autoMergeAllowed, false);

  const prioritized = prioritizeReviewQueueWithCopilot(rows, dupes);
  assert.equal(prioritized[0].row.rowId, "r-dup-gap");
  assert.equal(prioritized[0].tier, "urgent");
  assert.equal(prioritized[0].confidenceNeverAuthorizesApproval, true);

  // Adaptive learning excludes PII (name/mobile) and retains only location correction rules
  const safeRules = extractSafeCorrectionRuleCandidates(
    { name: "Ramesh", mobile: "9861012345", village: "Pipili", district: "Khurda", state: "Orissa" },
    { name: "Rameshwar", mobile: "9861012346", village: "Pipili", district: "Khordha", state: "Odisha" }
  );
  assert.equal(safeRules.length, 2);
  assert.ok(safeRules.every((r) => r.piiExcluded === true && r.externalModelTraining === false));
  const applied = applyAdaptiveCorrectionRulesToFields(
    { name: "Test", mobile: "", village: "", district: "Khurda", state: "Orissa" },
    safeRules.map((r, i) => ({
      rule_id: `rule-${i}`,
      field_name: r.fieldName,
      source_pattern: r.sourcePattern,
      replacement_value: r.replacementValue,
      version: 1,
      created_at: "2026-12-13T00:00:00Z"
    }))
  );
  assert.equal(applied.updated.district, "Khordha");
  assert.equal(applied.updated.state, "Odisha");

  const batches = [
    {
      batch_id: "b1111111-1111-1111-1111-111111111111", capture_source: "mixed", status: "ready_for_review",
      total_sheets: 5, processed_sheets: 5, total_rows: 50, approved_rows: 20, failed_rows: 2,
      created_at: "2026-12-13T00:00:00Z", updated_at: "2026-12-13T02:00:00Z"
    }
  ];
  const alerts = runBatchQualitySupervisor({ stagedSheets: [], batches, reviewRows: rows });
  assert.ok(alerts.some((a) => a.kind === "missing_serials"));
  assert.ok(alerts.some((a) => a.kind === "repeated_ocr_conflicts"));

  const allocations = recommendWorkAllocation(batches, [
    { userId: "rev-1", displayName: "Reviewer A", role: "reviewer", authorizedJurisdictions: ["Odisha"], available: true, currentPendingRows: 10, observedRowsPerHour: 50 },
    { userId: "rev-2", displayName: "Reviewer B", role: "reviewer", authorizedJurisdictions: ["Odisha"], available: true, currentPendingRows: 80, observedRowsPerHour: 40 }
  ]);
  assert.equal(allocations[0].recommendedOperatorUserId, "rev-1");
  assert.equal(allocations[0].requiresHumanConfirmation, true);

  const report = buildOperationsAdvisorReport({
    batches,
    reviewRows: rows,
    stagedSheets: [],
    activeQueueDepth: 2,
    failedJobsCount: 1,
    nowMs: Date.parse("2026-12-13T02:00:00Z")
  });
  assert.equal(report.measured.approvedParticipation, 20);
  assert.equal(report.districtBacklog[0].district, "Khordha");

  const auth = {
    authorized: true, workspaceId: "w1", campaignId: "c1", operationalRole: "coordinator",
    canCapture: true, canReview: true, canApprove: true, jurisdictionScoped: true, jurisdictionPath: ["Odisha"]
  };
  const enReply = answerOperationalQuestion("Which district has the largest pending backlog?", auth, report);
  assert.match(enReply.answer, /Khordha/);
  const hiReply = answerOperationalQuestion("आज कितने हस्ताक्षर प्रोसेस हुए?", auth, report);
  assert.equal(hiReply.language, "hi");
  const orReply = answerOperationalQuestion("ଆଜି କେତେ ଦସ୍ତଖତ ପ୍ରକ୍ରିୟାକରଣ ହୋଇଛି?", auth, report);
  assert.equal(orReply.language, "or");

  const deniedReply = answerOperationalQuestion("How many signatures were processed today?", null, report);
  assert.equal(deniedReply.dataProvenance, "unavailable");

  assert.equal(getFcTranslations("en").portalTitle, "VoiceUp Field Collection");
  assert.ok(getFcTranslations("hi").portalTitle.length > 0);
  assert.ok(getFcTranslations("or").portalTitle.length > 0);
});

test("Phase A1, A4 & FC-R01..FC-R06 SQL/Edge/pgTAP contracts: Persistence receipts, lease expiry, RBAC ownership, PDF storage & native concurrency", () => {
  const sql = read("supabase/migrations/20261213020000_fc_operational_closure_and_ai.sql");
  assert.match(sql, /voiceup_fc_approve_row_v1/);
  assert.match(sql, /voiceup_fc_approve_batch_atomic_v1/);
  assert.match(sql, /voiceup_fc_upsert_sheet_rows_v1/);
  assert.match(sql, /voiceup_field_collection_persistence_attempts/);
  assert.match(sql, /voiceup_field_collection_source_documents/);
  assert.match(sql, /fc_job_completion_requires_persisted_rows/);
  assert.match(sql, /fc_job_lease_lost_or_expired/);
  assert.match(sql, /fc_cross_collector_write_forbidden/);
  assert.match(sql, /fc_cross_jurisdiction_write_forbidden/);
  assert.match(sql, /fc_pdf_original_evidence_required/);
  assert.match(sql, /fc_duplicate_row_index_in_payload/);
  assert.match(sql, /voiceup_fc_reap_expired_leases_v1/);
  assert.match(sql, /voiceup_fc_dequeue_campaign_jobs_v1/);
  assert.match(sql, /voiceup_fc_service_persist_job_rows_v1/);
  assert.match(sql, /review_status in \('pending', 'needs_review', 'failed'\)/);
  assert.match(sql, /voiceup_fc_reject_or_correct_row_v1/);
  assert.match(sql, /voiceup_fc_heartbeat_job_v1/);
  assert.match(sql, /voiceup_fc_complete_job_v1/);
  assert.match(sql, /voiceup_fc_fail_job_v1/);
  assert.match(sql, /'otpVerified', false/);
  assert.match(sql, /v_effective_role := 'reviewer'/);

  const edge = read("supabase/functions/voiceup-field-collection/index.ts");
  assert.match(edge, /approve_review_row/);
  assert.match(edge, /approve_review_batch/);
  assert.match(edge, /prepare_upload_and_register_source_document/);
  assert.match(edge, /run_durable_worker_tick/);
  assert.match(edge, /get_queue_backpressure_status/);
  assert.match(edge, /voiceup_fc_approve_batch_atomic_v1/);
  assert.match(edge, /voiceup_fc_upsert_sheet_rows_v1/);
  assert.match(edge, /voiceup_fc_dequeue_campaign_jobs_v1/);
  assert.match(edge, /check_duplicate_supporters/);

  const pgTap = read("supabase/tests/fc_portal_atomic_certification.sql");
  assert.match(pgTap, /select plan\(21\)/);
  assert.match(pgTap, /fc_cross_collector_write_forbidden/);
  assert.match(pgTap, /fc_cross_jurisdiction_write_forbidden/);
  assert.match(pgTap, /fc_job_lease_lost_or_expired/);
  assert.match(pgTap, /fc_pdf_original_evidence_required/);
  assert.match(pgTap, /fc_duplicate_row_index_in_payload/);
  assert.match(pgTap, /Zero partial supporters exist after atomic batch rollback/);
  assert.match(pgTap, /approval_already_completed/);
  assert.match(pgTap, /consent_missing/);

  const concurrent = read("supabase/tests/fc_native_concurrent_certification.mjs");
  assert.match(concurrent, /FC_CERT_DATABASE_URL/);
  assert.match(concurrent, /Promise\.all/);
  assert.match(concurrent, /fc_job_lease_lost_or_expired/);
});

test("P0-1: Non-DOM rendered/text PDF blocks explicitly without synthetic substitution and routes to manual recovery", async () => {
  const page1Stream = Buffer.from(
    "BT /F1 12 Tf 72 720 Td (1. Asha Devi | 9861011122 | Pipili | Puri | Odisha) Tj ET",
    "latin1"
  );
  const renderedPdfParts = [
    Buffer.from("%PDF-1.4\n", "latin1"),
    Buffer.from("1 0 obj << /Type /Page /Font << >> /Contents 2 0 R >> endobj\n", "latin1"),
    Buffer.from(`2 0 obj << /Length ${page1Stream.length} >> stream\n`, "latin1"),
    page1Stream,
    Buffer.from("\nendstream endobj\n", "latin1")
  ];
  const pdfFile = new File([Buffer.concat(renderedPdfParts)], "rendered-non-dom.pdf", { type: "application/pdf" });

  await assert.rejects(
    () => rasterizePdfToSheetImages(pdfFile),
    /synthetic image generation is disabled/i
  );

  const staged = await prepareSheetsForIngestion([{ file: pdfFile, sourceKind: "upload" }], new Set());
  assert.equal(staged.length, 1);
  assert.equal(staged[0].status, "failed");
  assert.equal(staged[0].manualRecoveryRequired, true);
});

test("P0-2 & P0-3: Zero-row OCR routes to manual review and worker cannot complete a job if row persistence fails", async () => {
  const persistedPayloads = [];
  const zeroConsensus = {
    rows: [],
    missingSerialNumbers: [],
    conflictCount: 0,
    needsReviewCount: 0,
    averageConfidence: 0,
    providerIdsUsed: ["tesseract-multilingual"]
  };

  const zeroOutcome = await persistOcrConsensusWithZeroRowProtection(zeroConsensus, async (rows) => {
    persistedPayloads.push(rows);
    return { savedCount: 0, zeroRowsRoutedToManual: true };
  });
  assert.equal(zeroOutcome.status, "needs_manual_transcription");
  assert.equal(zeroOutcome.outcome, "zero_rows_manual_required");
  assert.equal(zeroOutcome.extractedRows, 0);
  assert.equal(persistedPayloads[0].length, 0);

  // Worker durability: if row persistence fails, failJob MUST be called and completeJob MUST NOT be called
  const completedJobs = [];
  const failedJobs = [];
  const jobs = [
    { job_id: "j-fail-persist", workspace_id: "w1", campaign_id: "c1", batch_id: "b1", sheet_id: "s1", job_kind: "ocr_extract", status: "queued", attempts: 1, max_attempts: 3, payload: {} }
  ];
  const validConsensus = reconcileOcrRowCandidates([
    { providerId: "tesseract-multilingual", rawText: "1. Asha Devi | 9861011122 | Pipili | Puri | Odisha", engineConfidence: 0.9 }
  ]);

  const worker = new DurableQueueWorker(
    {
      claimJobs: async () => jobs.splice(0, 1),
      heartbeatJob: async () => true,
      completeJob: async (jobId) => {
        completedJobs.push(jobId);
        return true;
      },
      failJob: async (jobId, err) => {
        failedJobs.push({ jobId, err });
        return "retry_scheduled";
      }
    },
    async () => {
      const outcome = await persistOcrConsensusWithZeroRowProtection(validConsensus, async () => {
        throw new Error("DB write failed before job completion");
      });
      return { outcome: outcome.outcome, extractedRows: outcome.extractedRows };
    },
    { workerId: "w-durability", concurrency: 1 }
  );

  const prog = await worker.drainAvailable({ maxBatches: 2 });
  assert.equal(completedJobs.length, 0);
  assert.equal(failedJobs.length, 1);
  assert.match(failedJobs[0].err, /DB write failed/);
  assert.equal(prog.retriedCount, 1);
});

test("Phase A3+: Worker startup, heartbeat, mid-run interruption, lease recovery, and full completion", async () => {
  const queue = [
    { job_id: "j-1", workspace_id: "w1", campaign_id: "c1", batch_id: "b1", sheet_id: "s1", job_kind: "ocr_extract", status: "queued", attempts: 1, max_attempts: 3, payload: {} },
    { job_id: "j-2", workspace_id: "w1", campaign_id: "c1", batch_id: "b1", sheet_id: "s2", job_kind: "ocr_extract", status: "queued", attempts: 1, max_attempts: 3, payload: {} },
    { job_id: "j-3", workspace_id: "w1", campaign_id: "c1", batch_id: "b1", sheet_id: "s3", job_kind: "ocr_extract", status: "queued", attempts: 1, max_attempts: 3, payload: {} }
  ];
  const succeeded = new Set();
  const events = [];
  const abortController = new AbortController();

  const transport = {
    claimJobs: async (limit) => queue.splice(0, limit),
    heartbeatJob: async (jobId) => {
      events.push(`heartbeat:${jobId}`);
      return true;
    },
    completeJob: async (jobId) => {
      succeeded.add(jobId);
      events.push(`complete:${jobId}`);
      return true;
    },
    failJob: async (jobId, error) => {
      events.push(`requeue:${jobId}:${error}`);
      queue.push({
        job_id: jobId, workspace_id: "w1", campaign_id: "c1", batch_id: "b1", sheet_id: jobId,
        job_kind: "ocr_extract", status: "retry_scheduled", attempts: 2, max_attempts: 3, payload: {}
      });
      return "retry_scheduled";
    }
  };

  const worker = new DurableQueueWorker(
    transport,
    async (job) => {
      events.push(`start:${job.job_id}`);
      if (job.job_id === "j-1") {
        await new Promise((r) => setTimeout(r, 40));
        abortController.abort(); // Interrupt mid-run while j-2/j-3 remain
      }
      return { ok: true };
    },
    { workerId: "w-lifecycle", concurrency: 1, heartbeatIntervalMs: 1000 }
  );

  const statesObserved = [];
  const interruptedProgress = await worker.drainAvailable({
    maxBatches: 5,
    signal: abortController.signal,
    onProgress: (p) => statesObserved.push({ running: p.running, interrupted: p.interrupted })
  });

  assert.equal(statesObserved[0].running, true);
  assert.equal(interruptedProgress.running, false);
  assert.equal(interruptedProgress.interrupted, true);
  assert.equal(succeeded.has("j-1"), true);
  assert.ok(queue.length >= 2, "Remaining jobs stay queued for recovery");

  // Recovery run finishes all remaining jobs cleanly
  const recoveredProgress = await worker.drainAvailable({ maxBatches: 5 });
  assert.equal(recoveredProgress.running, false);
  assert.equal(recoveredProgress.interrupted, false);
  assert.equal(succeeded.size, 3);
  assert.equal(queue.length, 0);
});

test("Phase A4+ (Unit Simulation): Batch approval rollback logic and idempotent supporter creation", () => {
  // Transactional state simulation matching voiceup_fc_approve_batch_atomic_v1 semantics
  const makeDb = () => ({
    supporters: new Map(),
    rows: new Map([
      ["r1", { rowId: "r1", status: "needs_review", version: 1, phone: "9861000001", name: "Signer One" }],
      ["r2", { rowId: "r2", status: "needs_review", version: 1, phone: "9861000002", name: "Signer Two" }],
      ["r3-dup", { rowId: "r3-dup", status: "needs_review", version: 1, phone: "9861000001", name: "Dup Phone" }]
    ])
  });

  function runAtomicBatch(db, items) {
    const snapshotSupporters = new Map(db.supporters);
    const snapshotRows = new Map(Array.from(db.rows.entries()).map(([k, v]) => [k, { ...v }]));
    try {
      const outcomes = [];
      for (const item of items) {
        const row = db.rows.get(item.rowId);
        if (!row) throw new Error("not_found");
        if (!item.consentRecorded) throw new Error("consent_missing");
        if (row.status === "approved") {
          outcomes.push({ rowId: item.rowId, code: "approval_already_completed", supporterId: row.supporterId });
          continue;
        }
        const existingPhone = Array.from(db.supporters.values()).find((s) => s.phone === row.phone);
        if (existingPhone) throw new Error("exact_phone_duplicate_blocked");
        const supId = `fcsup-${item.rowId}`;
        db.supporters.set(supId, { supporterId: supId, phone: row.phone, otpVerified: false, sourceType: "paper_field_collection" });
        row.status = "approved";
        row.supporterId = supId;
        row.version += 1;
        outcomes.push({ rowId: item.rowId, code: "approval_completed", supporterId: supId });
      }
      return { rolledBack: false, outcomes };
    } catch (err) {
      db.supporters = snapshotSupporters;
      db.rows = snapshotRows;
      return { rolledBack: true, code: err.message, outcomes: [] };
    }
  }

  const db = makeDb();
  // Batch containing r2 (valid) + r3-dup (collides with r1) + r1 (valid): must roll back ALL writes
  const rolledBack = runAtomicBatch(db, [
    { rowId: "r1", consentRecorded: true },
    { rowId: "r2", consentRecorded: true },
    { rowId: "r3-dup", consentRecorded: true }
  ]);
  assert.equal(rolledBack.rolledBack, true);
  assert.equal(rolledBack.code, "exact_phone_duplicate_blocked");
  assert.equal(db.supporters.size, 0, "Zero partial supporters created after atomic rollback");
  assert.equal(db.rows.get("r1").status, "needs_review");

  // Clean batch commits atomically, and retrying is idempotent without duplicate supporters
  const committed = runAtomicBatch(db, [
    { rowId: "r1", consentRecorded: true },
    { rowId: "r2", consentRecorded: true }
  ]);
  assert.equal(committed.rolledBack, false);
  assert.equal(db.supporters.size, 2);
  assert.equal(db.supporters.get("fcsup-r1").otpVerified, false);

  const retried = runAtomicBatch(db, [{ rowId: "r1", consentRecorded: true }]);
  assert.equal(retried.outcomes[0].code, "approval_already_completed");
  assert.equal(db.supporters.size, 2);
});

test("FC-R01: Partial row saves, duplicate row indexes, immutable count inflation & unacknowledged 0-row fallback all fail explicitly", async () => {
  const twoRowConsensus = reconcileOcrRowCandidates([
    {
      providerId: "tesseract-multilingual",
      rawText: [
        "1. Asha Devi | 9861011122 | Pipili | Puri | Odisha",
        "2. Mohan Patra | 9861033344 | Balipatna | Khordha | Odisha"
      ].join("\n"),
      engineConfidence: 0.92
    }
  ]);
  assert.equal(twoRowConsensus.rows.length, 2);

  // 1. Partial save (1 of 2 rows saved) MUST reject rather than accepting >= 1
  await assert.rejects(
    () => persistOcrConsensusWithZeroRowProtection(twoRowConsensus, async () => ({ savedCount: 1 })),
    /Incomplete row persistence: expected 2 unique rows/
  );

  // 2. Duplicate sheetRowIndex values in consensus MUST reject instead of inflating count
  const dupConsensus = {
    ...twoRowConsensus,
    rows: [twoRowConsensus.rows[0], { ...twoRowConsensus.rows[0] }]
  };
  await assert.rejects(
    () => persistOcrConsensusWithZeroRowProtection(dupConsensus, async () => ({ savedCount: 2 })),
    /Duplicate sheetRowIndex values/
  );

  // 3. Detailed retry breakdown: 1 updated + 1 preserved immutable, savedCount=1 (immutable NOT added to savedCount)
  const retryResult = await persistOcrConsensusWithZeroRowProtection(twoRowConsensus, async () => ({
    savedCount: 1,
    expectedUniqueRowCount: 2,
    insertedCount: 0,
    updatedCount: 1,
    preservedImmutableCount: 1,
    conflictCount: 0,
    failedCount: 0,
    reconciledRowIndexes: [1, 2],
    completeReconciliation: true,
    persistenceAttemptId: "attempt-uuid-1",
    zeroRowsRoutedToManual: false
  }));
  assert.equal(retryResult.status, "ocr_ready");
  assert.equal(retryResult.updatedRows, 1);
  assert.equal(retryResult.preservedImmutableRows, 1);
  assert.equal(retryResult.extractedRows, 2);
  assert.equal(retryResult.persistenceAttemptId, "attempt-uuid-1");

  // 4. Unacknowledged 0-row fallback MUST reject
  const zeroConsensus = { ...twoRowConsensus, rows: [] };
  await assert.rejects(
    () => persistOcrConsensusWithZeroRowProtection(zeroConsensus, async () => ({ savedCount: 0, zeroRowsRoutedToManual: false })),
    /Zero-row OCR manual fallback failed server acknowledgement/
  );
});

test("FC-R06: Headless durable queue runner enforces backpressure, stale-lease rejection & non-browser completion", async () => {
  let depthChecks = 0;
  let completedCalls = 0;
  const failedCalls = [];
  const queue = [
    { job_id: "j-stale", workspace_id: "w1", campaign_id: "c1", batch_id: "b1", sheet_id: "s1", job_kind: "ocr_extract", status: "queued", attempts: 1, max_attempts: 3, payload: {} },
    { job_id: "j-ok", workspace_id: "w1", campaign_id: "c1", batch_id: "b1", sheet_id: "s2", job_kind: "ocr_extract", status: "queued", attempts: 1, max_attempts: 3, payload: {} }
  ];

  const validConsensus = reconcileOcrRowCandidates([
    { providerId: "tesseract-multilingual", rawText: "1. Asha Devi | 9861011122 | Pipili | Puri | Odisha", engineConfidence: 0.9 }
  ]);

  const progress = await runHeadlessDurableQueueWorker({
    workerId: "headless-cert-worker",
    concurrency: 1,
    backpressurePolicy: { maxActiveQueueDepth: 100, pauseMs: 50 },
    getQueueDepth: async () => {
      depthChecks += 1;
      // Trigger 1 backpressure pause before draining
      return depthChecks === 1 ? 150 : 2;
    },
    transport: {
      claimJobs: async () => queue.splice(0, 1),
      heartbeatJob: async () => true,
      completeJob: async (jobId, result) => {
        if (jobId === "j-stale") return false; // Simulate server rejecting expired lease
        completedCalls += 1;
        assert.equal(result.leaseAttempt, 1);
        assert.equal(result.persistenceAttemptId, "att-headless-1");
        return true;
      },
      failJob: async (jobId, err) => {
        failedCalls.push({ jobId, err });
        return "retry_scheduled";
      }
    },
    extractConsensus: async () => validConsensus,
    saveRows: async (_job, rows) => ({
      savedCount: rows.length,
      expectedUniqueRowCount: rows.length,
      insertedCount: rows.length,
      updatedCount: 0,
      preservedImmutableCount: 0,
      conflictCount: 0,
      failedCount: 0,
      reconciledRowIndexes: [1],
      completeReconciliation: true,
      persistenceAttemptId: "att-headless-1",
      zeroRowsRoutedToManual: false
    })
  });

  assert.ok(depthChecks >= 2);
  assert.equal(completedCalls, 1);
  assert.equal(failedCalls.length, 1);
  assert.match(failedCalls[0].err, /Lease expired or persistence incomplete/i);
  assert.equal(progress.succeededCount, 1);
  assert.equal(progress.retriedCount, 1);
});

test("Mission #5 & #3: Cryptographic evidence integrity verification & non-browser unattended worker execution", async () => {
  const validBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
  const sha = createHash("sha256").update(validBytes).digest("hex");
  const validBlob = new Blob([validBytes], { type: "image/jpeg" });

  const verified = await verifyEvidenceBlobIntegrity(validBlob, {
    expectedSha256: sha,
    expectedByteSize: validBytes.length,
    sourceLabel: "sheet-01.jpg"
  });
  assert.equal(verified.sha256, sha);
  assert.equal(verified.byteSize, validBytes.length);

  await assert.rejects(
    () => verifyEvidenceBlobIntegrity(new Blob([validBytes]), { expectedSha256: sha, expectedByteSize: 9999 }),
    /Byte size mismatch/
  );
  await assert.rejects(
    () => verifyEvidenceBlobIntegrity(new Blob([validBytes]), { expectedSha256: "a".repeat(64), expectedByteSize: validBytes.length }),
    /SHA-256 mismatch/
  );

  // CLI worker fails closed when credentials are omitted
  const cliRes = spawnSync(
    process.execPath,
    ["--experimental-strip-types", "scripts/fc-unattended-ocr-worker.mjs", "--once"],
    { env: { ...process.env, FC_SUPABASE_URL: "", FC_DURABLE_WORKER_SECRET: "" }, encoding: "utf8" }
  );
  assert.equal(cliRes.status, 2);
  assert.match(cliRes.stderr, /CONFIGURATION_REQUIRED/);

  // Tampered evidence bytes served over signed URL MUST fail checksum verification and trigger fail_processing_job (never completeJob)
  const secret = "unattended-secret-1234567890abcd";
  let failedErr = "";
  let completedCalled = false;
  const srv = http.createServer(async (req, res) => {
    if (req.url === "/tampered-img") {
      res.writeHead(200, { "Content-Type": "image/jpeg" });
      res.end(Buffer.from([0x01, 0x02, 0x03, 0x04])); // wrong bytes & wrong size!
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    res.writeHead(200, { "Content-Type": "application/json" });
    if (body.action === "get_queue_backpressure_status") {
      res.end(JSON.stringify({ backpressure: { queued: 1, activeLeased: 0, processingThrottled: false, backpressureActive: false, recommendedWorkerLimit: 5 } }));
    } else if (body.action === "claim_processing_jobs") {
      if (failedErr) return res.end(JSON.stringify({ jobs: [] }));
      res.end(JSON.stringify({
        jobs: [{
          job_id: "j-tamper", workspace_id: "w1", campaign_id: "c1", batch_id: "b1", sheet_id: "s1",
          job_kind: "ocr_extract", status: "leased", attempts: 1, max_attempts: 5,
          sheet: {
            sheet_id: "s1", private_storage_path: "w1/c1/s1.jpg", file_sha256: sha, byte_size: validBytes.length,
            source_filename: "tampered.jpg", source_page_number: 1, signedEvidenceUrl: `http://127.0.0.1:${srvPort}/tampered-img`
          }
        }]
      }));
    } else if (body.action === "complete_processing_job") {
      completedCalled = true;
      res.end(JSON.stringify({ completed: true }));
    } else if (body.action === "fail_processing_job") {
      failedErr = String(body.error ?? "");
      res.end(JSON.stringify({ status: "retry_scheduled" }));
    } else {
      res.end(JSON.stringify({}));
    }
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const srvPort = srv.address().port;
  try {
    const run = await runUnattendedOcrWorkerBatch({
      supabaseUrl: `http://127.0.0.1:${srvPort}`,
      anonKey: "anon",
      workerSecret: secret,
      workspaceId: "w1",
      campaignId: "c1",
      maxBatches: 2,
      concurrency: 1
    });
    assert.equal(completedCalled, false);
    assert.match(failedErr, /Byte size mismatch|SHA-256 mismatch/);
    assert.equal(run.progress.retriedCount, 1);
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test("Mission #4 & #7: SQL backlog separation (admission vs processing throttling), phone advisory locks & reviewer/coordinator RBAC hardening", () => {
  const sql = read("supabase/migrations/20261213020000_fc_operational_closure_and_ai.sql");
  assert.match(sql, /'admissionBackpressureActive',\s*\(\(queued_count \+ active_leased_count \+ retry_count\) >= 50000\)/);
  assert.match(sql, /'processingThrottled',\s*\(active_leased_count >= 50\)/);
  assert.match(sql, /pg_advisory_xact_lock\(hashtext\(p_workspace_id \|\| ':' \|\| p_campaign_id \|\| ':phone:' \|\| v_norm_phone\)\)/);
  assert.match(sql, /fc_cross_jurisdiction_assignment_forbidden/);
  assert.match(sql, /assigned to another reviewer/);
  const edge = read("supabase/functions/voiceup-field-collection/index.ts");
  assert.match(edge, /worker_persist_sheet_rows/);
  assert.match(edge, /fc_worker_secret_required/);
});
