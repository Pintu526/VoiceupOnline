import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  canRedeemOnboardingProof,
  createOnboardingEmailProofIssuer,
  isAuthenticatedOnboardingIdentity,
  normalizeOnboardingCompletionUrls,
  resolveOnboardingDefaultChannel,
  resolveOnboardingEmailAuthEvidence,
  resolveOnboardingProofExpiry
} from "../src/onboardingF03.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const otpEdge = read("../supabase/functions/voiceup-otp/index.ts");
const onboardingEdge = read("../supabase/functions/voiceup-trial-onboarding/index.ts");
const wizard = read("../src/pages/OnboardingWizard.tsx");
const migration = read("../supabase/migrations/20261211140000_f03_onboarding_proof_governance.sql");
const postgresCertification = read("../supabase/tests/f03_onboarding_proof_certification.sql");

const now = Date.parse("2026-12-11T12:00:00.000Z");
const otpTimestamp = Math.floor(now / 1000) - 30;
const user = {
  id: "user-1",
  email: "OWNER@example.test",
  email_confirmed_at: "2026-12-11T11:55:00.000Z",
  last_sign_in_at: new Date(otpTimestamp * 1000).toISOString(),
  app_metadata: { provider: "email" }
};
const claims = {
  sub: "user-1",
  email: "owner@example.test",
  session_id: "session-1",
  amr: [{ method: "otp", timestamp: otpTimestamp }]
};

test("fresh OTP auth evidence uses verified AMR timestamp and stable auth event", () => {
  const evidence = resolveOnboardingEmailAuthEvidence(claims, user, now);
  assert.ok(evidence);
  assert.equal(evidence.authEventKey, `user-1:session-1:${otpTimestamp}:owner@example.test`);
  assert.equal(evidence.authEventDeadline, (otpTimestamp + 600) * 1000);

  const refreshedClaims = { ...claims, iat: Math.floor(now / 1000) };
  const refreshed = resolveOnboardingEmailAuthEvidence(refreshedClaims, user, now);
  assert.deepEqual(refreshed, evidence, "refreshing the access token must not create a new auth event");

  assert.equal(resolveOnboardingEmailAuthEvidence(
    { ...claims, amr: [{ method: "otp", timestamp: otpTimestamp - 900 }] },
    { ...user, last_sign_in_at: new Date((otpTimestamp - 900) * 1000).toISOString() },
    now
  ), null, "stale OTP authentication is rejected even with a fresh token");
});

test("email proof rejects wrong identity, anonymous identity and non-OTP evidence", () => {
  assert.equal(resolveOnboardingEmailAuthEvidence(
    { ...claims, email: "other@example.test" },
    user,
    now
  ), null);
  assert.equal(resolveOnboardingEmailAuthEvidence(
    { ...claims, is_anonymous: true },
    user,
    now
  ), null);
  assert.equal(resolveOnboardingEmailAuthEvidence(
    { ...claims, amr: [{ method: "password", timestamp: otpTimestamp }] },
    user,
    now
  ), null);
  assert.equal(resolveOnboardingEmailAuthEvidence(
    claims,
    { ...user, app_metadata: { provider: "phone" } },
    now
  ), null, "phone OTP must not satisfy email OTP requirements");
  assert.equal(resolveOnboardingEmailAuthEvidence(
    { ...claims, amr: [
      { method: "otp", timestamp: otpTimestamp },
      { method: "password", timestamp: otpTimestamp - 1 }
    ] },
    user,
    now
  ), null, "ambiguous mixed authentication evidence is rejected");
});

test("proof expiry never exceeds the original authentication freshness deadline", () => {
  const deadline = now + 2 * 60_000;
  assert.equal(resolveOnboardingProofExpiry(deadline, now), deadline);
  assert.equal(resolveOnboardingProofExpiry(now + 20 * 60_000, now), now + 10 * 60_000);
});

test("concurrent proof issuance shares one stable auth-event operation", async () => {
  let calls = 0;
  const issuer = createOnboardingEmailProofIssuer();
  const issue = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { status: "issued" };
  };
  const results = await Promise.all(
    Array.from({ length: 20 }, () => issuer("stable-event", issue))
  );
  assert.equal(calls, 1);
  assert.deepEqual(results.map((result) => result.status), Array(20).fill("issued"));
});

test("proof redemption is atomic at the database boundary and rejects replay and expiry", () => {
  const active = {
    consumedAt: null,
    expiresAt: new Date(now + 60_000).toISOString(),
    authEventKey: "stable-event",
    expectedAuthEventKey: "stable-event"
  };
  assert.equal(canRedeemOnboardingProof(active, now), true);
  assert.equal(canRedeemOnboardingProof({ ...active, consumedAt: new Date().toISOString() }, now), false);
  assert.equal(canRedeemOnboardingProof({ ...active, expiresAt: new Date(now - 1).toISOString() }, now), false);
  assert.equal(canRedeemOnboardingProof({ ...active, authEventKey: "other" }, now), false);
  assert.match(migration, /for update skip locked/);
  assert.match(migration, /voiceup_otp_onboarding_email_auth_event_uidx/);
  assert.match(migration, /on conflict do nothing/);
});

