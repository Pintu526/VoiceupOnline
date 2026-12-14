import type { DuplicateSuggestion } from "./duplicateIntelligence.ts";
import type { ServerReviewRowItem } from "./types.ts";

export type CopilotPriorityTier = "urgent" | "high" | "standard" | "clean_pending_human";

export interface CopilotPrioritizedRow {
  row: ServerReviewRowItem;
  priorityScore: number;
  tier: CopilotPriorityTier;
  reasons: string[];
  duplicateSuggestions: DuplicateSuggestion[];
  /** Explicit governance invariant: confidence never authorizes approval or digital verification */
  confidenceNeverAuthorizesApproval: true;
}

/**
 * C4: AI Exception Copilot.
 * Prioritizes the human review queue so operators immediately handle missing rows,
 * duplicate risks, OCR conflicts, invalid contacts, and incomplete mandatory fields.
 */
export function prioritizeReviewQueueWithCopilot(
  rows: readonly ServerReviewRowItem[],
  duplicatesByRowId: ReadonlyMap<string, DuplicateSuggestion[]> = new Map()
): CopilotPrioritizedRow[] {
  const scored: CopilotPrioritizedRow[] = rows.map((row) => {
    const reasons: string[] = [...(row.reviewReasons ?? [])];
    const dupes = duplicatesByRowId.get(row.rowId) ?? [];
    let score = 0;

    if (row.missingBeforeRow) {
      score += 45;
      if (!reasons.some((r) => /serial/i.test(r))) {
        reasons.push("Serial gap detected before this row; check sheet for skipped signature.");
      }
    }

    if (dupes.length > 0) {
      const hasBlocking = dupes.some((d) => d.severity === "blocking_exact_contact");
      score += hasBlocking ? 40 : 25;
      for (const d of dupes) reasons.push(d.reason);
    }

    if (row.conflictingFields.length > 0) {
      score += 30 + row.conflictingFields.length * 5;
      if (!reasons.some((r) => /disagreed|conflict/i.test(r))) {
        reasons.push(`OCR passes disagreed on: ${row.conflictingFields.join(", ")}.`);
      }
    }

    const mobile = (row.extractedFields.mobile ?? "").replace(/\D/g, "");
    const hasInvalidMobile = Boolean(row.extractedFields.mobile?.trim()) && !/^(?:91)?[6-9]\d{9}$/.test(mobile);
    if (hasInvalidMobile) {
      score += 24;
      reasons.push("Mobile number failed 10-digit Indian validation.");
    }

    if (!row.extractedFields.name?.trim()) {
      score += 22;
      if (!reasons.some((r) => /name/i.test(r))) {
        reasons.push("Mandatory signer name is missing.");
      }
    }

    if (row.consensusConfidence < 0.7) {
      score += 18;
      if (!reasons.some((r) => /confidence/i.test(r))) {
        reasons.push(`Low OCR consensus confidence (${Math.round(row.consensusConfidence * 100)}%).`);
      }
    }

    if (row.missingFields.length > 0 && score === 0) {
      score += 8;
      reasons.push(`Missing optional/location field(s): ${row.missingFields.join(", ")}.`);
    }

    const tier: CopilotPriorityTier =
      score >= 45 ? "urgent" : score >= 25 ? "high" : score > 0 ? "standard" : "clean_pending_human";

    return {
      row,
      priorityScore: score,
      tier,
      reasons: Array.from(new Set(reasons)),
      duplicateSuggestions: dupes,
      confidenceNeverAuthorizesApproval: true
    };
  });

  return scored.sort((a, b) => b.priorityScore - a.priorityScore || a.row.sheetRowIndex - b.row.sheetRowIndex);
}
