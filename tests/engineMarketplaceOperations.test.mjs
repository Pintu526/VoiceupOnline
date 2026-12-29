// Marketplace operations on NATIVE PostgreSQL (opt-in via NATIVE_PG_DIR): listings, orders and the reverse marketplace
// under licensed rights, plus a timed run from a business description to trading marketplaces (mandate section 21).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeSkip } from "./support/nativePg.mjs";
import { HOME_DECOR_CATEGORIES, homeDecorDraft, rejects, startSaas } from "./support/engineSaas.mjs";
import { answerOffer } from "./support/engineOffers.mjs";

const OD = ["in", "in-state-odisha"], KH = ["in", "in-state-odisha", "in-state-odisha-district-362"], MH = ["in", "in-state-maharashtra"];
const features = ["listings", "reverse-marketplace", "participant-plans"];

async function build(db) {
  const voiceup = await db.person("voiceup", { platformAdmin: true });
  const decor = await db.person("decor", { workspace: true });
  await db.publish(voiceup, "home-decor", homeDecorDraft(), null);
  await voiceup.rpc("voiceup_engine_saas_offer_blueprint", { p_application_key: "home-decor", p_industry: "Home decor", p_categories: HOME_DECOR_CATEGORIES, p_enabled: true });
  const enginePlan = await voiceup.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: { key: "growth", name: "Growth", priceMinor: 100, currency: "INR", interval: "month", trialDays: 14, limits: { marketplaces: null }, features, selfServe: true } });
  const business = await decor.rpc("voiceup_engine_saas_create_business", { p_input: { blueprint: "home-decor", name: "Home Decor SaaS", slug: "decor-saas", workspaceId: "ws-decor", planId: enginePlan.planId }, p_idempotency_key: "create-business-1" });
  const planOf = (input) => decor.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "saas_business", p_issuer_id: business.businessId, p_input: { name: "Plan", priceMinor: 499900, currency: "INR", interval: "month", ...input } });
  const market = async (name, planId, rights) => {
    const owner = await db.person(`owner-${name}`);
    const m = await decor.rpc("voiceup_engine_saas_provision_marketplace", { p_business_id: business.businessId, p_input: { name, slug: `decor-${name}`, ownerEmail: owner.email, planId, rights }, p_idempotency_key: `market-${name}-0001` });
    const [i] = await owner.rpc("voiceup_engine_saas_my_invitations");
    await owner.rpc("voiceup_engine_saas_accept_invitation", { p_invitation_id: i.invitationId });
    const join = async (person, role, scope = []) => (await owner.client.query("SELECT public.voiceup_engine_grant_membership($1, $2, $3, $4) r", [m.installationId, person.accountId, role, scope])).rows[0].r.membershipId;
    return { ...m, owner, join };
  };
  return { voiceup, decor, business, planOf, market };
}

