import { reconcile, type OurPayment, type StatementLine } from "./reconcile.ts";

/** Reconciliation of the most recent ledger page only. The database authorizes the caller. */
export async function reconcileRecentPayments(
  userRpc: <T>(name: string, args: Record<string, unknown>) => Promise<T>,
  owner: { installationId: string | null; businessId: string | null },
  statement: readonly StatementLine[],
): Promise<{ scope: "latest_200_only"; complete: false; warning: string; matched: number; differences: ReturnType<typeof reconcile>["differences"] }> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ((owner.installationId === null) === (owner.businessId === null) || !uuid.test(owner.installationId ?? owner.businessId ?? "")) throw new Error("invalid_owner");
  if (!Array.isArray(statement) || statement.length > 10000 || statement.some((line) => !line || !["payment", "refund"].includes(line.kind) || typeof line.ref !== "string" || !line.ref.trim() || line.ref.length > 200 || !Number.isSafeInteger(line.amountMinor) || line.amountMinor <= 0 || !/^[A-Z]{3}$/.test(line.currency))) throw new Error("invalid_statement");
  const ledger = await userRpc<{ payments: OurPayment[] }>("voiceup_engine_payments", { p_installation_id: owner.installationId, p_business_id: owner.businessId });
  if (!ledger || !Array.isArray(ledger.payments)) throw new Error("invalid_ledger");
  return {
    scope: "latest_200_only",
    complete: false,
    warning: "Partial latest-200 page only. This result is not a complete tenant reconciliation.",
    ...reconcile(statement, ledger.payments)
  };
}

export interface ReconciliationPage {
  payments: OurPayment[];
  nextCursor: string | null;
  snapshotAt: string;
  complete: boolean;
}

/** Complete tenant reconciliation through an explicit paginated server contract. */
export async function reconcileTenantPayments(
  pageRpc: (cursor: string | null, limit: number) => Promise<ReconciliationPage>,
  statement: readonly StatementLine[],
  limit = 200
): Promise<{ complete: true; pages: number; snapshotAt: string; matched: number; differences: ReturnType<typeof reconcile>["differences"] }> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new Error("invalid_page_limit");
  if (!Array.isArray(statement) || statement.length > 10000) throw new Error("invalid_statement");
  const payments: OurPayment[] = [];
  let cursor: string | null = null;
  let pages = 0;
  let snapshotAt = "";
  for (;;) {
    const page = await pageRpc(cursor, limit);
    if (!page || !Array.isArray(page.payments) || typeof page.complete !== "boolean" || typeof page.snapshotAt !== "string" || !page.snapshotAt) throw new Error("invalid_reconciliation_page");
    if (page.complete && page.nextCursor !== null) throw new Error("complete_page_has_cursor");
    if (!page.complete && typeof page.nextCursor !== "string") throw new Error("partial_page_missing_cursor");
    if (pages === 0) snapshotAt = page.snapshotAt;
    if (snapshotAt !== page.snapshotAt) throw new Error("reconciliation_snapshot_changed");
    payments.push(...page.payments);
    pages += 1;
    if (page.complete) break;
    if (page.nextCursor === cursor) throw new Error("reconciliation_cursor_stalled");
    cursor = page.nextCursor;
  }
  return { complete: true, pages, snapshotAt, ...reconcile(statement, payments) };
}
