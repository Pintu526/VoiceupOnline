import test from "node:test";
import assert from "node:assert/strict";
import { readSupporterEnrollmentContinuation as read, saveSupporterEnrollmentContinuation as save,
  clearSupporterEnrollmentContinuation as clear } from "../src/supporterEnrollmentContinuation.ts";
function storage() {
  const data = new Map();
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}
test("refresh restores only normalized enrollment hints, never authentication or completed stages", () => {
  const s = storage();
  save({ primary: " OWNER@Example.invalid ", secondary: "+6581234567", authUserId: "owner", password: "never-store", token: "never-store", stage: "complete" }, s, 1000);
  const raw = [...s.data.values()][0];
  assert.doesNotMatch(raw, /password|token|complete|never-store/);
  assert.deepEqual(read("owner", s, 1001), { version: 1, primary: "owner@example.invalid", secondary: "+6581234567", authUserId: "owner", expiresAt: 1801000 });
  assert.equal(read("different-account", s, 1002), null);
  assert.equal(s.data.size, 0, "switching accounts discards stale hints without changing any session");
});
test("expired, malformed, oversized or invalid hints fail closed", () => {
  for (const raw of ["{", "null", "x".repeat(2049), JSON.stringify({ version: 1, primary: "student_id", secondary: "", expiresAt: 2000 }),
    JSON.stringify({ version: 1, primary: "owner@example.invalid", secondary: "other@example.invalid", expiresAt: 2000 }),
    JSON.stringify({ version: 1, primary: "+919876543210", secondary: "", expiresAt: 1000 }),
    JSON.stringify({ version: 1, primary: "+919876543210", secondary: "", expiresAt: 9000000 })]) {
    const s = storage(); s.setItem("voiceup.account-enrollment-continuation.v1", raw);
    assert.equal(read(undefined, s, 1000), null); assert.equal(s.data.size, 0);
  }
});
test("phone-only and email-only hints support explicit resend without storing a proof", () => {
  for (const primary of ["+6581234567", "+919876543210", "owner@example.invalid"]) {
    const s = storage(); save({ primary }, s, 1000);
    assert.equal(read(undefined, s, 1001).primary, primary);
    clear(s); assert.equal(read(undefined, s, 1002), null);
  }
});
test("blocked or full browser storage does not break account enrollment", () => {
  const blocked = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("full"); }, removeItem() { throw new Error("denied"); } };
  assert.doesNotThrow(() => save({ primary: "owner@example.invalid" }, blocked));
  assert.equal(read(undefined, blocked), null);
  assert.doesNotThrow(() => clear(blocked));
});
