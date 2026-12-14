import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

// Execute the actual public-page handlers, not a duplicate state-machine model.
// Services are simulated; this does not certify Auth, the browser or database.
const source = readFileSync(new URL("../src/pages/PublicCampaignPage.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("PublicCampaignPage.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name) {
  let found;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node.getText(ast);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(found, `real handler ${name} exists`);
  return ts.transpileModule(found, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
}
function fixture(overrides = {}) {
  const calls = [];
  const context = vm.createContext({
    pendingActivation: { email: "owner@example.invalid", phone: "+919876543210", channels: ["email", "sms"] },
    activationChannel: "email", activationCode: "123456", activationBusy: false, activationInFlight: { current: false },
    enrollmentPassword: "new-secure-password", confirmEnrollmentPassword: "new-secure-password",
    campaignAccountAccessPath: "/login?campaignId=campaign&campaign=campaign", campaign: { id: "campaign" },
    t: key => key, Error,
    saveSupporterEnrollmentContinuation: () => {}, clearSupporterEnrollmentContinuation: () => {},
    setActivationBusy: value => { context.activationBusy = value; },
    setActivationCode: value => { context.activationCode = value; },
    setEnrollmentPassword: value => { context.enrollmentPassword = value; },
    setConfirmEnrollmentPassword: value => { context.confirmEnrollmentPassword = value; },
    setPendingActivation: value => { context.pendingActivation = value; },
    setActivationChannel: value => { context.activationChannel = value; },
    setEnrollmentMessage: value => { context.message = value; },
    getCurrentSupporterIdentity: async () => ({ id: "owner" }),
    verifySupporterIdentifierOtp: async (identifier, code) => { calls.push(["verify", identifier, code]); return { id: "owner" }; },
    getUniversalSupporterEnrollmentStatus: async () => "password_required",
    finalizeUniversalSupporterPassword: async (_, principal) => { calls.push(["password", principal]); return "password_activated"; },
    requestSecondarySupporterIdentifier: async (identifier, principal) => { calls.push(["link", identifier, principal]); return "verification_required"; },
    verifySecondarySupporterIdentifier: async (identifier, code, principal) => { calls.push(["second", identifier, code, principal]); },
    requestSupporterIdentifierOtp: async (...args) => { calls.push(["resend", ...args]); },
    redeemIntegratedOwnership: async principal => { calls.push(["claim", principal]); return true; },
    ...overrides
  });
  vm.runInContext(handler("completeIntegratedActivation") + handler("resendIntegratedActivation"), context);
  return { context, calls, activate: () => context.completeIntegratedActivation(), resend: () => context.resendIntegratedActivation() };
}

test("public integrated enrollment verifies primary, finalizes once, then links secondary to the same principal", async () => {
  const f = fixture();
  await f.activate();
  assert.equal(f.context.pendingActivation.passwordPendingAuthUserId, "owner");
  assert.equal(f.context.pendingActivation.primaryAuthUserId, "owner");
  await f.activate();
  assert.equal(f.context.activationChannel, "sms");
  assert.equal(f.context.enrollmentPassword, "");
  assert.equal(f.context.pendingActivation.authUserId, "owner");
  await f.activate();
  assert.equal(f.context.pendingActivation.secondaryRequested, true);
  f.context.activationCode = "654321";
  await f.activate();
  assert.equal(f.context.pendingActivation, null);
  assert.equal(f.context.message, "account.integrated.bothLinked");
  assert.deepEqual(f.calls.map(call => call[0]), ["verify", "password", "link", "second", "claim"]);
});
test("existing accounts authenticate without replacing their permanent password", async () => {
  const f = fixture({ getUniversalSupporterEnrollmentStatus: async () => "existing_account_authenticated" });
  await f.activate();
  assert.equal(f.context.pendingActivation.authUserId, "owner");
  assert.equal(f.calls.some(call => call[0] === "password"), false);
  assert.equal(f.context.message, "account.integrated.existingSecond");
});
test("expired primary code can resend without signing again, and password-stage retry keeps its principal binding", async () => {
  const f = fixture({ pendingActivation: { email: "owner@example.invalid", channels: ["email"],
    primaryAuthUserId: "owner", passwordPendingAuthUserId: "owner" } });
  await f.resend();
  assert.equal(f.context.pendingActivation.passwordPendingAuthUserId, undefined);
  assert.equal(f.context.pendingActivation.primaryAuthUserId, "owner");
  assert.equal(f.context.enrollmentPassword, "");
  assert.equal(f.context.activationCode, "");
  assert.equal(f.calls[0][0], "resend");
  f.context.verifySupporterIdentifierOtp = async () => ({ id: "different-account" });
  f.context.activationCode = "123456";
  await f.activate();
  assert.equal(f.context.message, "account.integrated.activationFailed");
  assert.equal(f.context.pendingActivation.primaryAuthUserId, "owner");
  assert.equal(f.calls.some(call => call[0] === "password" || call[0] === "claim"), false);
});
test("secondary resend uses the authenticated linking service, never a generic login OTP", async () => {
  const f = fixture({ activationChannel: "sms", pendingActivation: { phone: "+919876543210", channels: ["sms"], authUserId: "owner" } });
  await f.resend();
  assert.deepEqual(f.calls, [["link", "+919876543210", "owner"]]);
  assert.equal(f.context.pendingActivation.secondaryRequested, true);
});
test("synchronous activation reservation rejects double clicks and overlapping resend before React rerenders", async () => {
  let release;
  let requests = 0;
  const f = fixture({ verifySupporterIdentifierOtp: () => { requests++; return new Promise(resolve => { release = resolve; }); } });
  const first = f.activate();
  // Deliberately simulate the pre-render value: React state is not the lock.
  f.context.activationBusy = false;
  await Promise.all([f.activate(), f.resend()]);
  assert.equal(requests, 1);
  assert.deepEqual(f.calls, []);
  release({ id: "owner" });
  await first;
  assert.equal(f.context.activationInFlight.current, false);
});
test("failed secondary verification retains retryable state without claiming ownership", async () => {
  const pending = { phone: "+919876543210", channels: ["sms"], authUserId: "owner", secondaryRequested: true };
  const f = fixture({ activationChannel: "sms", pendingActivation: pending,
    verifySecondarySupporterIdentifier: async () => { throw new Error("expired or conflicting"); } });
  await f.activate();
  assert.equal(f.context.pendingActivation, pending);
  assert.equal(f.context.activationInFlight.current, false);
  assert.equal(f.context.activationCode, "");
  assert.equal(f.calls.some(call => call[0] === "claim"), false);
});
test("a claim response after account switching cannot update the public page's ownership projection", async () => {
  const f = fixture({ lastSignedSigner: { id: "signer" }, linkedSupporterAccount: null,
    supporterAccountClaimGrant: { token: "synthetic" }, isUsableSupporterClaimGrant: () => true,
    claimSupporterAccount: async () => { f.context.getCurrentSupporterIdentity = async () => ({ id: "other" }); return { campaignId: "campaign", supporterId: "signer" }; },
    onSupporterAccountLinked: () => { throw new Error("must not publish a stale principal's result"); } });
  vm.runInContext(handler("redeemIntegratedOwnership"), f.context);
  assert.equal(await f.context.redeemIntegratedOwnership("owner"), false);
});
