import type { EngineSupabase } from "../../platform/client.ts";
import { toEngineError } from "../../platform/commands.ts";
export type IntentStatus = "created" | "pending" | "succeeded" | "failed" | "expired" | "review";
export interface PayOptions { dueMinor: number; currency: string; online: { provider: string; mode: "test" } | null; cashOnDelivery: boolean; chosen: "cash_on_delivery" | null; latest: { intentId: string; status: IntentStatus; amountMinor: number; problem: string | null } | null; refunds: { amountMinor: number; status: string; reason: string }[]; refundableMinor: number | null }
export interface PaymentBook { account: { paymentAccountId: string; provider: string; mode: "test"; keyId: string; secretName: string } | null; payments: { intentId: string; at: string; for: "order" | "licence"; provider: string; amountMinor: number; currency: string; status: IntentStatus; problem: string | null; refunds: { amountMinor: number; status: string }[] }[] }
export function createPayClient(supabase: Pick<EngineSupabase, "rpc">) {
  async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await supabase.rpc(`voiceup_engine_${name}`, args);
    if (error) throw toEngineError(error);
    return data as T;
  }
  return {
    options: (orderId: string) => rpc<PayOptions>("market_pay_options", { p_order_id: orderId }),
    start: (orderId: string, key: string) => rpc<{ intentId: string; provider: string }>("market_start_payment", { p_order_id: orderId, p_idempotency_key: key }),
    cod: (orderId: string) => rpc("market_choose_cod", { p_order_id: orderId }),
    refund: (orderId: string, amountMinor: number, key: string) => rpc("market_refund_online", { p_order_id: orderId, p_amount_minor: amountMinor, p_idempotency_key: key }),
    saveCod: (inst: string, mostMinor: number | null) => rpc("market_save_cod", { p_installation_id: inst, p_most_minor: mostMinor }),
    book: (inst: string) => rpc<PaymentBook>("payments", { p_installation_id: inst, p_business_id: null }),
    saveAccount: (inst: string, input: Record<string, unknown>) => rpc("save_payment_account", { p_installation_id: inst, p_business_id: null, p_input: input })
  };
}
