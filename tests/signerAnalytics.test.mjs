import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { groupSignersByDay } from "../src/lib.ts";
import { indiaDay } from "../src/utils/indiaDay.ts";
import { getMonthlySignerCount } from "../src/utils/subscription.ts";
const growthAnalyticsSource = readFileSync(new URL("../src/growth/services/analyticsService.ts", import.meta.url), "utf8");

const valid = { id: "one", campaignId: "campaign", signedAt: new Date().toISOString(), status: "verified", otpVerified: true };
const missing = { id: "missing", campaignId: "campaign", status: "verified" };
const empty = { ...valid, id: "empty", signedAt: "" };
const invalid = { ...valid, id: "invalid", signedAt: "not-a-date" };
const asSigner = (value) => value;

test("date analytics preserve valid signers and ignore missing, empty, and invalid signedAt values", () => {
  const signers = [asSigner(valid), asSigner(missing), asSigner(empty), asSigner(invalid)];
  assert.deepEqual(groupSignersByDay(signers), { [indiaDay(valid.signedAt)]: 1 });
  assert.equal(getMonthlySignerCount(signers), 1);
  assert.match(growthAnalyticsSource, /const at = getValidSignedAt\(signer\); return at \? indiaDay\(at\) : ""/);
  assert.match(growthAnalyticsSource, /return signedAt \? daysAgo\(signedAt\) <= 7 : false/);
});


test("weekly analytics exclude invalid timestamps", async () => {
  const { groupSignersByWeek } = await import("../src/lib.ts");
  const validSigner = {
    id: "weekly-valid",
    signedAt: "2026-06-15T12:00:00.000Z"
  };

  const records = [
    validSigner,
    { id: "missing" },
    { signedAt: undefined },
    { signedAt: null },
    { signedAt: "" },
    { signedAt: "   " },
    { signedAt: "not-a-date" },
    { signedAt: 12345 }
  ];

  const expected = groupSignersByWeek([validSigner]);

  assert.equal(Object.values(expected).reduce((a, b) => a + b, 0), 1);
  assert.deepEqual(groupSignersByWeek(records), expected);
  assert.deepEqual(groupSignersByWeek(records.slice(1)), {});
  assert.deepEqual(groupSignersByWeek([]), {});
  assert.equal(records.length, 8);
});
