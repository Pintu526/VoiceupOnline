import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { deliverHook, renderEmails, internalEmail, personalEmail } from '../supabase/functions/voiceup-auth-email/logic.ts';
import { resendProvider } from '../supabase/functions/voiceup-auth-email/provider.ts';
const bytes = Buffer.alloc(32, 7);
const config = { secret: 'v1,whsec_' + bytes.toString('base64'), authOrigin: 'https://auth.example.invalid', redirectOrigins: ['https://app.example.invalid'], sender: 'auth@example.invalid', secureEmailChange: true };
Object.assign(config, { deliveryEnabled: true, environment: 'local' });
const now = 1800000000;
const payload = (action = 'recovery') => ({ user: { id: randomUUID(), email: 'person@example.invalid' }, email_data: { email_action_type: action, token: '123456', token_hash: 'a'.repeat(56), redirect_to: 'https://app.example.invalid/supporter-reset-password.html?campaign=one' } });
function signed(body, { id = 'msg_' + randomUUID(), timestamp = now, secret = bytes } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const signature = createHmac('sha256', secret).update(`${id}.${timestamp}.${raw}`).digest('base64');
  return new Request('https://hook.example.invalid', { method: 'POST', headers: { 'webhook-id': id, 'webhook-timestamp': String(timestamp), 'webhook-signature': 'v1,' + signature }, body: raw });
}
function harness() {
  const rows = new Map(); const sent = []; const providerKeys = new Set();
  const store = {
    async reserve(key, digest) {
      const prior = rows.get(key);
      if (prior && prior.digest !== digest) throw Error('conflict');
      if (prior?.sent) return { status: 'sent' };
      if (prior?.lease) return { status: 'busy' };
      const lease = randomUUID(); rows.set(key, { digest, lease }); return { status: 'reserved', lease };
    },
    async finish(key, lease, success) { const row = rows.get(key); assert.equal(row.lease, lease); row.sent = success; row.lease = null; }
  };
  const provider = async (mail, key) => { if (!providerKeys.has(key)) { providerKeys.add(key); sent.push({ mail, key }); } };
  const call = (body, options, sender = provider) => deliverHook(signed(body, options), config, store, sender, now);
  return { rows, sent, store, provider, call };
}
test('delivery defaults off and rejects production or unconfirmed native secure-change configuration without ledger/provider access', async () => {
  for (const overrides of [{ deliveryEnabled: undefined }, { deliveryEnabled: false }, { environment: undefined }, { environment: 'production' }, { secureEmailChange: false }]) {
    const h = harness();
    assert.equal((await deliverHook(signed(payload()), { ...config, ...overrides }, h.store, h.provider, now)).status, 503);
    assert.equal(h.rows.size, 0); assert.equal(h.sent.length, 0);
  }
});
test('server-configured branding/language escapes HTML and preserves native code and link contracts', () => {
  for (const language of ['en', 'hi', 'or']) {
    const mail = renderEmails(payload(), { ...config, branding: { name: '<Business OS>', language } })[0];
    assert.match(mail.subject, /^<Business OS>:/); assert.match(mail.html, /&lt;Business OS&gt;/);
    assert.doesNotMatch(mail.html, /<Business OS>/); assert.match(mail.text, /123456/);
  }
  assert.throws(() => renderEmails(payload(), { ...config, branding: { name: 'Bad\r\nHeader', language: 'en' } }));
  assert.throws(() => renderEmails(payload(), { ...config, branding: { name: 'Business', language: 'xx' } }));
});
test('a secure native dual email-change payload cannot be downgraded to single delivery', () => {
  const p = payload('email_change'); p.user.new_email = 'next@example.invalid';
  Object.assign(p.email_data, { token_new: '654321', token_hash_new: 'b'.repeat(56) });
  assert.throws(() => renderEmails(p, { ...config, secureEmailChange: false }), /native_config_mismatch/);
});
for (const action of ['signup', 'recovery', 'magiclink', 'invite', 'reauthentication']) test(`signed ${action} actually submits one code template to the provider`, async () => {
  const h = harness(); assert.equal((await h.call(payload(action))).status, 200); assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].mail.text, /123456/); assert.deepEqual(h.sent[0].mail.to, ['person@example.invalid']);
  if (action !== 'reauthentication') { const url = new URL(h.sent[0].mail.text.match(/Continue: (.+)/)[1]); assert.equal(url.searchParams.get('type'), action); assert.match(url.searchParams.get('redirect_to'), /campaign=one/); }
});
test('secure email change sends both codes with native counterintuitive hash mapping', async () => {
  const p = payload('email_change'); p.user.new_email = 'next@example.invalid'; Object.assign(p.email_data, { token_new: '654321', token_hash_new: 'b'.repeat(56) });
  const h = harness(); assert.equal((await h.call(p)).status, 200); assert.equal(h.sent.length, 2);
  assert.match(h.sent[0].mail.text, /123456/); assert.match(h.sent[0].mail.text, new RegExp('b'.repeat(56)));
  assert.deepEqual(h.sent[1].mail.to, ['next@example.invalid']); assert.match(h.sent[1].mail.text, /654321/); assert.match(h.sent[1].mail.text, new RegExp('a'.repeat(56)));
  delete p.email_data.token_hash_new; assert.throws(() => renderEmails(p, config));
});
test('signature, timestamp, tampering, body cap and unsupported actions fail before provider or ledger', async () => {
  const h = harness(); const p = payload();
  for (const req of [signed(p, { secret: Buffer.alloc(32, 8) }), signed(p, { timestamp: now - 301 }), signed(p, { timestamp: now + 301 }), signed('x'.repeat(41000)), signed({ ...p, email_data: { ...p.email_data, email_action_type: 'unknown' } })]) assert.ok((await deliverHook(req, config, h.store, h.provider, now)).status >= 400);
  assert.equal(h.sent.length, 0); assert.equal(h.rows.size, 0);
});
test('internal addresses, proposed internal email, server-marked principals and malicious recipient forms are denied', async () => {
  for (const value of ['dependent@cp1-auth.internal.invalid', 'DEP@CP1-AUTH.INTERNAL.INVALID', 'x@sub.cp1-auth.internal.invalid']) { assert.equal(internalEmail(value), true); assert.throws(() => personalEmail(value)); }
  const h = harness();
  for (const user of [{ email: 'dep@cp1-auth.internal.invalid' }, { new_email: 'dep@cp1-auth.internal.invalid' }, { app_metadata: { voiceup_dependent_principal: true } }, { email: 'victim@example.invalid\r\nBcc:other@example.invalid' }, { email: ['victim@example.invalid', 'other@example.invalid'] }]) {
    const p = payload(); Object.assign(p.user, user); assert.ok((await h.call(p)).status >= 400);
  }
  assert.equal(h.sent.length, 0); assert.equal(h.rows.size, 0);
});
test('external redirects, credentials in URLs and malformed codes/hashes fail closed', () => {
  for (const changes of [{ redirect_to: 'https://evil.example.invalid' }, { redirect_to: 'https://evil@app.example.invalid' }, { token: '<script>' }, { token_hash: 'bad' }]) { const p = payload(); Object.assign(p.email_data, changes); assert.throws(() => renderEmails(p, config)); }
});
test('duplicate webhook is acknowledged without resend; changed payload under same ID is rejected', async () => {
  const h = harness(), p = payload(), options = { id: 'msg_repeat' };
  assert.equal((await h.call(p, options)).status, 200); assert.equal((await h.call(p, options)).status, 200); assert.equal(h.sent.length, 1);
  p.user.email = 'other@example.invalid'; assert.equal((await h.call(p, options)).status, 503); assert.equal(h.sent.length, 1);
});
test('simultaneous duplicate delivery admits one sender', async () => {
  const h = harness(), p = payload(), options = { id: 'msg_concurrent' };
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const first = h.call(p, options, async (mail, key) => { entered(); await gate; await h.provider(mail, key); });
  await started;
  assert.equal((await h.call(p, options)).status, 503, 'duplicate must be blocked while first delivery holds its lease');
  release(); assert.equal((await first).status, 200); assert.equal(h.sent.length, 1);
});
test('partial dual-email failure retries with stable per-recipient provider idempotency', async () => {
  const h = harness(), p = payload('email_change'), options = { id: 'msg_partial' };
  p.user.new_email = 'next@example.invalid'; Object.assign(p.email_data, { token_new: '654321', token_hash_new: 'b'.repeat(56) });
  let attempt = 0;
  assert.equal((await h.call(p, options, async (mail, key) => { if (++attempt === 2) throw Error('provider'); await h.provider(mail, key); })).status, 503);
  assert.equal((await h.call(p, options)).status, 200); assert.equal(h.sent.length, 2);
});
test('provider error and unavailable ledger never claim delivery success', async () => {
  const h = harness(); const response = await h.call(payload(), undefined, async () => { throw Error('secret provider error'); });
  assert.equal(response.status, 503); assert.doesNotMatch(await response.text(), /secret provider/);
  const result = await deliverHook(signed(payload()), config, { reserve: async () => { throw Error('database'); }, finish: h.store.finish }, h.provider, now);
  assert.equal(result.status, 503); assert.equal(h.sent.length, 0);
});
test('Resend adapter submits fixed endpoint, existing sender, idempotency and actual content; rejects provider failures', async () => {
  const mail = renderEmails(payload(), config)[0]; const calls = [];
  const send = resendProvider('synthetic-provider-key-123456', config.sender, async (url, init) => { calls.push({ url, init }); return Response.json({ id: 'local-message' }); });
  await send(mail, 'stable-key'); assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].init.headers['Idempotency-Key'], 'stable-key'); assert.deepEqual(JSON.parse(calls[0].init.body), { from: config.sender, ...mail });
  await assert.rejects(resendProvider('synthetic-provider-key-123456', config.sender, async () => Response.json({ error: 'denied' }, { status: 500 }))(mail, 'key'));
  await assert.rejects(resendProvider('synthetic-provider-key-123456', config.sender, async () => Response.json({}))(mail, 'key'));
});
