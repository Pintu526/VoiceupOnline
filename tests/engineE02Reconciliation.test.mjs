import test from "node:test";
import assert from "node:assert/strict";
import { reconcileRecentPayments } from "../src/engine/payments/reconciliationService.ts";
import { reconcileTenantPayments } from "../src/engine/payments/reconciliationService.ts";

const owner = { installationId: "00000000-0000-4000-8000-000000000001", businessId: null };
const line = { kind: "payment", ref: "p1", amountMinor: 100, currency: "INR" };
test("reconciliation uses the caller-scoped ledger and reports its limited scope", async () => {
  const rpc = async (name, args) => {
    assert.equal(name, "voiceup_engine_payments");
    assert.deepEqual(args, { p_installation_id: owner.installationId, p_business_id: null });
    return { payments: [{ paymentRef: "p1", amountMinor: 100, currency: "INR", status: "succeeded", refunds: [] }] };
  };
  assert.deepEqual(await reconcileRecentPayments(rpc, owner, [line, line]), { scope: "latest_200_only", complete: false, warning: "Partial latest-200 page only. This result is not a complete tenant reconciliation.", matched: 1, differences: [{ ref: "p1", problem: "twice-on-statement", oursMinor: 100, theirsMinor: 100 }] });
  assert.equal((await reconcileRecentPayments(rpc, owner, [{ ...line, amountMinor: 99 }])).differences[0].problem, "amount-differs");
});
test("reconciliation rejects invalid input and propagates authorization failures", async () => {
  const deny = async () => { throw new Error("marketplace_not_found"); };
  await assert.rejects(reconcileRecentPayments(deny, owner, [line]), /marketplace_not_found/);
  await assert.rejects(reconcileRecentPayments(deny, { ...owner, businessId: owner.installationId }, [line]), /invalid_owner/);
  for (const bad of [{ ...line, amountMinor: -1 }, { ...line, currency: "inr" }, { ...line, ref: "" }]) await assert.rejects(reconcileRecentPayments(deny, owner, [bad]), /invalid_statement/);
});

test("complete reconciliation paginates 205 payments with stable snapshot and bounded pages", async () => {
  const payments = Array.from({ length: 205 }, (_, index) => ({
    paymentRef: `p${index}`, amountMinor: 100, currency: "INR", status: "succeeded", refunds: []
  }));
  const statement = payments.map((payment) => ({ kind: "payment", ref: payment.paymentRef, amountMinor: 100, currency: "INR" }));
  const calls = [];
  const result = await reconcileTenantPayments(async (cursor, limit) => {
    calls.push({ cursor, limit });
    const start = cursor ? Number(cursor) : 0;
    const page = payments.slice(start, start + limit);
    return { payments: page, nextCursor: start + limit < payments.length ? String(start + limit) : null, snapshotAt: "2027-01-01T00:00:00Z", complete: start + limit >= payments.length };
  }, statement, 100);
  assert.equal(result.complete, true);
  assert.equal(result.pages, 3);
  assert.equal(result.matched, 205);
  assert.deepEqual(calls.map((call) => call.limit), [100, 100, 100]);
});

test("partial reconciliation page cannot be represented as complete", async () => {
  await assert.rejects(reconcileTenantPayments(async () => ({
    payments: [], nextCursor: null, snapshotAt: "2027-01-01T00:00:00Z", complete: false
  }), []), /partial_page_missing_cursor/);
  await assert.rejects(reconcileTenantPayments(async () => ({
    payments: [], nextCursor: "x", snapshotAt: "2027-01-01T00:00:00Z", complete: true
  }), []), /complete_page_has_cursor/);
});
