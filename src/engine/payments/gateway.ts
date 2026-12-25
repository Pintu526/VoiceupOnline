// The server's half of payments: sends what is waiting, and receives signed notices. It belongs in a server function with the service
// role; it is not deployed anywhere. Secrets come from the caller by name and never reach the database, a log or a page.
import { sameText, type Credentials, type HttpRequest, type PaymentAdapter, type ProviderKey } from "./contract.ts";
import { razorpay } from "./razorpay.ts";
import { simulated } from "./simulated.ts";

/** Companies the database already has room for. Those without an adapter are refused, not pretended. */
export const adapters: Partial<Record<ProviderKey, PaymentAdapter>> = { simulated, razorpay };
export interface Gateway {
  rpc<T>(name: string, args: Record<string, unknown>): Promise<T>;
  secrets(name: string): Omit<Credentials, "keyId"> | undefined;
  fetch(url: string, init: Omit<HttpRequest, "url"> & { signal?: AbortSignal }): Promise<Response>;
  timeoutMs?: number;
}
interface Work { do: "create" | "refund"; id: string; provider: ProviderKey; mode: string; keyId: string; secretName: string; paymentRef?: string; amountMinor: number; currency: string }

/** Sends every waiting payment and refund once. What gets no clear answer stays waiting and is offered again later. */
export async function sendWaiting(g: Gateway): Promise<{ sent: number; later: number; refused: number }> {
  const work = await g.rpc<Work[]>("voiceup_engine_payment_work", { p_limit: 20 }), count = { sent: 0, later: 0, refused: 0 };
  for (const w of work) {
    const say = (ref: string | null, problem: string | null, final: boolean) => g.rpc("voiceup_engine_payment_sent", { p_do: w.do, p_id: w.id, p_provider_ref: ref, p_problem: problem, p_final: final });
    const adapter = adapters[w.provider], secret = g.secrets(w.secretName);
    if (!adapter || !secret || w.mode !== "test") { await say(null, !adapter ? "provider_not_available" : !secret ? "secret_missing" : "live_payments_not_enabled", true); count.refused += 1; continue; }
    try {
      const c = { keyId: w.keyId, ...secret }, { url, ...init } = w.do === "create" ? adapter.create({ amountMinor: w.amountMinor, currency: w.currency, once: w.id }, c) : adapter.refund({ paymentRef: w.paymentRef!, amountMinor: w.amountMinor, once: w.id }, c);
      const answer = await g.fetch(url, { ...init, signal: AbortSignal.timeout(g.timeoutMs ?? 10000) }), ref = answer.ok ? adapter.readRef(await answer.json().catch(() => undefined)) : undefined;
      if (ref) { await say(ref, null, false); count.sent += 1; }
      // A clear no (4xx) will not change by asking again; anything else might.
      else if (answer.status >= 400 && answer.status < 500 && answer.status !== 408 && answer.status !== 429) { await say(null, `refused_${answer.status}`, true); count.refused += 1; }
      else { await say(null, `no_answer_${answer.status}`, false); count.later += 1; }
    } catch (error) { await say(null, error instanceof Error && error.message === "live_payments_not_enabled" ? error.message : "no_answer", error instanceof Error && error.message === "live_payments_not_enabled"); count.later += 1; }
  }
  return count;
}

/** Receives one notice. Answers 200 only when it is safely recorded, so the company sends it again otherwise. */
export async function receiveNotice(g: Gateway, accountId: string, raw: string, headers: Headers): Promise<{ status: 200 | 400 | 401 | 404 | 503; result: string }> {
  if (!/^[0-9a-f-]{36}$/.test(accountId) || raw.length > 262144) return { status: 400, result: "malformed" };
  const account = await g.rpc<{ provider: ProviderKey; mode: string; secretName: string } | null>("voiceup_engine_payment_account_secret", { p_payment_account_id: accountId });
  const adapter = account ? adapters[account.provider] : undefined, secret = account ? g.secrets(account.secretName) : undefined;
  if (!account || !adapter || !secret) return { status: 404, result: "unknown_account" };
  const signed = adapter.signed(headers);
  let genuine = false;
  if (signed) for (const s of secret.webhookSecrets) genuine = sameText(await adapter.sign(raw, s), signed.signature) || genuine;
  if (!signed || !genuine) return { status: 401, result: "bad_signature" }; // checked on the raw text, before anything reads it
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return { status: 400, result: "malformed" }; }
  const { kind, ...data } = adapter.read(body);
  if (Object.values(data).some((v) => v === "" || Number.isNaN(v))) return { status: 400, result: "incomplete" };
  try { return { status: 200, result: await g.rpc<string>("voiceup_engine_payment_event", { p_payment_account_id: accountId, p_event_id: signed.eventId, p_kind: kind, p_data: data }) }; }
  catch { return { status: 503, result: "try_again" }; }
}
