// Payments in test mode: a pretend company, real signatures, and the database deciding what was paid. No network, no real money.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { nativeSkip } from "./support/nativePg.mjs";
import { CONTACT, OD, startCommerce } from "./support/engineCommerce.mjs";
import { sameText } from "../src/engine/payments/contract.ts";
import { adapters, receiveNotice, sendWaiting } from "../src/engine/payments/gateway.ts";
import { razorpay } from "../src/engine/payments/razorpay.ts";
import { reconcile } from "../src/engine/payments/reconcile.ts";
import { payCopy } from "../src/engine/saas/pay/copy.ts";
import { simulatedCompany } from "../src/engine/payments/simulated.ts";

test("Razorpay requests and notices follow its documentation, and live keys are refused", async () => {
  const c = { keyId: "rzp_test_abcdef123456", keySecret: "shh", webhookSecrets: ["w"] }, r = razorpay.create({ amountMinor: 435500, currency: "INR", once: "0b6f0b9e-7a52-4a37-9b52-93f7f0f9a111" }, c);
  assert.equal(r.url, "https://api.razorpay.com/v1/orders"); assert.equal(r.headers.authorization, `Basic ${Buffer.from("rzp_test_abcdef123456:shh").toString("base64")}`); const body = JSON.parse(r.body); assert.deepEqual([body.amount, body.currency], [435500, "INR"]); assert.ok(body.receipt.length <= 40);
  assert.throws(() => razorpay.create({ amountMinor: 1, currency: "INR", once: "x" }, { ...c, keyId: "rzp_live_abcdef123456" }), /live_payments_not_enabled/);
  assert.equal(await razorpay.sign('{"a":1}', "w"), createHmac("sha256", "w").update('{"a":1}').digest("hex"));
  const paid = { event: "payment.captured", payload: { payment: { entity: { id: "pay_1", order_id: "order_1", amount: 5000, currency: "INR", email: "x@y.z", card: { last4: "1111" } } } } };
  assert.deepEqual(razorpay.read(paid), { kind: "payment.captured", providerRef: "order_1", paymentRef: "pay_1", amountMinor: 5000, currency: "INR" }); assert.equal(razorpay.read({ event: "payment.authorized" }).kind, "ignored"); assert.equal(razorpay.read({ event: "refund.processed", payload: { refund: { entity: { id: "rfnd_1", payment_id: "pay_1", amount: 5 } } } }).amountMinor, 5);
  assert.deepEqual(Object.keys(adapters), ["simulated", "razorpay"], "no other company is claimed"); assert.equal(sameText("abc", "abc"), true); assert.equal(sameText("abc", "abd"), false); assert.equal(sameText("abc", "abcd"), false);
});
test("the wording exists in three languages and says that this is a test", () => { for (const [k, r] of Object.entries(payCopy)) { assert.match(r[1], /[\u0900-\u097f]/, k); assert.match(r[2], /[\u0b00-\u0b7f]/, k); assert.equal(new Set(r.map((x) => (x.match(/\{\w+\}/g) ?? []).sort().join())).size, 1, k); } assert.match(payCopy.test[0], /No real money/); });
test("a statement is compared line by line", () => {
  const ours = [{ paymentRef: "p1", amountMinor: 100, currency: "INR", status: "succeeded", refunds: [{ providerRef: "r1", amountMinor: 40, status: "succeeded" }] }, { paymentRef: "p2", amountMinor: 200, currency: "INR", status: "succeeded", refunds: [] }, { paymentRef: null, amountMinor: 9, currency: "INR", status: "expired", refunds: [] }];
  const line = (kind, ref, amountMinor) => ({ kind, ref, amountMinor, currency: "INR" }); const r = reconcile([line("payment", "p1", 100), line("refund", "r1", 40), line("payment", "p1", 100), line("payment", "p9", 5)], ours);
  assert.equal(r.matched, 2); assert.deepEqual(r.differences.map((d) => [d.ref, d.problem]), [["p1", "twice-on-statement"], ["p9", "not-in-our-record"], ["p2", "not-on-statement"]]); assert.equal(reconcile([line("payment", "p1", 99)], ours).differences[0].problem, "amount-differs");
});
test("no page can reach the code that handles payment secrets", () => {
  const files = readdirSync(new URL("../src", import.meta.url), { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !/engine[\\/](payments|ai)[\\/]/.test(f));
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(`../src/${f.replace(/\\/g, "/")}`, import.meta.url), "utf8"), /engine\/payments\/|\.\.\/payments\//, f);
});

