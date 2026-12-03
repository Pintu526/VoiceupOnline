import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const start = source.indexOf('  useEffect(() => {\n    if (!isPublicCampaignRoute || !isBackendConfigured) return;\n    try {\n      const { data } = getSupporterAuthClient().auth.onAuthStateChange');
const end = source.indexOf('  }, []);', start);
assert.ok(start >= 0 && end > start);
const effectCode = ts.transpile(source.slice(start, end + '  }, []);'.length));
const install = new Function("scope", `with (scope) { ${effectCode} }`);

function harness() {
  let callback;
  let cleared = 0;
  const state = { signer: "signer-a", grant: "grant-a", form: "draft", message: "previous", requests: ["request-a"] };
  const ref = (current) => ({ current });
  const scope = {
    isPublicCampaignRoute: true, isBackendConfigured: true,
    useEffect: (effect) => effect(),
    getSupporterAuthClient: () => ({ auth: { onAuthStateChange: (fn) => { callback = fn; return { data: { subscription: { unsubscribe() {} } } }; } } }),
    publicSigningAuthUserIdRef: ref(undefined), publicSigningIdentityGenerationRef: ref(0),
    publicSigningSubmissionRef: ref("attempt"), publicSupporterLookupGenerationRef: ref(0), publicSupporterLookupRef: ref("lookup"),
    publicMovementRequestLoadGenerationRef: ref(0), publicMovementRequestLoadRef: ref("request"),
    publicSigningCampaignRef: ref({ campaignId: "a" }), window: { sessionStorage: {} },
    clearPublicSigningJourney: () => { cleared += 1; }, blankSigner: "blank",
    setPublicForm: (v) => { state.form = v; }, setPublicMessage: (v) => { state.message = v; },
    setLastSignedSigner: (v) => { state.signer = v; }, setSupporterAccountClaimGrant: (v) => { state.grant = v; },
    setPublicMovementRequests: (v) => { state.requests = v; }, setOtpCode: () => {}, setOtpInput: () => {}, setOtpMessage: () => {},
    setPublicOtpExpiresAt: () => {}, setLastPublicOtpVerificationToken: () => {}, setLinkedSupporterAccount: () => {},
    setPublicMovementRequestsLoading: () => {}, setPublicMovementRequestsError: () => {}
  };
  install(scope);
  return { state, scope, event: (event, id) => callback(event, id ? { user: { id } } : null), get cleared() { return cleared; } };
}

test("anonymous to authenticated preserves the guest signing journey", () => {
  const h = harness();
  h.event("INITIAL_SESSION", null);
  h.event("SIGNED_IN", "a");
  assert.equal(h.state.signer, "signer-a");
  assert.equal(h.state.form, "draft");
  assert.equal(h.scope.publicSigningIdentityGenerationRef.current, 0);
  assert.equal(h.cleared, 0);
});

for (const [label, nextEvent, nextId] of [["switch accounts", "SIGNED_IN", "b"], ["sign out", "SIGNED_OUT", null]]) {
  test(`known principal ${label} clears participant data and invalidates pending work`, () => {
    const h = harness();
    h.event("INITIAL_SESSION", "a");
    h.event(nextEvent, nextId);
    assert.equal(h.state.signer, null);
    assert.equal(h.state.grant, null);
    assert.equal(h.state.form, "blank");
    assert.deepEqual(h.state.requests, []);
    assert.equal(h.scope.publicSigningIdentityGenerationRef.current, 1);
    assert.equal(h.scope.publicSupporterLookupGenerationRef.current, 1);
    assert.equal(h.scope.publicMovementRequestLoadGenerationRef.current, 1);
    assert.equal(h.scope.publicSigningSubmissionRef.current, null);
    assert.equal(h.cleared, 1);
  });
}

test("an in-flight committed signature response is not projected after an account change", async () => {
  const begin = source.indexOf("        const result = await submitPublicSignatureSecure(");
  const finish = source.indexOf("        publicSigningSubmissionRef.current = null;", begin);
  assert.ok(begin >= 0 && finish > begin);
  const snippet = ts.transpile(`async function run() {\n${source.slice(begin, finish)}\nreturn result;\n}`);
  const load = new Function("scope", `with (scope) { ${snippet}\nreturn run; }`);
  let resolve;
  const generation = { current: 0 };
  const scope = {
    submitPublicSignatureSecure: () => new Promise((r) => { resolve = r; }),
    publicParticipationSlug: "campaign", signerPayload: {}, consentPayload: {}, hasCommunicationConsent: false,
    submissionAttempt: { idempotencyKey: "key" }, identityGeneration: 0, publicSigningIdentityGenerationRef: generation
  };
  const pending = load(scope)();
  generation.current += 1;
  resolve({ signer: { id: "a" } });
  assert.equal(await pending, undefined);
});

test("an in-flight participation request cannot project into a different principal", async () => {
  const begin = source.indexOf("      const result = await submitParticipationRequest({");
  const finish = source.indexOf("      setPublicMessage(result.message);", begin);
  assert.ok(begin >= 0 && finish > begin);
  const snippet = ts.transpile(`async function run() {\n${source.slice(begin, finish)}\nreturn result;\n}`);
  const load = new Function("scope", `with (scope) { ${snippet}\nreturn run; }`);
  let resolve;
  const generation = { current: 0 };
  const scope = {
    submitParticipationRequest: () => new Promise((r) => { resolve = r; }),
    publicParticipationSlug: "campaign", lastSignedSigner: { phone: "synthetic" },
    lastPublicOtpVerificationToken: "test-token", idempotencyKey: "key", request: {},
    identityGeneration: 0, publicSigningIdentityGenerationRef: generation
  };
  const pending = load(scope)();
  generation.current += 1;
  resolve({ message: "recorded" });
  await assert.rejects(pending, /signing_identity_changed/);
});
