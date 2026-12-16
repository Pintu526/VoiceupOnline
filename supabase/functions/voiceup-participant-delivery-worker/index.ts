import { createAdminClient } from "../_shared/voiceup.ts";
import { isPersonalDeliveryAddress } from "../_shared/deliveryRecipient.ts";

// Participant Services delivery worker (Development only).
// - Eligibility, consent, suppression and provider readiness are re-checked inside voiceup_prepare_participant_delivery.
// - Plaintext destinations and one-time activation links exist only in this process, never in the outbox.
// - The link origin comes from this environment (VOICEUP_PUBLIC_ORIGIN), never from a client or request.
// - Only the email transport is wired. SMS and WhatsApp stay blocked until an approved provider is configured.
// - "sent" means the provider accepted the message and returned a reference. "delivered" is never claimed here.

const env = (key: string) => Deno.env.get(key) ?? "";
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const DEV_SUPABASE_URL = "https://ravweavcfrpiykfgtmbf.supabase.co";
const ALLOWED_DEV_ORIGINS = new Set(["https://voiceup-staging.pages.dev"]);

function equalSecret(a: string, b: string) {
  if (!b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function composeBody(template: string, absoluteLink: string): string {
  return String(template ?? "").split("{link}").join(absoluteLink);
}

export function resolveOrigin(raw: string): string | null {
  const origin = raw.trim().replace(/\/+$/, "");
  return ALLOWED_DEV_ORIGINS.has(origin) ? origin : null;
}

export function providerOutcome(status: number): "queued" | "failed" {
  return status === 408 || status === 429 || status >= 500 ? "queued" : "failed";
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (env("SUPABASE_URL").replace(/\/$/, "") !== DEV_SUPABASE_URL) return json(403, { error: "development_only" });
  const secret = env("VOICEUP_NOTIFICATION_WORKER_SECRET");
  if (secret.length < 32 || !equalSecret(req.headers.get("Authorization") ?? "", `Bearer ${secret}`)) return json(401, { error: "unauthorized" });
  if (env("VOICEUP_PARTICIPANT_DELIVERY_ENABLED") !== "true") return json(200, { deliveryEnabled: false, processed: 0 });

  const origin = resolveOrigin(env("VOICEUP_PUBLIC_ORIGIN"));
  if (!origin) return json(503, { error: "origin_not_configured" });

  const key = env("RESEND_API_KEY");
  const sender = env("VOICEUP_RECEIPT_FROM_EMAIL").trim();
  const emailReady = key.length >= 20 && !/\s/.test(key) && emailPattern.test(sender) && sender.split("@")[1] === "dev-mail.voiceup.live";

  const admin = createAdminClient();
  const summary = { processed: 0, sent: 0, failed: 0, blocked: 0, requeued: 0, tests: 0 };

  async function sendEmail(to: string, subject: string, text: string, idempotencyKey: string): Promise<{ ok: boolean; id?: string; status: number }> {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ from: sender, to: [to], subject, text }),
        signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) return { ok: false, status: res.status };
      const body = await res.json().catch(() => null);
      const id = typeof body?.id === "string" && body.id.trim() && body.id.length <= 256 ? body.id : undefined;
      return id ? { ok: true, id, status: res.status } : { ok: false, status: 502 };
    } catch {
      return { ok: false, status: 599 };
    }
  }

  try {
    const limit = Math.min(Math.max(Number(new URL(req.url).searchParams.get("limit") ?? "10") || 10, 1), 25);
    const listed = await admin.rpc("voiceup_list_queued_participant_deliveries", { p_limit: limit });
    if (listed.error || !listed.data) return json(503, { error: "queue_unavailable" });

    for (const item of (listed.data.outbox ?? []) as Array<{ id: string; channel: string }>) {
      summary.processed += 1;
      const record = (status: string, code: string | null, provider: string | null = null) =>
        admin.rpc("voiceup_record_participant_delivery_outcome", { p_outbox_id: item.id, p_status: status, p_provider_message_id: provider, p_error_code: code });

      // Channels without an approved, configured provider are never contacted and never prepared (no activation token is issued).
      if (item.channel !== "email" || !emailReady) {
        await record("blocked_provider_disabled", item.channel === "email" ? "email_provider_unconfigured" : "provider_not_configured");
        summary.blocked += 1;
        continue;
      }

      const prepared = await admin.rpc("voiceup_prepare_participant_delivery", { p_outbox_id: item.id });
      if (prepared.error || !prepared.data) { summary.failed += 1; continue; }
      const p = prepared.data as { allowed?: boolean; destination?: string; subject?: string; bodyTemplate?: string; linkPath?: string; idempotencyKey?: string };
      if (!p.allowed) { summary.blocked += 1; continue; } // RPC already recorded the precise reason.

      if (!p.destination || !isPersonalDeliveryAddress(p.destination) || !p.linkPath?.startsWith("/") || !p.idempotencyKey) {
        await record("failed", "destination_invalid");
        summary.failed += 1;
        continue;
      }
      const text = composeBody(p.bodyTemplate ?? "", `${origin}${p.linkPath}`);
      const sent = await sendEmail(p.destination, p.subject ?? "VoiceUp", text, p.idempotencyKey);
      if (sent.ok && sent.id) {
        await record("sent", null, sent.id);
        summary.sent += 1;
      } else {
        const next = providerOutcome(sent.status);
        await record(next, next === "queued" ? "provider_transient" : "provider_rejected");
        if (next === "queued") summary.requeued += 1; else summary.failed += 1;
      }
    }

    for (const t of (listed.data.tests ?? []) as Array<{ id: string; channel: string }>) {
      summary.tests += 1;
      if (t.channel !== "email" || !emailReady) {
        await admin.rpc("voiceup_record_participant_test_outcome", { p_test_id: t.id, p_status: "failed", p_provider_message_id: null, p_error_code: "provider_not_configured" });
        continue;
      }
      const prepared = await admin.rpc("voiceup_prepare_participant_test_delivery", { p_test_id: t.id });
      const p = prepared.data as { allowed?: boolean; destination?: string; bodyPreview?: string } | null;
      if (prepared.error || !p?.allowed || !p.destination) continue;
      const sent = await sendEmail(p.destination, "[TEST] VoiceUp participant services", p.bodyPreview ?? "[TEST]", `participant-test-${t.id}`);
      await admin.rpc("voiceup_record_participant_test_outcome", {
        p_test_id: t.id,
        p_status: sent.ok ? "sent" : "failed",
        p_provider_message_id: sent.id ?? null,
        p_error_code: sent.ok ? null : "provider_rejected"
      });
    }
    return json(200, summary);
  } catch {
    return json(503, { error: "worker_failed", ...summary });
  }
});
