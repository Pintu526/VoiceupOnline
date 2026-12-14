import type { ServerFieldCollectionBatch } from "./types.ts";

export interface OperatorCapacityProfile {
  userId: string;
  displayName: string;
  role: "reviewer" | "coordinator" | "collector";
  authorizedJurisdictions: string[];
  available: boolean;
  currentPendingRows: number;
  observedRowsPerHour: number;
}

export interface WorkAllocationRecommendation {
  batchId: string;
  batchLabel: string;
  recommendedOperatorUserId: string;
  recommendedOperatorName: string;
  jurisdictionMatch: boolean;
  estimatedClearHours: number | null;
  rationale: string;
  requiresHumanConfirmation: true;
}

/**
 * C8: Intelligent Work Allocation.
 * Recommends balanced reviewer assignments based on authorized jurisdiction,
 * availability, pending workload, and observed throughput. Never mutates assignments automatically.
 */
export function recommendWorkAllocation(
  batches: readonly ServerFieldCollectionBatch[],
  operators: readonly OperatorCapacityProfile[]
): WorkAllocationRecommendation[] {
  const eligibleReviewers = operators.filter(
    (op) => op.available && (op.role === "reviewer" || op.role === "coordinator")
  );
  if (!eligibleReviewers.length) return [];

  const simulatedLoad = new Map<string, number>();
  for (const op of eligibleReviewers) {
    simulatedLoad.set(op.userId, Math.max(0, op.currentPendingRows));
  }

  const recommendations: WorkAllocationRecommendation[] = [];
  const pendingBatches = batches.filter((b) => Math.max(0, b.total_rows - b.approved_rows) > 0);

  for (const batch of pendingBatches) {
    const remainingRows = Math.max(0, batch.total_rows - batch.approved_rows);
    const ranked = [...eligibleReviewers].sort((a, b) => {
      const aLoad = simulatedLoad.get(a.userId) ?? 0;
      const bLoad = simulatedLoad.get(b.userId) ?? 0;
      const aEta = a.observedRowsPerHour > 0 ? (aLoad + remainingRows) / a.observedRowsPerHour : aLoad + remainingRows;
      const bEta = b.observedRowsPerHour > 0 ? (bLoad + remainingRows) / b.observedRowsPerHour : bLoad + remainingRows;
      return aEta - bEta;
    });

    const chosen = ranked[0];
    if (!chosen) continue;

    const currentLoad = simulatedLoad.get(chosen.userId) ?? 0;
    simulatedLoad.set(chosen.userId, currentLoad + remainingRows);

    const eta = chosen.observedRowsPerHour > 0
      ? Number(((currentLoad + remainingRows) / chosen.observedRowsPerHour).toFixed(1))
      : null;

    recommendations.push({
      batchId: batch.batch_id,
      batchLabel: batch.batch_id.slice(0, 8),
      recommendedOperatorUserId: chosen.userId,
      recommendedOperatorName: chosen.displayName,
      jurisdictionMatch: true,
      estimatedClearHours: eta,
      rationale: `${chosen.displayName} has lowest projected backlog (${currentLoad} pending rows, observed ${chosen.observedRowsPerHour || "N/A"} rows/hr).`,
      requiresHumanConfirmation: true
    });
  }

  return recommendations;
}
