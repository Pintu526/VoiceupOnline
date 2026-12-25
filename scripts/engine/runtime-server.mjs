// The parts of Supabase that VoiceUp Engine calls (sign-in session, PostgREST function calls, the voiceup-engine Edge Function), and a page
// that signs in as a person, on one computer. Used by local-acceptance.mjs (throwaway database) and engine-live.mjs (kept database). It is
// not a server for the internet: it listens on this computer only and lets whoever sits at it choose who to be.
import { createServer as createHttpServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { dispatchCommand, toEngineError } from "../../src/engine/platform/commands.ts";
import { answerHelper, practiceModel } from "../../src/engine/ai/server.ts";
import { sendMessages } from "../../src/engine/messages/server.ts";
import { practiceSender } from "../../src/engine/messages/senders.ts";
import { practisePayment } from "../../src/engine/payments/practice.ts";

/** Argument types come from the database, as PostgREST resolves them. One statement at a time per connection. */
export async function functionCaller(admin) {
  const { rows: overloads } = await admin.query(`SELECT p.proname, p.proargnames names, array(SELECT format_type(t, null) FROM unnest(p.proargtypes) t) types FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'`);
  const queues = new Map();
  return function rpc(client, name, args) {
    const keys = Object.keys(args), fn = overloads.filter((o) => o.proname === name && keys.every((k) => o.names?.includes(k))).sort((a, b) => a.types.length - b.types.length)[0];
    if (!fn) return Promise.reject(Object.assign(new Error(`function ${name} not found`), { code: "PGRST202" }));
    const type = (k) => fn.types[fn.names.indexOf(k)], value = (k) => { const v = args[k]; return v === null || v === undefined ? null : type(k) === "jsonb" ? JSON.stringify(v) : v; };
    const run = () => client.query(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}::${type(k)}`).join(", ")}) AS r`, keys.map(value)).then((r) => r.rows[0].r);
    const next = (queues.get(client) ?? Promise.resolve()).then(run, run);
    queues.set(client, next.catch(() => undefined));
    return next;
  };
}

const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ttf": "font/ttf", ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".txt": "text/plain", ".wasm": "application/wasm" };
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/**
 * people: { list(): [{ name, label, email, id, client, platform }], add?(input) } · ui: a folder with the built pages, or a Vite server ·
 * home: what the first page says. Returns { http, tick, close }.
 */
