import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const otp = read("../supabase/functions/voiceup-otp/index.ts");
const trial = read("../supabase/functions/voiceup-trial-onboarding/index.ts");
const wizard = read("../src/pages/OnboardingWizard.tsx");
test("platform SMS gate protects campaign SMS while configured onboarding uses MSG91", () => {
  assert.match(otp, /VOICEUP_SMS_OTP_ENABLED/);
  assert.match(otp, /purpose !== "onboarding" && !SMS_OTP_PLATFORM_ENABLED/);
  assert.match(otp, /MSG91AUTHKEY/);
  assert.match(otp, /MSG91WIDGETID/);
});
test("creator wizard preserves email auth and offers one selected operational channel", () => {
  assert.match(wizard, /requestSupporterEmailOtp\(/);
  assert.match(wizard, /verifySupporterEmailOtp\(/);
  assert.match(wizard, /requestCommunicationOtp\(\{/);
  assert.match(wizard, /verifyCommunicationOtp\(\{/);
  assert.match(wizard, /Only one successful verification is required/);
  assert.doesNotMatch(wizard, /setEmailAuthenticated/);
  assert.doesNotMatch(wizard, /otplocal-\$\{/);
});
test("trial creation checks and atomically consumes verified challenge", () => {
  assert.match(trial, /p_verification_token_hash: await sha256Hex\(verificationToken\)/);
  assert.match(trial, /voiceup_consume_onboarding_otp_v2/);
  assert.match(trial, /\$\{channel\}_verification_invalid/);
});

test("onboarding fails closed without Supabase rather than using browser OTP", () => {
  const backend = read("../src/backend.ts");
  assert.match(backend, /purpose === "onboarding" \|\| !import\.meta\.env\.DEV/);
  assert.match(backend, /Only the server may verify ownership for creator onboarding/);
});
