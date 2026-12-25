import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { groupSignersByDay } from "../src/lib.ts";
import { daysAfter, indiaDay } from "../src/utils/indiaDay.ts";

test("a signature given at half past one at night in India counts on that day, not on the day before", () => {
  const signer = (id, signedAt) => ({ id, campaignId: "c", signedAt, status: "verified", otpVerified: true });
  assert.deepEqual(groupSignersByDay([signer("a", "2026-12-25T18:29:59Z"), signer("b", "2026-12-25T18:30:00Z"), signer("c", "2026-12-25T20:00:00Z")]), { "2026-12-25": 1, "2026-12-26": 2 });
  assert.equal(indiaDay("2026-12-31T19:00:00Z"), "2027-01-01");
});
test("thirty days after a date are thirty days, in every time zone of the reader", () => {
  assert.equal(daysAfter("2026-12-01", 30), "2026-12-31");
  assert.equal(daysAfter("2028-02-28", 1), "2028-02-29");
  const script = `import { daysAfter } from ${JSON.stringify(new URL("../src/utils/indiaDay.ts", import.meta.url).href)}; process.stdout.write(daysAfter("2026-12-01", 30));`;
  for (const TZ of ["Asia/Kolkata", "UTC", "America/Los_Angeles"]) assert.equal(execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script], { env: { ...process.env, TZ }, encoding: "utf8" }), "2026-12-31", TZ);
});
