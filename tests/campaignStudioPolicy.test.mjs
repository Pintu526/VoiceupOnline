import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CAMPAIGN_STUDIO_POLICY as defaults, validateCampaignStudioPolicy as validate } from '../src/campaignStudio/policy.ts';
const clone = () => structuredClone(defaults);
test('GSAA approved baseline is internally consistent', () => assert.deepEqual(validate(clone()), []));
test('screen challenge cannot claim phone verification', () => {
  const p = clone(); p.signing.signatureEvidence = 'phone_verified';
  assert.ok(validate(p).includes('signature_evidence_mismatch'));
});
test('role promotion cannot silently become automatic', () => {
  const p = clone(); p.organize.volunteer.approval = 'automatic';
  assert.ok(validate(p).includes('organize_approval_invalid'));
});
test('redemption cannot bypass KYC or server ledger', () => {
  const p = clone(); p.redeem.kycRequired = false; p.redeem.serverAuthoritativeLedger = false;
  assert.ok(validate(p).includes('redemption_security_invalid'));
});
test('claim must use provider OTP and audit', () => {
  const p = clone(); p.phoneClaim.requireProviderVerifiedOtp = false;
  assert.ok(validate(p).includes('phone_claim_security_invalid'));
});
