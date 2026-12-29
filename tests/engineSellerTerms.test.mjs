// Publishing a plan for sellers: no goods leave the shop, nobody owes anything, and nothing can be left half done.
import test from "node:test";
import assert from "node:assert/strict";
import { nativeSkip } from "./support/nativePg.mjs";
import { KH, OD, rollbackSql, startCommerce } from "./support/engineCommerce.mjs";
import { rejects } from "./support/engineSaas.mjs";
import { answerOffer } from "./support/engineOffers.mjs";

const COMMISSION = { key: "six", name: "Six percent", priceMinor: 0, currency: "INR", interval: "month", commissionBps: 600, limits: { listings: 50 } };
test("Seller plans and the terms from before", { skip: nativeSkip, timeout: 300_000 }, async (t) => {
  const c = await startCommerce(), { a, b, asha, bina, nurse, buyer } = c;
  const one = async (sql, args = []) => (await c.admin.query(sql, args)).rows;
  const publish = (m, over = {}, who = m.owner) => who.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "marketplace", p_issuer_id: m.installationId, p_input: { ...COMMISSION, ...over } });
  const offered = (membershipId, planId, rights) => a.owner.rpc("voiceup_engine_commercial_subscribe_participant", { ...a.inst, p_membership_id: membershipId, p_plan_id: planId, p_rights: rights, p_start: "active" });
  // The owner offers and the seller accepts.
  const give = async (membershipId, planId, rights, seller = asha) => { await offered(membershipId, planId, rights); return answerOffer(seller, a.installationId); };
  const shown = async (slug = "decor-a") => (await buyer.rpc("voiceup_engine_market_browse", { p_slug: slug, p_filter: {} })).listings.map((l) => l.title).sort();
  const list = async (who = a.owner, m = a) => Object.fromEntries((await who.rpc("voiceup_engine_market_participants", m.inst)).map((p) => [p.name, p]));
  const subscriptions = () => one("SELECT * FROM engine.commercial_subscription WHERE subject_type = 'participant' ORDER BY subscription_id");
  const apply = async (name) => { const p = await c.person(name); const { applicationId } = await p.rpc("voiceup_engine_market_apply", { ...a.inst, p_kind: "product", p_display_name: name }); return { ...p, applicationId }; };
  const approve = async (p) => (await a.owner.rpc("voiceup_engine_market_review_application", { p_application_id: p.applicationId, p_approve: true, p_note: null })).membershipId;
  try {
    // A seller whose own area is one district, inside a marketplace for the whole state.
    const kavi = await c.person("kavi"), kaviId = (await a.owner.client.query("SELECT public.voiceup_engine_grant_membership($1, $2, 'seller', $3) r", [a.installationId, kavi.accountId, KH])).rows[0].r.membershipId;
    await kavi.rpc("voiceup_engine_market_save_profile", { ...a.inst, p_kind: "product", p_display_name: "Kavi Khordha" });
    await c.offer(asha, { title: "Teak chair" }); await c.offer(asha, { title: "Brass lamp", category: ["lighting"] }); await c.offer(bina, { title: "Bamboo lamp", category: ["lighting"] });
    await c.offer(nurse, { title: "Fitting visit", kind: "service" }); await c.offer(kavi, { title: "Khordha stool", territory: KH });
    const before = await shown(), idOf = Object.fromEntries((await one("SELECT f.display_name n, m.membership_id id FROM engine.membership m JOIN engine.participant_profile f USING (membership_id) WHERE m.installation_id = $1", [a.installationId])).map((r) => [r.n, r.id]));
    assert.equal(before.length, 5);
    let plan;

    await t.test("a failure while publishing leaves no plan, no terms and the whole shop", async () => {
      await rejects(publish(a, { priceMinor: -1 }), 400, "invalid_plan");
      await c.admin.query("CREATE FUNCTION public.fail_late() RETURNS trigger LANGUAGE plpgsql AS $$ begin raise exception 'late failure'; end $$; CREATE TRIGGER late BEFORE INSERT ON engine.earlier_terms FOR EACH STATEMENT EXECUTE FUNCTION public.fail_late()");
      await assert.rejects(publish(a), /late failure/); await c.admin.query("DROP TRIGGER late ON engine.earlier_terms; DROP FUNCTION public.fail_late()");
      assert.equal((await one("SELECT 1 FROM engine.commercial_plan WHERE issuer_id = $1", [a.installationId])).length, 0);
      assert.equal((await one("SELECT 1 FROM engine.earlier_terms")).length, 0); assert.deepEqual(await shown(), before);
    });

    await t.test("the first plan: the shop is the same, and nobody has an agreement or a debt", async () => {
      plan = await publish(a); assert.deepEqual(await shown(), before); assert.deepEqual(await subscriptions(), []);
      const people = await list(); assert.equal(Object.keys(people).length, 4);
      for (const p of Object.values(people)) assert.deepEqual([p.licence, p.earlier, p.unseen, p.why], [null, true, 0, null], p.name);
      const l = (await buyer.rpc("voiceup_engine_market_browse", { p_slug: "decor-a", p_filter: {} })).listings.find((x) => x.title === "Teak chair");
      const o = await buyer.rpc("voiceup_engine_market_place_order", { p_listing_id: l.listingId, p_quantity: 1, p_seen_price_minor: 100000, p_territory: JSON.stringify(OD), p_scheduled_for: null, p_idempotency_key: "order-earlier-1" });
      await c.step(asha, o.orderId, "accepted"); await c.step(asha, o.orderId, "fulfilled"); await c.step(buyer, o.orderId, "completed");
      assert.equal((await one("SELECT marketplace_commission_minor::int m FROM engine.trade_order WHERE order_id = $1", [o.orderId]))[0].m, 0);
      assert.equal((await one("SELECT 1 FROM engine.ledger_entry WHERE account = 'seller'")).length, 0);
    });

    await t.test("rights do not grow: the district seller still sells only there, and the owner of another marketplace sees nothing", async () => {
      const outside = { kind: "product", title: "Everywhere stool", description: "", category: ["furniture"], territory: OD, priceMinor: 5, currency: "INR", stock: 1 };
      await rejects(kavi.rpc("voiceup_engine_market_save_listing", { ...a.inst, p_listing_id: null, p_input: outside, p_expected_revision: null }), 403, "outside_participant_rights");
      assert.equal((await one("SELECT 1 FROM engine.licence_grant WHERE membership_id IS NOT NULL")).length, 0);
      assert.deepEqual(Object.keys(await list(kavi)), ["Kavi Khordha"]); assert.deepEqual(await list(b.owner), {});
      await assert.rejects(asha.client.query("SELECT * FROM engine.earlier_terms"), /permission denied/); await assert.rejects(asha.client.query("SELECT engine.keep_earlier_terms($1, $2)", [a.installationId, plan.planId]), /permission denied/);
    });

    await t.test("publishing again, or twice at the same moment, changes nothing for them", async () => {
      const second = await c.as("authenticated", a.owner.id), again = () => second.query("SELECT public.voiceup_engine_commercial_create_plan('marketplace', $1, $2)", [a.installationId, JSON.stringify(COMMISSION)]);
      const terms = await one("SELECT * FROM engine.earlier_terms ORDER BY 1"); await Promise.all([publish(a), again()]);
      assert.deepEqual(await one("SELECT * FROM engine.earlier_terms ORDER BY 1"), terms); assert.equal((await one("SELECT 1 FROM engine.commercial_plan WHERE issuer_id = $1 AND status = 'active'", [a.installationId])).length, 1); assert.deepEqual(await shown(), before);
      plan = { planId: (await one("SELECT plan_id FROM engine.commercial_plan WHERE issuer_id = $1 AND status = 'active'", [a.installationId]))[0].plan_id };
    });

    await t.test("a plan that cannot be given leaves the seller as before; trying again works once", async () => {
      await rejects(give(idOf["Asha Crafts"], plan.planId, [{ territory: ["in", "in-state-maharashtra"], category: [] }]), 403, "outside_marketplace_rights");
      assert.deepEqual(await subscriptions(), []); assert.equal((await list())["Asha Crafts"].earlier, true); assert.deepEqual(await shown(), before);
      await give(idOf["Asha Crafts"], plan.planId, [{ territory: OD, category: ["furniture"] }]); await rejects(give(idOf["Asha Crafts"], plan.planId, [{ territory: OD, category: [] }]), 409, "participant_already_subscribed");
      const p = (await list())["Asha Crafts"]; assert.deepEqual([p.earlier, p.licence.plan.commissionBps, p.goods, p.unseen, p.why], [false, 600, 2, 1, "area"]);
      assert.deepEqual(p.rights.map((r) => r.category), [["furniture"]]); assert.deepEqual(await shown(), before.filter((x) => x !== "Brass lamp"));
    });

    await t.test("an agreement stays as it was sold when plans change; the others keep their terms", async () => {
      const agreed = await subscriptions(), grants = await one("SELECT * FROM engine.licence_grant WHERE membership_id IS NOT NULL ORDER BY 1");
      await publish(a, { commissionBps: 900 }); await publish(a, { key: "ten", name: "Ten", commissionBps: 1000, priceMinor: 9900 });
      assert.deepEqual(await subscriptions(), agreed); assert.deepEqual(await one("SELECT * FROM engine.licence_grant WHERE membership_id IS NOT NULL ORDER BY 1"), grants);
      assert.equal((await list())["Asha Crafts"].licence.plan.commissionBps, 600); assert.deepEqual(await shown(), before.filter((x) => x !== "Brass lamp"));
    });

    await t.test("ending a plan does not bring the earlier terms back, and the seller is told why", async () => {
      const s = (await list())["Asha Crafts"].licence; await a.owner.rpc("voiceup_engine_commercial_change", { p_subscription_id: s.subscriptionId, p_action: "cancel", p_input: { reason: "Ended" }, p_expected_version: s.version });
      for (const who of [a.owner, asha]) { const p = (await list(who))["Asha Crafts"]; assert.deepEqual([p.earlier, p.goods, p.unseen, p.why], [false, 2, 2, "plan"]); }
      assert.equal((await shown()).includes("Teak chair"), false); assert.equal((await list(bina))["Bina Lights"].why, null);
    });

    await t.test("no plan on sale opens the shop again, and the next plan hides nothing that was on sale", async () => {
      for (const p of await one("SELECT plan_id FROM engine.commercial_plan WHERE issuer_id = $1 AND status = 'active'", [a.installationId])) await a.owner.rpc("voiceup_engine_commercial_retire_plan", { p_plan_id: p.plan_id });
      assert.deepEqual(await shown(), before); plan = await publish(a); assert.deepEqual(await shown(), before); const p = (await list())["Asha Crafts"]; assert.deepEqual([p.earlier, p.licence, p.why], [true, null, null]);
      await give(idOf["Asha Crafts"], plan.planId, [{ territory: OD, category: [] }]); const s = (await list())["Asha Crafts"].licence;
      await a.owner.rpc("voiceup_engine_commercial_change", { p_subscription_id: s.subscriptionId, p_action: "cancel", p_input: { reason: "Ended" }, p_expected_version: s.version });
      assert.equal((await list())["Asha Crafts"].why, "plan");
    });

    await t.test("a seller who comes after the plan needs one, and reads that; a pause and an area are named as such", async () => {
      const ravi = await apply("ravi"); await approve(ravi); let p = (await list(ravi)).ravi; assert.deepEqual([p.earlier, p.why, p.goods], [false, "plan", 0]);
      await a.owner.rpc("voiceup_engine_market_pause_seller", { p_membership_id: idOf["Bina Lights"], p_pause: true, p_reason: "Papers" }); p = (await list(bina))["Bina Lights"]; assert.deepEqual([p.why, p.unseen], ["paused", 1]);
      await a.owner.rpc("voiceup_engine_market_pause_seller", { p_membership_id: idOf["Bina Lights"], p_pause: false, p_reason: "Papers seen" }); assert.equal((await list(bina))["Bina Lights"].why, null);
    });

    await t.test("an approval under way while the first plan is published still counts as before it", async () => {
      const early = await c.person("early"), { applicationId } = await early.rpc("voiceup_engine_market_apply", { ...b.inst, p_kind: "product", p_display_name: "Early" });
      await b.owner.client.query("BEGIN"); await b.owner.rpc("voiceup_engine_market_review_application", { p_application_id: applicationId, p_approve: true, p_note: null });
      const other = await c.as("authenticated", b.owner.id); let done = false; const publishing = other.query("SELECT public.voiceup_engine_commercial_create_plan('marketplace', $1, $2)", [b.installationId, JSON.stringify(COMMISSION)]).then(() => { done = true; });
      await new Promise((r) => setTimeout(r, 400)); assert.equal(done, false, "publishing waits for the approval"); await b.owner.client.query("COMMIT"); await publishing;
      assert.deepEqual([(await list(b.owner, b)).Early.earlier, (await list(b.owner, b)).Early.why], [true, null]);
    });

    await t.test("a marketplace without sellers: a plan is only a plan", async () => {
      const place = await c.decor.rpc("voiceup_engine_saas_provision_marketplace", { p_business_id: c.businessId, p_input: { name: "Empty", slug: "decor-empty", ownerEmail: a.owner.email, planId: (await one("SELECT plan_id FROM engine.commercial_plan WHERE issuer_type = 'saas_business'"))[0].plan_id, rights: [{ territory: OD, category: [] }] }, p_idempotency_key: "market-empty-1" });
      const [i] = await a.owner.rpc("voiceup_engine_saas_my_invitations"); await a.owner.rpc("voiceup_engine_saas_accept_invitation", { p_invitation_id: i.invitationId });
      await publish({ installationId: place.installationId, owner: a.owner }); assert.equal((await one("SELECT 1 FROM engine.earlier_terms WHERE installation_id = $1", [place.installationId])).length, 0);
    });

    await t.test("the way back refuses while it would empty a shop, and works afterwards", async () => {
      const undo = rollbackSql("20261228131500_engine_seller_terms"); await assert.rejects(c.admin.query(undo), /would empty these shops/); await c.admin.query("ROLLBACK");
      for (const m of [a, b]) for (const p of await one("SELECT plan_id FROM engine.commercial_plan WHERE issuer_id = $1 AND status = 'active'", [m.installationId])) await m.owner.rpc("voiceup_engine_commercial_retire_plan", { p_plan_id: p.plan_id });
      const free = await shown(); await c.admin.query(undo); assert.deepEqual(await shown(), free);
    });
  } finally { await c.stop(); }
});

