import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const otp = read("../supabase/functions/voiceup-otp/index.ts");
const ui = read("../src/pages/app/CampaignsTab.tsx");
const types = read("../src/types.ts");
test("SMS opt-in is optional and defaults to false", () => {
  assert.match(types, /smsOtpEnabled\?: boolean/);
  assert.match(ui, /checked=\{campaignDraft\.smsOtpEnabled === true\}/);
  assert.match(ui, /smsOtpEnabled: e\.target\.checked/);
});
test("OTP server derives SMS setting from canonical published campaign, not request", () => {
  assert.match(otp, /canonicalCampaign = resolved\.row\.campaign \?\? null/);
  assert.match(otp, /canonicalCampaign\?\.smsOtpEnabled === true/);
  assert.match(otp, /!isScreenOtp && !smsOtpEnabled/);
  assert.match(otp, /code: "sms_otp_disabled"/);
});
test("screen OTP remains available and never verifies phone ownership", () => {
  assert.match(otp, /SHOW_GSAA_OTP &&\s*SCREEN_OTP_SLUGS\.has/);
  assert.match(otp, /phoneOwnershipVerified = verificationMethod === "phone_otp" &&\s*!isScreenOtp/);
});
