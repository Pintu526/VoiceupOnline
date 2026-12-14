import type { ExceptionFilterMode } from "./reviewTriage.ts";
import type { ServerFieldCollectionBatch, ServerReviewRowItem, StagedIngestSheet } from "./types.ts";

export type QualityAlertKind =
  | "missing_pages"
  | "missing_serials"
  | "low_row_count"
  | "repeated_ocr_conflicts"
  | "duplicate_submissions"
  | "unresolved_mandatory"
  | "abnormal_rejections";

export interface BatchQualityAlert {
  id: string;
  kind: QualityAlertKind;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  recommendation: string;
  affectedCount: number;
  targetTab?: "upload" | "batches" | "review" | "progress";
  targetFilter?: ExceptionFilterMode;
  targetRowId?: string;
}

/**
 * C7: AI Quality Supervisor.
 * Inspects staged sheets, batches, and review rows for structural anomalies
 * without fabricating metrics, providing direct navigation to affected records.
 */
export function runBatchQualitySupervisor(input: {
  stagedSheets: readonly StagedIngestSheet[];
  batches: readonly ServerFieldCollectionBatch[];
  reviewRows: readonly ServerReviewRowItem[];
  expectedRowsPerSheet?: number;
}): BatchQualityAlert[] {
  const alerts: BatchQualityAlert[] = [];
  const expectedRows = Math.max(3, input.expectedRowsPerSheet ?? 10);

  // 1. Missing page numbers inside multi-page PDF / sequence groups
  const pagesBySource = new Map<string, number[]>();
  for (const sheet of input.stagedSheets) {
    const base = sheet.sourceFilename.replace(/#page-\d+.*$/i, "");
    const list = pagesBySource.get(base) ?? [];
    list.push(sheet.sourcePageNumber);
    pagesBySource.set(base, list);
  }
  const missingPages: string[] = [];
  for (const [source, pageNums] of pagesBySource.entries()) {
    if (pageNums.length < 2) continue;
    const sorted = Array.from(new Set(pageNums)).sort((a, b) => a - b);
    for (let p = sorted[0]; p <= sorted[sorted.length - 1]; p += 1) {
      if (!sorted.includes(p)) missingPages.push(`${source} p.${p}`);
    }
  }
  if (missingPages.length > 0) {
    alerts.push({
      id: "qs-missing-pages",
      kind: "missing_pages",
      severity: "critical",
      title: `Missing PDF/sequence page(s): ${missingPages.length}`,
      detail: `Sequence gap detected for: ${missingPages.slice(0, 5).join(", ")}.`,
      recommendation: "Re-scan or verify missing page(s) before completing batch.",
      affectedCount: missingPages.length,
      targetTab: "upload"
    });
  }

  // 2. Duplicate submissions
  const dupSheets = input.stagedSheets.filter((s) => s.status === "duplicate_blocked");
  if (dupSheets.length > 0) {
    alerts.push({
      id: "qs-duplicate-sheets",
      kind: "duplicate_submissions",
      severity: "warning",
      title: `Duplicate sheet submissions blocked (${dupSheets.length})`,
      detail: "SHA-256 fingerprint matched already-staged or uploaded evidence.",
      recommendation: "Confirm duplicates are re-uploads rather than mislabelled new sheets.",
      affectedCount: dupSheets.length,
      targetTab: "upload"
    });
  }

  // 3. Unexpected row-count discrepancies on OCR-ready sheets
  const lowRowSheets = input.stagedSheets.filter(
    (s) => s.status === "ocr_ready" && (s.reconciledRows?.length ?? 0) < Math.floor(expectedRows * 0.4)
  );
  if (lowRowSheets.length > 0) {
    alerts.push({
      id: "qs-low-row-count",
      kind: "low_row_count",
      severity: "warning",
      title: `Low row count on ${lowRowSheets.length} sheet(s)`,
      detail: `Extracted fewer than ${Math.floor(expectedRows * 0.4)} rows compared to ${expectedRows}-row sheet baseline.`,
      recommendation: "Inspect image framing/blur or use manual transcription fallback.",
      affectedCount: lowRowSheets.length,
      targetTab: "upload"
    });
  }

  // 4. Missing serial numbers in review rows
  const missingSerialRows = input.reviewRows.filter((r) => r.missingBeforeRow);
  if (missingSerialRows.length > 0) {
    alerts.push({
      id: "qs-missing-serials",
      kind: "missing_serials",
      severity: "critical",
      title: `Serial sequence gaps detected (${missingSerialRows.length} row(s))`,
      detail: "Paper serial numbers jump across consecutive rows, indicating possible skipped signature(s).",
      recommendation: "Inspect highlighted sheet rows and transcribe any missed lines.",
      affectedCount: missingSerialRows.length,
      targetTab: "review",
      targetFilter: "missing_serial",
      targetRowId: missingSerialRows[0].rowId
    });
  }

  // 5. Repeated OCR extraction conflicts
  const conflictRows = input.reviewRows.filter((r) => r.conflictingFields.length > 0);
  if (conflictRows.length > 0) {
    alerts.push({
      id: "qs-conflicts",
      kind: "repeated_ocr_conflicts",
      severity: conflictRows.length >= 5 ? "critical" : "warning",
      title: `OCR engine disagreements on ${conflictRows.length} row(s)`,
      detail: "Multi-pass OCR produced competing values requiring human confirmation.",
      recommendation: "Open Conflicts filter in Review to confirm candidate values against evidence.",
      affectedCount: conflictRows.length,
      targetTab: "review",
      targetFilter: "conflicts",
      targetRowId: conflictRows[0].rowId
    });
  }

  // 6. Unresolved mandatory fields
  const missingNameOrPhone = input.reviewRows.filter(
    (r) => !r.extractedFields.name?.trim() || !r.extractedFields.mobile?.trim()
  );
  if (missingNameOrPhone.length > 0) {
    alerts.push({
      id: "qs-mandatory",
      kind: "unresolved_mandatory",
      severity: "warning",
      title: `Incomplete mandatory info on ${missingNameOrPhone.length} row(s)`,
      detail: "Name or mobile is missing; cannot approve without verified paper evidence.",
      recommendation: "Review missing fields or reject illegible lines with a clear reason.",
      affectedCount: missingNameOrPhone.length,
      targetTab: "review",
      targetFilter: "needs_review",
      targetRowId: missingNameOrPhone[0].rowId
    });
  }

  // 7. Abnormal rejection rate across batches
  const totalBatchRows = input.batches.reduce((sum, b) => sum + b.total_rows, 0);
  const failedOrRejected = input.batches.reduce((sum, b) => sum + b.failed_rows, 0)
    + input.reviewRows.filter((r) => r.reviewStatus === "rejected").length;
  if (totalBatchRows >= 10 && failedOrRejected / totalBatchRows > 0.25) {
    alerts.push({
      id: "qs-abnormal-rejections",
      kind: "abnormal_rejections",
      severity: "critical",
      title: "Abnormal rejection/failure rate (>25%)",
      detail: `${failedOrRejected} of ${totalBatchRows} batch rows failed or were rejected.`,
      recommendation: "Check collector image quality guidance and verify sheet template alignment.",
      affectedCount: failedOrRejected,
      targetTab: "batches"
    });
  }

  return alerts;
}
