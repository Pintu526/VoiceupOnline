// No dead ends: every reason a business cannot start yet is told apart, and every failure says what it is.
import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import { readiness, canRetry } from "../src/engine/saas/ready/readiness.ts";
import { faultOf, faultSentence, plainFault } from "../src/engine/platform/fault.ts";
import { readyCopy } from "../src/engine/saas/ready/copy.ts";
import { toEngineError } from "../src/engine/platform/commands.ts";
const full = { signedIn: true, workspaces: 1, administers: 1, blueprints: 9, plans: 1, platformOwner: false }, why = (k) => readiness({ ...full, ...k }).steps.filter((s) => s.state === "now").map((s) => `${s.key}:${s.why}:${s.who}`);
test("each missing thing has its own reason and the person who can do it", () => {
  assert.equal(readiness(full).ready, true); assert.deepEqual(why({}), []);
  assert.deepEqual(why({ signedIn: false }), ["account:signedOut:you"]);
  assert.deepEqual(why({ workspaces: 0, administers: 0 }), ["workspace:noWorkspace:you"]);
  assert.deepEqual(why({ workspaces: 2, administers: 0 }), ["workspace:notAdministrator:administrator"]);
  assert.deepEqual(why({ blueprints: 0 }), ["trade:noTrade:voiceup"]); assert.deepEqual(why({ plans: 0 }), ["plan:noPlan:voiceup"]);
  assert.deepEqual(why({ blueprints: 0, plans: 0, platformOwner: true }), ["trade:ownerNoTrade:you", "plan:ownerNoPlan:you"]);
  for (const k of [{ signedIn: false }, { administers: 0 }, { blueprints: 0 }, { plans: 0 }]) assert.equal(readiness({ ...full, ...k }).ready, false);
});
test("being VoiceUp's own administrator opens nothing by itself: a missing plan or trade still blocks", () => assert.equal(readiness({ ...full, plans: 0, platformOwner: true }).ready, false));
test("failures are told apart and refusals pass untouched", () => {
  assert.equal(faultOf({ code: "", message: "TypeError: Failed to fetch" }, false), "no_connection"); assert.equal(faultOf({ code: "", message: "TypeError: Failed to fetch" }), "service_down");
  assert.equal(faultOf({ code: "PGRST202", message: "Could not find the function" }), "engine_not_set_up"); assert.equal(faultOf({ code: "PGRST301", message: "JWT expired" }), "signed_out"); assert.equal(faultOf({ code: "57014", message: "canceling statement" }), "service_busy"); assert.equal(faultOf({ code: "", message: "", status: 503 }), "service_down");
  for (const e of [{ code: "EN403", message: "workspace_admin_required" }, { code: "EN503", message: "installation_unavailable" }, { code: "42501", message: "permission denied" }, { code: "23505", message: "duplicate" }, null, undefined]) { assert.equal(faultOf(e), undefined); assert.equal(plainFault(e), e); }
  assert.deepEqual([toEngineError(plainFault({ code: "PGRST202", message: "x" })).code, toEngineError(plainFault({ code: "PGRST301", message: "x" })).status], ["engine_not_set_up", 401]);
  assert.equal(canRetry("service_down"), true); assert.equal(canRetry("engine_not_set_up"), false);
});
test("every sentence exists in English, Hindi and Odia, and none is shared by two situations", () => {
  for (const [key, w] of Object.entries(readyCopy)) { assert.equal(w.length, 3, key); assert.match(w[1], /[\u0900-\u097F]/, key); assert.match(w[2], /[\u0B00-\u0B7F]/, key); }
  const reasons = ["signedOut", "noWorkspace", "notAdministrator", "noTrade", "noPlan", "ownerNoTrade", "ownerNoPlan"].map((k) => readyCopy[k][0]); assert.equal(new Set(reasons).size, reasons.length);
  const faults = ["no_connection", "service_down", "service_busy", "engine_not_set_up", "signed_out"]; for (const l of ["en", "hi", "or"]) assert.equal(new Set(faults.map((f) => faultSentence(f, l))).size, faults.length); assert.equal(faultSentence("slug_taken", "en"), undefined);
});
test("the old dead end is gone and an unread membership is never called a missing workspace", () => {
  const console_ = readFileSync("src/engine/saas/SaasConsole.tsx", "utf8"), words = readFileSync("src/engine/saas/copy.ts", "utf8");
  assert.doesNotMatch(words, /VoiceUp has to publish one first/); assert.match(console_, /if \(members\.error\) throw members\.error/); assert.match(console_, /if \(waiting\) return;/);
});
