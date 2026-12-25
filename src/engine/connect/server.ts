// The server's half of connections: signs and sends notices, and answers requests made with a key. Not deployed anywhere.
export interface ConnectHost { rpc<T>(name: string, args: Record<string, unknown>): Promise<T>; fetch(url: string, init: RequestInit): Promise<Response>; /** Addresses a host name leads to; needed so a public name cannot point inside. */ resolve(host: string): Promise<string[]>; now?: () => number; timeoutMs?: number }
interface Work { deliveryId: string; url: string; secret: string; body: Record<string, unknown> }
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""), bytes = (s: string) => new TextEncoder().encode(s);
async function hmac(secret: string, text: string) { const key = await crypto.subtle.importKey("raw", bytes(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return hex(await crypto.subtle.sign("HMAC", key, bytes(text))); }
export const sha256 = async (text: string) => hex(await crypto.subtle.digest("SHA-256", bytes(text)));
export const sign = async (body: string, secret: string, at: number) => `t=${at},v1=${await hmac(secret, `${at}.${body}`)}`;
/** For the receiver: true when the notice was signed with this secret within the last five minutes. */
export async function verify(body: string, header: string, secret: string, now = Date.now()): Promise<boolean> {
  const m = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header); if (!m || Math.abs(now / 1000 - Number(m[1])) > 300) return false;
  const want = await hmac(secret, `${m[1]}.${body}`); let differ = 0; for (let i = 0; i < 64; i += 1) differ |= want.charCodeAt(i) ^ m[2].charCodeAt(i); return differ === 0;
}
/** Addresses inside a network, on this machine or otherwise not public. */
export function inside(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, ""), mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v)?.[1], four = mapped ?? (/^\d+\.\d+\.\d+\.\d+$/.test(v) ? v : undefined);
  if (four) { const [a, b, c] = four.split(".").map(Number); return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113); }
  return !/^[23][0-9a-f]{3}:/.test(v) || v.startsWith("2001:db8:") || v.startsWith("2002:"); // only global unicast is public
}
export async function safeTarget(url: string, resolve: ConnectHost["resolve"]): Promise<string | undefined> {
  let u: URL; try { u = new URL(url); } catch { return "address_not_valid"; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return "address_not_allowed";
  const host = u.hostname.replace(/^\[|\]$/g, ""), ips = /^[\d.]+$|:/.test(host) ? [host] : await resolve(host).catch(() => []);
  return !ips.length ? "address_not_found" : ips.some(inside) ? "address_not_public" : undefined;
}
/** Sends every notice that is due, once. The database decides about later tries. */
export async function sendNotices(h: ConnectHost): Promise<{ sent: number; later: number }> {
  const count = { sent: 0, later: 0 };
  for (const w of await h.rpc<Work[]>("voiceup_engine_connection_work", { p_limit: 20 })) {
    let answer: number | null = null, problem = await safeTarget(w.url, h.resolve) ?? null;
    if (!problem) try {
      const body = JSON.stringify(w.body), r = await h.fetch(w.url, { method: "POST", redirect: "manual", body, signal: AbortSignal.timeout(h.timeoutMs ?? 10000), headers: { "content-type": "application/json", "voiceup-delivery": w.deliveryId, "voiceup-signature": await sign(body, w.secret, Math.floor((h.now?.() ?? Date.now()) / 1000)) } });
      answer = r.status; if (!r.ok) problem = `answer_${r.status}`; await r.body?.cancel();
    } catch { problem = "no_answer"; }
    await h.rpc("voiceup_engine_connection_done", { p_delivery_id: w.deliveryId, p_answer: answer, p_problem: problem }); if (problem) count.later += 1; else count.sent += 1;
  }
  return count;
}
const routes: Record<string, string> = { "GET /v1/orders": "orders.read", "GET /v1/listings": "listings.read", "GET /v1/requests": "requests.read", "PUT /v1/stock": "stock.write" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...(status === 429 ? { "retry-after": "60" } : {}) } });
/** Answers one request. The key goes no further than its hash; refusals keep the database's own words. */
export async function answerCall(req: Request, h: Pick<ConnectHost, "rpc">): Promise<Response> {
  const url = new URL(req.url), action = routes[`${req.method} ${url.pathname.replace(/^.*(?=\/v1\/)/, "")}`], key = /^Bearer (vek_[0-9a-f]{64})$/.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!action) return reply(404, { error: "not_found" }); if (!key) return reply(401, { error: "key_not_valid" });
  let input: Record<string, unknown> = {}; const after = url.searchParams.get("after"); if (after) input.after = after;
  if (req.method === "PUT") { const text = await req.text(); if (text.length > 10000) return reply(413, { error: "too_large" }); try { input = JSON.parse(text); } catch { return reply(400, { error: "not_json" }); } if (typeof input !== "object" || !input || Array.isArray(input)) return reply(400, { error: "not_json" }); }
  try { return reply(200, await h.rpc("voiceup_engine_connection_call", { p_key_sha256: await sha256(key), p_action: action, p_input: input })); }
  catch (e) { const x = e as { code?: string; message?: string }, status = Number(/^EN(\d{3})$/.exec(x.code ?? "")?.[1] ?? 500); return reply(status, { error: status === 500 ? "not_available" : x.message }); }
}
export const openApi = { openapi: "3.1.0", info: { title: "VoiceUp Engine connections", version: "1" }, security: [{ key: [] }], components: { securitySchemes: { key: { type: "http", scheme: "bearer" } } },
  paths: Object.fromEntries(Object.entries(routes).map(([k, right]) => { const [method, path] = k.split(" "); return [path, { [method.toLowerCase()]: { summary: right, ...(method === "GET" ? { parameters: [{ name: "after", in: "query", required: false, schema: { type: "string" }, description: "The `next` of the previous answer" }] } : { requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["listingId", "stock"], properties: { listingId: { type: "string", format: "uuid" }, stock: { type: "integer", minimum: 0 } } } } } } }), responses: { 200: { description: "Done" }, 401: { description: "The key is not valid" }, 403: { description: "The key does not have this right" }, 429: { description: "More than 120 calls in a minute" } } } }]; })) } as const;
