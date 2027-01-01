import test from "node:test";
import assert from "node:assert/strict";
import { reconcileRecentPayments } from "../src/engine/payments/reconciliationService.ts";

const owner = { installationId: "00000000-0000-4000-8000-000000000001", businessId: null };
const line = { kind: "payment", ref: "p1", amountMinor: 100, currency: "INR" };
test("reconciliation uses the caller-scoped ledger and reports its limited scope", async () => {
  const rpc = async (name, args) => {
    assert.equal(name, "voiceup_engine_payments");
    assert.deepEqual(args, { p_installation_id: owner.installationId, p_business_id: null });
    return { payments: [{ paymentRef: "p1", amountMinor: 100, currency: "INR", status: "succeeded", refunds: [] }] };
  };
  assert.deepEqual(await reconcileRecentPayments(rpc, owner, [line, line]), { scope: "latest_200_only", matched: 1, differences: [{ ref: "p1", problem: "twice-on-statement", oursMinor: 100, theirsMinor: 100 }] });
  assert.equal((await reconcileRecentPayments(rpc, owner, [{ ...line, amountMinor: 99 }])).differences[0].problem, "amount-differs");
});
test("reconciliation rejects invalid input and propagates authorization failures", async () => {
  const deny = async () => { throw new Error("marketplace_not_found"); };
  await assert.rejects(reconcileRecentPayments(deny, owner, [line]), /marketplace_not_found/);
  await assert.rejects(reconcileRecentPayments(deny, { ...owner, businessId: owner.installationId }, [line]), /invalid_owner/);
  for (const bad of [{ ...line, amountMinor: -1 }, { ...line, currency: "inr" }, { ...line, ref: "" }]) await assert.rejects(reconcileRecentPayments(deny, owner, [bad]), /invalid_statement/);
});