test("What a seller has stays until the seller gets a plan, and withdrawing plans hides nothing", { skip: nativeSkip, timeout: 300_000 }, async (t) => {
  const c = await startCommerce(), { a, asha, bina, buyer } = c, one = async (sql, args = []) => (await c.admin.query(sql, args)).rows;
  const publish = (over = {}) => a.owner.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "marketplace", p_issuer_id: a.installationId, p_input: { ...COMMISSION, ...over } });
  const withdraw = async () => { for (const p of await one("SELECT plan_id FROM engine.commercial_plan WHERE issuer_id = $1 AND status = 'active'", [a.installationId])) await a.owner.rpc("voiceup_engine_commercial_retire_plan", { p_plan_id: p.plan_id }); };
  const goods = async () => Object.fromEntries((await buyer.rpc("voiceup_engine_market_browse", { p_slug: "decor-a", p_filter: {} })).listings.map((l) => [l.title, l]));
  const buy = async (l, key) => (await buyer.rpc("voiceup_engine_market_place_order", { p_listing_id: l.listingId, p_quantity: 1, p_seen_price_minor: l.priceMinor, p_territory: JSON.stringify(OD), p_scheduled_for: null, p_idempotency_key: key })).orderId;
  const order = async (id) => (await one("SELECT marketplace_commission_minor::int part, amount_minor::int amount, status FROM engine.trade_order WHERE order_id = $1", [id]))[0];
  const seller = async (who = a.owner, name = "Asha Crafts") => (await who.rpc("voiceup_engine_market_participants", a.inst)).find((p) => p.name === name);
  const change = async (action, input = {}) => { const s = (await seller()).licence; return a.owner.rpc("voiceup_engine_commercial_change", { p_subscription_id: s.subscriptionId, p_action: action, p_input: input, p_expected_version: s.version }); };
  const runOut = () => one("UPDATE engine.commercial_subscription SET period_start = now() - interval '3 months', period_end = now() - interval '2 months' WHERE subject_type = 'participant' AND status = 'active'");
  try {
    await c.offer(asha, { title: "Teak chair" }); await c.offer(asha, { title: "Brass lamp", category: ["lighting"] }); await c.offer(bina, { title: "Bamboo lamp", category: ["lighting"] });
    const before = await goods(), running = await buy(before["Teak chair"], "order-running-1"); let plan;
    await t.test("goods, prices, a running order, its percentage and the right to add goods do not change by publishing, publishing again or a second plan", async () => {
      plan = await publish(); await publish({ key: "other", name: "Other", commissionBps: 1500, priceMinor: 9900 }); assert.deepEqual(await goods(), before);
      await c.offer(asha, { title: "New shelf" }); assert.ok((await goods())["New shelf"]); const later = await buy((await goods())["New shelf"], "order-later-1"); assert.deepEqual(await order(later), { part: 0, amount: 100000, status: "placed" });
      for (const s of ["accepted", "fulfilled"]) await c.step(asha, running, s); await c.step(buyer, running, "completed"); assert.deepEqual(await order(running), { part: 0, amount: 100000, status: "completed" });
    });
    await t.test("with the plan given, only orders made after it carry its percentage", async () => {
      const early = await buy((await goods())["Teak chair"], "order-early-1"); await a.owner.rpc("voiceup_engine_commercial_subscribe_participant", { ...a.inst, p_membership_id: (await seller()).membershipId, p_plan_id: plan.planId, p_rights: [{ territory: OD, category: ["furniture"] }], p_start: "active" });
      const waiting = await buy((await goods())["Teak chair"], "order-waiting-1"); await answerOffer(asha, a.installationId); assert.equal((await order(waiting)).part, 0, "an order before the acceptance");
      assert.equal((await order(early)).part, 0); assert.equal((await order(await buy((await goods())["Teak chair"], "order-after-1"))).part, 6000);
    });
    const agreed = ["Bamboo lamp", "New shelf", "Teak chair"], titles = async () => Object.keys(await goods()).sort();
    await t.test("withdrawing plans hides nothing, also not when an agreement runs out later, and gives nobody more than was agreed", async () => {
      assert.deepEqual(await titles(), agreed); await withdraw(); assert.deepEqual(await titles(), agreed); await runOut(); assert.deepEqual(await titles(), agreed, "nobody needs a plan here now; the lamp outside the agreed category stays hidden");
      const p = await seller(asha); assert.deepEqual([p.why, p.unseen], ["area", 1]);
    });
    await t.test("publishing again after that hides nothing either; a renewal brings the agreement back", async () => {
      plan = await publish({ key: "again", name: "Again" }); assert.deepEqual(await titles(), agreed); assert.equal((await seller()).earlier, true);
      const renew = async () => { await change("renew"); return answerOffer(asha, a.installationId); }; // it had run out, so the seller agrees again
      await renew(); assert.deepEqual(await titles(), agreed); assert.equal((await seller()).earlier, false); await runOut(); assert.deepEqual(await titles(), ["Bamboo lamp"], "a renewed agreement that runs out while plans are on sale counts again"); assert.equal((await seller(asha)).why, "licence"); await renew();
    });
    await t.test("what the owner pauses on purpose stays paused whatever happens to the plans, and comes back when the pause ends", async () => {
      await change("suspend", { reason: "Papers" }); assert.deepEqual(await titles(), ["Bamboo lamp"]); await withdraw(); assert.deepEqual(await titles(), ["Bamboo lamp"]); await publish({ key: "third", name: "Third" }); assert.deepEqual(await titles(), ["Bamboo lamp"]); assert.equal((await seller(asha)).why, "licence"); await change("reactivate", { reason: "Papers seen" }); assert.deepEqual(await titles(), agreed);
    });
  } finally { await c.stop(); }
});
