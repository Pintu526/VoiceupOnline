// The parts of the SaaS console and the Engine home page that need no database: money and rights arithmetic, blueprints,
// wording in three languages, and what the home page may claim and load.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import vm from "node:vm";
import { blankPlan, combineRights, countries, countryName, formatMoney, moneyInput, parseMoney, planInput, planKey, splitRights, territoryName, toSlug } from "../src/engine/saas/model.ts";
import { blueprintConfiguration, industryBlueprints } from "../src/engine/saas/blueprints.ts";
import { explain, saasCopyKeys, translateSaas } from "../src/engine/saas/copy.ts";
import { engineRoute } from "../src/engine/owner/routes.ts";
import { compileBlueprint } from "../src/engine/blueprint.ts";
import { createEngineRegistry } from "../src/engine/registry.ts";
import { installedContracts } from "../src/engine/businessRegistry.ts";
import { INDIA_STATE_AND_UNION_TERRITORY_NAMES, createIndiaAdministrativeDataset } from "../src/businessOs/geography/IndiaAdministrativeHierarchy.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("money is exact in the smallest unit and refuses what it cannot represent", () => {
  assert.equal(parseMoney("4,999.50", "INR"), 499950);
  assert.equal(parseMoney("1 200", "INR"), 120000);
  assert.equal(parseMoney("0.1", "INR"), 10);
  assert.equal(parseMoney("500", "JPY"), 500);
  for (const bad of ["", "-1", "1.234", "abc", "1e3", "₹5"]) assert.equal(parseMoney(bad, "INR"), undefined, bad);
  assert.equal(parseMoney("5.5", "JPY"), undefined);
  assert.equal(moneyInput(499950, "INR"), "4999.5");
  assert.equal(formatMoney(12345600, "INR", "en"), "₹1,23,456");
});

test("rights combine places with categories and come apart again", () => {
  const rights = combineRights([["in", "in-state-odisha"], ["in", "in-state-bihar"], ["in", "in-state-bihar"]], [["furniture"], ["lighting"]], true);
  assert.equal(rights.length, 4);
  assert.deepEqual(splitRights(rights), { territories: [["in", "in-state-odisha"], ["in", "in-state-bihar"]], categories: [["furniture"], ["lighting"]], exclusive: true });
  assert.equal(splitRights(rights.slice(1)), undefined, "a set that is not a full combination is not misread as one");
  assert.deepEqual(combineRights([[]], [[]], false), [{ territory: [], category: [] }]);
  assert.equal(territoryName([], new Map(), "en", "Worldwide"), "Worldwide");
  assert.equal(territoryName(["in", "in-state-odisha"], new Map([["in-state-odisha", "Odisha"]]), "en", ""), "Odisha, India");
  assert.equal(new Set(countries).size, countries.length);
  assert.equal(countryName("in", "hi"), "भारत");
});

test("plans: blank is unlimited, wrong fields are named, and names in any script keep separate keys", () => {
  // Free without an end is a choice of its own; a price of 0 alone stays a monthly plan.
  const made = (form) => { const p = planInput({ ...blankPlan, name: "A plan", price: "0", ...form }); return p.ok ? [p.input.interval, p.input.permanent, p.input.validDays, p.input.trialDays, p.input.priceMinor] : p.field; };
  assert.deepEqual([made({}), made({ interval: "forever", price: "", trialDays: "14" }), made({ interval: "days", days: "45" }), made({ interval: "days", days: "0" }), made({ interval: "days", days: "1096" })], [["month", undefined, undefined, 0, 0], ["once", true, undefined, 0, 0], ["once", undefined, 45, 0, 0], "days", "days"]);
  const good = planInput({ ...blankPlan, name: "Regional", price: "4,999", sellers: "", commission: "2.5" });
  assert.equal(good.ok, true);
  assert.deepEqual([good.input.key, good.input.priceMinor, good.input.limits.sellers, good.input.limits.listings, good.input.commissionBps], ["regional", 499900, null, 500, 250]);
  for (const [field, value] of [["name", " "], ["price", "x"], ["trialDays", "999"], ["graceDays", "-1"], ["commission", "101"], ["listings", "1.5"]]) {
    assert.deepEqual(planInput({ ...blankPlan, name: "A plan", price: "1", [field]: value }), { ok: false, field });
  }
  assert.notEqual(planKey("प्रीमियम"), planKey("स्थानीय"), "one plan must not silently replace another");
  assert.match(planKey("ପ୍ଲାନ୍"), /^[a-z][a-z0-9-]{0,47}$/);
  assert.equal(toSlug("  Décor & More! ", "x"), "decor-more");
  assert.equal(toSlug("ଘର", "fallback"), "fallback");
});

test("every industry blueprint is configuration the shared kernel accepts, in three languages", () => {
  const registry = createEngineRegistry(installedContracts);
  assert.deepEqual(industryBlueprints.map((b) => b.key), ["home-decor", "natural-products", "teachtoday", "panditonline", "nursing-hub", "catering-hub", "any-goods", "any-services", "any-business"]);
  for (const b of industryBlueprints) {
    const dna = blueprintConfiguration(b);
    const compiled = compileBlueprint(dna, registry);
    assert.equal(compiled.ok, true, `${b.key} ${JSON.stringify(compiled.issues)}`);
    assert.deepEqual(Object.keys(dna.locales).sort(), ["en", "hi", "or"]);
    const paths = new Set(b.categories.map((c) => c.path.join("/")));
    assert.equal(paths.size, b.categories.length);
    for (const c of b.categories) {
      assert.ok(c.path.every((p) => /^[a-z0-9][a-z0-9-]{0,47}$/.test(p)));
      if (c.path.length > 1) assert.ok(paths.has(c.path.slice(0, -1).join("/")), `${b.key} ${c.path} has its parent`);
      for (const l of ["en", "hi", "or"]) assert.ok(c.labels[l]?.trim());
    }
  }
});

