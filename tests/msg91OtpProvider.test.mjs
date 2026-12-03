import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  OtpProviderError,
  createMsg91OtpProvider,
  normalizeOtpIdentifier
} from "../supabase/functions/_shared/otpProvider.ts";
import {
  getOtpChallengeRejection,
  otpIdentifiersMatch
} from "../supabase/functions/_shared/otpChallengePolicy.ts";

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json" }
});

test("MSG91 adapter implements the official send, verify, and one-time access-token contracts", async () => {
  const calls = [];
  const responses = [
    jsonResponse({ type: "success", message: "request-123" }),
    jsonResponse({ type: "success", message: "provider-access-token" }),
    jsonResponse({ type: "success", message: "919876543210" })
  ];
  const provider = createMsg91OtpProvider(
    { authKey: "server-auth-key", widgetId: "widget-123" },
    async (url, init) => {
      calls.push({ url: String(url), init });
      return responses.shift();
    }
  );

  assert.deepEqual(await provider.send("919876543210"), { requestId: "request-123" });
  assert.deepEqual(await provider.verify("request-123", "123456"), { identifier: "919876543210" });
  assert.deepEqual(calls.map((call) => call.url), [
    "https://api.msg91.com/api/v5/widget/sendOtp",
    "https://api.msg91.com/api/v5/widget/verifyOtp",
    "https://api.msg91.com/api/v5/widget/verifyAccessToken"
  ]);
  assert.equal(calls[0].init.headers.authkey, "server-auth-key");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    widgetId: "widget-123",
    identifier: "919876543210"
  });
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    widgetId: "widget-123",
    reqId: "request-123",
    otp: "123456"
  });
  assert.deepEqual(JSON.parse(calls[2].init.body), {
    "access-token": "provider-access-token"
  });
});

test("invalid OTP is rejected without calling access-token validation", async () => {
  let calls = 0;
  const provider = createMsg91OtpProvider(
    { authKey: "server-auth-key", widgetId: "widget-123" },
    async () => {
      calls += 1;
      return jsonResponse({ type: "error", message: "Invalid OTP" });
    }
  );
  await assert.rejects(
    provider.verify("request-123", "000000"),
    (error) => error instanceof OtpProviderError && error.code === "invalid_otp"
  );
  assert.equal(calls, 1);
});

test("the same provider adapter sends email OTP without granting account access", async () => {
  let requestBody;
  const provider = createMsg91OtpProvider(
    { authKey: "server-auth-key", widgetId: "widget-123" },
    async (_url, init) => {
      requestBody = JSON.parse(init.body);
      return jsonResponse({ type: "success", message: "email-request-123" });
    }
  );
  assert.deepEqual(await provider.send("admin@example.com"), { requestId: "email-request-123" });
  assert.deepEqual(requestBody, {
    widgetId: "widget-123",
    identifier: "admin@example.com"
  });

  const edge = readFileSync(new URL("../supabase/functions/voiceup-otp/index.ts", import.meta.url), "utf8");
  const trial = readFileSync(new URL("../supabase/functions/voiceup-trial-onboarding/index.ts", import.meta.url), "utf8");
  assert.match(edge, /channel === "email" \? "email_otp" : channel === "whatsapp" \? "whatsapp_otp" : "phone_otp"/);
  assert.match(edge, /Email address verified\. This does not grant account access\./);
  assert.match(trial, /const caller = await getUser\(req\)/);
  assert.match(trial, /voiceup_consume_onboarding_otp_v2/);
});

test("provider network and malformed-response failures fail closed", async () => {
  const networkFailure = createMsg91OtpProvider(
    { authKey: "server-auth-key", widgetId: "widget-123" },
    async () => { throw new Error("socket failure"); }
  );
  await assert.rejects(
    networkFailure.send("919876543210"),
    (error) => error instanceof OtpProviderError && error.code === "provider_request_failed"
  );

  const malformed = createMsg91OtpProvider(
    { authKey: "server-auth-key", widgetId: "widget-123" },
    async () => new Response("not-json", { status: 200 })
  );
  await assert.rejects(
    malformed.send("919876543210"),
    (error) => error instanceof OtpProviderError && error.code === "provider_invalid_response"
  );
});

test("identifier normalization binds Indian SMS and email challenges exactly", () => {
  assert.equal(normalizeOtpIdentifier("sms", "+91 98765 43210", "India"), "919876543210");
  assert.equal(normalizeOtpIdentifier("sms", "09876543210", "India"), "919876543210");
  assert.equal(normalizeOtpIdentifier("email", " ADMIN@Example.COM "), "admin@example.com");
  assert.equal(otpIdentifiersMatch("sms", "+91 98765 43210", "919876543210", "India"), true);
  assert.equal(otpIdentifiersMatch("sms", "+91 98765 43210", "919999999999", "India"), false);
  assert.equal(otpIdentifiersMatch("email", "admin@example.com", "other@example.com"), false);
});

test("expired, replayed, and attempt-exhausted challenges are rejected", () => {
  const now = Date.parse("2026-11-24T12:00:00.000Z");
  assert.equal(getOtpChallengeRejection({
    verifiedAt: null,
    expiresAt: "2026-11-24T11:59:59.000Z",
    attemptCount: 0
  }, 5, now), "otp_expired");
  assert.equal(getOtpChallengeRejection({
    verifiedAt: "2026-11-24T11:55:00.000Z",
    expiresAt: "2026-11-24T12:05:00.000Z",
    attemptCount: 0
  }, 5, now), "otp_already_used");
  assert.equal(getOtpChallengeRejection({
    verifiedAt: null,
    expiresAt: "2026-11-24T12:05:00.000Z",
    attemptCount: 5
  }, 5, now), "otp_attempts_exceeded");
});

test("onboarding redemption is atomic, expiring, user-bound, SMS-only, and one-time", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/20261122010000_otp_onboarding_one_time_redemption.sql", import.meta.url),
    "utf8"
  );
  assert.match(migration, /voiceup_consume_onboarding_otp/);
  assert.match(migration, /consumed_at IS NULL/);
  assert.match(migration, /expires_at > clock_timestamp\(\)/);
  assert.match(migration, /metadata->>'channel' = 'sms'/);
  assert.match(migration, /metadata->>'authUserId' = p_user_id::text/);
  assert.match(migration, /metadata->>'verificationTokenHash' = p_verification_token_hash/);
  assert.match(migration, /FOR UPDATE SKIP LOCKED/);
  assert.match(migration, /voiceup_reserve_otp_challenge/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /v_recent_count >= p_max_sends/);
});

test("server credentials stay server-only and WhatsApp is not enabled", () => {
  const edge = readFileSync(new URL("../supabase/functions/voiceup-otp/index.ts", import.meta.url), "utf8");
  const wizard = readFileSync(new URL("../src/pages/OnboardingWizard.tsx", import.meta.url), "utf8");
  assert.match(edge, /Deno\.env\.get\("MSG91AUTHKEY"\)/);
  assert.match(edge, /Deno\.env\.get\("MSG91WIDGETID"\)/);
  assert.doesNotMatch(wizard, /MSG91AUTHKEY|MSG91WIDGETID|authkey/i);
  assert.doesNotMatch(edge, /retryChannel[\s\S]*["']12["']/);
  assert.match(edge, /whatsapp: false/);
});
