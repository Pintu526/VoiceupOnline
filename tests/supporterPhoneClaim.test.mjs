import test from "node:test";
import assert from "node:assert/strict";
import {
  startSupporterPhoneClaim,
  verifySupporterPhoneClaim
} from "../src/supporterPhoneClaim.ts";

test("Claim My Number starts only provider-backed channels with E.164 phone", async () => {
  const calls = [];
  const client = { functions: { invoke: async (name, { body: parameters }) => {
    calls.push({ name, parameters });
    return { data: { challengeId: "challenge-1", maskedPhone: "+91******3210", expiresAt: "2026-12-07T00:05:00Z", resendAfter: "2026-12-07T00:01:00Z" }, error: null };
  }}};
  const challenge = await startSupporterPhoneClaim({ phone: "+919876543210", channel: "whatsapp", campaignId: "campaign-1", client });
  assert.equal(challenge.channel, "whatsapp");
  assert.equal(calls[0].name, "voiceup-otp");
  await assert.rejects(() => startSupporterPhoneClaim({ phone: "9876543210", channel: "sms", client }), /phone_claim_invalid/);
});

test("verified claim exposes server supersession, revocation, audit, and dispute records", async () => {
  const client = { functions: { invoke: async () => ({ data: {
    claimId: "claim-new",
    normalizedPhone: "+919876543210",
    claimedAt: "2026-12-07T00:02:00Z",
    supersededClaimIds: ["claim-old"],
    revokedBenefitIds: ["benefit-1"],
    auditId: "audit-1",
    disputeId: "dispute-1"
  }, error: null }) }};
  const result = await verifySupporterPhoneClaim({
    challengeId: "challenge-1",
    phone: "+919876543210",
    channel: "sms",
    code: "123456",
    client
  });
  assert.deepEqual(result.supersededClaimIds, ["claim-old"]);
  assert.deepEqual(result.revokedBenefitIds, ["benefit-1"]);
  assert.equal(result.auditId, "audit-1");
  assert.equal(result.disputeId, "dispute-1");
});
