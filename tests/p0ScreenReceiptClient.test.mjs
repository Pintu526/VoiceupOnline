import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("server-attested screen receipt clears participant state without awarding growth", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const backend = readFileSync(new URL("../src/backend.ts", import.meta.url), "utf8");
  const start = app.indexOf('if (result.outcome === "screen_submission_received")');
  const end = app.indexOf("setLastPublicOtpVerificationToken(signerPayload.otpVerificationToken)", start);
  assert.ok(start >= 0 && end > start);
  const branch = app.slice(start, end);
  for (const expected of [
    'setLastPublicOtpVerificationToken("")',
    "setLastSignedSigner(null)",
    "setLinkedSupporterAccount(null)",
    "setSupporterAccountClaimGrant(null)",
    'setPublicMessage("screen_submission_received")',
    "return true;"
  ]) assert.ok(branch.includes(expected), expected);
  assert.doesNotMatch(branch, /recordGrowthLifecycle|setPublicCampaignPayload|result\.signer/);
  assert.match(backend, /if \(result\.outcome === "screen_submission_received"\)\s*\{\s*return \{ outcome: "screen_submission_received" \}/);
});
