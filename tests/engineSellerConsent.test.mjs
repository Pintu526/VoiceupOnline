// New commercial terms of a seller count only after the seller has accepted them (20261228142500).
import assert from "node:assert/strict";
import test from "node:test";
import { nativeSkip } from "./support/nativePg.mjs";
import { rejects } from "./support/engineSaas.mjs";
import { KH, OD, rollbackSql, startCommerce } from "./support/engineCommerce.mjs";
import { readFileSync } from "node:fs";

test("A plan for a seller is an offer until the seller accepts it", { skip: nativeSkip, timeout: 300_000 }, async (t) => {
  const c = await startCommerce(), { a, b, asha, bina, nurse, buyer, decor } = c, one = async (sql, args = []) => (await c.admin.query(sql, args)).rows;
  const publish = (over = {}, m = a) => m.owner.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "marketplace", p_issuer_id: m.installationId, p_input: { key: "six", name: "Six", priceMinor: 20000, currency: "INR", interval: "month", graceDays: 0, trialDays: 30, commissionBps: 600, limits: { listings: 50 }, ...over } });
  const offer = (who, member, input) => who.rpc("voiceup_engine_seller_offer", { ...a.inst, p_membership_id: member, p_input: input }), answer = (who, id, accept, reason = null) => who.rpc("voiceup_engine_seller_answer", { p_offer_id: id, p_accept: accept, p_reason: reason });
  const offers = (who, m = a) => who.rpc("voiceup_engine_seller_offers", m.inst), person = async (name, who = a.owner) => (await who.rpc("voiceup_engine_market_participants", a.inst)).find((p) => p.name === name);
  const change = async (name, action, input = {}) => { const { licence: l } = await person(name); return a.owner.rpc("voiceup_engine_commercial_change", { p_subscription_id: l.subscriptionId, p_action: action, p_input: input, p_expected_version: l.version }); };
  const goods = async () => Object.fromEntries((await buyer.rpc("voiceup_engine_market_browse", { p_slug: "decor-a", p_filter: {} })).listings.map((l) => [l.title, l]));
  const service = await c.as("service_role"), tick = () => service.query("SELECT public.voiceup_engine_billing_tick(200)");
  let n = 0; const buy = async (title) => { const l = (await goods())[title]; return (await buyer.rpc("voiceup_engine_market_place_order", { p_listing_id: l.listingId, p_quantity: 1, p_seen_price_minor: l.priceMinor, p_territory: JSON.stringify(OD), p_scheduled_for: null, p_idempotency_key: `consent-order-${n += 1}` })).orderId; };
  const part = async (id) => (await one("SELECT marketplace_commission_minor::int p FROM engine.trade_order WHERE order_id = $1", [id]))[0].p;
  const agreements = () => one("SELECT * FROM engine.commercial_subscription WHERE subject_type = 'participant' ORDER BY subscription_id"), grants = () => one("SELECT * FROM engine.licence_grant WHERE membership_id IS NOT NULL ORDER BY grant_id"), notices = async (who, kind) => (await who.rpc("voiceup_engine_market_notices", { ...a.inst, p_read_up_to: null })).notices.filter((x) => x.kind === kind).length;
  const FURNITURE = [{ territory: OD, category: ["furniture"] }], ids = c.members;
  try {
    await c.offer(asha, { title: "Teak chair" }); await c.offer(bina, { title: "Bamboo lamp", category: ["lighting"] }); const plan = await publish(), before = await buy("Teak chair"); let made;

    await t.test("offering changes nothing: no agreement, no rights, no percentage, and the goods stay on sale", async () => {
      made = await offer(a.owner, ids.asha, { planId: plan.planId, rights: FURNITURE, note: "Deliver within seven days.", days: 10 });
      assert.deepEqual([made.state, made.kind, made.revision, made.terms.priceMinor, made.terms.commissionBps, made.terms.interval, made.terms.limits.listings, made.note], ["open", "start", 1, 20000, 600, "month", 50, "Deliver within seven days."]);
      assert.equal(Math.round((new Date(made.expiresAt) - new Date(made.offeredAt)) / 86400000), 10); assert.deepEqual(await agreements(), []); assert.deepEqual(await grants(), []);
      const p = await person("Asha Crafts"); assert.deepEqual([p.licence, p.earlier, p.offer.offerId], [null, true, made.offerId]); assert.equal(await part(await buy("Teak chair")), 0); assert.equal(await notices(asha, "offer_new"), 1);
    });
    await t.test("the seller sees the offer with what applies now; others see nothing of it", async () => {
      const [mine] = await offers(asha); assert.deepEqual([mine.mine, mine.now.withoutPlan, mine.now.licence, mine.terms.name, mine.rights], [true, true, null, "Six", FURNITURE]); assert.equal((await offers(a.owner))[0].mine, false);
      for (const who of [bina, buyer, b.owner, decor]) assert.deepEqual(await offers(who), []);
    });
    await t.test("only the seller answers: not the owner, not another seller, not another marketplace, not the platform", async () => {
      for (const who of [a.owner, bina, buyer, b.owner, decor, c.voiceup]) { await rejects(answer(who, made.offerId, true), 404, "offer_not_found"); await rejects(answer(who, made.offerId, false), 404, "offer_not_found"); }
      await assert.rejects((await c.as("anon")).query("SELECT public.voiceup_engine_seller_answer($1, true)", [made.offerId]), /permission denied/); await rejects(answer(asha, made.offerId, null), 400, "answer_required");
      for (const who of [bina, b.owner, decor]) await rejects(offer(who, ids.asha, { planId: plan.planId, rights: FURNITURE }), 404, "marketplace_not_found"); assert.deepEqual(await agreements(), []);
    });
    await t.test("declining keeps everything and tells the owner why", async () => {
      const r = await answer(asha, made.offerId, false, "Too high for me"); assert.equal(r.state, "declined"); assert.deepEqual(await agreements(), []); assert.ok((await goods())["Teak chair"]);
      const p = await person("Asha Crafts"); assert.deepEqual([p.earlier, p.offer.state, p.offer.reason], [true, "declined", "Too high for me"]); assert.equal(await notices(a.owner, "offer_declined"), 1);
      await rejects(answer(asha, made.offerId, true), 409, "offer_closed"); assert.equal((await answer(asha, made.offerId, false)).replayed, true);
    });
    await t.test("a new offer replaces the open one; a withdrawn, a late and an outdated offer cannot be accepted", async () => {
      const first = await offer(a.owner, ids.asha, { planId: plan.planId, rights: FURNITURE }), second = await offer(a.owner, ids.asha, { planId: plan.planId, rights: FURNITURE, priceMinor: 15000 }); assert.equal(second.terms.priceMinor, 15000); assert.equal(second.terms.planPriceMinor, 20000);
      await rejects(answer(asha, first.offerId, true), 409, "offer_closed"); await rejects(asha.rpc("voiceup_engine_seller_withdraw_offer", { p_offer_id: second.offerId }), 404, "offer_not_found"); await a.owner.rpc("voiceup_engine_seller_withdraw_offer", { p_offer_id: second.offerId }); await rejects(answer(asha, second.offerId, true), 409, "offer_closed");
      const late = await offer(a.owner, ids.asha, { planId: plan.planId, rights: FURNITURE }); await one("ALTER TABLE engine.seller_offer DISABLE TRIGGER seller_offer_guard"); await one("UPDATE engine.seller_offer SET offered_at = now() - interval '20 days', expires_at = now() - interval '6 days' WHERE offer_id = $1", [late.offerId]); await one("ALTER TABLE engine.seller_offer ENABLE TRIGGER seller_offer_guard");
      assert.equal((await offers(asha)).find((o) => o.offerId === late.offerId).state, "expired"); await rejects(answer(asha, late.offerId, true), 409, "offer_closed");
      const old = await offer(a.owner, ids.asha, { planId: plan.planId, rights: FURNITURE }); const newer = await publish({ commissionBps: 700 }); assert.equal(newer.revision, 2); assert.equal((await person("Asha Crafts")).offer.state, "outdated"); await rejects(answer(asha, old.offerId, true), 409, "offer_closed"); assert.deepEqual(await agreements(), []);
      Object.assign(plan, newer);
    });
    await t.test("wrong offers are refused before the seller sees them", async () => {
      await rejects(offer(a.owner, ids.asha, { planId: plan.planId, rights: [{ territory: ["in", "in-state-maharashtra"], category: [] }] }), 403, "outside_marketplace_rights"); await rejects(offer(a.owner, ids.asha, { planId: plan.planId }), 400, "rights_required"); await rejects(offer(a.owner, ids.asha, { planId: plan.planId, rights: FURNITURE, days: 0 }), 400, "invalid_offer_days");
      await rejects(offer(a.owner, ids.asha, { planId: plan.planId, rights: FURNITURE, priceMinor: -1 }), 400, "invalid_price"); await rejects(offer(a.owner, ids.asha, { planId: plan.planId, rights: FURNITURE, status: "accepted" }), 400, "invalid_input"); await rejects(offer(a.owner, "00000000-0000-4000-8000-000000000999", { planId: plan.planId, rights: FURNITURE }), 404, "membership_not_found");
      await rejects(offer(a.owner, ids.asha, { planId: (await publish({ key: "other" }, b)).planId, rights: FURNITURE }), 404, "plan_not_found");
    });
    await t.test("accepting makes exactly the offered terms count from now on, with person, time and version of the plan", async () => {
      const waiting = await buy("Teak chair"); made = await offer(a.owner, ids.asha, { planId: plan.planId, rights: FURNITURE, priceMinor: 18000, note: "As agreed on the phone" }); const r = await answer(asha, made.offerId, true);
      assert.deepEqual([r.state, r.licence.state, r.licence.agreedPriceMinor, r.licence.plan.revision, r.licence.plan.commissionBps], ["accepted", "active", 18000, 2, 700]); assert.ok(r.licence.periodEnd);
      const [row] = await one("SELECT o.*, now() - o.answered_at < interval '1 minute' recent, s.created_by FROM engine.seller_offer o JOIN engine.commercial_subscription s USING (subscription_id) WHERE offer_id = $1", [made.offerId]);
      assert.deepEqual([row.status, row.plan_id, row.plan_revision, row.answered_by, row.answered_account, row.offered_by, row.created_by, row.recent, row.before.withoutPlan], ["accepted", plan.planId, 2, asha.id, asha.accountId, a.owner.id, a.owner.id, true, true]);
      assert.equal(await part(await buy("Teak chair")), 7000); for (const id of [before, waiting]) assert.equal(await part(id), 0, "orders from before keep their percentage"); assert.equal(await notices(a.owner, "offer_accepted"), 1);
      assert.equal((await answer(asha, made.offerId, true)).replayed, true); assert.equal((await agreements()).length, 1);
    });
    await t.test("two answers at the same moment: one counts", async () => {
      const o = await offer(a.owner, ids.bina, { planId: plan.planId, rights: [{ territory: OD, category: ["lighting"] }] }), second = await c.as("authenticated", bina.id);
      const r = await Promise.allSettled([answer(bina, o.offerId, true), second.query("SELECT public.voiceup_engine_seller_answer($1, false)", [o.offerId])]); assert.deepEqual(r.map((x) => x.status).sort(), ["fulfilled", "rejected"]); assert.ok((await agreements()).length <= 2);
      if ((await offers(bina))[0].state === "declined") await answer(bina, (await offer(a.owner, ids.bina, { planId: plan.planId, rights: [{ territory: OD, category: ["lighting"] }] })).offerId, true);
    });
    await t.test("another plan, more goods or another price for an agreement is an offer too; the old terms count until the answer", async () => {
      const now = await agreements(), rights = await grants(), ten = await publish({ key: "ten", name: "Ten", commissionBps: 1000, priceMinor: 30000 }); let r = await change("Asha Crafts", "change_plan", { planId: ten.planId });
      assert.equal(r.offer.state, "open"); assert.equal(r.offer.kind, "change"); assert.equal(r.offer.before.licence.plan.commissionBps, 700); assert.deepEqual(await agreements(), now); assert.equal(await part(await buy("Teak chair")), 7000);
      await answer(asha, r.offer.offerId, false); assert.deepEqual(await agreements(), now); assert.equal((await person("Asha Crafts")).licence.plan.name, "Six");
      const end = (await person("Asha Crafts")).licence.periodEnd; r = await change("Asha Crafts", "change_plan", { planId: ten.planId }); await answer(asha, r.offer.offerId, true); const p = await person("Asha Crafts"); assert.deepEqual([p.licence.plan.name, p.licence.agreedPriceMinor, p.licence.periodEnd], ["Ten", 30000, end]); assert.deepEqual(await grants(), rights); assert.equal(await part(await buy("Teak chair")), 10000);
      r = await change("Asha Crafts", "add_ons", { addOns: { listings: 10 } }); assert.deepEqual((await person("Asha Crafts")).licence.addOns, {}); await answer(asha, r.offer.offerId, true); assert.deepEqual((await person("Asha Crafts")).licence.addOns, { listings: 10 });
      r = await offer(a.owner, ids.asha, { planId: ten.planId, rights: [{ territory: KH, category: ["furniture"] }] }); assert.equal(r.kind, "change"); assert.deepEqual(await grants(), rights); await answer(asha, r.offerId, true); assert.deepEqual((await person("Asha Crafts")).rights.map((x) => x.territory), [KH]);
    });
    await t.test("a renewal in time goes on with the accepted terms; after the end the seller agrees again", async () => {
      const l = (await person("Asha Crafts")).licence, r = await change("Asha Crafts", "renew"); assert.equal(r.offer, undefined); assert.ok(r.periodEnd > l.periodEnd); assert.equal(r.plan.planId, l.plan.planId);
      await one("UPDATE engine.commercial_subscription SET period_start = now() - interval '3 months', period_end = now() - interval '1 day' WHERE membership_id = $1", [ids.asha]); const again = await change("Asha Crafts", "renew", { periods: 2 }); assert.equal(again.state, "expired"); assert.equal(again.offer.kind, "renew"); assert.equal((await person("Asha Crafts")).licence.state, "expired");
      await answer(asha, again.offer.offerId, true); const p = await person("Asha Crafts"); assert.equal(p.licence.state, "active"); assert.ok(new Date(p.licence.periodEnd) - Date.now() > 55 * 86400000);
    });
    await t.test("agreed free days are not cut short when the owner confirms the paid time early", async () => {
      const o = await offer(a.owner, ids.nurse, { planId: plan.planId, rights: [{ territory: OD, category: [] }], start: "trial" }); await answer(nurse, o.offerId, true); const trial = (await person("Nila Fitting")).licence; assert.equal(trial.state, "trial");
      const r = await change("Nila Fitting", "activate"); assert.equal(r.state, "active"); assert.ok(new Date(r.periodEnd) - new Date(trial.periodEnd) > 27 * 86400000);
    });
    await t.test("what the seller chooses alone is written down; the owner cannot choose for the seller", async () => {
      const five = await publish({ key: "five", name: "Five", commissionBps: 500, priceMinor: 10000 }), { licence: l } = await person("Asha Crafts"); await a.owner.rpc("voiceup_engine_billing_issuer", { p_issuer_type: "marketplace", p_issuer_id: a.installationId, p_input: { name: "A", addOns: { listings: 100 } } }); await a.owner.rpc("voiceup_engine_billing_open_plan", { p_plan_id: five.planId, p_open: true });
      const args = { p_subscription_id: l.subscriptionId, p_plan_id: five.planId, p_add_ons: {}, p_when: "end", p_seen_minor: null, p_expected_version: l.version }; await rejects(a.owner.rpc("voiceup_engine_billing_change", args), 403, "seller_acceptance_required");
      await asha.rpc("voiceup_engine_billing_change", args); const [o] = await offers(asha); assert.deepEqual([o.bySeller, o.state, o.revision, o.terms.name], [true, "accepted", 1, "Five"]);
      await one("UPDATE engine.commercial_subscription SET period_start = now() - interval '28 days', period_end = now() + interval '1 day' WHERE subscription_id = $1", [l.subscriptionId]); await tick();
      const [bill] = (await asha.rpc("voiceup_engine_billing_mine", { p_business_id: null, p_installation_id: a.installationId }))[0].bills; await a.owner.rpc("voiceup_engine_billing_settle", { p_bill_id: bill.billId, p_paid: true, p_note: "" }); assert.equal((await person("Asha Crafts")).licence.plan.name, "Five");
    });
    await t.test("a change that the owner alone had planned before the correction becomes an offer instead of a bill with other terms", async () => {
      const { licence: l } = await person("Asha Crafts"), ten = (await one("SELECT plan_id id FROM engine.commercial_plan WHERE plan_key = 'six' AND revision = 2 AND issuer_id = $1", [a.installationId]))[0].id; await one("UPDATE engine.billing SET next_plan_id = $2, next_add_ons = '{\"listings\": 3}' WHERE subscription_id = $1", [l.subscriptionId, ten]);
      await one("UPDATE engine.commercial_subscription SET period_start = now() - interval '28 days', period_end = now() + interval '1 day' WHERE subscription_id = $1", [l.subscriptionId]); await tick();
      const [bill] = (await asha.rpc("voiceup_engine_billing_mine", { p_business_id: null, p_installation_id: a.installationId }))[0].bills; assert.equal(bill.lines[0].name, "Five"); assert.deepEqual([(await offers(asha))[0].state, (await offers(asha))[0].terms.name], ["open", "Six"]);
    });
    await t.test("the database refuses new terms without an acceptance whichever way they come, and an answer is final", async () => {
      const [s] = await one("SELECT * FROM engine.commercial_subscription WHERE membership_id = $1", [ids.bina]); for (const sql of ["UPDATE engine.commercial_subscription SET agreed_price_minor = agreed_price_minor + 1", "UPDATE engine.commercial_subscription SET add_ons = '{\"listings\": 99}'"]) await assert.rejects(c.admin.query(`${sql} WHERE subscription_id = $1`, [s.subscription_id]), /seller_acceptance_required/);
      await assert.rejects(c.admin.query("INSERT INTO engine.commercial_subscription (plan_id, subject_type, installation_id, membership_id, status, agreed_price_minor, created_by) SELECT plan_id, 'participant', installation_id, membership_id, 'active', 0, created_by FROM engine.commercial_subscription WHERE subscription_id = $1", [s.subscription_id]), /seller_acceptance_required/);
      for (const sql of ["UPDATE engine.seller_offer SET terms = '{}' WHERE status = 'accepted'", "UPDATE engine.seller_offer SET status = 'open', answered_at = null WHERE status = 'accepted'", "UPDATE engine.seller_offer SET price_minor = 1 WHERE status = 'open'", "DELETE FROM engine.seller_offer"]) await assert.rejects(c.admin.query(sql), /offer_is_final/);
      for (const role of ["anon", "authenticated"]) await assert.rejects((await c.as(role, asha.id)).query("SELECT * FROM engine.seller_offer"), /permission denied/);
    });
    await t.test("the way back withdraws open offers, keeps agreements and acceptances, and a second installation goes on", async () => {
      const kept = await agreements(), done = await one("SELECT * FROM engine.seller_offer WHERE status <> 'open' ORDER BY offer_id"), fn = () => one("SELECT p.oid::regprocedure::text n, md5(pg_get_functiondef(p.oid)) h FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname IN ('public', 'engine') AND p.prokind = 'f' ORDER BY 1"), full = await fn();
      await c.admin.query(rollbackSql("20261228143500_engine_plan_length")); await c.admin.query(rollbackSql("20261228142500_engine_seller_consent")); assert.deepEqual(await agreements(), kept); assert.equal((await one("SELECT * FROM engine.seller_offer WHERE status = 'open'")).length, 0); assert.deepEqual(await one("SELECT * FROM engine.seller_offer WHERE reason <> 'rollback' ORDER BY offer_id"), done); await assert.rejects(c.admin.query("DELETE FROM engine.seller_offer"), /offer_is_final/);
      const cancel = (await person("Bina Lights")).licence; await a.owner.rpc("voiceup_engine_commercial_change", { p_subscription_id: cancel.subscriptionId, p_action: "cancel", p_input: { reason: "x" }, p_expected_version: cancel.version }); assert.ok((await a.owner.rpc("voiceup_engine_commercial_subscribe_participant", { ...a.inst, p_membership_id: ids.bina, p_plan_id: plan.planId, p_rights: [{ territory: OD, category: ["lighting"] }], p_start: "active" })).subscriptionId, "the version before gives a plan at once");
      for (const f of ["20261228142500_engine_seller_consent", "20261228143500_engine_plan_length"]) await c.admin.query(readFileSync(new URL(`../supabase/migrations/${f}.sql`, import.meta.url), "utf8")); assert.deepEqual(await fn(), full); const r = await change("Bina Lights", "change_plan", { planId: plan.planId }); await answer(bina, r.offer.offerId, true);
    });
  } finally { await c.stop(); }
});
