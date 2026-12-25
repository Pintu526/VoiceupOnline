import assert from "node:assert/strict";
import test from "node:test";
import { today } from "../src/engine/saas/today.ts";
test("between midnight and 5:30 the marketplace is already on the new day in India", () => {
  assert.equal(today(Date.parse("2026-12-25T18:29:59Z")), "2026-12-25");
  assert.equal(today(Date.parse("2026-12-25T18:30:00Z")), "2026-12-26");
  assert.equal(today(Date.parse("2026-12-26T03:00:00Z")), "2026-12-26");
});
