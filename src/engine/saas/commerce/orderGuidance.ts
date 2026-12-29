import type { Basket } from "./client.ts";

export function checkoutBlock(basket: Pick<Basket, "ready" | "lines" | "shares" | "couponProblem">, hasArea: boolean) {
  if (basket.ready) return null;
  if (!basket.lines.length) return "emptyCheckout";
  if (!hasArea) return "chooseAreaFirst";
  if (basket.lines.some(line => line.problem)) return "checkBasketItems";
  if (basket.shares.some(share => share.problem)) return "checkDelivery";
  if (basket.couponProblem) return "checkCoupon";
  return "refreshBasket";
}

// Net receipts are recorded transfers less recorded refunds. Cancellation alone
// does not prove that a refund has been agreed or transferred.
export function manualRefundLimit(payments: { method: string; kind: string; amountMinor: number }[], net: number) {
  const recorded = payments.reduce((sum, p) => p.method === "online" ? sum :
    sum + (p.kind === "received" ? p.amountMinor : -p.amountMinor), 0);
  return Math.max(0, Math.min(recorded, net));
}

export function orderBalance(cancelled: boolean, total: number, agreed: number, netReceived: number) {
  const outstanding = total - agreed - netReceived;
  return {
    due: cancelled ? 0 : Math.max(0, outstanding),
    refundOutstanding: Math.max(0, -outstanding),
    reviewCancellation: cancelled && netReceived > 0 && outstanding > -netReceived
  };
}

