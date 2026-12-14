// Business OS Auth delivery only. Native GoTrue remains the credential authority.
export interface Mail { to: string[]; subject: string; text: string; html: string }
export interface DeliveryStore {
  reserve(key: string, digest: string): Promise<{ status: 'reserved' | 'sent' | 'busy'; lease?: string }>;
  finish(key: string, lease: string, sent: boolean): Promise<void>;
}
export interface HookConfig {
  // Missing values deliberately disable delivery. Production is never accepted.
  deliveryEnabled?: boolean;
  environment?: string;
  branding?: { name: string; language: 'en' | 'hi' | 'or' };
  secret: string;
  authOrigin: string;
  redirectOrigins: string[];
  sender: string;
  secureEmailChange: boolean;
}
export function deliveryAllowed(config: HookConfig): boolean {
  return config.deliveryEnabled === true && ['local', 'development'].includes(config.environment ?? '') && config.secureEmailChange === true;
}
const encoder = new TextEncoder();
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const internalEmail = (value: unknown): boolean => typeof value === 'string' &&
  /@(?:[a-z0-9-]+\.)*cp1-auth\.internal\.invalid$/i.test(value.trim());
export function personalEmail(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(value) || internalEmail(value)) throw Error('invalid_recipient');
  return value.toLowerCase();
}
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export async function digest(value: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))].map(n => n.toString(16).padStart(2, '0')).join('');
}
function equal(a: Uint8Array, b: Uint8Array): boolean {
  let different = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) different |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return different === 0;
}
export async function verifyWebhook(raw: string, headers: Headers, secrets: string, now: number): Promise<string> {
  const id = headers.get('webhook-id') ?? '';
  const timestamp = headers.get('webhook-timestamp') ?? '';
  const signatures = headers.get('webhook-signature') ?? '';
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(id) || !/^\d{10}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 300 || signatures.length > 2048) throw Error('invalid_webhook');
  let valid = false;
  for (const secret of secrets.split('|')) {
    const encoded = secret.trim().replace(/^v1,whsec_/, '').replace(/^whsec_/, '');
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0)); } catch { throw Error('hook_unconfigured'); }
    if (bytes.length < 32) throw Error('hook_unconfigured');
    const key = await crypto.subtle.importKey('raw', new Uint8Array(bytes).buffer, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${id}.${timestamp}.${raw}`)));
    for (const candidate of signatures.split(/\s+/)) {
      if (!candidate.startsWith('v1,')) continue;
      try { valid = equal(expected, Uint8Array.from(atob(candidate.slice(3)), c => c.charCodeAt(0))) || valid; } catch { /* Invalid signatures cannot authorize. */ }
    }
  }
  if (!valid) throw Error('invalid_webhook');
  return id;
}
function safeOrigin(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw Error('hook_unconfigured');
  return url.origin;
}
export function renderEmails(payload: unknown, config: HookConfig): Mail[] {
  const { user, email_data: data } = (payload ?? {}) as { user?: Record<string, unknown>; email_data?: Record<string, unknown> };
  if (!user || !uuid.test(String(user.id)) || !data || user.app_metadata && typeof user.app_metadata !== 'object') throw Error('invalid_payload');
  const metadata = user.app_metadata as Record<string, unknown> | undefined;
  if (internalEmail(user.email) || internalEmail(user.new_email) || metadata?.voiceup_dependent_principal === true || metadata?.voiceup_internal_principal === true || metadata?.cp1_fixture_internal_identifier === true) throw Error('internal_delivery_denied');
  const authOrigin = safeOrigin(config.authOrigin);
  const allowed = config.redirectOrigins.map(safeOrigin);
  if (!allowed.length) throw Error('hook_unconfigured');
  const redirect = new URL(typeof data.redirect_to === 'string' && data.redirect_to ? data.redirect_to : allowed[0]);
  if (redirect.protocol !== 'https:' || redirect.username || redirect.password || !allowed.includes(redirect.origin)) throw Error('invalid_redirect');
  const action = data.email_action_type;
  const branding = config.branding ?? { name: 'VoiceUp', language: 'en' };
  if (!branding.name.trim() || branding.name.length > 80 || /[\r\n\x00-\x1f]/.test(branding.name)) throw Error('hook_unconfigured');
  const templates = {
    en: { subjects: ['Confirm your account', 'Reset your password', 'Sign in', 'Your invitation', 'Confirm your email change', 'Verify your account'], code: 'Your verification code', link: 'Continue securely', warning: 'This code and link expire. Never share them. If you did not request this, ignore this message.' },
    hi: { subjects: ['अपने खाते की पुष्टि करें', 'अपना पासवर्ड रीसेट करें', 'साइन इन करें', 'आपका आमंत्रण', 'ईमेल परिवर्तन की पुष्टि करें', 'अपने खाते को सत्यापित करें'], code: 'आपका सत्यापन कोड', link: 'सुरक्षित रूप से जारी रखें', warning: 'यह कोड और लिंक समाप्त हो जाते हैं। इन्हें साझा न करें। यदि आपने अनुरोध नहीं किया है, तो इस संदेश को अनदेखा करें।' },
    or: { subjects: ['ଆପଣଙ୍କ ଖାତା ନିଶ୍ଚିତ କରନ୍ତୁ', 'ପାସୱାର୍ଡ ପୁନଃସ୍ଥାପନ କରନ୍ତୁ', 'ସାଇନ୍ ଇନ୍ କରନ୍ତୁ', 'ଆପଣଙ୍କ ନିମନ୍ତ୍ରଣ', 'ଇମେଲ୍ ପରିବର୍ତ୍ତନ ନିଶ୍ଚିତ କରନ୍ତୁ', 'ଆପଣଙ୍କ ଖାତା ଯାଞ୍ଚ କରନ୍ତୁ'], code: 'ଆପଣଙ୍କ ଯାଞ୍ଚ କୋଡ୍', link: 'ସୁରକ୍ଷିତ ଭାବେ ଆଗକୁ ବଢ଼ନ୍ତୁ', warning: 'ଏହି କୋଡ୍ ଓ ଲିଙ୍କର ସମୟସୀମା ଅଛି। କାହା ସହ ଭାଗ କରନ୍ତୁ ନାହିଁ। ଆପଣ ଅନୁରୋଧ କରିନଥିଲେ ଏହି ସନ୍ଦେଶକୁ ଉପେକ୍ଷା କରନ୍ତୁ।' }
  };
  if (!Object.hasOwn(templates, branding.language)) throw Error('hook_unconfigured');
  const template = templates[branding.language];
  const subjects = Object.fromEntries(['signup', 'recovery', 'magiclink', 'invite', 'email_change', 'reauthentication'].map((key, index) => [key, `${branding.name}: ${template.subjects[index]}`]));
  if (typeof action !== 'string' || !Object.hasOwn(subjects, action)) throw Error('unsupported_action');
  const send = (recipient: unknown, token: unknown, hash: unknown): Mail => {
    const to = personalEmail(recipient);
    if (typeof token !== 'string' || !/^\d{6,10}$/.test(token)) throw Error('invalid_code');
    let link = '';
    if (action !== 'reauthentication') {
      if (typeof hash !== 'string' || !/^[a-f0-9]{32,128}$/i.test(hash)) throw Error('invalid_hash');
      const url = new URL('/auth/v1/verify', authOrigin);
      url.searchParams.set('token', hash); url.searchParams.set('type', action); url.searchParams.set('redirect_to', redirect.href);
      link = url.href;
    }
    return { to: [to], subject: subjects[action], text: `${subjects[action]}\n\n${template.code}: ${token}\n${link ? `\nContinue: ${link}\n` : ''}\n${template.warning}`, html: `<h2>${escape(subjects[action])}</h2><p>${escape(template.code)}: <strong>${escape(token)}</strong></p>${link ? `<p><a href="${escape(link)}">${escape(template.link)}</a></p>` : ''}<p>${escape(template.warning)}</p>` };
  };
  if (action === 'email_change') {
    if (!config.secureEmailChange && (data.token_new || data.token_hash_new)) throw Error('native_config_mismatch');
    personalEmail(user.email); personalEmail(user.new_email);
    if (String(user.email).toLowerCase() === String(user.new_email).toLowerCase()) throw Error('invalid_recipient');
    if (config.secureEmailChange) {
      // GoTrue's hash names are reversed for historical compatibility.
      return [send(user.email, data.token, data.token_hash_new), send(user.new_email, data.token_new, data.token_hash)];
    }
    return [send(user.new_email, data.token_new || data.token, data.token_hash)];
  }
  if (user.new_email) personalEmail(user.new_email);
  return [send(user.email, data.token, data.token_hash)];
}
export async function deliverHook(req: Request, config: HookConfig, store: DeliveryStore,
  provider: (mail: Mail, idempotencyKey: string) => Promise<void>, now = Math.floor(Date.now() / 1000)): Promise<Response> {
  const response = (status: number, body: { error?: string }) => new Response(JSON.stringify(body.error
    ? { error: { http_code: status, message: body.error } } : body), {
      status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  if (req.method !== 'POST') return response(405, { error: 'Method not allowed' });
  if (!deliveryAllowed(config)) return response(503, { error: 'Authentication delivery disabled' });
  // Capped streaming read also bounds chunked requests; do not log raw payloads.
  const reader = req.body?.getReader(); let raw = ''; let size = 0;
  if (!reader) return response(400, { error: 'Invalid hook' });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    while (true) { const chunk = await reader.read(); if (chunk.done) break; size += chunk.value.byteLength; if (size > 40_960) { await reader.cancel(); return response(413, { error: 'Invalid hook' }); } raw += decoder.decode(chunk.value, { stream: true }); }
    raw += decoder.decode();
  } catch { return response(400, { error: 'Invalid hook' }); }
  let id: string; let mails: Mail[];
  try { id = await verifyWebhook(raw, req.headers, config.secret, now); mails = renderEmails(JSON.parse(raw), config); personalEmail(config.sender); }
  catch (error) {
    const denied = error instanceof Error && error.message === 'internal_delivery_denied';
    return response(denied ? 403 : 400, { error: denied ? 'Authentication delivery denied' : 'Invalid hook' });
  }
  const key = await digest(id); const bodyDigest = await digest(raw);
  let lease: string | undefined;
  try {
    const reserved = await store.reserve(key, bodyDigest);
    if (reserved.status === 'sent') return response(200, {});
    if (reserved.status !== 'reserved' || !reserved.lease) return response(503, { error: 'Authentication delivery unavailable' });
    lease = reserved.lease;
    // Both secure-change messages share the native hook's bounded deadline.
    // Await all outcomes before releasing the lease, including partial failure.
    const outcomes = await Promise.allSettled(mails.map((mail, index) => provider(mail, `voiceup-auth/${key}/${index}`)));
    if (outcomes.some(result => result.status === 'rejected')) throw Error('provider_unavailable');
    await store.finish(key, lease, true);
    return response(200, {});
  } catch {
    if (lease) { try { await store.finish(key, lease, false); } catch { /* Lease expires; retry retains the provider idempotency key. */ } }
    return response(503, { error: 'Authentication delivery unavailable' });
  }
}
