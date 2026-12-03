import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../src/components/CampaignInlineAuthPanel.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const start = source.indexOf("  async function finishAuthenticatedRouting(");
const end = source.indexOf("  useEffect(() =>", start);
assert.ok(start >= 0 && end > start, "inline routing functions must exist");
const javascript = ts.transpile(source.slice(start, end), { target: ts.ScriptTarget.ES2020 });
const loadFunctions = new Function("scope", `with (scope) { ${javascript}\nreturn { finishAuthenticatedRouting, finishRoutingWithTimeout }; }`);

function harness() {
  const state = { manifest: null, missing: false, continueSigning: false, notified: [], resolved: [] };
  let currentUser = { id: "user-a", email: "a@example.test" };
  let manifest = async () => ({ user: { id: "user-a" } });
  let destination = null;
  const scope = {
    activeRef: { current: true }, routingToken: "opaque", context: { campaignSlug: "campaign-a" },
    getCurrentSupporterIdentity: async () => currentUser,
    loadVoiceupAccessManifest: () => manifest(),
    resolveCampaignSupporterDestination: () => destination,
    setManifest: (value) => { state.manifest = value; },
    setAccessMissing: (value) => { state.missing = value; },
    setCanContinueSigning: (value) => { state.continueSigning = value; },
    setIsError: () => {}, setMessage: () => {}, t: (key) => key,
    onAuthenticated: (value) => state.notified.push(value),
    resolveManifest: (value) => { state.manifest = value; state.missing = !destination; state.resolved.push(value); },
    window: { setTimeout, clearTimeout }
  };
  return { state, scope, functions: loadFunctions(scope), setUser: (user) => { currentUser = user; },
    setDestination: (value) => { destination = value; }, setManifestRequest: (fn) => { manifest = fn; } };
}

test("an unsigned authenticated user can continue the existing signing journey", async () => {
  const h = harness();
  await h.functions.finishAuthenticatedRouting();
  assert.equal(h.state.missing, true);
  assert.equal(h.state.continueSigning, true);
  assert.equal(h.state.notified[0].id, "user-a");
});

test("phone prechecks cannot request or redeem an unreviewed historical claim", async () => {
  const h = harness();
  await h.functions.finishAuthenticatedRouting();
  assert.equal(h.state.missing, true);
  assert.equal(h.state.continueSigning, true);
  assert.equal(h.state.resolved.length, 1);
});

test("an already owned supporter is routed from the account manifest, not phone entry", async () => {
  const h = harness();
  h.setDestination({ kind: "supporter" });
  await h.functions.finishAuthenticatedRouting();
  assert.equal(h.state.missing, false);
  assert.equal(h.state.continueSigning, false);
  assert.equal(h.state.resolved.length, 1);
  assert.equal(h.state.notified[0].id, "user-a");
});

test("an account switch during lookup cannot project the previous result", async () => {
  const h = harness();
  let release;
  h.setManifestRequest(() => new Promise((resolve) => { release = resolve; }));
  const pending = h.functions.finishAuthenticatedRouting();
  await new Promise((resolve) => setImmediate(resolve));
  h.setUser({ id: "user-b", email: "b@example.test" });
  release({ user: { id: "user-a" } });
  await pending;
  assert.equal(h.state.manifest, null);
  assert.equal(h.state.notified.length, 0);
});

test("a manifest from another account cannot be projected", async () => {
  const h = harness();
  h.setManifestRequest(async () => ({ user: { id: "user-b" } }));
  await h.functions.finishAuthenticatedRouting();
  assert.equal(h.state.manifest, null);
  assert.equal(h.state.notified.length, 0);
});

