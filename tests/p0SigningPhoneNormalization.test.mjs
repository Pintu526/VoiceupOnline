import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePublicSigningPhone } from '../supabase/functions/voiceup-public-signing/phone.ts';
import { duplicateSubmissionError, findExistingDuplicateSigner } from '../supabase/functions/voiceup-public-signing/logic.ts';

test('canonical signing phone examples agree with the SQL contract', () => {
  const cases = [
    ['9876543210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['+91 98765 43210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+6581234567', '+6581234567'],
    ['+916581234567', '+916581234567'],
    ['+1 (202) 555-0123', '+12025550123'],
    ['12025550123', '12025550123'],
    ['02025550123', '02025550123'],
    ['0012025550123', '0012025550123'],
    ['  +44 20 7946 0958  ', '+442079460958'],
    ['', null],
    [null, null],
    ['1234567', null],
    ['1234567890123456', null]
  ];
  for (const [input, expected] of cases) {
    assert.equal(normalizePublicSigningPhone(input), expected, `input ${JSON.stringify(input)}`);
  }
});

test('ambiguous international and local spellings and meaningful leading zeroes remain distinct', () => {
  assert.notEqual(normalizePublicSigningPhone('+12025550123'), normalizePublicSigningPhone('12025550123'));
  assert.notEqual(normalizePublicSigningPhone('02025550123'), normalizePublicSigningPhone('2025550123'));
  assert.notEqual(normalizePublicSigningPhone('0012025550123'), normalizePublicSigningPhone('+12025550123'));
});

test('campaign duplicate comparison uses canonical phone only', () => {
  const signers = [{ id: 'one', campaignId: 'campaign-a', email: 'same@example.test', phone: '+91 98765 43210' }];
  assert.equal(findExistingDuplicateSigner(signers, 'campaign-a', { email: 'different@example.test', phone: '09876543210' })?.id, 'one');
  assert.equal(findExistingDuplicateSigner(signers, 'campaign-a', { email: 'same@example.test', phone: '02025550123' }), null);
  assert.equal(findExistingDuplicateSigner(signers, 'campaign-b', { phone: '9876543210' }), null);
});

test('both database duplicate outcomes have the same truthful public response', () => {
  const result = duplicateSubmissionError('campaign_phone_duplicate');
  assert.deepEqual(result, { status: 409, message: 'Support cannot be added again with this mobile number.' });
  assert.deepEqual(duplicateSubmissionError('screen_verification_existing_supporter'), result);
  assert.equal(duplicateSubmissionError('idempotency_conflict'), null);
});