test("trading under licensed rights", { skip: nativeSkip, timeout: 170000 }, async (t) => {
  const db = await startSaas();
  try {
    const { voiceup, decor, business, planOf, market } = await build(db);
    const full = await planOf({ key: "full", commissionBps: 200, limits: { admins: 2, sellers: 5, providers: 5, listings: 3 }, features });
    const basic = await planOf({ key: "basic", limits: { admins: 1, sellers: 5, providers: 5, listings: 3 }, features: ["listings"] });
    const a = await market("a", full.planId, [{ territory: OD, category: ["furniture"] }, { territory: OD, category: ["lighting"] }]);
    const b = await market("b", basic.planId, [{ territory: MH, category: [] }]);
    const [asha, bina, chand, buyer, buyer2] = await Promise.all(["asha", "bina", "chand", "buyer", "buyer-two"].map((n) => db.person(n)));
    await a.join(asha, "seller"); await a.join(bina, "seller"); await a.join(chand, "seller", KH); await b.join(bina, "seller");
    const listing = (over = {}) => ({ kind: "product", title: "Teak sofa", description: "Three seats", category: ["furniture", "sofas"], territory: OD, priceMinor: 4500000, currency: "INR", stock: 1, ...over });
    const save = (who, m, over, id = null, revision = null) => who.rpc("voiceup_engine_market_save_listing", { p_installation_id: m.installationId, p_listing_id: id, p_input: listing(over), p_expected_revision: revision });
    const review = (m, l, publish = true, note = null) => m.owner.rpc("voiceup_engine_market_review_listing", { p_listing_id: l.listingId, p_expected_revision: l.revision, p_publish: publish, p_note: note });
    const anon = await db.as("anon");
    const browse = async (slug, filter = {}) => (await anon.query("SELECT public.voiceup_engine_market_browse($1, $2) r", [slug, JSON.stringify(filter)])).rows[0].r;
    const order = (who, l, quantity, key, price = 4500000, territory = KH) => who.rpc("voiceup_engine_market_place_order", { p_listing_id: l.listingId, p_quantity: quantity, p_seen_price_minor: price, p_territory: territory, p_scheduled_for: null, p_idempotency_key: key });
    let sofa;

    await t.test("listings need a role, a profile, licensed place and category, and the operator's approval", async () => {
      await rejects(save(buyer, a), 403, "selling_role_required");
      await rejects(save(asha, a), 422, "profile_required");
      for (const [who, m] of [[asha, a], [bina, a], [chand, a], [bina, b]]) await who.rpc("voiceup_engine_market_save_profile", { p_installation_id: m.installationId, p_kind: "product", p_display_name: `${who.email.split("@")[0]} crafts` });
      await rejects(save(asha, a, { territory: MH }), 403, "outside_marketplace_rights");
      await rejects(save(asha, a, { territory: [] }), 403, "outside_marketplace_rights");
      await rejects(save(asha, a, { category: ["handicrafts"] }), 403, "outside_marketplace_rights");
      await rejects(save(asha, a, { category: ["weapons"] }), 422, "category_not_offered");
      await rejects(save(chand, a), 403, "outside_participant_rights"); // a Khordha seller cannot offer all of Odisha
      await rejects(save(asha, a, { kind: "service", stock: null }), 403, "selling_role_required");
      await rejects(save(asha, a, { priceMinor: -1 }), 400, "invalid_listing");
      const pending = await save(asha, a);
      assert.equal((await browse("decor-a")).total, 0, "nothing is public before approval");
      await rejects(b.owner.rpc("voiceup_engine_market_review_listing", { p_listing_id: pending.listingId, p_expected_revision: 1, p_publish: true, p_note: null }), 404, "listing_not_found");
      await rejects(decor.rpc("voiceup_engine_market_review_listing", { p_listing_id: pending.listingId, p_expected_revision: 1, p_publish: true, p_note: null }), 404, "listing_not_found");
      sofa = await review(a, pending);
      const seen = await browse("decor-a");
      assert.equal(seen.listings[0].seller, "asha crafts");
      assert.deepEqual(seen.categories.map((c) => c.path.join("/")), ["furniture", "furniture/sofas", "furniture/tables", "lighting"], "buyers see licensed categories only");
      assert.equal((await browse("decor-b")).total, 0, "marketplaces do not share catalogues");
    });

    const [dev, eva] = await Promise.all(["dev", "eva"].map((n) => db.person(n)));
    await t.test("sellers register themselves; only the owner admits them, within the plan's seats", async () => {
      const apply = (who, kind = "service") => who.rpc("voiceup_engine_market_apply", { p_installation_id: a.installationId, p_kind: kind, p_display_name: "Dev interiors", p_about: "Fitting" });
      const decide = (who, id, approve, note = null) => who.rpc("voiceup_engine_market_review_application", { p_application_id: id, p_approve: approve, p_note: note });
      const { applicationId } = await apply(dev);
      await rejects(apply(dev), 409, "application_pending");
      await rejects(decide(dev, applicationId, true), 404, "application_not_found");
      await rejects(decide(b.owner, applicationId, true), 404, "application_not_found");
      await rejects(decide(a.owner, applicationId, false), 400, "reason_required");
      assert.equal((await a.owner.rpc("voiceup_engine_market_applications", { p_installation_id: a.installationId })).length, 1);
      assert.deepEqual(await eva.rpc("voiceup_engine_market_applications", { p_installation_id: a.installationId }), []);
      await decide(a.owner, applicationId, true);
      await rejects(decide(a.owner, applicationId, false, "x"), 422, "application_decided");
      await rejects(apply(dev), 409, "already_participant");
      const service = await dev.rpc("voiceup_engine_market_save_listing", { p_installation_id: a.installationId, p_listing_id: null, p_input: { kind: "service", title: "Sofa fitting", category: ["furniture"], territory: OD, priceMinor: 100, currency: "INR" }, p_expected_revision: null });
      await dev.rpc("voiceup_engine_market_withdraw_listing", { p_listing_id: service.listingId, p_expected_revision: 1 });
      const refused = await apply(eva);
      await decide(a.owner, refused.applicationId, false, "Papers missing");
      assert.equal((await eva.rpc("voiceup_engine_market_applications", { p_installation_id: a.installationId }))[0].note, "Papers missing");
      assert.equal((await apply(eva)).status, "pending", "a refused person may apply again");
    });

    await t.test("the owner sees every participant and their plan; a participant sees only their own", async () => {
      const list = (who) => who.rpc("voiceup_engine_market_participants", { p_installation_id: a.installationId });
      const [first] = (await list(a.owner)).filter((p) => p.name === "Dev interiors");
      assert.equal(first.licence, null);
      assert.ok((await list(a.owner)).length > 1);
      assert.deepEqual((await list(dev)).map((p) => [p.membershipId, p.mine]), [[first.membershipId, true]]);
      assert.deepEqual(await list(eva), []);
      const plan = await a.owner.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "marketplace", p_issuer_id: a.installationId, p_input: { key: "small", name: "Small", priceMinor: 0, currency: "INR", interval: "month", limits: { listings: 1 } } });
      await a.owner.rpc("voiceup_engine_commercial_subscribe_participant", { p_installation_id: a.installationId, p_membership_id: first.membershipId, p_plan_id: plan.planId, p_rights: [{ territory: OD, category: ["furniture"] }], p_start: "active" });
      assert.equal((await list(dev))[0].licence, null, "an offer is not an agreement"); await answerOffer(dev, a.installationId);
      const mine = (await list(dev))[0];
      assert.deepEqual([mine.licence.plan.name, mine.licence.state, mine.rights.length], ["Small", "active", 1]);
      const add = (title) => dev.rpc("voiceup_engine_market_save_listing", { p_installation_id: a.installationId, p_listing_id: null, p_input: { kind: "service", title, category: ["furniture"], territory: OD, priceMinor: 100, currency: "INR" }, p_expected_revision: null });
      const only = await add("One");
      await rejects(add("Two"), 403, "participant_limit_reached");
      await dev.rpc("voiceup_engine_market_withdraw_listing", { p_listing_id: only.listingId, p_expected_revision: 1 });
      await a.owner.rpc("voiceup_engine_commercial_change", { p_subscription_id: mine.licence.subscriptionId, p_action: "cancel", p_input: { reason: "Test" }, p_expected_version: mine.licence.version });
      // While the marketplace sells plans, only people on an active plan may offer anything. Withdrawing the plans opens it again.
      assert.equal((await list(dev))[0].licence, null);
      await rejects(add("Three"), 403, "outside_participant_rights");
      await a.owner.rpc("voiceup_engine_commercial_retire_plan", { p_plan_id: plan.planId });
      const free = await add("Three");
      await dev.rpc("voiceup_engine_market_withdraw_listing", { p_listing_id: free.listingId, p_expected_revision: 1 });
    });

    await t.test("a service is offered, ordered and carried to completion, each step by the right person", async () => {
      const made = await dev.rpc("voiceup_engine_market_save_listing", { p_installation_id: a.installationId, p_listing_id: null, p_input: { kind: "service", title: "Sofa fitting", category: ["furniture"], territory: OD, priceMinor: 150000, currency: "INR" }, p_expected_revision: null });
      await a.owner.rpc("voiceup_engine_market_review_listing", { p_listing_id: made.listingId, p_expected_revision: made.revision ?? 1, p_publish: true, p_note: null });
      const shown = await browse("decor-a", { kind: "service" });
      assert.deepEqual(shown.listings.map((l) => [l.title, l.kind, l.available]), [["Sofa fitting", "service", true]]);
      assert.equal((await browse("decor-a", { kind: "product" })).listings.some((l) => l.kind === "service"), false);
      const { orderId } = await buyer.rpc("voiceup_engine_market_place_order", { p_listing_id: made.listingId, p_quantity: 1, p_seen_price_minor: 150000, p_territory: OD, p_scheduled_for: null, p_idempotency_key: "service-key-1" });
      const move = (who, status, revision) => who.rpc("voiceup_engine_market_update_order", { p_order_id: orderId, p_status: status, p_expected_revision: revision });
      await rejects(move(buyer, "accepted", 1), 422, "order_step_not_allowed");
      await move(dev, "accepted", 1);
      await move(dev, "fulfilled", 2);
      await rejects(move(dev, "completed", 3), 422, "order_step_not_allowed");
      await move(buyer, "completed", 3);
      await rejects(move(buyer, "cancelled", 4), 422, "order_step_not_allowed");
      const events = await db.admin.query("SELECT count(*)::int n FROM engine.trade_event WHERE subject_id = $1", [orderId]);
      assert.ok(events.rows[0].n >= 4);
      const [mine] = (await dev.rpc("voiceup_engine_market_listings", { p_installation_id: a.installationId })).filter((l) => l.listingId === made.listingId);
      await dev.rpc("voiceup_engine_market_withdraw_listing", { p_listing_id: made.listingId, p_expected_revision: mine.revision });
    });

    await t.test("search, filters and the listing limit", async () => {
      const lamp = await review(a, await save(bina, a, { title: "Brass lamp", category: ["lighting"], priceMinor: 250000, stock: 40 }));
      const local = await review(a, await save(chand, a, { title: "Cane table", category: ["furniture", "tables"], territory: KH, priceMinor: 900000, stock: 5 }));
      const titles = async (f) => (await browse("decor-a", f)).listings.map((l) => l.title);
      assert.deepEqual(await titles({ sort: "price-asc" }), ["Brass lamp", "Cane table", "Teak sofa"]);
      assert.deepEqual(await titles({ q: "BRASS" }), ["Brass lamp"]);
      assert.deepEqual(await titles({ category: ["furniture"], maxPriceMinor: 1000000 }), ["Cane table"]);
      assert.deepEqual((await titles({ territory: OD })).sort(), ["Brass lamp", "Teak sofa"], "the Khordha seller does not deliver across Odisha");
      await rejects(browse("decor-a", { offset: "x" }), 400, "invalid_filter");
      await rejects(save(asha, a, { title: "Fourth" }), 403, "plan_limit_reached");
      await chand.rpc("voiceup_engine_market_withdraw_listing", { p_listing_id: local.listingId, p_expected_revision: local.revision });
      assert.ok(lamp.listingId);
    });

    await t.test("orders: the last unit is sold once, at the price seen, and retries never order twice", async () => {
      await rejects(order(buyer, sofa, 1, "order-key-1", 4400000), 409, "price_changed");
      await rejects(order(buyer, sofa, 1, "order-key-1", 4500000, MH), 422, "not_delivered_here");
      await rejects(order(asha, sofa, 1, "order-key-1"), 422, "own_listing");
      const ordersOf = (who) => who.rpc("voiceup_engine_market_orders", { p_installation_id: a.installationId }), before = new Map([[buyer, await ordersOf(buyer)], [buyer2, await ordersOf(buyer2)]]); // one of them bought something earlier
      const race = await Promise.allSettled([order(buyer, sofa, 1, "order-key-1"), order(buyer2, sofa, 1, "order-key-1")]);
      assert.deepEqual(race.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
      const [winner, loser] = race[0].status === "fulfilled" ? [buyer, buyer2] : [buyer2, buyer];
      assert.equal((await order(winner, sofa, 1, "order-key-1")).replayed, true);
      await rejects(order(winner, sofa, 2, "order-key-1"), 409, "idempotency_key_reused");
      await rejects(order(loser, sofa, 1, "order-key-2"), 409, "insufficient_stock");
      const [mine] = await winner.rpc("voiceup_engine_market_orders", { p_installation_id: a.installationId });
      const step = (who, status, revision) => who.rpc("voiceup_engine_market_update_order", { p_order_id: mine.orderId, p_status: status, p_expected_revision: revision });
      await rejects(step(loser, "cancelled", 1), 404, "order_not_found");
      await rejects(step(bina, "accepted", 1), 404, "order_not_found");
      await rejects(step(winner, "accepted", 1), 422, "order_step_not_allowed");
      assert.deepEqual(await ordersOf(loser), before.get(loser)); assert.equal((await ordersOf(winner)).length, before.get(winner).length + 1);
      await step(winner, "cancelled", 1);
      const again = await order(loser, sofa, 1, "order-key-2");
      assert.equal(again.status, "placed", "a cancelled order returns its stock");
      const saas = await db.admin.query("SELECT saas_commission_minor::int c FROM engine.trade_order WHERE order_id = $1", [again.orderId]);
      assert.equal(saas.rows[0].c, 90000, "2% of the order accrues to the SaaS business");
    });

    await t.test("reverse marketplace: eligible suppliers quote in confidence and the buyer chooses", async () => {
      const post = (who, m, over = {}, key = "need-key-1") => who.rpc("voiceup_engine_market_post_requirement", { p_installation_id: m.installationId, p_input: { title: "20 dining tables", details: "Hotel", category: ["furniture", "tables"],
        territory: OD, quantity: 20, budgetMinor: 30000000, currency: "INR", openDays: 7, ...over }, p_idempotency_key: key });
      await rejects(post(buyer, b, { territory: MH }), 403, "feature_not_licensed");
      await rejects(post(buyer, a, { territory: MH }), 403, "outside_marketplace_rights");
      await rejects(post(buyer, a, { quantity: 0 }), 400, "invalid_requirement");
      const need = await post(buyer, a);
      assert.equal((await post(buyer, a)).requirementId, need.requirementId);
      const view = (who, v) => who.rpc("voiceup_engine_market_requirements", { p_installation_id: a.installationId, p_view: v });
      const quote = (who, price, revision = null) => who.rpc("voiceup_engine_market_quote", { p_requirement_id: need.requirementId, p_price_minor: price, p_lead_days: 21, p_note: "Seasoned teak", p_expected_revision: revision });
      const [offered] = await view(asha, "supplier");
      assert.equal(offered.budgetMinor, null, "the budget stays private unless shared");
      assert.deepEqual(await view(chand, "supplier"), [], "outside the supplier's area");
      await rejects(quote(chand, 1), 404, "requirement_not_found");
      await rejects(quote(buyer, 1), 404, "requirement_not_found");
      await quote(asha, 28000000);
      const best = await quote(bina, 26000000);
      const [forAsha] = await view(asha, "supplier");
      assert.equal(JSON.stringify(forAsha).includes("26000000"), false, "a rival's price is never shown");
      const [forAdmin] = await view(a.owner, "admin");
      assert.equal(forAdmin.quotationCount, 2);
      assert.equal("quotations" in forAdmin, false);
      await rejects(view(buyer, "admin"), 404, "marketplace_not_found");
      assert.deepEqual((await view(buyer, "mine"))[0].quotations.map((q) => q.priceMinor), [26000000, 28000000]);
      const revised = await quote(bina, 25500000, 1);
      const award = (who, revision) => who.rpc("voiceup_engine_market_award", { p_requirement_id: need.requirementId, p_quotation_id: best.quotationId, p_quotation_revision: revision });
      await rejects(award(buyer, 1), 409, "quotation_revision_conflict");
      await rejects(award(buyer2, 2), 404, "requirement_not_found");
      const second = await db.as("authenticated", buyer.id);
      const race = await Promise.allSettled([award(buyer, revised.revision), second.query("SELECT public.voiceup_engine_market_award($1, $2, $3)", [need.requirementId, best.quotationId, revised.revision])]);
      assert.deepEqual(race.map((r) => r.status).sort(), ["fulfilled", "rejected"], "awarded once");
      await rejects(quote(asha, 1, 1), 422, "requirement_closed");
      assert.equal((await view(asha, "supplier"))[0].myQuotation.status, "declined");
      const orders = await bina.rpc("voiceup_engine_market_orders", { p_installation_id: a.installationId });
      assert.equal(orders.find((o) => o.fromQuotation).amountMinor, 25500000);

      // A withdrawn quotation cannot be chosen; a cancelled or expired request takes no more quotations.
      const next = await post(buyer, a, {}, "need-key-2");
      const offer = (who, id) => who.rpc("voiceup_engine_market_quote", { p_requirement_id: id, p_price_minor: 100, p_lead_days: 5, p_note: "", p_expected_revision: null });
      const gone = await offer(asha, next.requirementId);
      await rejects(bina.rpc("voiceup_engine_market_withdraw_quotation", { p_quotation_id: gone.quotationId }), 404, "quotation_not_found");
      await asha.rpc("voiceup_engine_market_withdraw_quotation", { p_quotation_id: gone.quotationId });
      await assert.rejects(buyer.rpc("voiceup_engine_market_award", { p_requirement_id: next.requirementId, p_quotation_id: gone.quotationId, p_quotation_revision: 2 }), /EN|quotation/);
      await rejects(buyer2.rpc("voiceup_engine_market_cancel_requirement", { p_requirement_id: next.requirementId }), 404, "requirement_not_found");
      await buyer.rpc("voiceup_engine_market_cancel_requirement", { p_requirement_id: next.requirementId });
      await rejects(offer(bina, next.requirementId), 422, "requirement_closed");
      const late = await post(buyer, a, {}, "need-key-3");
      await db.admin.query("UPDATE engine.buyer_requirement SET created_at = now() - interval '8 days', expires_at = now() - interval '1 minute' WHERE requirement_id = $1", [late.requirementId]);
      assert.equal((await view(buyer, "mine")).find((r) => r.requirementId === late.requirementId).status, "expired");
      assert.equal((await view(asha, "supplier")).some((r) => r.requirementId === late.requirementId), false);
      await rejects(offer(bina, late.requirementId), 422, "requirement_closed");
    });

    await t.test("only the marketplace owner marks a seller as verified, with a reason, and buyers then see it", async () => {
      const [bee] = (await a.owner.rpc("voiceup_engine_market_participants", { p_installation_id: a.installationId })).filter((p) => p.name === "asha crafts");
      const verify = (who, on, reason) => who.rpc("voiceup_engine_market_verify_participant", { p_installation_id: a.installationId, p_membership_id: bee.membershipId, p_verified: on, p_reason: reason });
      await rejects(verify(asha, true, "me"), 404, "marketplace_not_found");
      await verify(a.owner, true, "Visited the workshop");
      assert.equal((await browse("decor-a")).listings.find((l) => l.seller === "asha crafts").verified, true);
      await verify(a.owner, false, "Moved");
      assert.equal((await browse("decor-a")).listings.find((l) => l.seller === "asha crafts").verified, false);
    });

    await t.test("narrowing rights or a lapsed licence hides offers at once and keeps every record", async () => {
      const find = async () => (await decor.rpc("voiceup_engine_saas_console", { p_business_id: business.businessId })).marketplaces.find((m) => m.installationId === a.installationId);
      const setRights = async (rights) => decor.rpc("voiceup_engine_saas_set_rights", { p_installation_id: a.installationId, p_rights: rights, p_expected_version: (await find()).licence.version, p_reason: "test" });
      await setRights([{ territory: OD, category: ["lighting"] }]);
      assert.deepEqual((await browse("decor-a")).listings.map((l) => l.title), ["Brass lamp"]);
      await rejects(order(buyer, sofa, 1, "order-key-9"), 403, "outside_marketplace_rights");
      await setRights([{ territory: OD, category: [] }]);
      assert.equal((await browse("decor-a")).total, 2);
      const l = (await find()).licence;
      await decor.rpc("voiceup_engine_commercial_change", { p_subscription_id: l.subscriptionId, p_action: "suspend", p_input: { reason: "unpaid" }, p_expected_version: l.version });
      await rejects(browse("decor-a"), 503, "installation_unavailable");
      await rejects(save(asha, a), 503, "installation_unavailable");
      assert.ok((await a.owner.rpc("voiceup_engine_market_orders", { p_installation_id: a.installationId })).length >= 3, "the owner still has the order history");
      assert.equal(JSON.stringify(await find()).includes("Teak sofa"), false, "the SaaS owner sees counts, not the marketplace's trade");
    });
    await t.test("a shared upgrade and its rollback leave every trading and commercial record as it was", async () => {
      const digest = async () => (await db.admin.query(`SELECT md5(string_agg(x, '|' ORDER BY x)) d FROM (SELECT o::text x FROM engine.trade_order o UNION ALL SELECT l::text FROM engine.listing l
        UNION ALL SELECT q::text FROM engine.quotation q UNION ALL SELECT r::text FROM engine.buyer_requirement r UNION ALL SELECT s::text FROM engine.commercial_subscription s UNION ALL SELECT g::text FROM engine.licence_grant g) t`)).rows[0].d;
      const before = await digest();
      await db.publish(voiceup, "home-decor", homeDecorDraft(["Teak sofa", "Cane chair"]), 1);
      for (const [to, from] of [[2, 1], [1, 2]]) await decor.rpc("voiceup_engine_saas_set_release", { p_business_id: business.businessId, p_version: to, p_expected_version: from, p_reason: "check" });
      assert.equal(await digest(), before);
    });
    await assert.rejects(db.admin.query(readFileSync(new URL("../supabase/rollbacks/20261224093000_engine_marketplace_operations.rollback.sql", import.meta.url), "utf8")), /rollback refused/);
    await db.admin.query("ROLLBACK");
  } finally { await db.stop(); }
});