export function serveEngine({ admin, service, anon, rpc, people, ui, port, home }) {
  const origin = `http://127.0.0.1:${port}`;
  const session = (p) => ({ access_token: `local.${p.id}`, refresh_token: `local.${p.id}`, token_type: "bearer", expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400,
    user: { id: p.id, email: p.email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-12-24T00:00:00Z" } });
  const html = (body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(home.title)}</title><style>body{font:16px/1.5 system-ui;max-width:44rem;margin:2rem auto;padding:0 1rem;color:#1b1b1f}h1{font-size:1.7rem}ul{padding:0;list-style:none}li{border-block-start:1px solid #dfe3dc;padding:.7rem 0;display:flex;gap:1rem;align-items:center;flex-wrap:wrap}li a{font-weight:600;min-height:2.75rem;display:inline-flex;align-items:center;color:#1f4d2b}small{color:#55615a}form{display:grid;gap:.7rem;max-width:26rem;border-top:2px solid #1f4d2b;padding-top:1rem}input,select,button{font:inherit;padding:.6rem;border:1px solid #8b968e;border-radius:.5rem}button{background:#1f4d2b;color:#fff;border:0;min-height:2.75rem}label{display:grid;gap:.3rem;font-weight:600}</style>${body}</html>`;
  const send = (res, status, body, type = "application/json") => { res.writeHead(status, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" }); res.end(type === "application/json" ? JSON.stringify(body) : body); };
  const text = async (req) => { let all = ""; for await (const chunk of req) { all += chunk; if (all.length > 13e6) throw new Error("too large"); } return all; }, read = async (req) => { const all = await text(req); return all ? JSON.parse(all) : {}; };
  // Messages stop here: a practice sender keeps them on a page of this computer. The writing help is answered by fixed rules, and says so.
  const box = practiceSender("email"), senders = { email: box, sms: { ...practiceSender("sms"), fetch: undefined }, whatsapp: { ...practiceSender("whatsapp"), fetch: undefined } }, model = practiceModel();
  const tick = async () => { const done = await rpc(service, "voiceup_engine_run_due", {}); return { ...done, sent: await sendMessages({ rpc: (name, args) => rpc(service, name, args), senders, fetch: (url, init) => box.fetch(url, init), origin }) }; };
  // Every person has an address of their own (seller.localhost and so on), so all of them can be signed in at once in one browser.
  const own = (name) => `http://${name}.localhost:${port}`, near = new RegExp(`^http://(?:127\\.0\\.0\\.1|(?:[a-z0-9-]+\\.)?localhost):${port}$`), whose = (req) => { const m = /^([a-z0-9-]+)\.localhost(?::\d+)?$/.exec(req.headers.host ?? ""); return m && people.list().find((p) => p.name === m[1]); };
  const page = (note = "") => html(`<h1>${esc(home.title)}</h1><p>${esc(home.about)}</p>${note && `<p role="status"><strong>${esc(note)}</strong></p>`}<ul>${people.list().map((p) => `<li><a href="${home.apart ? own(p.name) : ""}/local/as/${p.name}"${home.apart ? ` target="voiceup-${p.name}"` : ""}>${esc(p.label)}</a> <small>${esc(p.email)}</small></li>`).join("")}</ul><p><a href="/local/out">Sign out</a> · <a href="/local/messages">Messages that would have gone out</a>${home.links ?? ""}</p>${people.add ? `<form method="post" action="/local/people"><h2>Add a person</h2><label>Name<input name="name" required maxlength="80"></label><label>Email<input name="email" type="email" required maxlength="200"></label><label>May create a SaaS business<select name="owner"><option value="">No</option><option value="yes">Yes</option></select></label><button>Add</button></form>` : ""}`);
  /** The built pages. An Engine address without a file is the Engine's own page. */
  const file = (req, res) => {
    const path = decodeURIComponent(new URL(req.url, origin).pathname), at = normalize(join(ui, path)); let found = at;
    if (at !== ui && !at.startsWith(ui + sep) && at !== normalize(ui + sep)) return send(res, 404, { message: "not found" });
    try { if (statSync(at).isDirectory()) found = join(at, "index.html"); statSync(found); } catch { found = extname(path) ? undefined : join(ui, "engine-shell.html"); }
    if (path === "/engine" || path === "/engine/") found = join(ui, "engine-shell.html");
    if (!found) return send(res, 404, { message: "not found" });
    let body = readFileSync(found); const p = found.endsWith("engine-shell.html") && whose(req);
    if (p) body = body.toString("utf8").replace('</head>', `<meta name="voiceup-public" content="${origin}"></head>`).replace('<div id="root">', `<div style="background:#1b1b1f;color:#fff;font:14px/1.4 system-ui;padding:6px 16px;display:flex;gap:12px;flex-wrap:wrap"><span>Rehearsal on this computer. You are <strong>${esc(p.label)}</strong>.</span><a style="color:#fff" href="${origin}/local" target="voiceup-people">Everybody</a></div><div id="root">`);
    res.writeHead(200, { "content-type": types[extname(found)] ?? "application/octet-stream", "cache-control": path.startsWith("/assets/") ? "max-age=31536000" : "no-cache", "x-content-type-options": "nosniff" }); res.end(body);
  };
  async function handle(req, res) {
    const url = new URL(req.url, origin);
    if (req.headers.origin && near.test(req.headers.origin) && req.headers.origin !== `http://${req.headers.host}`) { res.setHeader("access-control-allow-origin", req.headers.origin); res.setHeader("vary", "origin"); res.setHeader("access-control-allow-headers", req.headers["access-control-request-headers"] ?? "authorization, content-type, apikey"); res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS"); if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); } }
    if (url.pathname === "/" && home.first) { res.writeHead(302, { location: "/local" }); return res.end(); }
    if (/^\/local(\/as\/|$)/.test(url.pathname)) await people.refresh?.();
    if (url.pathname === "/local") return send(res, 200, page(), "text/html");
    if (url.pathname === "/local/messages") { await tick(); return send(res, 200, html(`<h1>Messages that would have gone out</h1><p>Nothing was sent. On the internet these would be emails, SMS or WhatsApp messages.</p><ul>${box.kept.map((m) => `<li><div><strong>${esc(m.to)}</strong><br>${esc(m.text).replace(/\n/g, "<br>")}<br><small>${esc(m.at)}</small></div></li>`).join("") || "<li>None yet.</li>"}</ul><p><a href="/local">Back</a></p>`), "text/html"); }
    if (url.pathname === "/local/people" && req.method === "POST" && people.add) {
      // Only this computer's own page may add people.
      if (req.headers.origin && req.headers.origin !== origin) return send(res, 403, { message: "not from here" });
      const f = new URLSearchParams(await text(req)); let note;
      try { note = `${(await people.add({ name: f.get("name"), email: f.get("email"), owner: f.get("owner") === "yes" })).label} can sign in now.`; } catch (e) { note = e.message; }
      return send(res, 200, page(note), "text/html");
    }
    const as = /^\/local\/(?:as\/([a-z0-9-]+)|out)$/.exec(url.pathname);
    if (as) {
      const p = as[1] ? people.list().find((x) => x.name === as[1]) : null;
      if (as[1] && !p) return send(res, 404, { message: "unknown person" });
      const go = url.searchParams.get("to") ?? (p ? p.start ?? (p.platform ? "/engine/admin" : "/engine/apps/saas") : "/local");
      return send(res, 200, html(`<script>${p ? `localStorage.setItem("voiceup-auth-session-v2", ${JSON.stringify(JSON.stringify(session(p)))})` : `localStorage.removeItem("voiceup-auth-session-v2")`};location.replace(${JSON.stringify(/^\/[^/\\]/.test(go) ? go : "/local")})</script>`), "text/html");
    }
    // Stands in for the scheduler. ?minutes=N lets time pass for automations only, so a day's wait can be seen at once.
    if (url.pathname === "/local/tick") {
      const minutes = Number(url.searchParams.get("minutes") ?? 0), days = Number(url.searchParams.get("days") ?? 0);
      if (minutes) await admin.query("UPDATE engine.workflow_run SET wake_at = wake_at - make_interval(mins => $1), since = since - make_interval(mins => $1) WHERE status IN ('waiting', 'asking')", [minutes]);
      // ?days=N lets licence periods pass, so the next bill can be seen at once.
      if (days) await admin.query("UPDATE engine.commercial_subscription SET period_start = period_start - make_interval(days => $1), period_end = period_end - make_interval(days => $1) WHERE period_end IS NOT NULL", [days]);
      const done = await tick(); return send(res, 200, { ...done.workflow, ...done });
    }
    if (url.pathname === "/login") { res.writeHead(302, { location: "/local" }); return res.end(); }
    if (!/^\/(rest|auth|functions)\/v1\//.test(url.pathname)) return typeof ui === "string" ? file(req, res) : ui.middlewares(req, res, () => send(res, 404, { message: "not found" }));
    const person = people.list().find((p) => `Bearer local.${p.id}` === req.headers.authorization);
    if (url.pathname === "/auth/v1/user") return person ? send(res, 200, session(person).user) : send(res, 401, { message: "not signed in" });
    if (url.pathname === "/auth/v1/logout") { res.writeHead(204); return res.end(); }
    if (url.pathname === "/rest/v1/voiceup_workspace_members") return send(res, 200, person ? (await admin.query("SELECT workspace_id, role FROM public.voiceup_workspace_members WHERE user_id = $1", [person.id])).rows : []);
    const fn = /^\/rest\/v1\/rpc\/([a-z0-9_]+)$/.exec(url.pathname);
    if (fn) {
      try { return send(res, 200, await rpc(person?.client ?? anon, fn[1], req.method === "GET" ? Object.fromEntries(url.searchParams) : await read(req))); }
      catch (error) {
        const status = /^EN(\d{3})$/.exec(error.code ?? "")?.[1];
        return send(res, error.code === "PGRST202" ? 404 : status ? 400 : error.code === "42501" ? 403 : 500, { code: error.code, message: error.message, details: error.detail ?? null, hint: null });
      }
    }
    // The same practice payments as the server function voiceup-engine-payments.
    if (url.pathname === "/functions/v1/voiceup-engine-payments" && req.method === "POST") {
      if (!person) return send(res, 401, { error: "authentication_required" });
      try { const r = await practisePayment({ userRpc: (n, a) => rpc(person.client, n, a), serviceRpc: (n, a) => rpc(service, n, a) }, await read(req)); return send(res, r.status, r.body); } catch (error) { const e = toEngineError(error); return send(res, e.status, { error: e.code }); }
    }
    if (url.pathname === "/functions/v1/voiceup-engine-helper" && req.method === "POST") {
      if (!person) return send(res, 401, { error: "authentication_required" });
      const r = await answerHelper({ model, userRpc: (n, a) => rpc(person.client, n, a), serviceRpc: (n, a) => rpc(service, n, a) }, await read(req)); return send(res, r.status, r.body);
    }
    if (url.pathname === "/functions/v1/voiceup-administrative-context") {
      const { portal } = await read(req);
      return person?.platform && portal === "engine" ? send(res, 200, { scope: { kind: "application", applicationId: "engine" }, admission: "platform_owner" }) : send(res, 403, { error: "denied" });
    }
    if (url.pathname === "/functions/v1/voiceup-engine" && person) {
      try {
        const ctx = { actor: person.id, serviceRpc: (n, a) => rpc(service, n, a), userRpc: (n, a) => rpc(person.client, n, a) };
        return send(res, 200, { ok: true, result: await dispatchCommand(ctx, await read(req)) });
      } catch (error) { const e = toEngineError(error); return send(res, e.status, { ok: false, error: e.code, detail: e.detail, issues: e.issues }); }
    }
    return send(res, 404, { message: "not part of this local service" });
  }
  const http = createHttpServer((req, res) => { handle(req, res).catch((error) => { console.error(error); if (!res.headersSent) send(res, 500, { message: "local service error" }); }); });
  return { http, tick, origin };
}