test("payments", { skip: nativeSkip, timeout: 170000 }, async (t) => {
  const s = await startCommerce(), { a, b, asha, buyer, other, admin } = s, service = await s.as("service_role"), company = simulatedCompany(), SECRET = "simulated-webhook-secret";
  let answer = company.fetch; const g = { rpc: async (name, args) => { const k = Object.keys(args); return (await service.query(`SELECT public.${name}(${k.map((x, i) => `${x} => $${i + 1}`).join(", ")}) r`, k.map((x) => x === "p_data" ? JSON.stringify(args[x]) : args[x]))).rows[0].r; }, secrets: (n) => n === "ENGINE_PAY_TEST" ? { keySecret: "k", webhookSecrets: [SECRET, "the-secret-before"] } : undefined, fetch: (...x) => answer(...x) };
  const no = (p, status, code) => assert.rejects(p, (e) => { assert.equal(e.code, `EN${status}`, e.message); if (code) assert.equal(e.message, code); return true; });
  const M = (who, fn, args) => who.rpc(`voiceup_engine_market_${fn}`, args), account = (who, inst, input) => who.rpc("voiceup_engine_save_payment_account", { p_installation_id: inst, p_business_id: null, p_input: input });
  let n = 0; const chair = await s.offer(asha, { stock: 500, priceMinor: 100000 }); await M(asha, "save_delivery", { ...a.inst, p_rules: [{ method: "delivery", territory: OD, feeMinor: 5000, etaDays: 3 }] });
  const order = async (who = buyer) => { await M(who, "set_cart", { p_listing_id: chair.id, p_variant_id: null, p_quantity: 1 }); return (await M(who, "checkout", { ...a.inst, p_input: { territory: OD, contact: CONTACT }, p_seen_total_minor: 105000, p_idempotency_key: `pay-order-${n += 1}` })).orders[0]; };
  const start = (id, who = buyer, key = `pay-start-${n += 1}`) => M(who, "start_payment", { p_order_id: id, p_idempotency_key: key }), options = (id, who = buyer) => M(who, "pay_options", { p_order_id: id });
  const row = async (id) => (await admin.query("SELECT * FROM engine.payment_intent WHERE intent_id = $1", [id])).rows[0], paid = async (id) => Number((await admin.query("SELECT coalesce(sum(CASE kind WHEN 'received' THEN amount_minor ELSE -amount_minor END), 0) x FROM engine.order_payment WHERE order_id = $1", [id])).rows[0].x);
  const tell = async (notice, { secret = SECRET, event, to } = {}) => { const m = await company.notice(notice, secret, event); return receiveNotice(g, to ?? acc.paymentAccountId, m.raw, m.headers); };
  const captured = async (i, over = {}) => { const r = await row(i.intentId); return { kind: "payment.captured", providerRef: r.provider_ref, paymentRef: `sim_pay_${i.intentId.slice(0, 8)}`, amountMinor: Number(r.amount_minor), currency: r.currency, ...over }; };
  let acc;
  try {
    await t.test("only the owner sets up a company, only in test mode, and no secret is accepted or stored", async () => {
      const id = await order(); await no(start(id), 422, "online_payment_off"); assert.equal((await options(id)).online, null);
      for (const who of [asha, buyer, b.owner, s.decor]) await no(account(who, a.installationId, { provider: "simulated", secretName: "ENGINE_PAY_TEST" }), 404);
      await no(account(a.owner, a.installationId, { provider: "simulated", secretName: "ENGINE_PAY_TEST", mode: "live" }), 422, "live_payments_not_enabled"); await no(account(a.owner, a.installationId, { provider: "razorpay", keyId: "rzp_live_abcdefgh", secretName: "ENGINE_PAY_RZP" }), 400); await no(account(a.owner, a.installationId, { provider: "simulated", secretName: "sk_live_secret" }), 400); await no(account(a.owner, a.installationId, { provider: "simulated", secretName: "ENGINE_PAY_TEST", keySecret: "x" }), 400);
      await assert.rejects(admin.query("UPDATE engine.payment_account SET mode = 'live'").then(() => admin.query("INSERT INTO engine.payment_account (installation_id, provider, mode, secret_name, created_by) VALUES ($1, 'simulated', 'live', 'ENGINE_PAY_X', $2)", [a.installationId, a.owner.id])), /payment_account_mode_check/);
      acc = await account(a.owner, a.installationId, { provider: "simulated", secretName: "ENGINE_PAY_TEST" }); assert.deepEqual((await options(id)).online, { provider: "simulated", mode: "test" });
    });
    await t.test("a payment: asked once, sent once, and credited only by a genuine notice", async () => {
      const id = await order(), i = await start(id), again = await start(id); assert.equal(i.intentId, again.intentId); assert.equal(i.amountMinor, 105000, "the server decides the amount, delivery included"); await no(start(id, other), 404); await no(start(id, asha), 403);
      assert.deepEqual(await sendWaiting(g), { sent: 1, later: 0, refused: 0 }); assert.deepEqual(await sendWaiting(g), { sent: 0, later: 0, refused: 0 }); assert.equal((await row(i.intentId)).status, "pending");
      const notice = await captured(i); assert.deepEqual(await tell(notice, { secret: "guess" }), { status: 401, result: "bad_signature" }); const m = await company.notice(notice, SECRET); assert.equal((await receiveNotice(g, acc.paymentAccountId, m.raw.replace("105000", "1"), m.headers)).status, 401, "one changed digit"); assert.equal((await receiveNotice(g, acc.paymentAccountId, m.raw, new Headers())).status, 401); assert.equal((await tell(notice, { to: "00000000-0000-4000-8000-000000000000" })).status, 404); assert.equal(await paid(id), 0);
      const results = await Promise.all([1, 2, 3].map(() => receiveNotice(g, acc.paymentAccountId, m.raw, m.headers))); assert.deepEqual(results.map((r) => r.result).sort(), ["applied", "duplicate", "duplicate"]); assert.equal(await paid(id), 105000);
      assert.equal((await tell(notice)).result, "already", "the same payment under a new event number"); assert.equal(await paid(id), 105000); assert.equal((await tell({ kind: "payment.failed", providerRef: notice.providerRef, reason: "late" })).result, "ignored"); assert.equal((await options(id)).dueMinor, 0); await no(start(id), 422, "nothing_to_pay");
      const two = await order(), j = await start(two); await sendWaiting(g); const data = await captured(j), clients = await Promise.all([1, 2, 3, 4].map(() => s.as("service_role")));
      const told = await Promise.all(clients.map((c, n) => c.query("SELECT public.voiceup_engine_payment_event($1, $2, 'payment.captured', $3) r", [acc.paymentAccountId, n < 2 ? "same-event" : `other-${n}`, JSON.stringify(data)]).then((r) => r.rows[0].r))); assert.equal(told.filter((r) => r === "applied").length, 1, told.join()); assert.equal(await paid(two), 105000, "four servers told at once credit it once");
      const seen = await M(buyer, "order", { p_order_id: id }); assert.deepEqual(seen.payments.map((p) => [p.kind, p.method, p.amountMinor]), [["received", "online", 105000]]);
      const { rows } = await admin.query("SELECT detail FROM engine.payment_event"); for (const r of rows) assert.deepEqual(Object.keys(r.detail).filter((k) => !["providerRef", "paymentRef", "refundRef", "amountMinor", "currency"].includes(k)), []);
    });
    await t.test("a wrong amount or currency credits nothing and asks for a person; the old webhook secret still works", async () => {
      const id = await order(), i = await start(id); await sendWaiting(g); assert.equal((await tell(await captured(i, { amountMinor: 100 }))).result, "mismatch"); assert.equal((await row(i.intentId)).status, "review"); assert.equal(await paid(id), 0);
      const j = await start(id); assert.notEqual(j.intentId, i.intentId); await sendWaiting(g); assert.equal((await tell(await captured(j, { currency: "USD" }))).result, "mismatch"); const k = await start(id); await sendWaiting(g); assert.equal((await tell(await captured(k), { secret: "the-secret-before" })).result, "applied"); assert.equal(await paid(id), 105000);
      assert.equal((await tell({ kind: "payment.captured", providerRef: "nobody", paymentRef: "p", amountMinor: 5, currency: "INR" })).result, "unknown"); assert.equal((await tell({ kind: "payment.captured", providerRef: "", paymentRef: "p", amountMinor: 5, currency: "INR" })).status, 400);
    });
    await t.test("a failed try may be tried again; no answer is asked again later; a clear no is final", async () => {
      const id = await order(), i = await start(id); answer = async () => { throw new Error("network"); }; assert.equal((await sendWaiting(g)).later, 1); assert.equal((await row(i.intentId)).status, "created"); assert.equal((await sendWaiting(g)).later, 0, "not at once"); answer = async () => new Response("", { status: 503 }); await admin.query("UPDATE engine.payment_intent SET next_try_at = now() WHERE intent_id = $1", [i.intentId]); assert.equal((await sendWaiting(g)).later, 1);
      answer = company.fetch; await admin.query("UPDATE engine.payment_intent SET next_try_at = now() WHERE intent_id = $1", [i.intentId]); assert.equal((await sendWaiting(g)).sent, 1); assert.equal((await tell({ kind: "payment.failed", providerRef: (await row(i.intentId)).provider_ref, reason: "BAD_REQUEST" })).result, "noted"); assert.equal((await options(id)).latest.problem, "BAD_REQUEST"); assert.equal((await tell(await captured(i))).result, "applied"); assert.equal(await paid(id), 105000);
      const x = await start(await order()); answer = async () => new Response("{}", { status: 400 }); assert.equal((await sendWaiting(g)).refused, 1); assert.equal((await row(x.intentId)).status, "failed"); answer = company.fetch;
    });
    await t.test("money that should not have come goes back by itself: twice paid, cancelled, or already paid in cash", async () => {
      const back = async (id) => (await options(id)).refunds.map((r) => [r.amountMinor, r.reason]); let id = await order(), i = await start(id); await sendWaiting(g); await tell(await captured(i)); assert.equal((await tell(await captured(i, { paymentRef: "second_payment" }))).result, "extra"); assert.deepEqual(await back(id), [[105000, "paid_twice"]]); assert.equal(await paid(id), 105000);
      id = await order(); i = await start(id); await sendWaiting(g); await s.step(buyer, id, "cancelled"); assert.equal((await tell(await captured(i))).result, "applied"); assert.deepEqual(await back(id), [[105000, "order_cancelled"]]); assert.equal(await paid(id), 0);
      id = await order(); i = await start(id); await sendWaiting(g); await M(asha, "record_payment", { p_order_id: id, p_kind: "received", p_amount_minor: 60000, p_method: "cash", p_reference: "", p_idempotency_key: "cash-in-hand" }); await tell(await captured(i)); assert.deepEqual(await back(id), [[60000, "more_than_due"]]); assert.equal(await paid(id), 105000);
      id = await order(); i = await start(id); await sendWaiting(g); await admin.query("UPDATE engine.payment_intent SET expires_at = now() - interval '1 minute' WHERE intent_id = $1", [i.intentId]); await sendWaiting(g); assert.equal((await row(i.intentId)).status, "expired"); assert.equal((await tell(await captured(i))).result, "applied", "late money is still the buyer's payment"); assert.equal(await paid(id), 105000);
      const sent = await sendWaiting(g); assert.equal(sent.later + sent.refused, 0); 
    });
    await t.test("refunds: only what was agreed, within what was paid, recorded when the company confirms", async () => {
      const id = await order(), i = await start(id); await sendWaiting(g); await tell(await captured(i)); const refund = (amount, key = "refund-key-1", who = asha) => M(who, "refund_online", { p_order_id: id, p_amount_minor: amount, p_idempotency_key: key }); await no(refund(1000), 422, "refund_too_high");
      await s.step(asha, id, "accepted"); await s.step(asha, id, "fulfilled"); await M(buyer, "open_dispute", { p_order_id: id, p_reason: "scratched" }); const [d] = await M(a.owner, "open_disputes", a.inst); await M(a.owner, "close_dispute", { p_dispute_id: d.disputeId, p_resolution: "part back", p_refund_minor: 30000 });
      await no(refund(1, "refund-key-0", buyer), 403); await no(refund(30001), 422); await refund(20000); assert.equal((await refund(20000)).replayed, true); await no(refund(10001, "refund-key-2"), 422); await refund(10000, "refund-key-2"); await sendWaiting(g);
      const { rows } = await admin.query("SELECT provider_ref, amount_minor FROM engine.payment_refund WHERE intent_id = $1 ORDER BY amount_minor", [i.intentId]); assert.equal(await paid(id), 105000); for (const r of rows) { const x = { kind: "refund.processed", refundRef: r.provider_ref, paymentRef: "p", amountMinor: Number(r.amount_minor) }; assert.equal((await tell(x)).result, "applied"); assert.equal((await tell(x)).result, "already"); } assert.equal(await paid(id), 75000); assert.equal((await options(id)).dueMinor, 0); await no(refund(1, "refund-key-3"), 422);
    });
    await t.test("the practice service pays and returns for the two people of the order only, and tells nobody else anything", async () => {
      const { practisePayment } = await import("../src/engine/payments/practice.ts"), service = await s.as("service_role"), serviceRpc = async (n, args) => { const k = Object.keys(args); return (await service.query(`SELECT public.${n}(${k.map((x, i) => `${x} => $${i + 1}`).join(", ")}) r`, k.map((x) => args[x] !== null && typeof args[x] === "object" ? JSON.stringify(args[x]) : args[x]))).rows[0].r; };
      const act = (who, orderId, result) => practisePayment({ userRpc: (n, args) => who.rpc(n, args), serviceRpc }, { orderId, result }), id = await order(); await start(id);
      assert.deepEqual((await act(buyer, id, "failed")).body.results, ["noted"]); assert.equal(await paid(id), 0); assert.equal((await act(asha, id, "captured")).status, 403); await no(act(b.owner, id, "captured"), 404); assert.equal((await act(buyer, id, "stolen")).status, 400); assert.equal((await act(buyer, "x", "captured")).status, 400);
      const both = await Promise.all([act(buyer, id, "captured"), act(buyer, id, "captured")].map((p) => p.then((r) => r.body.results))); assert.equal(both.flat().filter((r) => r === "applied").length, 1); assert.equal(await paid(id), 105000); assert.deepEqual((await act(buyer, id, "captured")).body.results, []);
      const other = await order(), j = await start(other); await act(buyer, other, "captured"); await s.step(buyer, other, "cancelled"); void j; assert.deepEqual((await act(asha, id, "returned")).body.results, []);
      await no(buyer.rpc("voiceup_engine_payment_practice", { p_order_id: id }), 403).catch((e) => { assert.match(String(e.message), /42501|permission/); });
    });
    await t.test("cash on delivery: the seller offers it up to an amount, and the buyer may choose it for a delivery", async () => {
      const id = await order(), choose = (who = buyer) => M(who, "choose_cod", { p_order_id: id }); await no(choose(), 422, "cod_not_offered"); await no(M(buyer, "save_cod", { ...a.inst, p_most_minor: 5 }), 403); await M(asha, "save_cod", { ...a.inst, p_most_minor: 100000 }); await no(choose(), 422); await M(asha, "save_cod", { ...a.inst, p_most_minor: 200000 }); assert.equal((await options(id)).cashOnDelivery, true); await no(choose(other), 404); await choose(); assert.equal((await options(id, asha)).chosen, "cash_on_delivery");
      await M(asha, "record_payment", { p_order_id: id, p_kind: "received", p_amount_minor: 105000, p_method: "cash_on_delivery", p_reference: "", p_idempotency_key: "cod-paid-01" }); assert.equal((await options(id)).dueMinor, 0);
    });
    await t.test("a marketplace pays its licence online: one period per payment, and only for its own", async () => {
      const pay = (who, id, key) => who.rpc("voiceup_engine_commercial_start_payment", { p_subscription_id: id, p_idempotency_key: key }), sub = async () => (await admin.query("SELECT subscription_id id, status, period_end, agreed_price_minor FROM engine.commercial_subscription WHERE installation_id = $1 AND membership_id IS NULL", [a.installationId])).rows[0], one = await sub();
      await no(pay(a.owner, one.id, "licence-pay-1"), 422, "online_payment_off"); const biz = await s.decor.rpc("voiceup_engine_save_payment_account", { p_installation_id: null, p_business_id: s.businessId, p_input: { provider: "simulated", secretName: "ENGINE_PAY_TEST" } }); await no(pay(b.owner, one.id, "licence-pay-1"), 404); await no(pay(buyer, one.id, "licence-pay-1"), 404);
      const i = await pay(a.owner, one.id, "licence-pay-1"); assert.equal(i.amountMinor, 499900); await sendWaiting(g); const m = await captured(i); assert.equal((await tell(m, { to: acc.paymentAccountId })).result, "unknown", "another account's notice pays nothing here"); assert.equal((await tell(m, { to: biz.paymentAccountId })).result, "applied"); assert.equal((await tell(m, { to: biz.paymentAccountId })).result, "already");
      const after = await sub(); assert.equal(after.status, "active"); const base = one.status === "active" ? new Date(one.period_end) : new Date(); const months = (after.period_end - base) / 86400000; assert.ok(months > 27 && months < 32, `${months} days`);
    });
    await t.test("switching companies keeps old payments whole; the owner's record matches the statement; others see nothing", async () => {
      const id = await order(), i = await start(id); await sendWaiting(g); const old = acc.paymentAccountId, next = await account(a.owner, a.installationId, { provider: "razorpay", keyId: "rzp_test_abcdef123456", secretName: "ENGINE_PAY_TEST" }); assert.equal((await tell(await captured(i), { to: old })).result, "applied"); assert.equal(await paid(id), 105000); assert.equal((await start(await order())).provider, "razorpay"); void next;
      const book = await a.owner.rpc("voiceup_engine_payments", { p_installation_id: a.installationId, p_business_id: null }), done = book.payments.filter((p) => p.status === "succeeded"); assert.deepEqual(reconcile(done.flatMap((p) => [{ ref: p.paymentRef, kind: "payment", amountMinor: p.amountMinor, currency: p.currency }, ...p.refunds.filter((r) => r.status === "succeeded").map((r) => ({ ref: r.providerRef, kind: "refund", amountMinor: r.amountMinor, currency: p.currency }))]), book.payments).differences, []);
      for (const who of [asha, buyer, b.owner, s.decor]) await no(who.rpc("voiceup_engine_payments", { p_installation_id: a.installationId, p_business_id: null }), 404); for (const f of ["payment_work()", `payment_event('${old}', 'x', 'payment.captured', '{}')`, `payment_account_secret('${old}')`]) await assert.rejects(a.owner.client.query(`SELECT public.voiceup_engine_${f}`), /permission denied/);
      await assert.rejects(admin.query(readFileSync(new URL("../supabase/rollbacks/20261224162000_engine_payments.rollback.sql", import.meta.url), "utf8")), /rollback refused/); await admin.query("ROLLBACK");
    });
  } finally { await s.stop(); }
});
