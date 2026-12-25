// Pretend payments for one order, from the buyer's or the seller's own page. No company is asked, no money moves and no card is seen. The notice goes
// the same way as a real one: signed, checked on its raw text and recorded by the database, which alone decides what is paid.
import { receiveNotice, type Gateway } from "./gateway.ts";
import { simulatedCompany } from "./simulated.ts";
import type { PaymentNotice } from "./contract.ts";

type Rpc = <T>(name: string, args: Record<string, unknown>) => Promise<T>;
interface Open { do: "create" | "refund"; id: string; accountId: string; paymentRef?: string; amountMinor: number; currency: string }
export const practiceResults = ["captured", "failed", "returned"] as const;
export type PracticeResult = typeof practiceResults[number];

/** The buyer pays or fails; money that was already ordered back arrives, whichever of the two is looking. Everybody else is refused by the database's own rules. */
export async function practisePayment(x: { userRpc: Rpc; serviceRpc: Rpc }, input: unknown): Promise<{ status: number; body: unknown }> {
  const { orderId, result } = (input ?? {}) as { orderId?: unknown; result?: unknown };
  if (typeof orderId !== "string" || !/^[0-9a-f-]{36}$/.test(orderId) || !practiceResults.includes(result as PracticeResult)) return { status: 400, body: { error: "invalid_request" } };
  const order = await x.userRpc<{ refundableMinor: number | null }>("voiceup_engine_market_pay_options", { p_order_id: orderId }), seller = order.refundableMinor !== null;
  if (seller && result !== "returned") return { status: 403, body: { error: "not_yours_to_do" } };
  // The signing word is made for this one call, so nobody can know it and no setting has to keep it.
  const word = crypto.randomUUID() + crypto.randomUUID(), company = simulatedCompany(), g: Gateway = { rpc: x.serviceRpc, secrets: () => ({ keySecret: "pretend", webhookSecrets: [word] }), fetch: company.fetch };
  const results: string[] = [];
  for (const w of await x.serviceRpc<Open[]>("voiceup_engine_payment_practice", { p_order_id: orderId })) {
    if ((w.do === "refund") !== (result === "returned")) continue;
    const made = await (await company.fetch(`https://payments.simulated.invalid/${w.do === "create" ? "orders" : "refunds"}`, { method: "POST", headers: { "idempotency-key": w.id } })).json() as { id: string };
    await x.serviceRpc("voiceup_engine_payment_sent", { p_do: w.do, p_id: w.id, p_provider_ref: made.id, p_problem: null, p_final: false });
    const notice: PaymentNotice = w.do === "refund" ? { kind: "refund.processed", refundRef: made.id, paymentRef: w.paymentRef!, amountMinor: Number(w.amountMinor) }
      : result === "captured" ? { kind: "payment.captured", providerRef: made.id, paymentRef: `sim_pay_${w.id.replace(/-/g, "")}`, amountMinor: Number(w.amountMinor), currency: w.currency } : { kind: "payment.failed", providerRef: made.id, reason: "declined" };
    const sent = await company.notice(notice, word); results.push((await receiveNotice(g, w.accountId, sent.raw, sent.headers)).result);
  }
  return { status: 200, body: { simulated: true, results } };
}