test("wording is complete in English, Hindi and Odia, and refusals become sentences", () => {
  for (const key of saasCopyKeys) {
    const texts = ["en", "hi", "or"].map((l) => translateSaas(l)(key));
    assert.ok(texts.every((x) => x.trim()), key);
    assert.equal(new Set(texts.map((x) => (x.match(/\{\w+\}/g) ?? []).sort().join())).size, 1, `${key} keeps its placeholders`);
  }
  const t = translateSaas("en");
  assert.match(explain({ code: "exclusive_rights_conflict", detail: '{"marketplace":"Decor A"}' }, t), /Decor A$/);
  assert.match(explain({ code: "exclusive_rights_conflict", detail: "?" }, t), /\.$/);
  assert.equal(explain({ code: "something_new" }, t), t("eGeneric"));
});

test("console addresses never collide with drafts or marketplaces", () => {
  assert.deepEqual(engineRoute("/engine/apps/saas"), { view: "saas" });
  assert.deepEqual(engineRoute("/engine/apps/saas/11111111-1111-4111-8111-111111111111"), { view: "saas", id: "11111111-1111-4111-8111-111111111111" });
  assert.deepEqual(engineRoute("/engine/apps/saas/x"), { view: "missing" });
});

test("home page: one local source, complete languages, honest claims and the shared state ids", () => {
  const html = read("public/engine-home/index.html");
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(scripts, ["config.js", "ui.js", "data.js", "saas-data.js", "cues.js", "voiceup-audio.js", "app.js"]);
  assert.doesNotMatch(html, /<script(?! src=)/, "no inline script: the site's content security policy forbids it");
  const files = [...scripts, "style.css"].map((f) => read(`public/engine-home/${f}`)).join("\n");
  assert.doesNotMatch(files.replaceAll("http://www.w3.org/2000/svg", ""), /https?:\/\//, "nothing is loaded from elsewhere");
  const window = {};
  const context = vm.createContext({ window });
  for (const f of ["ui.js", "data.js", "saas-data.js", "cues.js"]) vm.runInContext(read(`public/engine-home/${f}`), context);
  const visit = (value, path) => {
    if (Array.isArray(value) && value.length === 3 && value.every((x) => typeof x === "string") && value.some((x) => /[\u0900-\u097f]/.test(x))) {
      assert.ok(value.every((x) => x.trim()) && /[\u0b00-\u0b7f]/.test(value[2]), path);
    } else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) visit(v, `${path}.${k}`);
  };
  visit(window.UI, "UI");
  visit(window.SAAS, "SAAS");
  const ids = createIndiaAdministrativeDataset({ datasetVersion: "t", generatedAt: "2026-12-24" }).nodes.filter((n) => n.level === "state").map((n) => n.id.replace("in-state-", ""));
  assert.deepEqual([...window.SAAS.map].map((m) => m[0]).sort(), ids.sort());
  assert.equal(window.SAAS.map.length, INDIA_STATE_AND_UNION_TERRITORY_NAMES.length);
  // Three editions and a SaaS headline for each of the five industries.
  assert.deepEqual([...window.DEMO.apps].map((a) => a.id), Object.keys(window.SAAS.apps));
  for (const app of Object.values(window.SAAS.apps)) assert.equal(app.ed.length, 3);
  // What is not built is never shown as built.
  const claims = window.UI.caps.flatMap(([, rows]) => rows).map(([text, status]) => [text[0], status]);
  for (const [pattern, status] of [[/AI assistant/, 2], [/payments online/, 1], [/payouts/, 2], [/Courier/, 1], [/web domain/, 2], [/WhatsApp/, 1], [/District and village/, 2]]) {
    assert.equal(claims.find(([text]) => pattern.test(text))?.[1], status, String(pattern));
  }
  // What is shown as built and was once shown as planned: each has a database test that uses it.
  for (const [pattern, file, proof] of [[/Numbered invoices/, "AfterSalesFinance", "invoices are numbered without gaps"], [/Returns, refunds/, "AfterSalesFinance", "a return within its period"], [/booking calendars/, "CheckoutBookings", "one place is booked once"], [/reviews/, "AfterSalesFinance", "reviews: only after completion"],
    [/coupons/, "CheckoutBookings", "coupons: scope, minimum"], [/Referrals/, "Growth", "an invitation rewards both once"], [/rewards/, "Growth", "points become a coupon"], [/business reports/, "InsightLook", "any figure by any choice"], [/District rights in Odisha/, "CommercialHierarchy", "in-state-odisha-district-362"]]) {
    assert.equal(claims.find(([text]) => pattern.test(text))?.[1], 0, String(pattern)); assert.ok(read(`tests/engine${file}.test.mjs`).includes(proof), `${pattern} needs its proof in ${file}`);
  }
  assert.doesNotMatch(files, /guaranteed (income|revenue)|Cedar|#1 in|world's (first|best)/i);
  for (const app of window.DEMO.apps) for (const e of [1, 2, 3]) {
    assert.ok(existsSync(new URL(`../public/engine-home/assets/photos/${app.id}${e}.webp`, import.meta.url)));
    assert.ok(existsSync(new URL(`../public/engine-home/assets/audio/music/${app.id}-${e}.mp3`, import.meta.url)));
  }
  assert.equal(readdirSync(new URL("../public/engine-home/assets/audio/narration", import.meta.url)).length, 18);
});