test("native PostgreSQL certification covers concurrency, replay, expiry and unauthorized RPC access", () => {
  assert.match(postgresCertification, /dblink_send_query/);
  assert.match(postgresCertification, /concurrent issuance creates exactly one challenge/);
  assert.match(postgresCertification, /replayed proof is rejected/);
  assert.match(postgresCertification, /expired proof is rejected/);
  assert.match(postgresCertification, /anon cannot issue onboarding email proof/);
  assert.match(postgresCertification, /anon cannot consume onboarding email proof/);
  assert.match(postgresCertification, /dblink_get_result\('f03_issue_a'\)/);
  assert.match(postgresCertification, /dblink_get_result\('f03_redeem_a'\)/);
  assert.match(postgresCertification, /select plan\(11\)/);
});

test("anonymous and unverified identities cannot provision or restore workspaces", () => {
  assert.equal(isAuthenticatedOnboardingIdentity({ id: "u", is_anonymous: true, email: "x@example.test", email_confirmed_at: "now" }, "email", "x@example.test"), false);
  assert.equal(isAuthenticatedOnboardingIdentity({ id: "u", email: "x@example.test" }, "email", "x@example.test"), false);
  assert.equal(isAuthenticatedOnboardingIdentity({ id: "u", email: "x@example.test", email_confirmed_at: "now" }, "email", "x@example.test"), true);
  assert.equal(isAuthenticatedOnboardingIdentity({ id: "u", phone: "+919876543210", phone_confirmed_at: "now" }, "sms", "9876543210"), true);
  assert.equal(isAuthenticatedOnboardingIdentity({ id: "u", phone: "+919876543210", phone_confirmed_at: "now" }, "sms", "9876543211"), false);
  assert.match(onboardingEdge, /isAuthenticatedOnboardingIdentity\(caller, channel/);
  assert.match(onboardingEdge, /channel === "email"[\s\S]*payload\?\.mobileNumber/);
  assert.match(onboardingEdge, /onboarding_identity_required/);
});

test("configured non-email default is effective and email remains the safe fallback", () => {
  assert.equal(resolveOnboardingDefaultChannel("sms", ["email", "sms"]), "sms");
  assert.equal(resolveOnboardingDefaultChannel("whatsapp", ["email", "sms"]), "email");
  assert.equal(resolveOnboardingDefaultChannel("sms", ["sms"]), "sms");
  assert.equal(resolveOnboardingDefaultChannel(undefined, []), "email");
  assert.match(otpEdge, /default_channel: defaultChannel/);
  assert.match(migration, /default_channel text/);
});

test("optional verification remains usable without operational channels and keeps auth required", () => {
  assert.match(wizard, /otpPolicy\.verificationRequired && !isOnboardingOtpChannelAvailable/);
  assert.match(wizard, /getCurrentSupporterIdentity\(\)/);
  assert.match(wizard, /Sign in with a verified account before continuing/);
  assert.match(onboardingEdge, /policy\.verificationRequired[\s\S]*otp_channel_disabled/);
});

test("new and restored campaign URLs normalize every share surface", () => {
  for (const restored of [false, true]) {
    const result = normalizeOnboardingCompletionUrls({
      restored,
      campaign: {
        slug: "campaign",
        shareUrl: "https://voiceup.live/c/campaign",
        adminUrl: "https://voiceup.live/admin/campaign"
      },
      shareUrl: "https://voiceup.live/c/campaign",
      shortUrl: "https://voiceup.live/c/campaign",
      qrValue: "https://voiceup.live/c/campaign"
    }, "http://localhost:5173/c/campaign", "http://localhost:5173/admin/campaign");
    assert.equal(result.restored, restored);
    assert.equal(result.campaign.shareUrl, "http://localhost:5173/c/campaign");
    assert.equal(result.campaign.adminUrl, "http://localhost:5173/admin/campaign");
    assert.equal(result.shareUrl, "http://localhost:5173/c/campaign");
    assert.equal(result.shortUrl, "http://localhost:5173/c/campaign");
    assert.equal(result.qrValue, "http://localhost:5173/c/campaign");
  }
  assert.match(wizard, /normalizeOnboardingCompletionUrls/);
  assert.match(wizard, /downloadQrPosterSvg[\s\S]*canonicalShareUrl/);
  assert.match(wizard, /downloadQrPng\(canonicalShareUrl/);
});
