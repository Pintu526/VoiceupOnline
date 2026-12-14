import type { Mail } from './logic.ts';

export function resendProvider(key: string, sender: string, request: typeof fetch = fetch) {
  return async (mail: Mail, idempotencyKey: string): Promise<void> => {
    if (key.length < 20 || /\s/.test(key)) throw Error('provider_unconfigured');
    const result = await request('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ from: sender, ...mail }), signal: AbortSignal.timeout(2500)
    });
    if (!result.ok) { await result.body?.cancel(); throw Error('provider_unavailable'); }
    const accepted = await result.json();
    if (typeof accepted.id !== 'string' || !accepted.id) throw Error('provider_unavailable');
  };
}
