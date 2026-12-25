// Asks the hosted VoiceUp DEVELOPMENT Engine a list of questions, with real sign-ins, and says PASS or FAIL for each. It changes nothing.
//   $env:ENGINE_SITE = "https://voiceup-engine-staging.pages.dev"; $env:ENGINE_KEY = "<public anon or publishable key>"
//   $env:ENGINE_OWNER_EMAIL / ENGINE_OWNER_PASSWORD     the person who will create the SaaS business
//   $env:ENGINE_OTHER_EMAIL / ENGINE_OTHER_PASSWORD     somebody else, for example the buyer
//   $env:ENGINE_MARKET = "<slug>"                        optional, after the rehearsal: what the other person must not see
//   node scripts/engine/hosted-smoke.mjs
// Passwords come from the environment only and are never printed. Synthetic accounts, please, not customers.
import { pathToFileURL } from "node:url";
import { DEV_PROJECT_REF, PRODUCTION_PROJECT_REF } from "./dev-connection.mjs";

export async function hostedSmoke(env, { api = `https://${DEV_PROJECT_REF}.supabase.co`, say = console.log } = {}) {
  const site = (env.ENGINE_SITE ?? "").replace(/\/$/, ""), key = env.ENGINE_KEY ?? "", results = [];
  if (!site || !key) throw new Error("Set ENGINE_SITE and ENGINE_KEY."); if (`${site} ${api}`.includes(PRODUCTION_PROJECT_REF)) throw new Error("Production. Refusing.");
  const check = async (name, work) => { const at = performance.now(); let ok = false, note = ""; try { note = (await work()) ?? ""; ok = true; } catch (e) { note = e.message; } results.push({ name, ok, ms: Math.round(performance.now() - at) }); say(`${ok ? "PASS" : "FAIL"}  ${name}${note ? `: ${note}` : ""}  (${results.at(-1).ms} ms)`); return ok; };
  const need = (yes, why) => { if (!yes) throw new Error(why); };
  const rpc = async (name, args = {}, token) => { const r = await fetch(`${api}/rest/v1/rpc/voiceup_engine_${name}`, { method: "POST", headers: { apikey: key, "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(args) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const refused = (r, what) => { need(r.status >= 400, `${what} was answered with ${r.status}`); need(r.status !== 404 || r.body?.code !== "PGRST202", `${what} does not exist here: the database steps are missing, or the API has not read them yet`); return `refused with ${r.status}`; };

  for (const path of ["/engine", "/engine/apps/saas", "/engine/no-such-marketplace"]) await check(`the page ${path} opens`, async () => { const r = await fetch(site + path); need(r.status === 200, `status ${r.status}`); need(/<div id="root"/.test(await r.text()), "not the Engine's page"); });
  await check("the site sends its safety headers and keeps search engines out", async () => { const h = (await fetch(`${site}/engine`)).headers; need(/default-src 'self'/.test(h.get("content-security-policy") ?? ""), "no content security policy"); need(/noindex/.test(h.get("x-robots-tag") ?? ""), "search engines are not kept out"); });
  await check("a stranger asking for a marketplace that is not there is told so", async () => { const r = await rpc("runtime", { p_slug: "no-such-marketplace", p_host: null }); need(r.status !== 404 && r.status < 500, `status ${r.status}`); need(!r.body?.installationId, "something was found"); });
  await check("the inner tables are not offered to the internet", async () => { const r = await fetch(`${api}/rest/v1/installation?limit=1`, { headers: { apikey: key, "accept-profile": "engine" } }); need(r.status >= 400, `status ${r.status}`); return `refused with ${r.status}`; });
  await check("a stranger cannot list businesses", async () => refused(await rpc("saas_my_businesses"), "the list"));
  await check("a stranger cannot run the Engine's own work", async () => refused(await rpc("run_due"), "the work"));
  for (const [name, fn] of [["the write service", "voiceup-engine"], ["the practice payment service", "voiceup-engine-payments"]]) await check(`${name} wants a sign-in`, async () => { const r = await fetch(`${api}/functions/v1/${fn}`, { method: "POST", headers: { apikey: key, "content-type": "application/json" }, body: "{}" }); need(r.status === 401, `status ${r.status}`); });

  const people = {};
  for (const who of ["OWNER", "OTHER"]) {
    const email = env[`ENGINE_${who}_EMAIL`], password = env[`ENGINE_${who}_PASSWORD`]; if (!email || !password) { say(`SKIP  ${who.toLowerCase()}: no sign-in given`); continue; }
    if (!await check(`${who.toLowerCase()} signs in`, async () => { const r = await fetch(`${api}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: key, "content-type": "application/json" }, body: JSON.stringify({ email, password }) }), b = await r.json().catch(() => ({})); need(r.status === 200 && b.access_token, `status ${r.status} ${b.error_code ?? ""}`); people[who] = b.access_token; })) continue;
    await check(`${who.toLowerCase()} reads their own businesses`, async () => { const r = await rpc("saas_my_businesses", {}, people[who]); need(r.status === 200 && Array.isArray(r.body), `status ${r.status} ${r.body?.code ?? ""}`); return `${r.body.length}`; });
    await check(`${who.toLowerCase()} cannot run the Engine's own work`, async () => refused(await rpc("run_due", {}, people[who]), "the work"));
  }
  if (people.OWNER) await check("the owner has something to choose from: offered blueprints and a plan", async () => { const r = await rpc("saas_catalogue", {}, people.OWNER); need(r.status === 200, `status ${r.status}`); need(r.body.blueprints?.length && r.body.plans?.length, "nothing is offered yet: the VoiceUp owner does step 1 of the guide first"); return `${r.body.blueprints.length} blueprints, ${r.body.plans.length} plans`; });
  if (people.OWNER) await check("the owner administers a workspace", async () => { const r = await fetch(`${api}/rest/v1/voiceup_workspace_members?select=workspace_id,role`, { headers: { apikey: key, authorization: `Bearer ${people.OWNER}` } }), b = await r.json().catch(() => []); need(r.status === 200 && b.some((m) => ["platform_owner", "workspace_admin"].includes(m.role)), "no workspace where this person is an administrator"); });
  if (env.ENGINE_MARKET) {
    let id; await check("everybody can open the marketplace", async () => { const r = await rpc("runtime", { p_slug: env.ENGINE_MARKET, p_host: null }); need(r.status === 200, `status ${r.status}`); id = r.body?.installationId ?? r.body?.installation?.id ?? r.body?.installation?.installationId; need(id, "not found"); });
    if (id && people.OTHER) for (const [what, args] of [["market_customers", { p_input: {}, p_own: false }], ["market_export", { p_scope: "marketplace" }], ["marketplace_licence", {}]]) await check(`somebody else gets no ${what.replace("_", " ")}`, async () => refused(await rpc(what, { p_installation_id: id, ...args }, people.OTHER), "it"));
    if (id) await check("a stranger gets no orders", async () => refused(await rpc("market_orders", { p_installation_id: id }), "the orders"));
  }
  const bad = results.filter((r) => !r.ok); say(`${results.length - bad.length} of ${results.length} passed.`); return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) hostedSmoke(process.env).then((r) => { process.exitCode = r.every((x) => x.ok) ? 0 : 1; }, (e) => { console.error(e.message); process.exitCode = 1; });
