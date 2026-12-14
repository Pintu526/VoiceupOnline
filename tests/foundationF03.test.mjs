import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const wizard = read("../src/pages/OnboardingWizard.tsx");
const backend = read("../src/backend.ts");
const otpEdge = read("../supabase/functions/voiceup-otp/index.ts");
const onboardingEdge = read("../supabase/functions/voiceup-trial-onboarding/index.ts");

test("optional verification preserves authentication and identity requirements", () => {
  assert.match(wizard, /if \(!otpPolicy\.verificationRequired\)/);
  assert.match(wizard, /getCurrentSupporterIdentity\(\)/);
  assert.match(wizard, /Sign in with the matching verified email/);
  assert.match(wizard, /Sign in with a verified account before continuing/);
  assert.match(onboardingEdge, /if \(policy\.verificationRequired &&[\s\S]*otp_channel_disabled/);
  assert.match(onboardingEdge, /if \(!normalizedEmail \|\| !caller\.email_confirmed_at\)/);
  assert.match(onboardingEdge, /email_mismatch/);
  assert.match(onboardingEdge, /proofHash = await sha256Hex\(`onboarding:\$\{caller\.id\}:optional:\$\{channel\}`\)/);
});

test("configured default channel is honored on initial load and user selection remains sticky", () => {
  assert.match(wizard, /selectOnboardingOtpChannel\(policy, current, userSelectedOtpChannelRef\.current\)/);
  assert.match(wizard, /userSelectedOtpChannelRef\.current = true/);
  assert.match(wizard, /availableOtpChannels\.length > 1/);
});

test("campaign URLs use trusted environment configuration and never client origins", () => {
  assert.match(onboardingEdge, /Deno\.env\.get\("VOICEUP_PUBLIC_ORIGIN"\)/);
  assert.match(onboardingEdge, /VOICEUP_ENVIRONMENT.*production/);
  assert.match(onboardingEdge, /http:\/\/localhost:5173/);
  assert.match(onboardingEdge, /buildState\([\s\S]*publicOrigin/);
  assert.doesNotMatch(onboardingEdge, /payload\?\.publicOrigin|window\.location\.origin/);
});

test("fresh email proof is issued through the authenticated backend and consumed once", () => {
  assert.match(backend, /issueOnboardingEmailProof/);
  assert.match(backend, /action: "issue_onboarding_email_proof"/);
  assert.match(otpEdge, /fresh_email_otp_required/);
  assert.match(otpEdge, /authEventHash/);
  assert.match(onboardingEdge, /email_verification_invalid/);
  assert.match(onboardingEdge, /voiceup_consume_onboarding_email_proof/);
});

test("workspace restoration remains user-scoped and rejects unauthorized membership", () => {
  assert.match(onboardingEdge, /\.eq\("user_id", caller\.id\)/);
  assert.match(onboardingEdge, /currentMembership\?\.role !== "workspace_admin" \|\| currentMembership\.active !== true/);
  assert.match(onboardingEdge, /Workspace recovery is not authorized/);
  assert.match(onboardingEdge, /change_source", "campaign_created"/);
  assert.match(onboardingEdge, /actor_user_id", caller\.id/);
});
