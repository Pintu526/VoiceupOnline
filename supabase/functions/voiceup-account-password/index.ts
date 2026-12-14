import { corsHeaders, createAdminClient, jsonResponse } from '../_shared/voiceup.ts';
import { accountPasswordLogin } from './logic.ts';
import { deriveDependentProviderPassword } from '../voiceup-dependent-account/logic.ts';

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const denied = () => new Response(JSON.stringify({ error: 'Authentication failed.' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  // Prepared, not enabled: native GoTrue/abuse certification is a release gate.
  if (Deno.env.get('VOICEUP_ACCOUNT_ID_PASSWORD_ENABLED') !== 'true') return denied();
  try {
    // Bound reads even for chunked requests. Never log request bodies/tokens.
    const reader = req.body?.getReader(); if (!reader) return denied();
    const chunks: Uint8Array[] = []; let size = 0;
    while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > 4096) { await reader.cancel(); return denied(); } chunks.push(part.value); }
    const bytes = new Uint8Array(size); let offset = 0; for (const part of chunks) { bytes.set(part, offset); offset += part.length; }
    const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const admin = createAdminClient();
    const pepper = Deno.env.get('VOICEUP_ACCOUNT_PASSWORD_PEPPER') ?? '';
    const session = await accountPasswordLogin(input, {
      async admit(id) {
        const { data, error } = await admin.rpc('voiceup_admit_account_password_login', { p_account_id: id }).abortSignal(AbortSignal.timeout(2000));
        return !error && data === true;
      },
      async resolve(id) {
        const { data, error } = await admin.rpc('voiceup_resolve_account_password_login', { p_account_id: id }).abortSignal(AbortSignal.timeout(2000));
        if (error) throw Error('unavailable'); return data;
      },
      async derivePassword(id, password) {
        if (pepper.length < 32) return null;
        return await deriveDependentProviderPassword(id, password, pepper);
      },
      dummyEmail: () => `${crypto.randomUUID()}@cp1-auth.internal.invalid`,
      async signIn(credentials) {
        const origin = Deno.env.get('SUPABASE_URL'); const anon = Deno.env.get('SUPABASE_ANON_KEY');
        if (!origin || !anon) throw Error('unavailable');
        const response = await fetch(new URL('/auth/v1/token?grant_type=password', origin), { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify(credentials), signal: AbortSignal.timeout(8000) });
        if (!response.ok) { await response.body?.cancel(); return null; }
        return await response.json();
      }
    });
    if (!session) return denied();
    return new Response(JSON.stringify(session), { headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch { return denied(); }
});
