import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  DEFAULT_ONBOARDING_OTP_POLICY,
  getOnboardingOtpInputPolicy,
  isOnboardingOtpChannelAvailable,
  selectOnboardingOtpChannel
} from "../src/onboardingOtpPolicy.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const edge = read("../supabase/functions/voiceup-otp/index.ts");
const trial = read("../supabase/functions/voiceup-trial-onboarding/index.ts");
const migration = read("../supabase/migrations/20261125010000_unified_otp_policy_governance.sql");
const wizard = read("../src/pages/OnboardingWizard.tsx");
const saas = read("../src/pages/app/SaasTab.tsx");

test("default onboarding policy is required email-only and channel selection is OR semantics", () => {
  assert.deepEqual(DEFAULT_ONBOARDING_OTP_POLICY.enabledChannels, ["email"]);
  assert.equal(DEFAULT_ONBOARDING_OTP_POLICY.verificationRequired, true);
  assert.equal(selectOnboardingOtpChannel(DEFAULT_ONBOARDING_OTP_POLICY), "email");
  assert.equal(isOnboardingOtpChannelAvailable(DEFAULT_ONBOARDING_OTP_POLICY, "email"), true);
  assert.equal(isOnboardingOtpChannelAvailable(DEFAULT_ONBOARDING_OTP_POLICY, "sms"), false);

  const multiple = {
    ...DEFAULT_ONBOARDING_OTP_POLICY,
    enabledChannels: ["email", "sms"],
    operationalChannels: ["email", "sms"]
  };
  assert.equal(selectOnboardingOtpChannel(multiple), "email");
  assert.equal(selectOnboardingOtpChannel(multiple, "sms", true), "sms");
  assert.equal(getOnboardingOtpInputPolicy("email").length, 8);
  assert.equal(getOnboardingOtpInputPolicy("sms").length, 6);
});

test("server resolves and enforces platform plus application policy before issuing onboarding OTP", () => {
  assert.match(edge, /resolveOnboardingOtpPolicy/);
  assert.match(edge, /!policy\.enabledChannels\.includes\(channel\) \|\| !policy\.operationalChannels\.includes\(channel\)/);
  assert.match(edge, /isPlatformAdmin\(admin, caller\.id\)/);
  assert.match(edge, /voiceup_otp_policy_audit/);
  assert.match(edge, /channel_not_operational/);
  assert.match(edge, /default_channel: defaultChannel/);
});

test("policy tables are server-only, audited, default-safe, and redemption remains one-time", () => {
  assert.match(migration, /voiceup_otp_policies/);
  assert.match(migration, /email_enabled boolean not null default true/);
  assert.match(migration, /sms_enabled boolean not null default false/);
  assert.match(migration, /whatsapp_enabled boolean not null default false/);
  assert.match(migration, /revoke all on table public\.voiceup_otp_policies from public, anon, authenticated/);
  assert.match(migration, /voiceup_consume_onboarding_otp_v2/);
  assert.match(migration, /consumed_at is null/);
  assert.match(migration, /for update skip locked/);
});

test("SMS-only bootstrap uses a real Supabase session and verified identity binding", () => {
  assert.match(wizard, /ensureSupporterOtpSession\(\)/);
  assert.match(edge, /authUserId: caller\.id/);
  assert.match(trial, /voiceup_otp_identity_bindings/);
  assert.match(trial, /p_user_id: caller\.id/);
  assert.match(trial, /role: "workspace_admin"/);
});

test("fresh email proof uses an OTP AMR session and is purpose-bound to the authenticated identity", () => {
  assert.match(edge, /issue_onboarding_email_proof/);
  assert.match(edge, /auth\.getClaims\(accessToken\)/);
  assert.match(edge, /resolveOnboardingEmailAuthEvidence/);
  assert.match(edge, /authEventHash/);
  assert.match(edge, /voiceup_issue_onboarding_email_proof/);
});

test("existing admin settings exposes OTP governance and WhatsApp activation is readiness-blocked", () => {
  assert.match(saas, /OTP Verification/);
  assert.match(saas, /Business OS OTP governance/);
  assert.match(saas, /disabled=\{channel === "whatsapp" && otpPolicy\.whatsappActivationBlocked\}/);
  assert.match(edge, /whatsapp: false/);
});

test("failure presentation is explicit and does not infer success from message text", () => {
  assert.match(wizard, /otpMessageStatus === "error"/);
  assert.match(wizard, /setOtpMessageStatus\("error"\)/);
  assert.doesNotMatch(wizard, /otpMessage\.includes\("Incorrect"\)/);
});
