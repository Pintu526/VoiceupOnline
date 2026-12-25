// Every ready design goes into a marketplace of its industry completely: nothing refused, every page readable by a visitor, in three languages. Real PostgreSQL.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeSkip } from "./support/nativePg.mjs";
import { OD } from "./support/engineCommerce.mjs";
import { startSaas } from "./support/engineSaas.mjs";
import { applyCommerce } from "./support/engineCommerce.mjs";
import { designSections, readyDesigns } from "../src/engine/saas/look/designs.ts";
import { blueprintConfiguration, industryBlueprints } from "../src/engine/saas/blueprints.ts";
import { checkForm } from "../src/engine/forms/model.ts";
import { allParts, pageProblem } from "../src/engine/pages/model.ts";
import { contrast } from "../src/engine/saas/look/brand.ts";

const read = async (file) => new Uint8Array(readFileSync(new URL(`../public${file}`, import.meta.url)));
test("designs keep the rules of pages, forms and colours, and say everything in three languages", () => {
  const words = (v, at) => { if (Array.isArray(v)) v.forEach((x, i) => words(x, `${at}[${i}]`)); else if (v && typeof v === "object") { if (typeof v.en === "string" && !("type" in v)) assert.ok(v.hi && v.or, `${at}: ${v.en}`); for (const [k, x] of Object.entries(v)) words(x, `${at}.${k}`); } };
  for (const d of readyDesigns) { assert.ok(industryBlueprints.some((b) => d.industries.includes(b.key)), d.key); for (const p of d.sections.pages) { const uuidless = JSON.parse(JSON.stringify(p.content.parts).replaceAll(/"image":"[^"]+"/g, '"image":"00000000-0000-4000-8000-000000000001"')); assert.equal(pageProblem(uuidless), null, `${d.key}/${p.slug}`); words(p.content, `${d.key}/${p.slug}`); assert.equal(new Set(allParts(p.content.parts).map((x) => x.id)).size, allParts(p.content.parts).length); }
    for (const f of d.sections.forms) assert.deepEqual(checkForm(f.fields), [], `${d.key} form`); assert.ok(contrast(d.look.color, "#ffffff") >= 4.5 && contrast(d.look.color, d.look.paper) >= 4.5 && contrast(d.look.paper, "#1b1b1f") >= 11, d.key); assert.doesNotMatch(JSON.stringify({ ...d, sections: { ...d.sections, wordRules: (d.sections.wordRules ?? []).map((r) => r.says) } }).replaceAll(/Sellers may not promise[^.]*\./g, ""), /\b(cures?|heals?|guaranteed|certified organic|100% pure)\b/i, "no promise about health or purity"); }
});
test("each design is taken over whole, once, and a visitor reads it", { skip: nativeSkip, timeout: 170000 }, async (t) => {
  const db = await startSaas(); try {
    await applyCommerce(db.admin); const voiceup = await db.person("voiceup", { platformAdmin: true }), anon = await db.as("anon"), features = ["listings", "reverse-marketplace", "participant-plans"], engine = await voiceup.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: { key: "g", name: "G", priceMinor: 100, currency: "INR", interval: "month", trialDays: 14, limits: { marketplaces: 9 }, features, selfServe: true } });
    const offered = new Set(); for (const d of readyDesigns) await t.test(d.key, async () => {
      const b = industryBlueprints.find((x) => d.industries.includes(x.key)); if (!offered.has(b.key)) await db.publish(voiceup, b.key, b.draft, null, blueprintConfiguration(b)); offered.add(b.key); await voiceup.rpc("voiceup_engine_saas_offer_blueprint", { p_application_key: b.key, p_industry: b.industry, p_categories: b.categories, p_enabled: true });
      const who = `saas-${d.key}`, saas = await db.person(who, { workspace: true }), { businessId } = await saas.rpc("voiceup_engine_saas_create_business", { p_input: { blueprint: b.key, name: d.key, slug: `${d.key}-saas`, workspaceId: `ws-${who}`, planId: engine.planId }, p_idempotency_key: `create-${d.key}-1` }), plan = await saas.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "saas_business", p_issuer_id: businessId, p_input: { key: "p", name: "P", priceMinor: 100, currency: "INR", interval: "month", limits: { admins: 2, sellers: 9, providers: 9, listings: 9 }, features } });
      const owner = await db.person(`owner-${d.key}`), m = await saas.rpc("voiceup_engine_saas_provision_marketplace", { p_business_id: businessId, p_input: { name: d.key, slug: `${d.key}-od`, ownerEmail: owner.email, planId: plan.planId, rights: [{ territory: OD, category: [] }] }, p_idempotency_key: `market-${d.key}-1` }); const [i] = await owner.rpc("voiceup_engine_saas_my_invitations"); await owner.rpc("voiceup_engine_saas_accept_invitation", { p_invitation_id: i.invitationId });
      const sections = await designSections(d, read), go = () => owner.rpc("voiceup_engine_market_restore", { p_installation_id: m.installationId, p_sections: sections, p_trial: false }), r = await go(); assert.deepEqual(r.rows.filter((x) => x.result !== "new"), []); assert.equal((await go()).new, 0);
      for (const p of d.sections.pages) { const { page, menu } = (await anon.query("SELECT public.voiceup_engine_market_site($1, $2) r", [m.installationId, p.slug])).rows[0].r; assert.equal(page.title.en, p.content.title.en); assert.equal(menu.length, d.sections.pages.filter((x) => x.menuPlace !== null).length); for (const x of allParts(page.parts)) if (x.type === "image") assert.ok((await anon.query("SELECT public.voiceup_engine_market_image($1) r", [x.image])).rows[0].r.content.length > 1000); }
    });
  } finally { await db.stop(); }
});
