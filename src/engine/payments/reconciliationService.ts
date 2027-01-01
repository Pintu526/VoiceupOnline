import { reconcile, type OurPayment, type StatementLine } from "./reconcile.ts";

/** Reconciliation of the most recent ledger page only. The database authorizes the caller. */
export async function reconcileRecentPayments(
  userRpc: <T>(name: string, args: Record<string, unknown>) => Promise<T>,
  owner: { installationId: string | null; businessId: string | null },
  statement: readonly StatementLine[],
): Promise<{ scope: "latest_200_only"; matched: number; differences: ReturnType<typeof reconcile>["differences"] }> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ((owner.installationId === null) === (owner.businessId === null) || !uuid.test(owner.installationId ?? owner.businessId ?? "")) throw new Error("invalid_owner");
  if (!Array.isArray(statement) || statement.length > 10000 || statement.some((line) => !line || !["payment", "refund"].includes(line.kind) || typeof line.ref !== "string" || !line.ref.trim() || line.ref.length > 200 || !Number.isSafeInteger(line.amountMinor) || line.amountMinor <= 0 || !/^[A-Z]{3}$/.test(line.currency))) throw new Error("invalid_statement");
  const ledger = await userRpc<{ payments: OurPayment[] }>("voiceup_engine_payments", { p_installation_id: owner.installationId, p_business_id: owner.businessId });
  if (!ledger || !Array.isArray(ledger.payments)) throw new Error("invalid_ledger");
  return { scope: "latest_200_only", ...reconcile(statement, ledger.payments) };
}
