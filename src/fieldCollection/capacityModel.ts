import type { CapacityEstimateInput, CapacityEstimateReport } from "./types.ts";

export const DEFAULT_100M_CAPACITY_INPUT: CapacityEstimateInput = {
  targetSignatures: 100_000_000,
  signaturesPerSheet: 20,
  averageCompressedSheetKb: 280,
  exceptionRateForHumanReview: 0.18,
  dailyActiveReviewers: 1500,
  reviewsPerReviewerPerHour: 120,
  reviewHoursPerDay: 4,
  freeLocalOcrSecondsPerSheet: 3.5,
  workerConcurrency: 64
};

/**
 * Compute transparent storage, database, OCR and reviewer capacity estimates for
 * physical signature digitization without mutating or extrapolating live metrics.
 */
export function calculateFieldCollectionCapacity(
  partial: Partial<CapacityEstimateInput> = {}
): CapacityEstimateReport {
  const input: CapacityEstimateInput = {
    ...DEFAULT_100M_CAPACITY_INPUT,
    ...partial
  };

  const targetSignatures = Math.max(1, Math.trunc(input.targetSignatures));
  const signaturesPerSheet = Math.max(1, Math.trunc(input.signaturesPerSheet));
  const estimatedSheets = Math.ceil(targetSignatures / signaturesPerSheet);

  // Immutable original image bytes in private object storage (campaign-private)
  const totalImageBytes = estimatedSheets * Math.max(1, input.averageCompressedSheetKb) * 1024;
  const estimatedEvidenceStorageGb = Number((totalImageBytes / (1024 ** 3)).toFixed(2));

  // Relational Postgres row footprint (~650 B row + ~350 B btree/keyset index overhead)
  const bytesPerDbRow = 1000;
  const estimatedRowIndexStorageGb = Number(((targetSignatures * bytesPerDbRow) / (1024 ** 3)).toFixed(2));

  const exceptionRate = Math.max(0, Math.min(1, input.exceptionRateForHumanReview));
  const estimatedExceptionRows = Math.ceil(targetSignatures * exceptionRate);

  const dailyReviewCapacityRows = Math.max(
    1,
    Math.trunc(input.dailyActiveReviewers)
      * Math.max(1, input.reviewsPerReviewerPerHour)
      * Math.max(0.25, input.reviewHoursPerDay)
  );
  const daysToClearHumanReview = Number((estimatedExceptionRows / dailyReviewCapacityRows).toFixed(1));

  const singleWorkerOcrHours = Number(((estimatedSheets * Math.max(0.1, input.freeLocalOcrSecondsPerSheet)) / 3600).toFixed(1));
  const distributedOcrWallHours = Number((singleWorkerOcrHours / Math.max(1, input.workerConcurrency)).toFixed(1));

  // Storing rows inside voiceup_workspaces.data JSON would inflate each snapshot ~1.4 KB/row
  const workspaceJsonAntiBloatBytesSavedPerMillionRowsMb = 1400;

  const warnings: string[] = [];
  if (estimatedRowIndexStorageGb > 64) {
    warnings.push("Partition voiceup_field_collection_rows by (workspace_id, campaign_id) or range/hash at >50M rows.");
  }
  if (daysToClearHumanReview > 30) {
    warnings.push("Review throughput requires >30 days to clear exception queue; increase reviewers or consensus threshold tuning.");
  }

  return {
    targetSignatures,
    estimatedSheets,
    estimatedEvidenceStorageGb,
    estimatedRowIndexStorageGb,
    estimatedExceptionRows,
    dailyReviewCapacityRows,
    daysToClearHumanReview,
    singleWorkerOcrHours,
    distributedOcrWallHours,
    workspaceJsonAntiBloatBytesSavedPerMillionRowsMb,
    backpressureSafe: estimatedSheets <= 10_000_000,
    warnings
  };
}
