// Proposed migration 20261224151000 on NATIVE PostgreSQL: messages, payment records, returns, disputes, reviews, commission
// accounts, invoices, counter-offers, notices, discovery and reports. Money is checked to the last paisa.
import test from "node:test";
import assert from "node:assert/strict";
import { nativeSkip } from "./support/nativePg.mjs";
import { rejects } from "./support/engineSaas.mjs";
import { COMMERCE_MIGRATIONS, CONTACT, KH, OD, rollbackSql, startCommerce } from "./support/engineCommerce.mjs";
import { answerOffer } from "./support/engineOffers.mjs";

test("after the sale: conversation, money and trust", { skip: nativeSkip, timeout: 170000 }, async (t) => {
  const s = await startCommerce();
  const { a, b, asha, bina, buyer, other, decor, offer, step, stock, members } = s;
  const anon = await s.as("anon");
  const M = (who, fn, args) => who.rpc(`voiceup_engine_market_${fn}`, args);
  const detail = (who, id) => M(who, "order", { p_order_id: id });
  const pay = (who, id, kind, amount, key) => M(who, "record_payment", { p_order_id: id, p_kind: kind, p_amount_minor: amount, p_method: "upi", p_reference: "UTR 1", p_idempotency_key: key });
  let n = 0;
  const buy = async (who, l, quantity, coupon) => {
    await M(who, "set_cart", { p_listing_id: l.id, p_variant_id: null, p_quantity: quantity });
    const total = (await M(who, "cart", { ...a.inst, p_input: { territory: KH, ...(coupon ? { coupon } : {}) } })).totalMinor;
    return (await M(who, "checkout", { ...a.inst, p_input: { territory: KH, contact: CONTACT, ...(coupon ? { coupon } : {}) }, p_seen_total_minor: total, p_idempotency_key: `buy-key-${n += 1}-x` })).orders[0];
  };
  const finish = async (seller, who, id) => { await step(seller, id, "accepted"); await step(seller, id, "fulfilled"); await step(who, id, "completed"); };
  const accounts = async (who) => M(who, "accounts", a.inst);
  const owed = async () => { const x = await accounts(a.owner); return [x.sellers.find((q) => q.seller === "Asha Crafts")?.owedMinor ?? 0, x.saas[0]?.owedMinor ?? 0]; };
  try {
    // The marketplace takes 7.5% from Asha's sales through her plan; the SaaS business takes 2% through the marketplace plan.
    const plan = await a.owner.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "marketplace", p_issuer_id: a.installationId, p_input: { key: "seller", name: "Seller", priceMinor: 0, currency: "INR", interval: "month", commissionBps: 750, limits: { listings: null } } });
    for (const m of Object.values(members)) await a.owner.rpc("voiceup_engine_commercial_subscribe_participant", { ...a.inst, p_membership_id: m, p_plan_id: plan.planId, p_rights: [{ territory: OD, category: [] }], p_start: "active" });
    for (const seller of [asha, bina, s.nurse]) await answerOffer(seller, a.installationId);
    const chair = await offer(asha, { priceMinor: 33333 }, { returnDays: 7, taxBps: 1800 });
    const lamp = await offer(bina, { title: "Brass lamp", category: ["lighting"], priceMinor: 9999 });
    let id;

    await t.test("buyer and seller talk; the operator, rivals and strangers cannot read it", async () => {
      id = await buy(buyer, chair, 3);
      await M(buyer, "send_message", { p_order_id: id, p_body: " Please call before delivery " });
      await M(asha, "send_message", { p_order_id: id, p_body: "We will" });
      const d = await detail(buyer, id);
      assert.deepEqual(d.messages.map((m) => [m.side, m.body]), [["buyer", "Please call before delivery"], ["seller", "We will"]]);
      assert.deepEqual([d.my, d.contact.city, d.amountMinor], ["buyer", "Bhubaneswar", 99999]);
      for (const who of [a.owner, bina, other, b.owner, decor]) await rejects(detail(who, id), 404, "order_not_found");
      await rejects(M(buyer, "send_message", { p_order_id: id, p_body: "  " }), 400, "invalid_message");
      const inbox = await M(asha, "notices", { ...a.inst, p_read_up_to: null });
      assert.deepEqual(inbox.notices.map((x) => x.kind), ["message_received", "order_placed", "offer_new"]);
      assert.equal((await M(asha, "notices", { ...a.inst, p_read_up_to: inbox.notices[0].id })).unread, 0);
      assert.deepEqual((await M(bina, "notices", { ...a.inst, p_read_up_to: null })).notices.map((x) => x.kind), ["offer_new"]);
    });

    await t.test("payments received outside are recorded by the seller only, once, and never beyond what is due", async () => {
      await rejects(pay(buyer, id, "received", 1, "pay-key-0001"), 403, "not_your_step");
      await rejects(pay(asha, id, "received", 100000, "pay-key-0001"), 422, "more_than_due");
      await pay(asha, id, "received", 60000, "pay-key-0001");
      assert.equal((await pay(asha, id, "received", 60000, "pay-key-0001")).replayed, true);
      await rejects(pay(asha, id, "received", 1, "pay-key-0001"), 409, "idempotency_key_reused");
      await rejects(pay(asha, id, "refunded", 60001, "pay-key-0002"), 422, "more_than_received");
      await pay(asha, id, "received", 39999, "pay-key-0003");
      assert.equal((await detail(buyer, id)).receivedMinor, 99999);
      await assert.rejects(s.admin.query("UPDATE engine.order_payment SET amount_minor = 1"), /append|immutable|not allowed/i);
    });

    await t.test("commission becomes due at completion and not before", async () => {
      assert.deepEqual(await owed(), [0, 0]);
      await finish(asha, buyer, id);
      assert.deepEqual(await owed(), [7500, 2000], "7.5% and 2% of 999.99, rounded to the paisa");
    });

    let ret;
    await t.test("a return within its period: decided by the seller, refunded in proportion, commission given back, stock restored", async () => {
      const ask = (who, q, over = {}) => M(who, "request_return", { p_order_id: id, p_quantity: q, p_reason: "damaged", p_note: "Leg broken", p_wants: "refund", ...over });
      await rejects(ask(other, 1), 404, "order_not_found");
      await rejects(ask(buyer, 4), 422, "return_quantity");
      await rejects(ask(buyer, 1, { p_reason: "bored" }), 400, "invalid_return");
      ret = await ask(buyer, 1);
      await rejects(ask(buyer, 1), 409, "return_open");
      const act = (who, action, revision, extra = {}) => M(who, "update_return", { p_return_id: ret.returnId, p_action: action, p_note: null, p_refund_minor: null, p_restock: false, p_expected_revision: revision, ...extra });
      await rejects(act(buyer, "approve", 1), 422, "return_step_not_allowed");
      await rejects(act(asha, "reject", 1), 400, "reason_required");
      await act(asha, "approve", 1);
      await rejects(act(asha, "close", 1), 409, "return_revision_conflict");
      await rejects(act(asha, "close", 2, { p_refund_minor: 33334 }), 422, "refund_too_high");
      const before = await stock(chair.id);
      await act(asha, "close", 2, { p_refund_minor: 33333, p_restock: true });
      assert.equal(await stock(chair.id), before + 1);
      assert.deepEqual(await owed(), [5000, 1333], "commission is now on two chairs");
      await s.admin.query("UPDATE engine.order_detail SET return_days = 1 WHERE order_id = $1", [id]);
      await s.admin.query("ALTER TABLE engine.trade_event DISABLE TRIGGER trade_event_append_only; UPDATE engine.trade_event SET created_at = created_at - interval '2 days' WHERE action = 'fulfilled'; ALTER TABLE engine.trade_event ENABLE TRIGGER trade_event_append_only");
      await rejects(ask(buyer, 1), 422, "return_period_over");
    });

    await t.test("a dispute opens the order to the operator, who decides with a reason; refunds can never pass the order's value", async () => {
      await rejects(M(other, "open_dispute", { p_order_id: id, p_reason: "x" }), 404, "order_not_found");
      const { disputeId } = await M(buyer, "open_dispute", { p_order_id: id, p_reason: "The second chair broke too" });
      await rejects(M(asha, "open_dispute", { p_order_id: id, p_reason: "x" }), 409, "dispute_open");
      assert.equal((await M(a.owner, "open_disputes", a.inst))[0].disputeId, disputeId);
      await rejects(M(b.owner, "open_disputes", a.inst), 404, "marketplace_not_found");
      assert.equal((await detail(a.owner, id)).messages.length, 2, "now the operator can read the conversation");
      const close = (who, resolution, refund) => M(who, "close_dispute", { p_dispute_id: disputeId, p_resolution: resolution, p_refund_minor: refund });
      await rejects(close(asha, "no", 0), 403, "not_your_step");
      await rejects(close(b.owner, "no", 0), 404, "order_not_found");
      await rejects(close(a.owner, " ", 0), 400, "reason_required");
      await rejects(close(a.owner, "All back", 66667), 422, "refund_too_high");
      await close(a.owner, "Half the price of one chair", 16667);
      await rejects(close(a.owner, "again", 1), 422, "dispute_closed");
      assert.equal((await detail(buyer, id)).refundAgreedMinor, 50000);
      assert.deepEqual(await owed(), [3750, 1000], "exactly what 499.99 would have earned");
    });

    await t.test("many small refunds return exactly the commission one large refund would", async () => {
      const one = await buy(other, chair, 1); await finish(asha, other, one);
      const start = await owed();
      for (let i = 0; i < 7; i += 1) {
        const { disputeId } = await M(other, "open_dispute", { p_order_id: one, p_reason: "part" });
        await M(a.owner, "close_dispute", { p_dispute_id: disputeId, p_resolution: "part", p_refund_minor: i < 6 ? 4999 : 33333 - 6 * 4999 });
      }
      const end = await owed();
      assert.deepEqual([start[0] - end[0], start[1] - end[1]], [2500, 667]);
      const sum = (await s.admin.query("SELECT sum(amount_minor)::int n FROM engine.ledger_entry WHERE order_id = $1", [one])).rows[0].n;
      assert.equal(sum, 0, "a fully refunded order leaves nothing owed");
    });

    await t.test("the marketplace repays a seller for its own coupon, even when the coupon makes the item free", async () => {
      await M(a.owner, "create_coupon", { ...a.inst, p_input: { code: "GIFT", kind: "percent", value: 10000, maxPerBuyer: 5 } });
      const before = (await accounts(bina)).sellers;
      assert.deepEqual(before, []);
      const free = await buy(buyer, lamp, 1, "GIFT"); await finish(bina, buyer, free);
      const [mine] = (await accounts(bina)).sellers;
      assert.deepEqual([mine.owedMinor, mine.couponsMinor], [-9999, 9999]);
      assert.equal((await accounts(bina)).saas, null, "a seller does not see what the marketplace owes");
      assert.equal(JSON.stringify(await accounts(bina)).includes("Asha"), false);
    });

    await t.test("settlements are recorded by the side that is owed, once", async () => {
      const settle = (who, member, amount, key) => M(who, "record_settlement", { ...a.inst, p_membership_id: member, p_amount_minor: amount, p_currency: "INR", p_reference: "NEFT 77", p_idempotency_key: key });
      await rejects(settle(asha, members.asha, 100, "settle-key-1"), 404, "account_not_found");
      await rejects(settle(a.owner, null, 100, "settle-key-1"), 404, "account_not_found");
      const [due] = await owed();
      assert.equal((await settle(a.owner, members.asha, due, "settle-key-1")).recorded, true);
      assert.equal((await settle(a.owner, members.asha, due, "settle-key-1")).recorded, false);
      await settle(decor, null, 500, "settle-key-2");
      assert.equal((await owed())[0], 0);
      assert.equal((await accounts(a.owner)).saas[0].settledMinor, 500);
    });

    await t.test("invoices are numbered without gaps, tax is inside the price, and refunds make credit notes", async () => {
      const issue = (who, o) => M(who, "issue_invoice", { p_order_id: o });
      await rejects(issue(asha, id), 422, "business_details_required");
      await M(asha, "save_business", { ...a.inst, p_input: { legalName: "Asha Crafts LLP", address: "Unit 4, Bhubaneswar", taxId: "21ABCDE1234F1Z5", prefix: "ac" } });
      await rejects(issue(buyer, id), 403, "not_your_step");
      const orders = [id]; for (let i = 0; i < 3; i += 1) { const o = await buy(other, chair, 1); await step(asha, o, "accepted"); orders.push(o); }
      const c2 = await s.as("authenticated", asha.id), c3 = await s.as("authenticated", asha.id);
      await Promise.all([issue(asha, orders[0]), c2.query("SELECT public.voiceup_engine_market_issue_invoice($1)", [orders[1]]), c3.query("SELECT public.voiceup_engine_market_issue_invoice($1)", [orders[2]])]);
      await issue(asha, orders[3]);
      assert.equal((await issue(asha, orders[3])).replayed, true);
      const rows = (await s.admin.query("SELECT kind, number, label, document FROM engine.invoice ORDER BY kind DESC, number")).rows;
      assert.deepEqual(rows.map((r) => [r.kind, r.number]), [["invoice", 1], ["invoice", 2], ["invoice", 3], ["invoice", 4], ["credit_note", 1], ["credit_note", 2]]);
      assert.match(rows[0].label, /^AC\/\d{4}-\d{2}\/0001$/);
      for (const { document: d } of rows) { assert.equal(d.taxableMinor + d.taxMinor, d.totalMinor); assert.equal(d.taxableMinor, Math.round(d.totalMinor / 1.18)); }
      assert.equal((await detail(buyer, id)).invoices.length, 3);
      await assert.rejects(s.admin.query("DELETE FROM engine.invoice"), /append|immutable|not allowed/i);
    });

    await t.test("reviews: only after completion, once; sellers answer or report, only the operator hides, ratings follow", async () => {
      const review = (who, o, rating) => M(who, "review", { p_order_id: o, p_rating: rating, p_body: "Strong and well made" });
      const mod = (who, o, action, text = "note") => M(who, "moderate_review", { p_order_id: o, p_action: action, p_text: text });
      const pending = await buy(buyer, chair, 1);
      await rejects(review(buyer, pending, 5), 422, "review_after_completion");
      await rejects(review(asha, id, 5), 403, "not_your_step");
      await rejects(review(buyer, id, 6), 400, "invalid_review");
      await review(buyer, id, 2);
      await rejects(review(buyer, id, 5), 409, "already_reviewed");
      await finish(asha, buyer, pending); await review(buyer, pending, 5);
      const pub = async () => (await anon.query("SELECT public.voiceup_engine_market_listing($1) r", [chair.id])).rows[0].r;
      assert.deepEqual([(await pub()).rating, (await pub()).reviews.length, (await pub()).seller.reviews], [3.5, 2, 2]);
      assert.equal(JSON.stringify(await pub()).includes("Meera"), false, "a review never names the buyer");
      await rejects(mod(asha, id, "hide"), 422, "review_step_not_allowed");
      await rejects(mod(bina, id, "reply"), 404, "review_not_found");
      await mod(asha, id, "reply", "We replaced the chair"); await rejects(mod(asha, id, "reply", "x"), 422, "review_step_not_allowed");
      await mod(asha, id, "report", "Not about the product");
      assert.equal((await M(a.owner, "reviews", a.inst))[0].reported, "Not about the product");
      await mod(a.owner, id, "hide", "Personal data");
      assert.equal((await pub()).rating, 5);
      const find = async (f) => (await anon.query("SELECT public.voiceup_engine_market_browse('decor-a', $1) r", [JSON.stringify(f)])).rows[0].r.listings.map((l) => l.title);
      assert.deepEqual(await find({ minRating: 4 }), ["Teak chair"]);
      assert.deepEqual(await find({ q: "chair TEAK" }), ["Teak chair"], "words in any order");
      assert.deepEqual(await find({ q: "teak lamp" }), []);
      assert.deepEqual(await find({ seller: "Bina Lights" }), ["Brass lamp"]);
    });

    await t.test("counter-offers: only the buyer proposes, only that supplier sees and accepts, and an old offer cannot be used", async () => {
      const need = await M(buyer, "post_requirement", { ...a.inst, p_input: { title: "30 chairs", category: ["furniture"], territory: KH, quantity: 30, currency: "INR" }, p_idempotency_key: "need-key-01" });
      const quote = (who, price, revision = null) => M(who, "quote", { p_requirement_id: need.requirementId, p_price_minor: price, p_lead_days: 9, p_note: "", p_expected_revision: revision });
      const q = await quote(asha, 900000); await quote(bina, 950000);
      const counter = (who, price, revision = 1) => M(who, "counter", { p_quotation_id: q.quotationId, p_price_minor: price, p_note: "For cash", p_expected_revision: revision });
      await rejects(counter(other, 1), 404, "quotation_not_found");
      await rejects(counter(buyer, 900000), 422, "counter_not_lower");
      await counter(buyer, 850000);
      assert.equal((await M(asha, "counters", a.inst))[0].priceMinor, 850000);
      assert.deepEqual(await M(bina, "counters", a.inst), [], "a rival learns nothing");
      const accept = (who, revision) => M(who, "accept_counter", { p_quotation_id: q.quotationId, p_expected_revision: revision });
      await rejects(accept(bina, 1), 404, "quotation_not_found");
      await accept(asha, 1);
      await rejects(accept(asha, 2), 422, "no_counter_offer");
      const { orderId } = await M(buyer, "award", { p_requirement_id: need.requirementId, p_quotation_id: q.quotationId, p_quotation_revision: 2 });
      assert.equal((await detail(asha, orderId)).amountMinor, 850000);
      assert.ok((await M(bina, "notices", { ...a.inst, p_read_up_to: null })).notices.some((x) => x.kind === "quotation_declined"));
    });

    await t.test("reports: facts only, a seller sees only their own, and the SaaS owner sees totals without any trade", async () => {
      const from = new Date(Date.now() - 864e5).toISOString(), to = new Date(Date.now() + 864e5).toISOString();
      const report = (who, own = false, p = { p_from: from, p_to: to }) => M(who, "report", { ...a.inst, ...p, p_own: own });
      const all = await report(a.owner), mine = await report(asha, true);
      const truth = (await s.admin.query("SELECT count(*)::int n, sum(amount_minor)::int v FROM engine.trade_order")).rows[0];
      assert.deepEqual([all.orders, all.money[0].orderedMinor, all.requests.awarded], [truth.n, truth.v, 1]);
      assert.ok(mine.orders < all.orders && mine.requests === null);
      assert.ok(all.returnRate > 0 && all.returnRate < 1);
      const empty = await report(a.owner, false, { p_from: "2020-01-01T00:00:00Z", p_to: "2020-02-01T00:00:00Z" });
      assert.deepEqual([empty.orders, empty.repeatBuyerRate, empty.averageRating], [0, null, null], "nothing measured is not zero");
      await rejects(report(asha), 404, "marketplace_not_found");
      const saas = await decor.rpc("voiceup_engine_saas_report", { p_business_id: s.businessId, p_from: from, p_to: to });
      assert.deepEqual(saas.map((m) => m.name), ["a", "b"]);
      assert.equal(/Teak|Asha|Meera/.test(JSON.stringify(saas)), false);
      await rejects(a.owner.rpc("voiceup_engine_saas_report", { p_business_id: s.businessId, p_from: from, p_to: to }), 404, "business_not_found");
    });

    await t.test("no table can be read directly, and rollback refuses while records exist", async () => {
      const tables = (await s.admin.query("SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = relnamespace WHERE nspname = 'engine' AND relkind = 'r'")).rows.map((r) => r.relname);
      for (const table of tables) for (const c of [anon, buyer.client]) await assert.rejects(c.query(`SELECT * FROM engine.${table} LIMIT 1`), /permission denied/, table);
      const open = (await s.admin.query("SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = pronamespace WHERE nspname IN ('public', 'engine') AND proname ~ 'voiceup_engine|.' AND nspname || proname ~ 'engine' AND has_function_privilege('anon', p.oid, 'execute') ORDER BY 1")).rows.map((r) => r.proname);
      assert.deepEqual(open, ["voiceup_engine_market_answers", "voiceup_engine_market_areas", "voiceup_engine_market_articles", "voiceup_engine_market_browse", "voiceup_engine_market_bundles", "voiceup_engine_market_came_from", "voiceup_engine_market_cards", "voiceup_engine_market_collections", "voiceup_engine_market_count_visit", "voiceup_engine_market_facets", "voiceup_engine_market_fields", "voiceup_engine_market_gallery", "voiceup_engine_market_image", "voiceup_engine_market_listing", "voiceup_engine_market_media", "voiceup_engine_market_paper_file", "voiceup_engine_market_parts", "voiceup_engine_market_policies", "voiceup_engine_market_prices", "voiceup_engine_market_product", "voiceup_engine_market_promo_open", "voiceup_engine_market_promoted", "voiceup_engine_market_questions", "voiceup_engine_market_rates", "voiceup_engine_market_records", "voiceup_engine_market_related", "voiceup_engine_market_rental_days", "voiceup_engine_market_seller", "voiceup_engine_market_sellers", "voiceup_engine_market_selling", "voiceup_engine_market_service_notes", "voiceup_engine_market_service_ways", "voiceup_engine_market_site", "voiceup_engine_market_slots", "voiceup_engine_market_suggest", "voiceup_engine_market_supplied", "voiceup_engine_market_trending", "voiceup_engine_runtime"]);
      for (const m of ["20261224151000_engine_after_sales_finance", "20261224150000_engine_checkout_bookings"]) { await assert.rejects(s.admin.query(rollbackSql(m)), /rollback refused/); await s.admin.query("ROLLBACK"); }
    });
  } finally { await s.stop(); }
});