test("a timed-out lookup cannot update state if it later completes", async () => {
  const h = harness();
  let release;
  h.setManifestRequest(() => new Promise((resolve) => { release = resolve; }));
  h.scope.window = { setTimeout: (fn) => { queueMicrotask(fn); return 1; }, clearTimeout: () => {} };
  await assert.rejects(h.functions.finishRoutingWithTimeout(undefined, () => true), /routing_timeout/);
  release({ user: { id: "user-a" } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.state.manifest, null);
  assert.equal(h.state.notified.length, 0);
});

test("a campaign change cannot strand an in-flight login in the busy state", async () => {
  const effectStart = source.indexOf('  useEffect(() => {\n    if (!active || initialRoute === "historical_signature") return;');
  const submitEnd = source.indexOf("  async function recoverPassword()", effectStart);
  assert.ok(effectStart >= 0 && submitEnd > effectStart);
  const code = ts.transpile(`function install() {\n${source.slice(effectStart, submitEnd)}\nreturn submit;\n}`, {
    target: ts.ScriptTarget.ES2020
  });
  const install = new Function("scope", `with (scope) { ${code}\nreturn install(); }`);
  const effects = [];
  let releaseLogin;
  let identity = null;
  const state = { busy: false, revision: 0, routed: 0 };
  const scope = {
    active: true, activeRef: { current: true }, initialRoute: undefined,
    context: { campaignId: "campaign-a", campaignSlug: "campaign-a" }, routingToken: "old-token", routingRevision: 0,
    routingGeneration: { current: 0 }, authSubmissionInProgress: { current: false }, rerouteAfterSubmission: { current: false },
    useEffect: (fn) => effects.push(fn),
    creatingAccount: false, activationPending: false, method: "password", email: "a@example.test", password: "password",
    setBusy: (value) => { state.busy = value; }, setIsError: () => {}, setAccessMissing: () => {}, setMessage: () => {},
    setEmail: () => {}, setPassword: () => {}, setRoutingRevision: (update) => { state.revision = update(state.revision); },
    getCurrentSupporterIdentity: async () => identity,
    loginSupporterWithEmail: () => new Promise((resolve) => { releaseLogin = resolve; }),
    finishRoutingWithTimeout: async (_identity, isCurrent) => { if (isCurrent()) state.routed += 1; },
    safeMessage: () => "error", t: (key) => key
  };
  const submit = install(scope);
  const pending = submit({ preventDefault() {} });
  assert.equal(state.busy, true);
  scope.context = { campaignId: "campaign-b", campaignSlug: "campaign-b" };
  effects[0]();
  assert.equal(scope.rerouteAfterSubmission.current, true);
  identity = { id: "user-a", email: "a@example.test" };
  releaseLogin();
  await pending;
  assert.equal(state.busy, false);
  assert.equal(state.revision, 1);
  assert.equal(state.routed, 0, "stale submission must not route with the old campaign context");
  effects[0]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.routed, 1, "latest routing context is checked after login");
  assert.equal(state.busy, false);
});

test("closing the panel clears its own pending routing spinner without clearing a newer one", async () => {
  const start = source.indexOf('  useEffect(() => {\n    if (!active || initialRoute === "historical_signature") return;');
  const end = source.indexOf("  useEffect(() =>", start + 1);
  assert.ok(start >= 0 && end > start);
  const code = ts.transpile(`function install() {\n${source.slice(start, end)}\n}`, { target: ts.ScriptTarget.ES2020 });
  const install = new Function("scope", `with (scope) { ${code}\nreturn install(); }`);
  for (const newerSubmission of [false, true]) {
    let effect;
    let release;
    const state = { busy: false };
    const scope = {
      active: true, initialRoute: undefined, activeRef: { current: true },
      context: { campaignId: "campaign-a", campaignSlug: "campaign-a" }, routingRevision: 0,
      routingGeneration: { current: 0 }, authSubmissionInProgress: { current: false },
      rerouteAfterSubmission: { current: false }, useEffect: (fn) => { effect = fn; },
      getCurrentSupporterIdentity: async () => ({ id: "user-a", email: "a@example.test" }),
      finishRoutingWithTimeout: () => new Promise((resolve) => { release = resolve; }),
      setEmail: () => {}, setBusy: (value) => { state.busy = value; }, setIsError: () => {}, setMessage: () => {}, t: (key) => key
    };
    install(scope);
    const cleanup = effect();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(state.busy, true);
    if (newerSubmission) scope.routingGeneration.current += 1;
    scope.activeRef.current = false;
    cleanup();
    assert.equal(state.busy, newerSubmission);
    release();
    await new Promise((resolve) => setImmediate(resolve));
  }
});

test("password and email OTP route the authenticated principal rather than a later shared session", async () => {
  const start = source.indexOf("  async function submit(event: FormEvent)");
  const end = source.indexOf("  async function recoverPassword()", start);
  assert.ok(start >= 0 && end > start);
  const code = ts.transpile(source.slice(start, end), { target: ts.ScriptTarget.ES2020 });
  const loadSubmit = new Function("scope", `with (scope) { ${code}\nreturn submit; }`);
  for (const method of ["password", "email_otp"]) {
    const principal = { id: "authenticated-a", email: "a@example.test" };
    const routed = [];
    const scope = {
      authSubmissionInProgress: { current: false }, rerouteAfterSubmission: { current: false },
      routingGeneration: { current: 0 }, activeRef: { current: true },
      creatingAccount: false, activationPending: false, method, email: principal.email, password: "password", otp: "123456", otpSent: true,
      loginSupporterWithEmail: async () => principal, verifySupporterEmailOtp: async () => principal,
      finishRoutingWithTimeout: async (identity) => routed.push(identity),
      setBusy: () => {}, setIsError: () => {}, setAccessMissing: () => {}, setMessage: () => {}, setPassword: () => {}, setOtp: () => {},
      safeMessage: () => "error", t: (key) => key
    };
    await loadSubmit(scope)({ preventDefault() {} });
    assert.deepEqual(routed, [principal], method);
  }
});