test("timed: from a description to three trading marketplaces, without a developer", { skip: nativeSkip, timeout: 170000 }, async (t) => {
  const runs = [];
  for (let run = 0; run < 3; run += 1) {
    const db = await startSaas();
    try {
      const started = performance.now();
      const { planOf, market } = await build(db);
      const plan = await planOf({ key: "full", limits: { admins: 2, sellers: 5, providers: 5, listings: 10 }, features });
      for (const [name, rights] of [["a", [{ territory: OD, category: [] }]], ["b", [{ territory: ["in"], category: ["furniture"] }]], ["c", [{ territory: [], category: [] }]]]) {
        const m = await market(name, plan.planId, rights);
        const seller = await db.person(`seller-${name}`);
        await m.join(seller, "seller");
        await seller.rpc("voiceup_engine_market_save_profile", { p_installation_id: m.installationId, p_kind: "product", p_display_name: "Seller" });
        const l = await seller.rpc("voiceup_engine_market_save_listing", { p_installation_id: m.installationId, p_listing_id: null, p_input: { kind: "product", title: "Sofa", category: ["furniture"], territory: OD, priceMinor: 100, currency: "INR", stock: 1 }, p_expected_revision: null });
        await m.owner.rpc("voiceup_engine_market_review_listing", { p_listing_id: l.listingId, p_expected_revision: 1, p_publish: true, p_note: null });
        assert.equal((await seller.rpc("voiceup_engine_market_browse", { p_slug: m.slug })).total, 1);
      }
      runs.push(Math.round(performance.now() - started));
    } finally { await db.stop(); }
  }
  t.diagnostic(`MANUFACTURING_MS ${runs.join(" ")}`);
  assert.ok(Math.max(...runs) < 60000);
});
