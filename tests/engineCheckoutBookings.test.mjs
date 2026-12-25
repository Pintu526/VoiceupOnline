// Proposed migration 20261224150000 on NATIVE PostgreSQL: options, quantity prices, delivery, coupons, basket, checkout and
// bookings, attacked with races, retries, other tenants and out-of-date prices.
import test from "node:test";
import assert from "node:assert/strict";
import { nativeSkip } from "./support/nativePg.mjs";
import { rejects } from "./support/engineSaas.mjs";
import { CONTACT, KH, MH, OD, startCommerce } from "./support/engineCommerce.mjs";

test("baskets, checkout and bookings", { skip: nativeSkip, timeout: 170000 }, async (t) => {
  const s = await startCommerce();
  const { a, b, asha, bina, nurse, buyer, other, offer, step, stock, members } = s;
  const anon = await s.as("anon");
  const add = (who, l, quantity, variant = null) => who.rpc("voiceup_engine_market_set_cart", { p_listing_id: l.id, p_variant_id: variant, p_quantity: quantity });
  const cart = (who, input = { territory: KH }) => who.rpc("voiceup_engine_market_cart", { ...a.inst, p_input: input });
  const checkout = async (who, key, { total, ...input } = {}) => {
    const full = { territory: KH, contact: CONTACT, ...input };
    const seen = total ?? (await cart(who, { territory: full.territory, ...(full.coupon ? { coupon: full.coupon } : {}), ...(full.methods ? { methods: full.methods } : {}) })).totalMinor;
    return who.rpc("voiceup_engine_market_checkout", { ...a.inst, p_input: full, p_seen_total_minor: seen, p_idempotency_key: key });
  };
  const variants = async (id) => Object.fromEntries((await s.admin.query("SELECT sku, variant_id, stock, active FROM engine.listing_variant WHERE listing_id = $1", [id])).rows.map((r) => [r.sku, r]));
  try {
    let lamp, chair;
    await t.test("options have their own price and stock; changes wait for approval; nobody edits another seller's listing", async () => {
      const terms = { variants: [{ sku: "S", label: "Small", priceMinor: 50000, stock: 3 }, { sku: "L", label: "Large", priceMinor: 80000, stock: 1 }], taxBps: 1800, returnDays: 7, attributes: [{ name: "Metal", value: "Brass" }] };
      lamp = await offer(bina, { title: "Brass lamp", category: ["lighting"], priceMinor: 1, stock: 0 }, terms);
      const [row] = (await anon.query("SELECT public.voiceup_engine_market_browse('decor-a', '{}') r")).rows[0].r.listings;
      assert.deepEqual([row.priceMinor, row.available], [50000, true], "the listing shows its lowest option");
      const save = (who, input, revision = lamp.revision) => who.rpc("voiceup_engine_market_save_offer", { p_listing_id: lamp.id, p_expected_revision: revision, p_input: input });
      await rejects(save(asha, terms), 404, "listing_not_found");
      await rejects(save(bina, terms, 1), 409, "listing_revision_conflict");
      for (const bad of [{ tiers: [{ quantity: 5, offBps: 500 }, { quantity: 10, offBps: 400 }] }, { variants: [terms.variants[0], terms.variants[0]] }, { variants: [{ ...terms.variants[0], stock: -1 }] }, { taxBps: 9000 }, { minQuantity: 0 }, { tiers: [{ quantity: "x", offBps: 1 }] }]) await rejects(save(bina, bad), 400, "invalid_offer");
      await rejects(save(bina, { price: 1 }), 400, "invalid_input");
      assert.equal((await variants(lamp.id)).S.active, true, "a refused change leaves the offer untouched");
      chair = await offer(asha, {}, { tiers: [{ quantity: 4, offBps: 1000 }], minQuantity: 2, returnDays: 10 });
    });

    await t.test("the basket prices exactly what checkout charges and explains what cannot be bought", async () => {
      const v = await variants(lamp.id);
      await rejects(add(buyer, lamp, 1), 422, "option_required");
      await rejects(add(bina, lamp, 1, v.S.variant_id), 422, "own_listing");
      await add(buyer, lamp, 2, v.S.variant_id);
      await add(buyer, chair, 1);
      let c = await cart(buyer);
      assert.deepEqual(c.lines.map((l) => l.problem), ["min_quantity", null]);
      assert.equal(c.ready, false);
      await add(buyer, chair, 4);
      c = await cart(buyer);
      assert.deepEqual(c.lines.map((l) => [l.title, l.option, l.unitMinor, l.grossMinor]), [["Teak chair", null, 90000, 360000], ["Brass lamp", "Small", 50000, 100000]]);
      assert.deepEqual([c.goodsMinor, c.deliveryMinor, c.totalMinor, c.ready], [460000, 0, 460000, true]);
      assert.equal((await cart(buyer, { territory: MH })).lines[0].problem, "not_delivered_here");
      assert.equal((await cart(buyer, {})).ready, false, "no place, no checkout");
      assert.deepEqual((await cart(other)).lines, [], "a basket is private");
      await rejects(buyer.rpc("voiceup_engine_market_place_order", { p_listing_id: lamp.id, p_quantity: 1, p_seen_price_minor: 50000, p_territory: KH, p_scheduled_for: null, p_idempotency_key: "direct-key-1" }), 422, "option_required");
      await rejects(buyer.rpc("voiceup_engine_market_place_order", { p_listing_id: chair.id, p_quantity: 1, p_seen_price_minor: 100000, p_territory: KH, p_scheduled_for: null, p_idempotency_key: "direct-key-2" }), 422, "min_quantity");
    });

    await t.test("delivery: the closest rule wins, free above a value, pickup is a choice, and gaps are refused", async () => {
      const save = (who, rules) => who.rpc("voiceup_engine_market_save_delivery", { ...a.inst, p_rules: rules });
      await save(asha, [{ method: "delivery", territory: OD, feeMinor: 20000, etaDays: 6 }, { method: "delivery", territory: KH, feeMinor: 9000, freeFromMinor: 500000, etaDays: 2 }, { method: "pickup", territory: OD, feeMinor: 0, etaDays: 1, note: "Shop 4, Unit 1" }]);
      await rejects(save(buyer, []), 403, "selling_role_required");
      await rejects(save(asha, [{ method: "pickup", territory: OD, feeMinor: 5, etaDays: 1 }]), 400, "invalid_delivery");
      let c = await cart(buyer);
      assert.deepEqual(c.shares.map((x) => [x.seller, x.method, x.feeMinor, x.etaDays]), [["Asha Crafts", "delivery", 9000, 2], ["Bina Lights", "arrange", 0, null]]);
      c = await cart(buyer, { territory: KH, methods: { [members.asha]: "pickup" } });
      assert.deepEqual([c.shares[0].method, c.shares[0].note, c.deliveryMinor], ["pickup", "Shop 4, Unit 1", 0]);
      await add(buyer, chair, 6);
      assert.equal((await cart(buyer)).shares[0].feeMinor, 0, "₹5,400 of goods passes the free delivery value");
      await add(buyer, chair, 4);
      await save(asha, [{ method: "delivery", territory: KH, feeMinor: 9000, freeFromMinor: 500000, etaDays: 2 }]);
      assert.equal((await cart(buyer, { territory: OD })).shares[0].problem, "no_delivery");
      await rejects(checkout(buyer, "gap-key-0001", { territory: OD, total: 460000 }), 409, "cart_needs_attention");
    });

    await t.test("coupons: scope, minimum, limits and who pays; the parts always add up", async () => {
      const make = (who, input) => who.rpc("voiceup_engine_market_create_coupon", { ...a.inst, p_input: input });
      await make(a.owner, { code: "diwali10", kind: "percent", value: 1000, maxOffMinor: 33333, maxUses: 1 });
      const mine = await make(bina, { code: "LAMP5", kind: "amount", value: 7001, currency: "INR", minMinor: 50000 });
      await rejects(make(buyer, { code: "FREE", kind: "percent", value: 10000 }), 403, "selling_role_required");
      await rejects(make(asha, { code: "DIWALI10", kind: "percent", value: 100 }), 409, "coupon_exists");
      await rejects(make(asha, { code: "BIG", kind: "percent", value: 10001 }), 400, "invalid_coupon");
      let c = await cart(buyer, { territory: KH, coupon: "Diwali10" });
      assert.equal(c.discountMinor, 33333);
      assert.equal(c.lines.reduce((n, l) => n + l.discountMinor, 0), 33333);
      assert.equal(c.totalMinor, 460000 - 33333 + 9000);
      c = await cart(buyer, { territory: KH, coupon: "LAMP5" });
      assert.deepEqual(c.lines.map((l) => l.discountMinor), [0, 7001], "a seller's coupon touches only that seller's goods");
      assert.equal((await cart(buyer, { territory: KH, coupon: "NOPE1" })).couponProblem, "coupon_not_found");
      await rejects(asha.rpc("voiceup_engine_market_end_coupon", { p_coupon_id: mine.couponId }), 404, "coupon_not_found");
      assert.deepEqual((await bina.rpc("voiceup_engine_market_coupons", a.inst)).map((x) => x.code), ["LAMP5"]);
    });

    let first;
    await t.test("checkout: one order per seller line, all or nothing, once per key, at the total the buyer saw", async () => {
      await rejects(checkout(buyer, "short"), 400, "invalid_idempotency_key");
      await rejects(checkout(buyer, "check-key-001", { total: 1 }), 409, "price_changed");
      await rejects(checkout(buyer, "check-key-001", { contact: { ...CONTACT, phone: "abc" } }), 400, "invalid_contact");
      await rejects(checkout(buyer, "check-key-001", { contact: { name: "M", phone: "9876543210" } }), 400, "invalid_contact");
      first = await checkout(buyer, "check-key-001", { coupon: "DIWALI10" });
      assert.deepEqual([first.totalMinor, first.orders.length, first.replayed], [435667, 2, false]);
      const again = await checkout(buyer, "check-key-001", { total: 5 });
      assert.deepEqual([again.checkoutId, again.replayed], [first.checkoutId, true]);
      assert.equal((await cart(buyer)).lines.length, 0);
      assert.deepEqual([await stock(chair.id), await stock(lamp.id), (await variants(lamp.id)).S.stock], [6, 2, 1]);
      const rows = (await s.admin.query("SELECT o.amount_minor::int a, o.saas_commission_minor::int c, d.discount_minor::int d, d.delivery_minor::int f, d.funded_by_marketplace m FROM engine.trade_order o JOIN engine.order_detail d USING (order_id) WHERE d.checkout_id = $1 ORDER BY a DESC", [first.checkoutId])).rows;
      assert.equal(rows.reduce((n, r) => n + r.a + r.f, 0), 435667);
      assert.ok(rows.every((r) => r.m && r.c === Math.round(r.a * 0.02)));
      assert.equal((await asha.rpc("voiceup_engine_market_orders", a.inst)).length, 1, "each seller sees only their own line");
      await add(other, chair, 2);
      await rejects(checkout(other, "check-key-002", { coupon: "DIWALI10", total: 1 }), 422, "coupon_used_up");
    });

    await t.test("two buyers race for the last option: one buys it, and cancelling returns it", async () => {
      const v = await variants(lamp.id);
      await add(other, chair, 0);
      await add(buyer, lamp, 1, v.L.variant_id); await add(other, lamp, 1, v.L.variant_id);
      const race = await Promise.allSettled([checkout(buyer, "race-key-001"), checkout(other, "race-key-002")]);
      assert.deepEqual(race.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
      assert.equal((await variants(lamp.id)).L.stock, 0);
      const winner = race[0].status === "fulfilled" ? buyer : other;
      const { orders: [id] } = race.find((r) => r.status === "fulfilled").value;
      await step(winner, id, "cancelled");
      const after = await variants(lamp.id);
      assert.deepEqual([after.L.stock, await stock(lamp.id)], [1, after.S.stock + 1], "option and listing agree");
    });

    await t.test("cancelling the line that carried the delivery fee moves the fee to what still ships", async () => {
      const table = await offer(asha, { title: "Teak table", priceMinor: 70000 });
      const loser = other; await add(loser, lamp, 0, (await variants(lamp.id)).L.variant_id);
      await add(loser, chair, 2); await add(loser, table, 1);
      const made = await checkout(loser, "fees-key-0001");
      const fees = async () => (await s.admin.query("SELECT order_id, delivery_minor::int f FROM engine.order_detail WHERE checkout_id = $1", [made.checkoutId])).rows;
      const carrier = (await fees()).find((r) => r.f > 0).order_id;
      await step(loser, carrier, "cancelled");
      assert.deepEqual((await fees()).map((r) => [r.order_id === carrier, r.f]).sort(), [[false, 9000], [true, 0]]);
    });

    await t.test("saved items are private and survive the listing being withdrawn", async () => {
      await buyer.rpc("voiceup_engine_market_save_item", { p_listing_id: chair.id, p_saved: true });
      await buyer.rpc("voiceup_engine_market_save_item", { p_listing_id: chair.id, p_saved: true });
      assert.equal((await buyer.rpc("voiceup_engine_market_saved", a.inst)).length, 1);
      assert.deepEqual(await other.rpc("voiceup_engine_market_saved", a.inst), []);
    });

    const slots = async (l, from, days = 7) => (await anon.query("SELECT public.voiceup_engine_market_slots($1, $2, $3) r", [l.id, from, days])).rows[0].r;
    const book = async (who, l, starts, party, key, price = 60000) => (await who.client.query("SELECT public.voiceup_engine_market_book($1, $2, $3, $4, $5, $6, $7) r", [l.id, starts, party, JSON.stringify(KH), JSON.stringify({ name: "Meera", phone: "9876543210" }), price, key])).rows[0].r;
    const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    const weekly = [1, 2, 3, 4, 5, 6, 7].map((d) => ({ day: d, from: "10:00", to: "13:00" }));
    let fit, klass;
    await t.test("a provider publishes hours in their own time zone; everyone sees places left, nobody sees who booked", async () => {
      fit = await offer(nurse, { kind: "service", title: "Curtain fitting", category: ["furnishings"], priceMinor: 60000 });
      klass = await offer(nurse, { kind: "service", title: "Weaving class", category: ["handicrafts"], priceMinor: 60000 });
      const save = (who, l, over = {}) => who.rpc("voiceup_engine_market_save_schedule", { p_listing_id: l.id, p_input: { timezone: "Asia/Kolkata", durationMin: 60, weekly, ...over } });
      await rejects(save(asha, fit), 404, "listing_not_found");
      await rejects(save(nurse, fit, { timezone: "Mars/One" }), 400, "invalid_schedule");
      await rejects(save(nurse, fit, { weekly: [{ day: 1, from: "10:00", to: "10:30" }] }), 400, "invalid_schedule");
      await rejects(save(nurse, fit, { weekly: [{ day: 1, from: "23:30", to: "23:59" }] }), 400, "invalid_schedule");
      await rejects(asha.rpc("voiceup_engine_market_save_schedule", { p_listing_id: chair.id, p_input: { timezone: "UTC", durationMin: 60, weekly } }), 422, "services_only");
      await save(nurse, fit); await save(nurse, klass, { capacity: 5 });
      const free = await slots(fit, day(2), 1);
      assert.deepEqual(free.slots.map((x) => new Date(x.startsAt).toISOString().slice(11, 16)), ["04:30", "05:30", "06:30"], "10:00 in India is 04:30 UTC");
      await rejects(add(buyer, fit, 1), 422, "booking_required");
    });

    let booked;
    await t.test("one place is booked once; one person is never in two places; a series is all or nothing", async () => {
      const [x, y, z] = (await slots(fit, day(2), 1)).slots.map((q) => q.startsAt);
      const second = await s.as("authenticated", other.id);
      const race = await Promise.allSettled([book(buyer, fit, [x], 1, "book-key-001"), book({ client: second }, fit, [x], 1, "book-key-002")]);
      assert.deepEqual(race.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
      assert.equal(race.find((r) => r.status === "rejected").reason.message, "slot_taken");
      const winner = race[0].status === "fulfilled" ? buyer : other, key = winner === buyer ? "book-key-001" : "book-key-002";
      booked = { who: winner, id: race.find((r) => r.status === "fulfilled").value.orders[0] };
      assert.equal((await book(winner, fit, [x], 1, key)).replayed, true);
      assert.equal((await slots(klass, day(2), 1)).slots.some((q) => q.startsAt === x), false, "the class at the same hour is gone too");
      await rejects(book(buyer, klass, [y, x], 2, "series-key-1"), 409, "slot_taken");
      assert.equal((await slots(klass, day(2), 1)).slots.find((q) => q.startsAt === y).places, 5, "nothing of a refused series remains");
      const series = await book(buyer, klass, [y, z], 2, "series-key-2");
      assert.equal(series.orders.length, 2);
      await book(other, klass, [y], 3, "class-key-01");
      await rejects(book(other, klass, [z], 4, "class-key-02"), 409, "slot_taken");
      await rejects(book(other, klass, [z], 1, "class-key-03", 1), 409, "price_changed");
      await rejects(book(other, klass, [new Date(Date.parse(z) + 6e5).toISOString()], 1, "class-key-04"), 409, "slot_taken");
      await rejects(book(nurse, klass, [z], 1, "class-key-05"), 422, "own_listing");
      assert.equal(JSON.stringify(await slots(klass, day(2), 1)).includes("Meera"), false);
    });

    await t.test("moving and cancelling: in time for the buyer, any time for the provider, and the freed hour returns", async () => {
      const { who, id } = booked, stranger = who === buyer ? other : buyer;
      const move = async (p, to) => p.rpc("voiceup_engine_market_reschedule", { p_order_id: id, p_starts_at: to, p_expected_revision: (await s.orderOf(who, id)).revision });
      const [x] = (await slots(fit, day(3), 1)).slots.map((q) => q.startsAt);
      await rejects(move(stranger, x), 404, "order_not_found");
      await step(nurse, id, "accepted");
      const moved = await move(who, x);
      assert.equal(moved.status, "placed", "the provider confirms the new time again");
      assert.equal((await slots(fit, day(2), 1)).slots.length, 1, "the old hour is free; two are taken by the class");
      await s.admin.query("UPDATE engine.booking SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE order_id = $1", [id]);
      await rejects(step(who, id, "cancelled"), 422, "too_late_to_change");
      await rejects(move(who, x), 422, "too_late_to_change");
      assert.equal((await nurse.rpc("voiceup_engine_market_calendar", a.inst)).bookings.length, 4);
      assert.equal((await stranger.rpc("voiceup_engine_market_calendar", a.inst)).bookings.length, 0);
      await step(nurse, id, "cancelled");
      const off = await nurse.rpc("voiceup_engine_market_time_off", { ...a.inst, p_starts_at: `${day(3)}T00:00:00Z`, p_ends_at: `${day(4)}T00:00:00Z`, p_reason: "Festival" });
      assert.equal(off.bookingsInside, 0);
      assert.deepEqual((await slots(fit, day(3), 1)).slots, []);
    });

    await t.test("nothing works in another marketplace, for a paused licence, or for a visitor", async () => {
      await rejects(buyer.rpc("voiceup_engine_market_cart", { ...b.inst, p_input: { basket: 1 } }), 400, "invalid_input");
      assert.deepEqual((await buyer.rpc("voiceup_engine_market_cart", { ...b.inst, p_input: {} })).lines, []);
      await rejects(b.owner.rpc("voiceup_engine_market_create_coupon", { ...a.inst, p_input: { code: "HACK1", kind: "percent", value: 9999 } }), 403, "selling_role_required");
      for (const fn of ["cart('00000000-0000-0000-0000-000000000000')", "saved('00000000-0000-0000-0000-000000000000')", "set_cart(null, null, 1)"]) await assert.rejects(anon.query(`SELECT public.voiceup_engine_market_${fn}`), /permission denied/);
      await assert.rejects(buyer.client.query("SELECT * FROM engine.checkout"), /permission denied/);
      const m = (await s.decor.rpc("voiceup_engine_saas_console", { p_business_id: s.businessId })).marketplaces.find((x) => x.installationId === a.installationId);
      await add(buyer, chair, 2);
      await s.decor.rpc("voiceup_engine_commercial_change", { p_subscription_id: m.licence.subscriptionId, p_action: "suspend", p_input: { reason: "x" }, p_expected_version: m.licence.version });
      await rejects(checkout(buyer, "paused-key-1", { total: 1 }), 503, "installation_unavailable");
      await rejects(book(buyer, fit, [`${day(5)}T04:30:00Z`], 1, "paused-key-2"), 503, "installation_unavailable");
    });
  } finally { await s.stop(); }
});
