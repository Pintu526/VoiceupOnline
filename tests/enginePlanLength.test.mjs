// Free plans without an end, and plans for a fixed number of days (20261228143500). Nothing that was agreed before changes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { nativeSkip } from "./support/nativePg.mjs";
import { rejects } from "./support/engineSaas.mjs";
import { answerOffer } from "./support/engineOffers.mjs";
import { OD, rollbackSql, startCommerce } from "./support/engineCommerce.mjs";

const FORWARD = "20261228143500_engine_plan_length", DAY = 86400000;
test("How long a plan runs", { skip: nativeSkip, timeout: 300_000 }, async (t) => {
  const c = await startCommerce(), { a, asha, bina, nurse, decor, buyer } = c, one = async (sql, args = []) => (await c.admin.query(sql, args)).rows;
  const service = await c.as("service_role"), tick = () => service.query("SELECT public.voiceup_engine_billing_tick(200) r").then((r) => r.rows[0].r);
  const plan = (key, over = {}, who = a.owner, type = "marketplace", id = a.installationId) => who.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: type, p_issuer_id: id, p_input: { key, name: key, priceMinor: 0, currency: "INR", interval: "once", limits: { listings: 50 }, ...over } });
  const licence = async (name) => (await a.owner.rpc("voiceup_engine_market_participants", a.inst)).find((p) => p.name === name).licence, give = async (member, seller, planId, over = {}) => { await a.owner.rpc("voiceup_engine_seller_offer", { ...a.inst, p_membership_id: member, p_input: { planId, rights: [{ territory: OD, category: [] }], ...over } }); return (await answerOffer(seller, a.installationId)).licence; };
  const change = async (l, action, input = {}, who = a.owner) => who.rpc("voiceup_engine_commercial_change", { p_subscription_id: l.subscriptionId, p_action: action, p_input: input, p_expected_version: l.version }), days = (x) => Math.round((new Date(x) - Date.now()) / DAY);
  const later = async (l, n) => one("UPDATE engine.commercial_subscription SET period_start = period_start - make_interval(days => $2), period_end = period_end - make_interval(days => $2) WHERE subscription_id = $1", [l.subscriptionId, n]);
  const shown = async () => (await buyer.rpc("voiceup_engine_market_browse", { p_slug: "decor-a", p_filter: {} })).listings.map((l) => l.title).sort();
  try {
    await c.offer(asha, { title: "Teak chair" }); await c.offer(bina, { title: "Bamboo lamp", category: ["lighting"] }); await a.owner.rpc("voiceup_engine_billing_issuer", { p_issuer_type: "marketplace", p_issuer_id: a.installationId, p_input: { name: "A" } });
    const monthly = await plan("free-month", { interval: "month", graceDays: 0 }), oldOnce = await plan("once-old", { priceMinor: 5000 }); let forever, promo;

    await t.test("a permanent plan has to be chosen, is free and has no trial; a fixed length is 1 to 1095 days", async () => {
      forever = await plan("forever", { permanent: true, commissionBps: 300 }); assert.deepEqual([forever.permanent, forever.validDays, forever.interval], [true, null, "once"]); promo = await plan("diwali", { validDays: 45, graceDays: 0 }); assert.deepEqual([promo.permanent, promo.validDays], [false, 45]);
      for (const p of [monthly, oldOnce]) assert.deepEqual([p.permanent, p.validDays], [false, null], "a price of zero alone does not make a plan permanent");
      for (const bad of [{ permanent: true, priceMinor: 100 }, { permanent: true, interval: "month" }, { permanent: true, trialDays: 5 }, { permanent: true, validDays: 5 }, { validDays: 0 }, { validDays: 1096 }, { validDays: 30, interval: "month" }, { validDays: "x" }]) await rejects(plan("bad", bad), 400, "invalid_plan");
    });
    await t.test("a seller on the permanent plan sells after years, without a renewal and without a bill", async () => {
      const l = await give(c.members.asha, asha, forever.planId); assert.deepEqual([l.state, l.periodEnd, l.plan.permanent], ["active", null, true]); await one("UPDATE engine.commercial_subscription SET period_start = now() - interval '5 years', created_at = now() - interval '5 years' WHERE subscription_id = $1", [l.subscriptionId]);
      await tick(); assert.equal((await licence("Asha Crafts")).state, "active"); assert.ok((await shown()).includes("Teak chair")); assert.equal((await one("SELECT 1 FROM engine.bill WHERE subscription_id = $1", [l.subscriptionId])).length, 0); await rejects(change(await licence("Asha Crafts"), "renew"), 422, "licence_not_renewable");
      await rejects(a.owner.rpc("voiceup_engine_seller_offer", { ...a.inst, p_membership_id: c.members.asha, p_input: { planId: forever.planId, priceMinor: 100 } }), 400, "invalid_price");
    });
    await t.test("a promotion runs its days and then ends; more time is a new offer", async () => {
      const l = await give(c.members.bina, bina, promo.planId); assert.equal(days(l.periodEnd), 45); await later(l, 44); await tick(); assert.equal((await licence("Bina Lights")).state, "active"); assert.ok((await shown()).includes("Bamboo lamp"));
      await later(l, 2); await tick(); assert.equal((await licence("Bina Lights")).state, "expired"); assert.equal((await shown()).includes("Bamboo lamp"), false); assert.equal((await one("SELECT 1 FROM engine.bill WHERE subscription_id = $1", [l.subscriptionId])).length, 0);
      assert.equal((await change(await licence("Bina Lights"), "renew")).offer.kind, "renew"); const again = (await answerOffer(bina, a.installationId)).licence; assert.equal(days(again.periodEnd), 45); assert.equal((await change(again, "renew")).offer.state, "open", "also before the end: it is another promotion"); assert.equal(days((await answerOffer(bina, a.installationId)).licence.periodEnd), 90);
    });
    await t.test("changing between lengths: to permanent removes the end, to a promotion starts its days, from permanent to paid starts a period", async () => {
      const free = await give(c.members.nurse, nurse, monthly.planId); assert.ok(days(free.periodEnd) >= 28); let l = await give(c.members.nurse, nurse, forever.planId); assert.equal(l.periodEnd, null); l = await give(c.members.nurse, nurse, promo.planId); assert.equal(days(l.periodEnd), 45);
      l = await give(c.members.nurse, nurse, forever.planId); const paid = await plan("paid", { priceMinor: 9900, interval: "month" }); l = await give(c.members.nurse, nurse, paid.planId); assert.ok(days(l.periodEnd) >= 28 && days(l.periodEnd) <= 31); assert.equal(l.agreedPriceMinor, 9900);
      l = await give(c.members.nurse, nurse, forever.planId); await a.owner.rpc("voiceup_engine_billing_open_plan", { p_plan_id: paid.planId, p_open: true });
      const args = { p_subscription_id: l.subscriptionId, p_plan_id: paid.planId, p_add_ons: {} }, q = await nurse.rpc("voiceup_engine_billing_quote", args); assert.deepEqual([q.nowMinor, q.sameInterval], [9900, true]); await rejects(nurse.rpc("voiceup_engine_billing_change", { ...args, p_when: "end", p_seen_minor: 9900, p_expected_version: l.version }), 422, "agreement_has_no_end");
      const r = await nurse.rpc("voiceup_engine_billing_change", { ...args, p_when: "now", p_seen_minor: 9900, p_expected_version: l.version }); assert.equal(r.when, "paid"); assert.equal((await licence("Nila Fitting")).periodEnd, null, "the free plan goes on until it is paid"); await a.owner.rpc("voiceup_engine_billing_settle", { p_bill_id: r.bill.billId, p_paid: true, p_note: "" }); l = await licence("Nila Fitting"); assert.equal(l.plan.name, "paid"); assert.ok(days(l.periodEnd) >= 28);
      // Back to free, planned by the seller for the end of the paid month.
      await a.owner.rpc("voiceup_engine_billing_open_plan", { p_plan_id: forever.planId, p_open: true }); await nurse.rpc("voiceup_engine_billing_change", { ...args, p_plan_id: forever.planId, p_when: "end", p_seen_minor: 0, p_expected_version: l.version }); await later(l, 27); await tick(); l = await licence("Nila Fitting"); assert.deepEqual([l.plan.name, l.periodEnd, l.state], ["forever", null, "active"]);
    });
    await t.test("licences of marketplaces: permanent, a promotion that can be extended, and back to monthly", async () => {
      const mine = async () => (await a.owner.rpc("voiceup_engine_marketplace_licence", a.inst)).licence, own = (key, over) => plan(key, { limits: { admins: null, sellers: null, providers: null, listings: null }, features: ["listings", "participant-plans", "reverse-marketplace"], ...over }, decor, "saas_business", c.businessId);
      let l = await mine(); const first = l.plan; const free = await own("market-free", { permanent: true }), promotion = await own("market-promo", { validDays: 100 });
      l = await change(l, "change_plan", { planId: free.planId }, decor); assert.deepEqual([l.periodEnd, l.state], [null, "active"]); l = await change(l, "change_plan", { planId: promotion.planId }, decor); assert.equal(days(l.periodEnd), 100); l = await change(l, "renew", { periods: 2 }, decor); assert.equal(days(l.periodEnd), 300);
      await rejects(change(l, "change_plan", { planId: free.planId, agreedPriceMinor: 5 }, decor), 400, "invalid_price"); l = await change(l, "change_plan", { planId: free.planId }, decor); const back = await own("market-month", { interval: "month", priceMinor: 100 }); l = await change(l, "change_plan", { planId: back.planId }, decor); assert.ok(days(l.periodEnd) >= 28 && days(l.periodEnd) <= 31); assert.ok(first);
    });
    await t.test("monthly free plans and one-time plans work as they always did", async () => {
      for (const x of [asha, bina]) void x; const l = await licence("Bina Lights"); await change(l, "cancel", { reason: "x" }); let m = await give(c.members.bina, bina, monthly.planId); assert.ok(days(m.periodEnd) >= 28 && days(m.periodEnd) <= 31); await later(m, 40); assert.equal((await licence("Bina Lights")).state, "expired", "a monthly free plan ends unless it is renewed");
      await change(await licence("Bina Lights"), "cancel", { reason: "x" }); m = await give(c.members.bina, bina, oldOnce.planId); assert.deepEqual([m.periodEnd, m.agreedPriceMinor], [null, 5000]);
    });
    await t.test("installing and taking back changes no agreement; the way back refuses while a promotion is on sale", async () => {
      const all = () => one("SELECT * FROM engine.commercial_subscription ORDER BY subscription_id"), kept = await all(), fn = () => one("SELECT p.oid::regprocedure::text n, md5(pg_get_functiondef(p.oid)) h FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname IN ('public', 'engine') AND p.prokind = 'f' ORDER BY 1"), full = await fn(), plans = () => one("SELECT to_jsonb(p) - 'permanent' - 'valid_days' p FROM engine.commercial_plan p ORDER BY plan_id");
      await assert.rejects(c.admin.query(rollbackSql(FORWARD)), /fixed number of days are still on sale/); await c.admin.query("ROLLBACK"); assert.deepEqual(await fn(), full); await one("UPDATE engine.commercial_plan SET status = 'retired' WHERE valid_days IS NOT NULL"); const before = await plans();
      await c.admin.query(rollbackSql(FORWARD)); assert.deepEqual(await all(), kept); assert.deepEqual(await plans(), before); assert.equal((await licence("Asha Crafts")).state, "active", "a permanent agreement stays without an end"); assert.equal((await licence("Asha Crafts")).periodEnd, null);
      await c.admin.query(readFileSync(new URL(`../supabase/migrations/${FORWARD}.sql`, import.meta.url), "utf8")); assert.deepEqual(await fn(), full); assert.deepEqual(await all(), kept); assert.equal((await one("SELECT 1 FROM engine.commercial_plan WHERE permanent OR valid_days IS NOT NULL")).length, 0, "nothing becomes permanent by itself");
    });
  } finally { await c.stop(); }
});
