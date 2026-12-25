// A pretend payment company for tests and demonstrations. It moves no money and says so; its notices are signed like real ones.
import { at, hmacHex, type HttpRequest, type PaymentAdapter, type PaymentNotice } from "./contract.ts";

export const simulated: PaymentAdapter = {
  key: "simulated",
  can: { refunds: true, recurring: true, currencies: "any" },
  create: (x) => ({ url: "https://payments.simulated.invalid/orders", method: "POST", headers: { "idempotency-key": x.once }, body: JSON.stringify({ amount: x.amountMinor, currency: x.currency }) }),
  refund: (x) => ({ url: "https://payments.simulated.invalid/refunds", method: "POST", headers: { "idempotency-key": x.once }, body: JSON.stringify({ payment: x.paymentRef, amount: x.amountMinor }) }),
  readRef: (body) => { const id = at(body, "id"); return typeof id === "string" ? id : undefined; },
  signed: (h) => { const signature = h.get("x-simulated-signature"), eventId = h.get("x-simulated-event"); return signature && eventId ? { signature, eventId } : undefined; },
  sign: hmacHex,
  read: (body) => (at(body, "notice") ?? { kind: "ignored" }) as PaymentNotice
};
/** Answers the requests above in memory. The same idempotency key always gets the same answer. */
export function simulatedCompany() {
  const made = new Map<string, { id: string }>(); let events = 0;
  return {
    async fetch(url: string, init: Omit<HttpRequest, "url">) {
      if (!url.startsWith("https://payments.simulated.invalid/")) throw new Error("the simulated company answers only its own address");
      const once = init.headers["idempotency-key"], kind = url.endsWith("/orders") ? "sim_order" : "sim_refund";
      if (!made.has(once)) made.set(once, { id: `${kind}_${once.replace(/-/g, "").slice(0, 20)}` });
      return new Response(JSON.stringify(made.get(once)), { status: 200 });
    },
    async notice(notice: PaymentNotice, secret: string, eventId = `sim_event_${events += 1}_${crypto.randomUUID()}`) {
      const raw = JSON.stringify({ simulated: true, notice });
      return { raw, headers: new Headers({ "x-simulated-signature": await hmacHex(raw, secret), "x-simulated-event": eventId }) };
    }
  };
}
