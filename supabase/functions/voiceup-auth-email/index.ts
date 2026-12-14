import { createAdminClient } from '../_shared/voiceup.ts';
import { deliverHook, deliveryAllowed, type DeliveryStore, type HookConfig } from './logic.ts';
import { resendProvider } from './provider.ts';

// No CORS and no bearer bypass: native Auth authenticates this HTTP hook using
// Standard Webhooks HMAC. This endpoint must use verify_jwt=false.
Deno.serve(async req => {
  try {
  const config: HookConfig = {
    deliveryEnabled: Deno.env.get('VOICEUP_AUTH_EMAIL_DELIVERY_ENABLED') === 'true',
    environment: Deno.env.get('VOICEUP_AUTH_EMAIL_ENVIRONMENT'),
    secret: Deno.env.get('SEND_EMAIL_HOOK_SECRET') ?? '',
    authOrigin: Deno.env.get('SUPABASE_URL') ?? '',
    sender: (Deno.env.get('VOICEUP_RECEIPT_FROM_EMAIL') ?? '').trim(),
    redirectOrigins: (Deno.env.get('VOICEUP_AUTH_ALLOWED_REDIRECT_ORIGINS') ?? '').split(',').map(s => s.trim()).filter(Boolean),
    // Operator must explicitly attest that native Secure Email Change is on.
    secureEmailChange: Deno.env.get('VOICEUP_AUTH_SECURE_EMAIL_CHANGE_ENABLED') === 'true',
    branding: { name: Deno.env.get('VOICEUP_AUTH_EMAIL_BRAND') ?? 'VoiceUp', language: (Deno.env.get('VOICEUP_AUTH_EMAIL_LANGUAGE') ?? 'en') as 'en' | 'hi' | 'or' }
  };
  if (!deliveryAllowed(config)) return new Response(JSON.stringify({ error: { http_code: 503, message: 'Authentication delivery disabled' } }), { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const admin = createAdminClient();
  const store: DeliveryStore = {
    async reserve(key, digest) {
      const { data, error } = await admin.rpc('voiceup_reserve_auth_delivery', { p_key: key, p_digest: digest }).abortSignal(AbortSignal.timeout(800));
      if (error || !data || !['reserved', 'sent', 'busy'].includes(data.status)) throw Error('delivery_unavailable');
      return data;
    },
    async finish(key, lease, sent) {
      const { data, error } = await admin.rpc('voiceup_finish_auth_delivery', { p_key: key, p_lease: lease, p_sent: sent }).abortSignal(AbortSignal.timeout(800));
      if (error || data !== true) throw Error('delivery_unavailable');
    }
  };
  const sender = config.sender;
  const key = Deno.env.get('RESEND_API_KEY') ?? '';
  const provider = resendProvider(key, sender);
  return deliverHook(req, config, store, provider);
  } catch {
    return new Response(JSON.stringify({ error: { http_code: 503, message: 'Authentication delivery unavailable' } }), {
      status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  }
});
