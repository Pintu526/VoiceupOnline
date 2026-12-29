// "Who pays whom": complete in three languages, only the payments of the reader, and the same sum as the database.
import test from "node:test";
import assert from "node:assert/strict";
import { moneyCopy, translateMoney } from "../src/engine/saas/money/copy.ts";
import { shareOwed } from "../src/engine/saas/money/share.ts";
import { nativeSkip } from "./support/nativePg.mjs";
import { CONTACT, KH, OD, startCommerce } from "./support/engineCommerce.mjs";
import { answerOffer } from "./support/engineOffers.mjs";

test("the words are complete, and the same places are filled in every language", () => {
  const places = (x) => [...x.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
  for (const [key, row] of Object.entries(moneyCopy)) { assert.equal(row.length, 3, key); for (const x of row) { assert.ok(x.trim(), key); assert.equal(places(x), places(row[0]), key); } assert.match(row[1], /[ऀ-ॿ]|^\{/, key); assert.match(row[2], /[଀-୿]|^\{/, key); }
  const t = translateMoney("en"); assert.match(t("engine_what"), /no percentage of the orders/); assert.match(t("moves"), /does not collect or move/); assert.match(t("practice"), /no real money/);
  assert.equal(t("example", { s: "5", g: "₹1,000", d: "₹100", v: "₹50", b: "₹900", o: "₹45" }), "Example with 5%: goods ₹1,000, discount ₹100, delivery ₹50. Counted: ₹900. Owed: ₹45.");
});

test("what the words say is what the database counts: goods after discount, no delivery, less refunds, at completion", { skip: nativeSkip, timeout: 170_000 }, async () => {
  const c = await startCommerce(), { a, asha, buyer } = c, one = async (sql, args = []) => (await c.admin.query(sql, args)).rows;
  try {
    const plan = await a.owner.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "marketplace", p_issuer_id: a.installationId, p_input: { key: "five", name: "Five", priceMinor: 0, currency: "INR", interval: "month", commissionBps: 500, limits: { listings: 50 } } });
    const [m] = await one("SELECT f.membership_id id FROM engine.participant_profile f WHERE f.installation_id = $1 AND f.display_name = 'Asha Crafts'", [a.installationId]);
    await a.owner.rpc("voiceup_engine_commercial_subscribe_participant", { ...a.inst, p_membership_id: m.id, p_plan_id: plan.planId, p_rights: [{ territory: OD, category: [] }], p_start: "active" }); await answerOffer(asha, a.installationId);
    // The example on the screen, for real: goods 1,000 rupees, a 10% coupon of the seller, delivery 50 rupees.
    const M = (who, fn, args) => who.rpc(`voiceup_engine_market_${fn}`, args), listing = await c.offer(asha, { priceMinor: 100000 });
    await M(asha, "save_delivery", { ...a.inst, p_rules: [{ method: "delivery", territory: OD, feeMinor: 5000, etaDays: 2 }] }); await M(asha, "create_coupon", { ...a.inst, p_input: { code: "TENOFF", kind: "percent", value: 1000 } });
    await M(buyer, "set_cart", { p_listing_id: listing.id, p_variant_id: null, p_quantity: 1 }); const cart = await M(buyer, "cart", { ...a.inst, p_input: { territory: KH, coupon: "TENOFF" } }); assert.equal(cart.totalMinor, 95000);
    const [id] = (await M(buyer, "checkout", { ...a.inst, p_input: { territory: KH, contact: CONTACT, coupon: "TENOFF" }, p_seen_total_minor: 95000, p_idempotency_key: "who-pays-1" })).orders;
    const owed = async (account) => (await one("SELECT coalesce(sum(amount_minor), 0)::int n FROM engine.ledger_entry WHERE order_id = $1 AND account = $2", [id, account]))[0].n;
    await c.step(asha, id, "accepted"); await c.step(asha, id, "fulfilled"); assert.equal(await owed("seller"), 0, "nothing is owed before the order is completed");
    await c.step(buyer, id, "completed"); assert.equal(await owed("seller"), shareOwed(100000, 10000, 500)); assert.equal(await owed("seller"), 4500);
    const { disputeId } = await M(buyer, "open_dispute", { p_order_id: id, p_reason: "One leg is broken" }); await M(a.owner, "close_dispute", { p_dispute_id: disputeId, p_resolution: "Half back", p_refund_minor: 45000 }); assert.equal(await owed("seller"), 2250, "a refund takes its part of the percentage back");
  } finally { await c.stop(); }
});
