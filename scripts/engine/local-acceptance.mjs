// Local acceptance of VoiceUp Engine: the real browser application against the real database functions, on a throwaway
// PostgreSQL that is deleted when this stops. Nothing here reaches Supabase or any other network service.
//
//   $env:NATIVE_PG_DIR = "<folder where `npm i embedded-postgres pg` was run>"
//   node --experimental-strip-types scripts/engine/local-acceptance.mjs [--port 4348] [--empty]
//
// See runtime-server.mjs for what stands in for Supabase. --empty starts with people only.
import { createServer as createViteServer } from "vite";
import { nativeSkip } from "../../tests/support/nativePg.mjs";
import { startSaas } from "../../tests/support/engineSaas.mjs";
import { applyCommerce } from "../../tests/support/engineCommerce.mjs";
import { blueprintConfiguration, industryBlueprints } from "../../src/engine/saas/blueprints.ts";
import { functionCaller, serveEngine } from "./runtime-server.mjs";

if (nativeSkip) { console.error("Set NATIVE_PG_DIR to a folder with embedded-postgres and pg installed."); process.exit(1); }
const flag = (name) => process.argv.indexOf(`--${name}`);
const port = flag("port") > 0 ? Number(process.argv[flag("port") + 1]) : 4348;

const db = await startSaas();
await applyCommerce(db.admin); // the proposed commerce migrations, where present
const PEOPLE = [["voiceup", "VoiceUp platform owner", { platformAdmin: true, workspace: true }], ["decor", "SaaS owner (Home Decor SaaS)", { workspace: true }], ["rival", "Another SaaS owner", { workspace: true }],
  ["asha", "Marketplace owner, Odisha", {}], ["omkar", "Marketplace owner, Maharashtra", {}], ["meera", "Seller", {}], ["ravi", "Seller", {}], ["nila", "Service provider", {}], ["buyer", "Buyer", {}]];
const people = {};
for (const [name, , options] of PEOPLE) people[name] = await db.person(name, options);
await db.admin.query("ALTER TABLE public.voiceup_workspace_members ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true");
const anon = await db.as("anon"), service = await db.as("service_role"), rpc = await functionCaller(db.admin);

if (flag("empty") < 0) {
  const { voiceup } = people;
  const as = (p) => (name, args) => rpc(p.client, name, args);
  for (const b of industryBlueprints) {
    await db.publish(voiceup, b.key, b.draft, null, blueprintConfiguration(b));
    await as(voiceup)("voiceup_engine_saas_offer_blueprint", { p_application_key: b.key, p_industry: b.industry, p_categories: b.categories, p_enabled: true });
  }
  await as(voiceup)("voiceup_engine_commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: { key: "engine-growth", name: "Growth", priceMinor: 2499900, currency: "INR", interval: "month", trialDays: 14, graceDays: 7,
    limits: { marketplaces: 25 }, features: ["listings", "reverse-marketplace", "participant-plans"], selfServe: true } });
}

process.env.VITE_SUPABASE_URL = `http://127.0.0.1:${port}`;
process.env.VITE_SUPABASE_ANON_KEY = "local-anon-key";
const vite = await createViteServer({ server: { middlewareMode: true, hmr: false }, appType: "mpa", logLevel: "warn", optimizeDeps: { entries: ["engine-shell.html"] } });
const list = PEOPLE.map(([name, label]) => ({ name, label, platform: name === "voiceup", ...people[name] }));
const { http, origin } = serveEngine({ admin: db.admin, service, anon, rpc, people: { list: () => list }, ui: vite, port, home: { title: "Engine local acceptance", about: "Throwaway database. Choose who you are:" } });
http.listen(port, "127.0.0.1", () => console.log(`Engine local acceptance: ${origin}/local   (Ctrl+C stops it and deletes the database)`));
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; http.close(); await vite.close().catch(() => {}); await db.stop().catch(() => {}); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
export { db, people };
