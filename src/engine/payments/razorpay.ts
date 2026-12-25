// Razorpay, TEST KEYS ONLY. Written from the public documentation read on 24 December 2026; it has never spoken to Razorpay:
//   orders    https://razorpay.com/docs/api/orders/create      POST /v1/orders, amount in the smallest unit, receipt up to 40 characters
//   refunds   https://razorpay.com/docs/api/refunds/create-normal   POST /v1/payments/{id}/refund
//   notices   https://razorpay.com/docs/webhooks/validate-test X-Razorpay-Signature = HMAC-SHA256 of the raw body, x-razorpay-event-id
import { at, hmacHex, type Credentials, type PaymentAdapter, type PaymentNotice } from "./contract.ts";

const headers = (c: Credentials) => {
  if (!/^rzp_test_/.test(c.keyId)) throw new Error("live_payments_not_enabled");
  return { "content-type": "application/json", authorization: `Basic ${btoa(`${c.keyId}:${c.keySecret}`)}` };
};
const text = (v: unknown) => typeof v === "string" ? v : "";
const amount = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) ? v : NaN;
export const razorpay: PaymentAdapter = {
  key: "razorpay",
  can: { refunds: true, recurring: false, currencies: "any" },
  create: (x, c) => ({ url: "https://api.razorpay.com/v1/orders", method: "POST", headers: headers(c), body: JSON.stringify({ amount: x.amountMinor, currency: x.currency, receipt: x.once.replace(/-/g, "").slice(0, 40) }) }),
  refund: (x, c) => ({ url: `https://api.razorpay.com/v1/payments/${encodeURIComponent(x.paymentRef)}/refund`, method: "POST", headers: headers(c), body: JSON.stringify({ amount: x.amountMinor, speed: "normal", receipt: x.once.replace(/-/g, "").slice(0, 40) }) }),
  readRef: (body) => text(at(body, "id")) || undefined,
  signed: (h) => { const signature = h.get("x-razorpay-signature"), eventId = h.get("x-razorpay-event-id"); return signature && eventId ? { signature, eventId } : undefined; },
  sign: hmacHex,
  read(body): PaymentNotice {
    const payment = at(body, "payload", "payment", "entity"), refund = at(body, "payload", "refund", "entity");
    switch (at(body, "event")) {
      case "payment.captured": case "order.paid": return { kind: "payment.captured", providerRef: text(at(payment, "order_id")), paymentRef: text(at(payment, "id")), amountMinor: amount(at(payment, "amount")), currency: text(at(payment, "currency")) };
      case "payment.failed": return { kind: "payment.failed", providerRef: text(at(payment, "order_id")), reason: text(at(payment, "error_code")) || "failed" };
      case "refund.processed": return { kind: "refund.processed", refundRef: text(at(refund, "id")), paymentRef: text(at(refund, "payment_id")), amountMinor: amount(at(refund, "amount")) };
      case "refund.failed": return { kind: "refund.failed", refundRef: text(at(refund, "id")), reason: "failed" };
      default: return { kind: "ignored" };
    }
  }
};
