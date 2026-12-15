import assert from "node:assert/strict";
import test from "node:test";
import { executiveSignatureMetrics } from "../src/pages/app/executiveMetrics.ts";

const signed = (id, fields = {}) => ({
  id, campaignId: "active", signedAt: "2026-12-15T09:00:00Z", status: "verified",
  source: "public", ...fields
});
const now = Date.parse("2026-12-15T12:00:00Z");

test("executive metrics isolate the active campaign, deduplicate identity, and reconcile evidence", () => {
  const mapped = { verificationState: "canonical_verified", sourceDataset: "india-lgd", canonicalNodeId: "node1" };
  const actual = executiveSignatureMetrics([
    signed("a", { locationReference: mapped }), signed("a", { locationReference: mapped }),
    signed("b", { locationReference: mapped, source: "scan", referredBy: "ref" }),
    signed("c", { locationReference: { ...mapped, verificationState: "manual" }, status: "pending" }),
    signed("other", { campaignId: "other", source: "scan" })
  ], "active", 7, now);
  assert.deepEqual([actual.total, actual.verified, actual.field, actual.referrals, actual.locations, actual.recent], [3, 2, 1, 1, 1, 3]);
  assert.equal(actual.points.at(-1).cumulative, 3);
  assert.equal(executiveSignatureMetrics([signed("a")], "", 7, now).total, 0);
});

test("date windows compare completed daily bins and exclude unsourced or future dates from trends", () => {
  const actual = executiveSignatureMetrics([
    signed("today"), signed("yesterday", { signedAt: "2026-12-14T00:00:00Z" }),
    signed("prior", { signedAt: "2026-12-08T23:59:59Z" }),
    signed("historic", { signedAt: "2026-11-01" }), signed("unknown", { signedAt: "" }),
    signed("future", { signedAt: "2026-12-15T22:00:00Z" })
  ], "active", 7, now);
  assert.equal(actual.total, 6);
  assert.equal(actual.recent, 2);
  assert.equal(actual.previous, 1);
  assert.deepEqual(actual.points.map(x => x.value), [0, 0, 0, 0, 0, 1, 1]);
  assert.equal(actual.points.at(-1).cumulative, 4);
  assert.equal(actual.latest, Date.parse("2026-12-15T09:00:00Z"));
});
