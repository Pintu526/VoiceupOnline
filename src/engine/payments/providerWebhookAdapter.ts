import { createHmac, timingSafeEqual } from "node:crypto";
import { adapters } from "./gateway.ts";
import type { PaymentNotice, ProviderKey } from "./contract.ts";

export interface ProviderWebhookInput {
  provider: ProviderKey;
  rawBody: string;
  headers: Headers;
  webhookSecrets: readonly string[];
}

export interface VerifiedProviderWebhook {
  eventId: string;
  notice: PaymentNotice;
}

function verifyHex(raw: string, secret: string, supplied: string): boolean {
  const expected = createHmac("sha256", secret).update(raw).digest();
  const actual = Buffer.from(supplied, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function verifyAndParseProviderWebhook(input: ProviderWebhookInput): VerifiedProviderWebhook | null {
  if (input.rawBody.length > 262144 || input.webhookSecrets.length === 0) return null;
  const adapter = adapters[input.provider];
  if (!adapter) return null;
  const signed = adapter.signed(input.headers);
  if (!signed || !input.webhookSecrets.some((secret) => verifyHex(input.rawBody, secret, signed.signature))) return null;
  let body: unknown;
  try {
    body = JSON.parse(input.rawBody);
  } catch {
    return null;
  }
  return { eventId: signed.eventId, notice: adapter.read(body) };
}
