import test from "node:test";
import assert from "node:assert/strict";
import { createProvisionalGrowthAward } from "../src/growth/governance.ts";
import { evaluateRedemptionEligibility } from "../src/growth/redemption/eligibility.ts";

const policy = {
  enabled: true,
  requireServerAttestation: true,
  promotionThreshold: 100,
  levels: [
    { level: 1, provisionalPoints: 50, qualificationEvent: "verified_referral" },
    { level: 2, provisionalPoints: 20, qualificationEvent: "verified_referral" }
  ]
};

test("provisional Growth awards require signed server evidence", () => {
  assert.equal(createProvisionalGrowthAward({
    policy,
    currentQualifiedPoints: 60,
    evidence: {
      source: "server",
      eventId: "event-1",
      eventType: "verified_referral",
      occurredAt: "2026-12-07T00:00:00.000Z",
      subjectSupporterId: "supporter-1",
      referralLevel: 1,
      signature: "server-signature"
    }
  }).promotionEligible, true);
  assert.equal(createProvisionalGrowthAward({
    policy,
    currentQualifiedPoints: 60,
    evidence: {
      source: "server",
      eventId: "event-2",
      eventType: "verified_referral",
      occurredAt: "2026-12-07T00:00:00.000Z",
      subjectSupporterId: "supporter-1",
      referralLevel: 1,
      signature: ""
    }
  }), null);
});

test("partial redemption requires KYC, server qualification, inventory, and approval", () => {
  const result = evaluateRedemptionEligibility({
    supporterId: "supporter-1",
    requestedPoints: 500,
    kyc: {
      status: "verified",
      method: "voter_id",
      referenceToken: "provider-reference-only",
      verifiedAt: "2026-12-01T00:00:00.000Z",
      verifiedBy: "reviewer-1"
    },
    qualification: {
      source: "server",
      referralQualified: true,
      qualifyingEventIds: ["event-1"],
      eligiblePoints: 1250,
      evidenceVersion: "v1"
    },
    inventory: {
      rewardId: "reward-1",
      active: true,
      availableQuantity: 4,
      pointsPerUnit: 500,
      minimumPoints: 100,
      maximumPointsPerRequest: 1000,
      approvalRequired: true
    },
    now: Date.parse("2026-12-07T00:00:00.000Z")
  });
  assert.equal(result.eligible, true);
  assert.equal(result.request.status, "pending_approval");
  assert.equal(result.request.execution, "server_atomic_ledger");
});

test("client-trusted or underqualified redemption is rejected", () => {
  const result = evaluateRedemptionEligibility({
    supporterId: "supporter-1",
    requestedPoints: 500,
    kyc: { status: "verified", method: "authorized_alternative", referenceToken: "ref", verifiedAt: "now", verifiedBy: "reviewer" },
    qualification: { source: "client", referralQualified: false, qualifyingEventIds: [], eligiblePoints: 9999, evidenceVersion: "client" },
    inventory: { rewardId: "reward-1", active: true, availableQuantity: 1, pointsPerUnit: 500, minimumPoints: 100, approvalRequired: true }
  });
  assert.equal(result.eligible, false);
  assert.ok(result.reasons.includes("server_qualification_required"));
});
