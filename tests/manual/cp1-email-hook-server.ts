// Synthetic internal-network fixture only; never deployed. No external provider.
import { deliverHook, type DeliveryStore } from './logic.ts';
import { resendProvider } from './provider.ts';
const encode = new TextEncoder();
const decode = new TextDecoder();
const int = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, n); return b; };
const combine = (...parts: Uint8Array[]) => { const all = new Uint8Array(parts.reduce((n, b) => n + b.length, 0)); let n = 0; for (const p of parts) { all.set(p, n); n += p.length; } return all; };
async function query(sql: string): Promise<string[]> {
  const conn = await Deno.connect({ hostname: 'db', port: 5432 });
  const read = async (size: number) => { const b = new Uint8Array(size); let offset = 0; while (offset < size) { const n = await conn.read(b.subarray(offset)); if (!n) throw Error('fixture_db_closed'); offset += n; } return b; };
  const write = async (data: Uint8Array) => { let n = 0; while (n < data.length) n += await conn.write(data.subarray(n)); };
  const message = async () => { const header = await read(5); return { type: String.fromCharCode(header[0]), data: await read(new DataView(header.buffer).getInt32(1) - 4) }; };
  try {
    const startup = combine(int(196608), encode.encode('user\0cp1cert\0database\0cp1\0client_encoding\0UTF8\0\0'));
    await write(combine(int(startup.length + 4), startup));
    while (true) { const m = await message(); if (m.type === 'E') throw Error('fixture_db_startup'); if (m.type === 'Z') break; }
    const data = encode.encode(sql + '\0'); await write(combine(encode.encode('Q'), int(data.length + 4), data));
    const rows: string[] = []; let error = false;
    while (true) {
      const m = await message();
      if (m.type === 'E') error = true;
      if (m.type === 'D') { const view = new DataView(m.data.buffer); const length = view.getInt32(2); if (length >= 0) rows.push(decode.decode(m.data.subarray(6, 6 + length))); }
      if (m.type === 'Z') break;
    }
    if (error) throw Error('fixture_db_query');
    return rows;
  } finally { conn.close(); }
}
const literal = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const store: DeliveryStore = {
  async reserve(key, digest) {
    const rows = await query(`begin; set local request.jwt.claim.role='service_role'; select public.voiceup_reserve_auth_delivery(${literal(key)},${literal(digest)})::text; commit;`);
    return JSON.parse(rows[0]);
  },
  async finish(key, lease, sent) {
    const rows = await query(`begin; set local request.jwt.claim.role='service_role'; select public.voiceup_finish_auth_delivery(${literal(key)},${literal(lease)},${sent}); commit;`);
    if (rows[0] !== 't') throw Error('fixture_db_lease');
  }
};
const mails = new Map<string, unknown>();
const provider = resendProvider('synthetic-resend-key-not-real', 'auth@example.invalid', async (url, init) => {
  if (url !== 'https://api.resend.com/emails') throw Error('unexpected_provider');
  const headers = new Headers(init?.headers); const key = headers.get('Idempotency-Key')!;
  const mail = JSON.parse(String(init?.body));
  if (!mails.has(key)) mails.set(key, mail);
  return Response.json({ id: 'controlled-' + key });
});
Deno.serve({ port: 8080, hostname: '0.0.0.0' }, async req => {
  if (req.method === 'GET' && new URL(req.url).pathname === '/mailbox') return Response.json([...mails.values()]);
  if (req.method === 'GET' && new URL(req.url).pathname === '/health') return Response.json({ ready: true });
  return deliverHook(req, { deliveryEnabled: true, environment: 'local', secret: Deno.env.get('SEND_EMAIL_HOOK_SECRET')!, authOrigin: 'https://auth.example.invalid', redirectOrigins: ['https://app.example.invalid'], sender: 'auth@example.invalid', secureEmailChange: true }, store, provider);
});
