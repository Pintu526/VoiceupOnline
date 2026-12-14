import type { ServerReviewRowItem } from "./types.ts";

export type ExceptionFilterMode = "all" | "needs_review" | "conflicts" | "missing_serial";

export function filterExceptionReviewRows(
  rows: readonly ServerReviewRowItem[],
  filterMode: ExceptionFilterMode
): ServerReviewRowItem[] {
  if (filterMode === "all") return [...rows];
  if (filterMode === "conflicts") {
    return rows.filter((row) => row.conflictingFields.length > 0);
  }
  if (filterMode === "missing_serial") {
    return rows.filter((row) => row.missingBeforeRow || row.missingFields.length > 0);
  }
  return rows.filter((row) => row.reviewStatus === "needs_review" || row.reviewStatus === "pending");
}