test("rollback restores exactly the previous schema, and the migrations apply again", { skip: nativeSkip, timeout: 170000 }, async () => {
  const s = await startCommerce({ apply: false });
  const { applyCommerce } = await import("./support/engineCommerce.mjs");
  try {
    const shape = async () => (await s.admin.query(`SELECT md5(string_agg(x, E'\\n' ORDER BY x)) h FROM (
      SELECT 'f ' || p.oid::regprocedure || md5(prosrc) || coalesce(p.proacl::text, '') x FROM pg_proc p JOIN pg_namespace n ON n.oid = pronamespace WHERE nspname = 'engine' OR proname LIKE 'voiceup_engine%'
      UNION ALL SELECT 'c ' || attrelid::regclass || attname || atttypid::regtype || attnotnull FROM pg_attribute JOIN pg_class c ON c.oid = attrelid JOIN pg_namespace n ON n.oid = relnamespace WHERE nspname = 'engine' AND attnum > 0 AND NOT attisdropped
      UNION ALL SELECT 't ' || tgrelid::regclass || tgname FROM pg_trigger t JOIN pg_class c ON c.oid = tgrelid JOIN pg_namespace n ON n.oid = relnamespace WHERE nspname = 'engine' AND NOT tgisinternal) q`)).rows[0].h;
    const before = await shape();
    await applyCommerce(s.admin);
    const after = await shape();
    assert.notEqual(before, after);
    for (const m of [...COMMERCE_MIGRATIONS].reverse()) await s.admin.query(rollbackSql(m));
    assert.equal(await shape(), before);
    await applyCommerce(s.admin);
    assert.equal(await shape(), after);
  } finally { await s.stop(); }
});
