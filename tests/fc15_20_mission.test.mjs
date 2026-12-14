import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  extractTabularSignatureRows,
  normalizeIndicDigits,
  reconcileOcrRowCandidates
} from "../src/documentIntelligence/consensus.ts";
import {
  calculateFieldCollectionCapacity,
  DEFAULT_100M_CAPACITY_INPUT
} from "../src/fieldCollection/capacityModel.ts";
import { prepareSheetsForIngestion } from "../src/fieldCollection/ingest.ts";
import { filterExceptionReviewRows } from "../src/fieldCollection/reviewTriage.ts";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("FC-A & FC19 SQL/Edge: direct Collector & Coordinator access works without campaign_admin and uses keyset cursor pagination", () => {
  const sql = read("supabase/migrations/20261213010000_fc15_20_scale_sheets_and_direct_access.sql");
  assert.match(sql, /voiceup_fc_actor_authorization/);
  assert.match(sql, /v_effective_role := 'collector'[\s\S]*v_can_capture := true[\s\S]*v_can_review := false[\s\S]*v_can_approve := false/);
  assert.match(sql, /v_effective_role := 'coordinator'[\s\S]*voiceup_organise_path_contains/);
  assert.match(sql, /private_storage_path !~\* '\^data:'/);
  assert.match(sql, /voiceup_fc_sheets_campaign_sha256_uq/);
  assert.match(sql, /\(r\.created_at, r\.row_id\) < \(p_cursor_created_at, p_cursor_row_id\)/);
  assert.match(sql, /for update skip locked/);

  const edge = read("supabase/functions/voiceup-field-collection/index.ts");
  assert.match(edge, /enforceRuntimeSecurityGovernance/);
  assert.match(edge, /list_operational_campaigns/);
  assert.match(edge, /createSignedUploadUrl/);
  assert.match(edge, /createSignedUrl/);
  assert.match(edge, /callerClient\.rpc\("voiceup_fc_actor_authorization"/);
});

test("FC15: ingestion splits multi-page PDFs without silent drops and blocks duplicate SHA-256 images", async () => {
  const uniqueA = new File(["sheet-image-a"], "sheet-a.jpg", { type: "image/jpeg" });
  const duplicateA = new File(["sheet-image-a"], "sheet-a-copy.jpg", { type: "image/jpeg" });
  const pdfFile = new File(["%PDF-1.4 multi"], "bundle.pdf", { type: "application/pdf" });
  const emptyPdf = new File(["%PDF-1.4 empty"], "empty.pdf", { type: "application/pdf" });

  const knownSha = new Set();
  const res1 = await prepareSheetsForIngestion(
    [
      { file: uniqueA, sourceKind: "camera" },
      { file: duplicateA, sourceKind: "upload" },
      { file: pdfFile, sourceKind: "upload" }
    ],
    knownSha,
    {
      analyzeQuality: async () => ({
        width: 1600,
        height: 1200,
        blurScore: 82,
        brightness: 145,
        brightnessScore: 88,
        contrast: 64,
        contrastScore: 85,
        resolutionScore: 100,
        pageCoverage: 0.85,
        pageInsideFrame: true,
        documentDetected: true,
        skewDegrees: 1.1,
        glareRatio: 0.01,
        overallScore: 88,
        status: "ready",
        warnings: []
      }),
      pdfRasterizer: async () => [
        { pageNumber: 1, blob: new Blob(["pdf-page-1"], { type: "image/jpeg" }), filename: "bundle.pdf#p1.jpg" },
        { pageNumber: 2, blob: new Blob(["pdf-page-2"], { type: "image/jpeg" }), filename: "bundle.pdf#p2.jpg" }
      ]
    }
  );

  assert.equal(res1.length, 4);
  assert.equal(res1[0].status, "queued");
  assert.equal(res1[1].status, "duplicate_blocked");
  assert.equal(res1[2].sourceKind, "pdf_page");
  assert.equal(res1[2].sourcePageNumber, 1);
  assert.equal(res1[3].sourcePageNumber, 2);

  // Zero-page PDF never silently disappears — explicitly marked failed
  const resEmpty = await prepareSheetsForIngestion(
    [{ file: emptyPdf, sourceKind: "upload" }],
    knownSha,
    { pdfRasterizer: async () => [] }
  );
  assert.equal(resEmpty.length, 1);
  assert.equal(resEmpty[0].status, "failed");
  assert.match(resEmpty[0].error ?? "", /zero pages/i);
});

test("FC16 & FC17: Indic digits, multi-row extraction, missing-serial detection, and multi-engine OCR consensus", () => {
  assert.equal(normalizeIndicDigits("१२३ ୪୫୬"), "123 456");

  const pass1 = [
    "S.No | Name | Mobile | Village | District | State",
    "1. Rajesh Mohanty | 9861012345 | Balipatna | Khordha | Odisha",
    "३. ସୁନିତା ଦାସ | ୯୪୩୭୧୧୨୨୩୩ | Pipili | Puri | Odisha"
  ].join("\n");

  const pass2 = [
    "1. Rajesh Mohanty | 9861012345 | Balipatna | Khordha | Odisha",
    "3. Sunita Dash | 9437112233 | Pipili | Puri | Odisha"
  ].join("\n");

  const single = extractTabularSignatureRows(pass1);
  assert.equal(single.rows.length, 2);
  assert.deepEqual(single.missingSerialNumbers, [2]);
  assert.equal(single.rows[1].missingBeforeRow, true);
  assert.equal(single.rows[1].fields.mobile, "9437112233");
  assert.ok(single.rows[0].evidenceBbox.height > 0);

  const consensus = reconcileOcrRowCandidates([
    { providerId: "tesseract-multilingual", rawText: pass1, engineConfidence: 0.86 },
    { providerId: "browser-text-detector", rawText: pass2, engineConfidence: 0.72 }
  ]);

  assert.equal(consensus.rows.length, 2);
  assert.deepEqual(consensus.missingSerialNumbers, [2]);
  assert.equal(consensus.rows[0].conflictingFields.length, 0);
  assert.equal(consensus.rows[0].fields.name, "Rajesh Mohanty");
  assert.ok(consensus.rows[1].conflictingFields.includes("name"));
  assert.equal(consensus.rows[1].candidateValues.name?.length, 2);
  assert.equal(consensus.rows[1].needsHumanReview, true);
});

test("FC18: exception triage filters review conflicts, missing gaps, and pending rows accurately", () => {
  const sampleRows = [
    {
      rowId: "r1",
      sheetId: "s1",
      batchId: "b1",
      sheetRowIndex: 1,
      reportedSerialNumber: 1,
      missingBeforeRow: false,
      extractedFields: { name: "Clean Row", mobile: "9876543210", village: "", district: "", state: "" },
      candidateValues: {},
      fieldConfidences: { name: 0.96, mobile: 0.96 },
      conflictingFields: [],
      missingFields: [],
      evidenceBbox: null,
      consensusConfidence: 0.96,
      reviewStatus: "needs_review",
      rowVersion: 1,
      createdAt: "2026-12-13T00:00:00Z",
      privateStoragePath: "ws/camp/s1.jpg",
      sourceFilename: "s1.jpg",
      sourcePageNumber: 1
    },
    {
      rowId: "r2",
      sheetId: "s1",
      batchId: "b1",
      sheetRowIndex: 2,
      reportedSerialNumber: 3,
      missingBeforeRow: true,
      extractedFields: { name: "Conflict Row" },
      candidateValues: { name: ["Conflict Row", "Alternate Name"] },
      fieldConfidences: { name: 0.65 },
      conflictingFields: ["name"],
      missingFields: ["mobile"],
      evidenceBbox: null,
      consensusConfidence: 0.65,
      reviewStatus: "needs_review",
      rowVersion: 1,
      createdAt: "2026-12-13T00:00:01Z",
      privateStoragePath: "ws/camp/s1.jpg",
      sourceFilename: "s1.jpg",
      sourcePageNumber: 1
    }
  ];

  assert.equal(filterExceptionReviewRows(sampleRows, "all").length, 2);
  assert.deepEqual(filterExceptionReviewRows(sampleRows, "conflicts").map((r) => r.rowId), ["r2"]);
  assert.deepEqual(filterExceptionReviewRows(sampleRows, "missing_serial").map((r) => r.rowId), ["r2"]);
});

test("FC19 & FC20: 100M capacity model & synthetic multilingual benchmark harness execute deterministically", () => {
  const report = calculateFieldCollectionCapacity(DEFAULT_100M_CAPACITY_INPUT);
  assert.equal(report.targetSignatures, 100_000_000);
  assert.equal(report.estimatedSheets, 5_000_000);
  assert.ok(report.estimatedEvidenceStorageGb > 1000);
  assert.ok(report.workspaceJsonAntiBloatBytesSavedPerMillionRowsMb >= 1400);
  assert.ok(report.warnings.some((w) => /Partition/i.test(w)));

  // FC20 controlled local synthetic benchmark (250 sheets x 10 rows = 2,500 rows)
  const sampleSheetText = Array.from({ length: 10 }, (_, idx) => {
    const serial = idx === 6 ? 8 : idx + 1; // intentional missing serial 7 on every sheet
    return `${serial}. Signer ${idx + 1} | 98610${String(10000 + idx).slice(-5)} | Pipili | Puri | Odisha`;
  }).join("\n");

  const start = performance.now();
  let totalRows = 0;
  let totalMissingDetected = 0;
  for (let s = 0; s < 250; s += 1) {
    const consensus = reconcileOcrRowCandidates([
      { providerId: "tesseract-multilingual", rawText: sampleSheetText, engineConfidence: 0.9 },
      { providerId: "browser-text-detector", rawText: sampleSheetText, engineConfidence: 0.8 }
    ]);
    totalRows += consensus.rows.length;
    totalMissingDetected += consensus.missingSerialNumbers.length;
  }
  const elapsedMs = performance.now() - start;

  assert.equal(totalRows, 2500);
  assert.equal(totalMissingDetected, 250);
  assert.ok(elapsedMs < 5000, `Synthetic 2,500-row consensus benchmark exceeded 5s (${elapsedMs.toFixed(1)}ms)`);
});
