import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  MSG91_SMS_OTP_LENGTH,
  SUPABASE_EMAIL_OTP_LENGTH,
  getOnboardingOtpInputPolicy,
  isOnboardingOtpInputComplete,
  sanitizeOnboardingOtpInput
} from "../src/onboardingOtpPolicy.ts";
import { verifySupporterEmailOtp } from "../src/supporterAuth.ts";

const wizard = readFileSync(new URL("../src/pages/OnboardingWizard.tsx", import.meta.url), "utf8");

test("onboarding keeps the configured email and SMS OTP lengths distinct", () => {
  const email = getOnboardingOtpInputPolicy("email");
  const sms = getOnboardingOtpInputPolicy("sms");

  assert.equal(SUPABASE_EMAIL_OTP_LENGTH, 8);
  assert.equal(email.channel, "email");
  assert.equal(email.length, 8);
  assert.equal(email.label, "Enter 8-digit email code");
  assert.equal(email.placeholder, "12345678");
  assert.equal(sanitizeOnboardingOtpInput("12 34-56ab789", email), "12345678");
  assert.equal(isOnboardingOtpInputComplete("12345678", email), true);
  assert.equal(isOnboardingOtpInputComplete("123456", email), false);

  assert.equal(MSG91_SMS_OTP_LENGTH, 6);
  assert.equal(sms.channel, "sms");
  assert.equal(sms.length, 6);
  assert.equal(sms.label, "Enter 6-digit SMS code");
  assert.equal(sms.placeholder, "123456");
  assert.equal(sanitizeOnboardingOtpInput("12 34-56-78", sms), "123456");
  assert.equal(isOnboardingOtpInputComplete("123456", sms), true);
  assert.equal(isOnboardingOtpInputComplete("12345678", sms), false);
});

test("Supabase email verification forwards an eight-digit token without truncation", async () => {
  const calls = [];
  const client = { auth: {
    async verifyOtp(input) {
      calls.push(input);
      return {
        data: {
          session: { user: { id: "admin-user" } },
          user: {
            id: "admin-user",
            email: "admin@example.test",
            email_confirmed_at: "2026-11-24T00:00:00.000Z"
          }
        },
        error: null
      };
    },
    async signOut() { return { error: null }; }
  } };

  const identity = await verifySupporterEmailOtp(" ADMIN@example.test ", " 12345678 ", client);

  assert.deepEqual(calls, [{
    email: "admin@example.test",
    token: "12345678",
    type: "email"
  }]);
  assert.deepEqual(identity, { id: "admin-user", email: "admin@example.test" });
});

test("one successful selected channel completes verification without a sequential challenge", () => {
  assert.match(wizard, /const verificationToken = await issueOnboardingEmailProof\(\)/);
  assert.match(wizard, /await beginProvisioning\(verificationToken, "email", operation, identity\.id\)/);
  assert.doesNotMatch(wizard, /verifySupporterEmailOtp\([\s\S]{0,1200}sendProviderOtp/);
  assert.match(wizard, /setOtpChallengeId\(result\.challengeId\);[\s\S]*setOtpInput\(""\);/);
  assert.match(wizard, /getOnboardingOtpInputPolicy\(selectedOtpChannel\)/);
  assert.match(wizard, /sanitizeOnboardingOtpInput\(event\.target\.value, otpInputPolicy\)/);
  assert.match(wizard, /!isOnboardingOtpInputComplete\(otpInput, otpInputPolicy\)/);
  assert.match(wizard, /verifySupporterEmailOtp\(draft\.email, otpInput\)/);
  assert.match(wizard, /verifyCommunicationOtp\(\{[\s\S]*channel: selectedOtpChannel,[\s\S]*purpose: "onboarding"/);
});
