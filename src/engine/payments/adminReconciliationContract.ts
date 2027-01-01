export interface AdminReconciliationRequest {
  tenantId: string;
  cursor: string | null;
  limit: number;
  statement: readonly { ref: string; kind: "payment" | "refund"; amountMinor: number; currency: string }[];
}

export interface AdminReconciliationResponse {
  complete: boolean;
  snapshotAt: string;
  nextCursor: string | null;
  matched: number;
  differences: readonly { ref: string; problem: string; oursMinor: number | null; theirsMinor: number | null }[];
  warning?: string;
}

export function assertAdminReconciliationComplete(response: AdminReconciliationResponse): void {
  if (!response.complete || response.nextCursor !== null) {
    throw new Error("partial_reconciliation_not_complete");
  }
}
