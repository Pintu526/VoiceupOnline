import type {
  OperationalSummarySnapshot,
  ServerFieldCollectionBatch,
  ServerReviewRowItem,
  StagedIngestSheet
} from "./types.ts";

export interface OperationsAdvisorReport {
  measured: {
    totalSheetsReceived: number;
    processedSheets: number;
    totalRowsDetected: number;
    pendingReviewRows: number;
    approvedParticipation: number;
    rejectedRows: number;
    failedOrDeadLetterRows: number;
    duplicateBlockedCount: number;
    todayProcessedRows: number;
    activeQueueDepth: number;
    failedJobsCount: number;
  };
  calculatedEstimates: {
    observedRowsPerHour: number | null;
    estimatedRemainingHours: number | null;
    bottleneckStage: "capture_backlog" | "ocr_queue" | "human_review_queue" | "failed_job_recovery" | "balanced";
    etaStatusLabel: string;
  };
  districtBacklog: Array<{ district: string; pendingCount: number }>;
  urgentBatchIds: string[];
  recommendations: string[];
}

/**
 * C9: AI Operations Advisor.
 * Computes live campaign metrics from authorized server & staged data, explicitly
 * separating measured values, calculated estimates, and unavailable throughput data.
 */
export function buildOperationsAdvisorReport(input: {
  batches: readonly ServerFieldCollectionBatch[];
  reviewRows: readonly ServerReviewRowItem[];
  stagedSheets: readonly StagedIngestSheet[];
  operationalSummary?: OperationalSummarySnapshot | null;
  activeQueueDepth: number;
  failedJobsCount: number;
  nowMs?: number;
}): OperationsAdvisorReport {
  const nowMs = input.nowMs ?? Date.now();
  const sumBatchSheets = input.batches.reduce((s, b) => s + b.total_sheets, 0);
  const sumProcessedSheets = input.batches.reduce((s, b) => s + b.processed_sheets, 0);
  const sumBatchRows = input.batches.reduce((s, b) => s + b.total_rows, 0);
  const sumBatchApproved = input.batches.reduce((s, b) => s + b.approved_rows, 0);
  const sumBatchFailed = input.batches.reduce((s, b) => s + b.failed_rows, 0);

  const summary = input.operationalSummary;
  const totalSheetsReceived = Math.max(sumBatchSheets, input.stagedSheets.filter((s) => s.status !== "duplicate_blocked").length);
  const totalRowsDetected = summary ? Math.max(summary.totalRows, sumBatchRows) : Math.max(sumBatchRows, input.reviewRows.length);
  const approvedParticipation = summary ? Math.max(summary.approvedRows, sumBatchApproved) : sumBatchApproved;
  const rejectedRows = summary ? summary.rejectedRows : input.reviewRows.filter((r) => r.reviewStatus === "rejected").length;
  const duplicateBlockedCount = (summary?.duplicateBlockedRows ?? 0)
    + input.stagedSheets.filter((s) => s.status === "duplicate_blocked").length;
  const pendingReviewRows = summary
    ? summary.pendingReviewRows
    : Math.max(
        input.reviewRows.filter((r) => r.reviewStatus === "pending" || r.reviewStatus === "needs_review").length,
        Math.max(0, totalRowsDetected - approvedParticipation - rejectedRows)
      );
  const failedOrDeadLetterRows = summary ? Math.max(summary.failedRows, sumBatchFailed) : sumBatchFailed;
  const todayProcessedRows = summary ? summary.todayProcessedRows : input.reviewRows.filter((r) => r.createdAt.slice(0, 10) === new Date(nowMs).toISOString().slice(0, 10)).length;

  // Compute observed throughput only when completed history spans > 1 minute
  let observedRowsPerHour: number | null = null;
  if (input.batches.length > 0 && approvedParticipation + totalRowsDetected > 0) {
    const earliestCreated = Math.min(...input.batches.map((b) => Date.parse(b.created_at) || nowMs));
    const elapsedHours = (nowMs - earliestCreated) / 3_600_000;
    if (elapsedHours >= 1 / 60) {
      observedRowsPerHour = Number((Math.max(approvedParticipation, totalRowsDetected) / elapsedHours).toFixed(1));
    }
  }

  const remainingWork = pendingReviewRows + input.activeQueueDepth * 10;
  const estimatedRemainingHours =
    observedRowsPerHour && observedRowsPerHour > 0 && remainingWork > 0
      ? Number((remainingWork / observedRowsPerHour).toFixed(1))
      : remainingWork === 0
        ? 0
        : null;

  const etaStatusLabel =
    remainingWork === 0
      ? "Queue clear (0 pending)"
      : estimatedRemainingHours !== null
        ? `~${estimatedRemainingHours} hr(s) estimated at observed ${observedRowsPerHour} rows/hr`
        : "Unavailable — insufficient completed processing history to project ETA";

  let bottleneckStage: OperationsAdvisorReport["calculatedEstimates"]["bottleneckStage"] = "balanced";
  if (input.failedJobsCount > 0) bottleneckStage = "failed_job_recovery";
  else if (pendingReviewRows > Math.max(20, input.activeQueueDepth * 5)) bottleneckStage = "human_review_queue";
  else if (input.activeQueueDepth > 0) bottleneckStage = "ocr_queue";
  else if (input.stagedSheets.some((s) => s.status === "queued")) bottleneckStage = "capture_backlog";

  const districtMap = new Map<string, number>();
  for (const row of input.reviewRows) {
    if (row.reviewStatus !== "pending" && row.reviewStatus !== "needs_review") continue;
    const dist = (row.extractedFields.district ?? "").trim() || "Unspecified District";
    districtMap.set(dist, (districtMap.get(dist) ?? 0) + 1);
  }
  const districtBacklog = Array.from(districtMap.entries())
    .map(([district, pendingCount]) => ({ district, pendingCount }))
    .sort((a, b) => b.pendingCount - a.pendingCount);

  const urgentBatchIds = input.batches
    .filter((b) => b.failed_rows > 0 || (b.total_rows > b.approved_rows && b.status === "ready_for_review"))
    .slice(0, 5)
    .map((b) => b.batch_id);

  const recommendations: string[] = [];
  if (input.failedJobsCount > 0) {
    recommendations.push(`Requeue ${input.failedJobsCount} failed/dead-letter worker job(s) in Progress & Operations.`);
  }
  if (pendingReviewRows > 0) {
    recommendations.push(`Prioritize ${pendingReviewRows} pending review row(s) using AI Exception Copilot.`);
  }
  if (input.stagedSheets.some((s) => s.status === "queued")) {
    recommendations.push("Upload locally staged sheets to private campaign storage so OCR workers can process them.");
  }
  if (!recommendations.length) {
    recommendations.push("Operations balanced — continue monitoring capture quality and daily collector targets.");
  }

  return {
    measured: {
      totalSheetsReceived,
      processedSheets: sumProcessedSheets,
      totalRowsDetected,
      pendingReviewRows,
      approvedParticipation,
      rejectedRows,
      failedOrDeadLetterRows,
      duplicateBlockedCount,
      todayProcessedRows,
      activeQueueDepth: input.activeQueueDepth,
      failedJobsCount: input.failedJobsCount
    },
    calculatedEstimates: {
      observedRowsPerHour,
      estimatedRemainingHours,
      bottleneckStage,
      etaStatusLabel
    },
    districtBacklog,
    urgentBatchIds,
    recommendations
  };
}
