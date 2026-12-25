// Taking data away and bringing it in, on real PostgreSQL: each person gets all of their own and none of anyone else's.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeSkip } from "./support/nativePg.mjs";
import { CONTACT, MH, OD, startCommerce } from "./support/engineCommerce.mjs";
import { canonical, createExchangeClient, listingsFrom, openExport } from "../src/engine/saas/data/exchange.ts";
import { dataCopy } from "../src/engine/saas/data/copy.ts";
import { workflowTemplates } from "../src/engine/workflow/templates.ts";

const via = (who) => ({ rpc: (name, args) => who.rpc(name, args).then((data) => ({ data, error: null }), (error) => ({ data: null, error })) });
test("the wording exists in three languages", () => { for (const [k, r] of Object.entries(dataCopy)) { assert.match(r[1], /[\u0900-\u097f]/, k); assert.match(r[2], /[\u0b00-\u0b7f]/, k); assert.equal(new Set(r.map((x) => (x.match(/\{\w+\}/g) ?? []).sort().join())).size, 1, k); } });
test("data ownership", { skip: nativeSkip, timeout: 170000 }, async (t) => {
  const s = await startCommerce(), { a, b, asha, bina, nurse, buyer, other, admin } = s, take = (who) => createExchangeClient(via(who));
  const no = (p, status, code) => assert.rejects(p, (e) => { assert.equal(e.status ?? Number(e.code?.slice(2)), status, `${e.code} ${e.message}`); if (code) assert.equal(e.status ? e.code : e.message, code); return true; });
  try {
    // A small, complete trade in marketplace a, and one listing in marketplace b.
    const chair = await s.offer(asha, { stock: 50 }, { variants: [{ sku: "C-1", label: "Natural", priceMinor: 100000, stock: 30 }, { sku: "C-2", label: "Dark", priceMinor: 120000, stock: 20 }], tiers: [{ quantity: 3, offBps: 1000 }], minQuantity: 1, taxBps: 1800, returnDays: 7, attributes: [{ name: "Wood", value: "Teak" }] });
    const lamp = await s.offer(bina, { title: "Brass lamp", category: ["lighting"] }); await s.offer(nurse, { kind: "service", title: "Fitting", category: ["furniture"] });
    const { rows: [{ variant_id: v }] } = await admin.query("SELECT variant_id FROM engine.listing_variant WHERE sku = 'C-1'");
    const shop = async (who, contact) => { await who.rpc("voiceup_engine_market_set_cart", { p_listing_id: chair.id, p_variant_id: v, p_quantity: 1 }); await who.rpc("voiceup_engine_market_set_cart", { p_listing_id: lamp.id, p_variant_id: null, p_quantity: 1 });
      const pick = { territory: OD, methods: {} }, q = await who.rpc("voiceup_engine_market_cart", { ...a.inst, p_input: pick }); return who.rpc("voiceup_engine_market_checkout", { ...a.inst, p_input: { ...pick, contact }, p_seen_total_minor: q.totalMinor, p_idempotency_key: `shop-${who.id}` }); };
    for (const who of [asha, bina]) await who.rpc("voiceup_engine_market_save_delivery", { ...a.inst, p_rules: [{ method: "delivery", territory: OD, feeMinor: 0, etaDays: 3 }] });
    const mine = await shop(buyer, CONTACT), theirs = await shop(other, { ...CONTACT, name: "Private Person", phone: "+91 90000 00000", line1: "Secret Lane" });
    const chairOf = async (o) => (await admin.query("SELECT order_id FROM engine.trade_order WHERE order_id = ANY($1) AND listing_id = $2", [o.orders, chair.id])).rows[0].order_id;
    const one = await chairOf(mine), two = await chairOf(theirs); await buyer.rpc("voiceup_engine_market_send_message", { p_order_id: one, p_body: "Hello from the buyer" }); await other.rpc("voiceup_engine_market_send_message", { p_order_id: two, p_body: "A private matter" });
    for (const [title, budget, share] of [["Ten chairs", 777700, true], ["Hidden wish", 888800, false]]) await buyer.rpc("voiceup_engine_market_post_requirement", { ...a.inst, p_input: { title, details: "", category: ["furniture"], territory: OD, quantity: 10, currency: "INR", budgetMinor: budget, shareBudget: share }, p_idempotency_key: `need-${budget}` });
    const need = (await admin.query("SELECT requirement_id id FROM engine.buyer_requirement WHERE title = 'Ten chairs'")).rows[0].id; await asha.rpc("voiceup_engine_market_quote", { p_requirement_id: need, p_price_minor: 555500, p_lead_days: 5, p_note: "sealed" });
    await a.owner.rpc("voiceup_engine_market_save_workflow", { ...a.inst, p_definition: workflowTemplates[3], p_expected_revision: null });
    const files = {};
    await t.test("each person receives everything of their own, and a changed file is noticed", async () => {
      files.marketplace = await take(a.owner).exportAll("marketplace", a.installationId); files.asha = await take(asha).exportAll("seller", a.installationId); files.bina = await take(bina).exportAll("seller", a.installationId); files.buyer = await take(buyer).exportAll("buyer", a.installationId); files.business = await take(s.decor).exportAll("business", s.businessId);
      assert.deepEqual([files.marketplace.counts.listings, files.marketplace.counts.orders, files.marketplace.counts.workflows, files.marketplace.counts.requests], [3, 4, 1, 2]); assert.deepEqual([files.asha.counts.listings, files.asha.counts.orders, files.asha.counts.messages, files.asha.counts.quotations], [1, 2, 2, 1]); assert.deepEqual([files.buyer.counts.orders, files.buyer.counts.messages, files.buyer.counts.requests], [2, 1, 2]); assert.equal(files.business.counts.marketplaces, 2);
      for (const f of Object.values(files)) assert.equal((await openExport(JSON.stringify(f, null, 2))).ok, true);
      const bad = structuredClone(files.asha); bad.sections.orders[0].amountMinor += 1; assert.deepEqual(await openExport(JSON.stringify(bad)), { ok: false, reason: "changed" }); const cut = structuredClone(files.asha); cut.sections.orders.pop(); assert.equal((await openExport(JSON.stringify(cut))).reason, "changed"); assert.equal((await openExport("{}")).reason, "not-an-export"); assert.equal((await openExport("<html>")).reason, "not-an-export");
    });
    await t.test("nobody receives what is not theirs, and the file says what was left out", () => {
      const has = (f, text) => canonical(f.sections).includes(text), secrets = [CONTACT.line1, "Secret Lane", "Private Person", "90000 00000", "Hello from the buyer", "A private matter", "888800", "sealed"];
      for (const x of secrets) { assert.equal(has(files.marketplace, x), false, `marketplace has ${x}`); assert.equal(has(files.business, x), false, `business has ${x}`); }
      assert.ok(has(files.marketplace, "777700"), "a shared budget is not secret"); assert.ok(files.marketplace.withheld.includes("addresses"));
      for (const x of ["Secret Lane", "A private matter", "Private Person"]) assert.equal(has(files.buyer, x), false, x); assert.ok(has(files.buyer, CONTACT.line1) && has(files.buyer, "888800"));
      assert.equal(has(files.bina, "A private matter"), false); assert.equal(has(files.bina, "Teak chair"), false); assert.ok(has(files.asha, "Secret Lane"), "a seller needs the address to deliver"); assert.equal(has(files.business, "Teak chair"), false);
      for (const f of Object.values(files)) { const text = canonical(f.sections); for (const p of [buyer, other, asha, bina, a.owner, s.decor]) { assert.equal(text.includes(p.id), false, "no sign-in ids"); assert.equal(text.includes(p.accountId), false, "no account ids"); assert.equal(text.includes(p.email), false, "no email addresses"); } for (const word of ["creationKey", "sha256", "password", "token", "secret"]) assert.equal(new RegExp(`"[^"]*${word}[^"]*":`, "i").test(text), false, word); }
      assert.equal(new Set(files.marketplace.sections.orders.map((o) => o.buyer)).size, 2, "orders of one buyer can still be told apart"); 
    });
    await t.test("only the right person, only their own export, only for an hour, and every one is recorded", async () => {
      for (const who of [asha, buyer, b.owner, s.decor]) await no(take(who).exportAll("marketplace", a.installationId), 404, "nothing_to_export"); await no(take(nurse).exportAll("buyer", a.installationId), 404); await no(take(a.owner).exportAll("seller", a.installationId), 404); await no(take(a.owner).exportAll("business", s.businessId), 404);
      const page = (who, id, section = "orders") => who.rpc("voiceup_engine_export_page", { p_export_id: id, p_section: section, p_after: null }); await no(page(asha, files.marketplace.exportId), 404, "export_not_found"); await no(page(a.owner, files.marketplace.exportId, "messages"), 400, "unknown_section"); await no(page(a.owner, files.marketplace.exportId, "orders; drop table"), 400);
      await admin.query("ALTER TABLE engine.data_export DISABLE TRIGGER data_export_append_only"); await admin.query("UPDATE engine.data_export SET created_at = now() - interval '2 hours' WHERE export_id = $1", [files.asha.exportId]); await no(page(asha, files.asha.exportId), 404); await admin.query("ALTER TABLE engine.data_export ENABLE TRIGGER data_export_append_only"); await assert.rejects(admin.query("DELETE FROM engine.data_export"), /append_only/);
      assert.deepEqual((await take(a.owner).exports(a.installationId)).map((x) => [x.scope, x.mine]), [["marketplace", true]]); assert.equal((await take(bina).exports(a.installationId)).length, 1);
      const anon = await s.as("anon"); await assert.rejects(anon.query("SELECT public.voiceup_engine_market_export($1, 'marketplace')", [a.installationId]), /permission denied/);
    });
    await t.test("long sections arrive in pages without a gap or a repeat", async () => {
      await admin.query("INSERT INTO engine.trade_message (order_id, side, sender, body) SELECT $1, 'buyer', $2, 'n' || g FROM generate_series(1, 1203) g", [one, buyer.id]); const f = await take(buyer).exportAll("buyer", a.installationId);
      const bodies = f.sections.messages.map((m) => m.body); assert.equal(bodies.length, 1204); assert.equal(new Set(bodies).size, 1204); assert.equal(bodies.at(-1), "n1203");
    });
    await t.test("listings move to another marketplace: a trial changes nothing, duplicates are skipped, refusals name the row, and it can be undone", async () => {
      const list = listingsFrom(files.asha); assert.equal(list.length, 1); assert.equal(list[0].variants.length, 2); await b.join(asha, "product", "Asha West"); const go = (rows, trial, key = "import-0001", who = asha) => take(who).importListings(b.installationId, rows, trial, key), count = async () => (await admin.query("SELECT count(*)::int n FROM engine.listing WHERE installation_id = $1", [b.installationId])).rows[0].n;
      const outside = await go(list, true); assert.deepEqual([outside.refused, outside.rows[0].code], [1, "outside_marketplace_rights"]); assert.equal((await go(list, false)).applied, false); assert.equal(await count(), 0);
      const west = [{ ...list[0], territory: MH }, { ...list[0], territory: MH }, { ...list[0], title: "Bench", territory: MH }]; const trial = await go(west, true); assert.deepEqual([trial.applied, trial.new, trial.duplicates, trial.refused], [false, 2, 1, 0]); assert.equal(await count(), 0); assert.equal((await admin.query("SELECT count(*)::int n FROM engine.trade_event WHERE installation_id = $1 AND subject_type = 'listing'", [b.installationId])).rows[0].n, 0);
      const [x, y] = await Promise.all([go(west, false), go(west, false)]); assert.equal(x.importId, y.importId); assert.equal(await count(), 2); const { rows: [t1] } = await admin.query("SELECT t.tax_bps, (SELECT count(*)::int FROM engine.listing_variant v WHERE v.listing_id = l.listing_id) n, l.status FROM engine.listing l JOIN engine.listing_terms t USING (listing_id) WHERE l.title = 'Bench'"); assert.deepEqual(t1, { tax_bps: 1800, n: 2, status: "pending" });
      assert.equal((await go(west, true, "import-0002")).duplicates, 3); const broken = await go([...west, { kind: "product", title: "", priceMinor: "x" }, 5], true, "import-0003"); assert.equal(broken.refused, 2); await no(go([], true), 400); await no(asha.rpc("voiceup_engine_market_import", { p_installation_id: b.installationId, p_document: { schema: "other", listings: [] }, p_trial: true, p_idempotency_key: "import-0004" }), 400, "unknown_format"); assert.equal((await go(west, true, "import-0005", buyer)).refused, 3, "someone who may not sell can import nothing");
      await no(take(bina).undo(x.importId), 404); assert.equal((await take(asha).undo(x.importId)).withdrawn, 2); assert.equal((await take(asha).undo(x.importId)).withdrawn, 0); assert.equal((await take(asha).imports(b.installationId))[0].status, "undone");
    });
    await t.test("the rollback refuses while records exist", async () => { await assert.rejects(admin.query(readFileSync(new URL("../supabase/rollbacks/20261224161000_engine_data_ownership.rollback.sql", import.meta.url), "utf8")), /rollback refused/); await admin.query("ROLLBACK"); });
  } finally { await s.stop(); }
});
