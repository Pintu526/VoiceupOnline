// What Engine asks of any payment company. Server only: nothing here may be imported by a page, because adapters handle secrets.
// An adapter only builds requests and reads answers and notices. What was paid is decided in the database.
export type ProviderKey = "simulated" | "razorpay" | "cashfree" | "stripe" | "paypal";
export interface Credentials { keyId: string; keySecret: string; /** The current one first; the one before it may still sign retries. */ webhookSecrets: string[] }
export interface HttpRequest { url: string; method: "POST" | "GET"; headers: Record<string, string>; body?: string }
export type PaymentNotice =
  | { kind: "payment.captured"; providerRef: string; paymentRef: string; amountMinor: number; currency: string }
  | { kind: "payment.failed"; providerRef: string; reason: string }
  | { kind: "refund.processed"; refundRef: string; paymentRef: string; amountMinor: number }
  | { kind: "refund.failed"; refundRef: string; reason: string }
  | { kind: "ignored" };
export interface PaymentAdapter {
  key: ProviderKey;
  can: { refunds: boolean; recurring: boolean; currencies: "any" | readonly string[] };
  /** `once` is the same for every try, so a repeated request cannot take or return money twice where the company supports it. */
  create(x: { amountMinor: number; currency: string; once: string }, c: Credentials): HttpRequest;
  refund(x: { paymentRef: string; amountMinor: number; once: string }, c: Credentials): HttpRequest;
  /** The company's own number for what was made. */
  readRef(body: unknown): string | undefined;
  /** Finds the notice's signature and its event number. */
  signed(headers: Headers): { signature: string; eventId: string } | undefined;
  sign(raw: string, secret: string): Promise<string>;
  read(body: unknown): PaymentNotice;
}

export async function hmacHex(message: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** Takes the same time wherever two texts differ. */
export function sameText(a: string, b: string): boolean {
  let different = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) different |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return different === 0;
}
export { at, isRecord } from "../platform/read.ts";
