import test from "node:test";
import assert from "node:assert/strict";
import { newStops, publishChecks, publishStops } from "../src/campaignStudio/publishChecks.ts";
import { forgetDraft, keepDraft, keptDraft, withKept } from "../src/campaignStudio/keptDraft.ts";

const whole = { title: "Water for Badagaon", slug: "water-for-badagaon", description: "We ask for a tap in every lane.", consentText: "I agree.", goal: 500, startDate: "2026-12-01", endDate: "2027-01-31", state: "Odisha", district: "Khordha", block: "", panchayat: "", signerLocationRestrictionLevel: "none" };
const more = { authorityChosen: true, placeReady: true, today: "2026-12-26" };
const missing = (change, extra = {}) => publishStops(publishChecks({ ...whole, ...change }, { ...more, ...extra })).map((check) => check.id);

test("a whole campaign can be published, whatever would make it better is not a condition", () => {
  assert.deepEqual(missing({}), []);
  assert.deepEqual(missing({ appealContent: "", heroImage: "" }, { authorityChosen: false, placeReady: false }), []);
});
test("each thing people need stops publishing while it is missing", () => {
  assert.deepEqual(missing({ title: "  " }), ["title"]);
  assert.deepEqual(missing({ slug: "Water for all" }), ["address"]);
  assert.deepEqual(missing({ description: "" }), ["summary"]);
  assert.deepEqual(missing({ consentText: "" }), ["consent"]);
  assert.deepEqual(missing({ goal: 0 }), ["goal"]);
  assert.deepEqual(missing({ goal: 0, maxSignersAllowed: 100 }), []);
});
test("the last day must lie ahead and after the first; the last day itself still counts", () => {
  assert.deepEqual(missing({ endDate: "2026-12-26" }), []);
  for (const change of [{ endDate: "2026-12-25" }, { endDate: "" }, { startDate: "2027-02-01" }, { endDate: "31/01/2027" }]) assert.deepEqual(missing(change), ["dates"]);
});
test("signing limited to a place needs that place, down to the chosen level", () => {
  assert.deepEqual(missing({ signerLocationRestrictionLevel: "district" }), []);
  assert.deepEqual(missing({ signerLocationRestrictionLevel: "block" }), ["limit"]);
});
test("a page already public may keep an old weakness, but gets no new one", () => {
  const old = publishChecks({ ...whole, endDate: "2026-11-30" }, more);
  assert.deepEqual(newStops(publishChecks({ ...whole, endDate: "2026-11-30", description: "Corrected." }, more), old), []);
  assert.deepEqual(newStops(publishChecks({ ...whole, endDate: "2026-11-30", title: "" }, more), old).map((check) => check.id), ["title"]);
});
test("a draft is kept on the device per workspace and campaign, without passcode and without heavy pictures", () => {
  const box = new Map(), store = { getItem: (name) => box.get(name) ?? null, setItem: (name, value) => box.set(name, value), removeItem: (name) => box.delete(name) };
  const draft = { ...whole, id: "c1", status: "Published", adminPasscode: "secret-code", heroImage: "x".repeat(70_000) };
  assert.equal(keepDraft("w1", "c1", draft, "b", "2026-12-26T05:00:00Z", store), true);
  assert.equal([...box.values()].join().includes("secret-code"), false);
  assert.equal(keptDraft("w2", "c1", store), undefined);
  const kept = keptDraft("w1", "c1", store), present = { ...draft, title: "Before", status: "Draft", heroImage: "present.jpg", adminPasscode: "now" };
  const back = withKept(present, kept);
  assert.equal(back.title, whole.title); assert.equal(back.heroImage, "present.jpg"); assert.equal(back.adminPasscode, "now");
  assert.equal(back.status, "Draft", "bringing a draft back never publishes");
  forgetDraft("w1", "c1", store); assert.equal(keptDraft("w1", "c1", store), undefined);
  box.set("voiceup-studio-draft:w1:c1", "{broken"); assert.equal(keptDraft("w1", "c1", store), undefined);
});
