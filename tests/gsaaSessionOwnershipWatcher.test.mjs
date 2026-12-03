import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../src/pages/PublicCampaignPage.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const start = source.indexOf('  useEffect(() => {\n    try {\n      const { data } = getSupporterAuthClient().auth.onAuthStateChange');
const ending = '  }, [campaign.id, campaign.slug, supporterSessionRevision]);';
const end = source.indexOf(ending, start);
assert.ok(start >= 0 && end > start, "actual ownership effects must exist");
const effectsSource = source.slice(start, end + ending.length);
const javascript = ts.transpile(`function installEffects() {\n${effectsSource}\n}\ninstallEffects();`, {
  target: ts.ScriptTarget.ES2020
});
const installEffects = new Function("scope", `with (scope) { ${javascript} }`);
const flush = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

function harness() {
  const state = { session: null, checking: true, error: false, revision: 0 };
  const ref = (current) => ({ current });
  let callback;
  let userRequest = async () => ({ data: { user: { id: "user-a", email: "a@example.test", email_confirmed_at: "yes" } }, error: null });
  let manifestRequest = async () => ({
    user: { id: "user-a" },
    supporterOwnerships: [{ campaignId: "campaign-a", campaignSlug: "campaign-a", accountId: "account-a", workspaceId: "workspace-a", supporterId: "supporter-a", supporterName: "A" }],
    volunteerAssignments: [], coordinatorBindings: []
  });
  let destination = { id: "campaign-supporter:account-a", path: "/owned", workspaceId: "workspace-a" };
  const dashboard = {
    account: { accountId: "account-a", campaignId: "campaign-a", supporterId: "supporter-a", workspaceId: "workspace-a" },
    campaign: { slug: "campaign-a" }, supporter: { name: "A", status: "verified" }
  };
  let effects = [];
  const scope = {
    campaign: { id: "campaign-a", slug: "campaign-a" }, supporterSessionRevision: 0,
    supporterAuthUserIdRef: ref(undefined), supporterSessionRef: ref(null), supporterSessionGenerationRef: ref(0),
    useEffect: (effect) => effects.push(effect),
    setSupporterSession: (value) => { state.session = value; },
    setSupporterSessionChecking: (value) => { state.checking = value; },
    setSupporterAccessError: (value) => { state.error = value; },
    setAccountMenuOpen: () => {},
    setSupporterSessionRevision: (update) => { state.revision = update(state.revision); },
    getSupporterAuthClient: () => ({ auth: {
      getUser: () => userRequest(),
      onAuthStateChange: (fn) => { callback = fn; return { data: { subscription: { unsubscribe() {} } } }; }
    } }),
    loadVoiceupAccessManifest: () => manifestRequest(),
    resolveCampaignSupporterDestination: () => destination,
    loadOwnedSupporterDashboard: async () => dashboard
  };
  installEffects(scope);
  effects[0]();
  let cleanup = effects[1]();
  return {
    state, scope, dashboard,
    setUserRequest: (fn) => { userRequest = fn; },
    setManifestRequest: (fn) => { manifestRequest = fn; },
    setDestination: (value) => { destination = value; },
    event: (event, id) => callback(event, id ? { user: { id } } : null),
    rerun: () => { cleanup(); cleanup = effects[1](); }
  };
}

test("same-user revalidation avoids flicker while pending, then fails closed and can retry", async () => {
  const h = harness();
  await flush();
  assert.equal(h.state.session?.authUserId, "user-a");
  const pending = deferred();
  h.setUserRequest(() => pending.promise);
  h.event("SIGNED_IN", "user-a");
  assert.equal(h.state.checking, false);
  h.rerun();
  assert.equal(h.state.session?.authUserId, "user-a");
  pending.resolve({ data: { user: null }, error: new Error("temporary") });
  await flush();
  assert.equal(h.state.session, null);
  assert.equal(h.state.error, true);
  h.setUserRequest(async () => ({ data: { user: { id: "user-a", email: "a@example.test", email_confirmed_at: "yes" } }, error: null }));
  h.event("SIGNED_IN", "user-a");
  h.rerun();
  await flush();
  assert.equal(h.state.session?.authUserId, "user-a");
  assert.equal(h.state.error, false);
});

test("inline authentication invalidates another principal before ownership is rechecked", () => {
  const start = source.indexOf("onAuthenticated={(principal) => {");
  const end = source.indexOf("\n                  }}", start);
  assert.ok(start >= 0 && end > start);
  const body = source.slice(start + "onAuthenticated={(principal) => {".length, end);
  const run = new Function("scope", "principal", `with (scope) { ${body} }`);
  const h = harness();
  h.scope.supporterAuthUserIdRef.current = "user-a";
  h.scope.supporterSessionRef.current = { authUserId: "user-a" };
  h.state.session = h.scope.supporterSessionRef.current;
  const before = h.scope.supporterSessionGenerationRef.current;
  run(h.scope, { id: "user-b", email: "b@example.test" });
  assert.equal(h.scope.supporterAuthUserIdRef.current, "user-b");
  assert.equal(h.scope.supporterSessionGenerationRef.current, before + 1);
  assert.equal(h.state.session, null);
  assert.equal(h.state.checking, true);
  assert.equal(h.state.revision, 1);
});

test("switching users clears the old owner and ignores stale ownership responses", async () => {
  const h = harness();
  await flush();
  const pending = deferred();
  h.setManifestRequest(() => pending.promise);
  h.event("SIGNED_IN", "user-a");
  h.rerun();
  await flush();
  h.event("SIGNED_IN", "user-b");
  assert.equal(h.state.session, null);
  pending.resolve({ user: { id: "user-a" }, supporterOwnerships: [{ campaignId: "campaign-a", campaignSlug: "campaign-a", accountId: "account-a", workspaceId: "workspace-a", supporterId: "supporter-a", supporterName: "A" }], volunteerAssignments: [], coordinatorBindings: [] });
  await flush();
  assert.equal(h.state.session, null);
  h.setUserRequest(async () => ({ data: { user: { id: "user-b", email: "b@example.test", email_confirmed_at: "yes" } }, error: null }));
  h.setManifestRequest(async () => ({ user: { id: "user-b" }, supporterOwnerships: [], volunteerAssignments: [], coordinatorBindings: [] }));
  h.rerun();
  await flush();
  assert.equal(h.state.session, null);
  assert.equal(h.state.checking, false);
});

test("a stale callback does not prevent rechecking the authoritative current user", async () => {
  const h = harness();
  await flush();
  h.scope.supporterAuthUserIdRef.current = "obsolete-user";
  h.rerun();
  await flush();
  assert.equal(h.scope.supporterAuthUserIdRef.current, "user-a");
  assert.equal(h.state.session?.authUserId, "user-a");
  assert.equal(h.state.error, false);
});

test("initial session and sign-out invalidate earlier asynchronous ownership reads", async () => {
  const h = harness();
  await flush();
  h.event("INITIAL_SESSION", "user-b");
  assert.equal(h.state.session, null);
  h.setUserRequest(async () => ({ data: { user: { id: "user-b", email: "b@example.test", email_confirmed_at: "yes" } }, error: null }));
  h.setManifestRequest(async () => ({ user: { id: "user-b" }, supporterOwnerships: [], volunteerAssignments: [], coordinatorBindings: [] }));
  h.rerun();
  await flush();
  assert.equal(h.state.session, null);
  h.event("SIGNED_OUT", null);
  assert.equal(h.scope.supporterAuthUserIdRef.current, null);
});

test("a rejected authentication credential clears a cached owner", async () => {
  const h = harness();
  await flush();
  assert.equal(h.state.session?.authUserId, "user-a");
  h.setUserRequest(async () => ({ data: { user: null }, error: { status: 401 } }));
  h.event("SIGNED_IN", "user-a");
  h.rerun();
  await flush();
  assert.equal(h.state.session, null);
});

test("a missing auth session clears cached ownership even when reported as status 400", async () => {
  const h = harness();
  await flush();
  assert.equal(h.state.session?.authUserId, "user-a");
  h.setUserRequest(async () => ({ data: { user: null }, error: { status: 400, name: "AuthSessionMissingError" } }));
  h.event("SIGNED_IN", "user-a");
  h.rerun();
  await flush();
  assert.equal(h.state.session, null);
  assert.equal(h.scope.supporterAuthUserIdRef.current, null);
  assert.equal(h.state.error, false);
});

test("a repeated sign-in retries an ownership lookup that previously failed", async () => {
  const h = harness();
  h.setManifestRequest(async () => { throw new Error("temporary"); });
  await flush();
  assert.equal(h.state.session, null);
  assert.equal(h.state.error, true);
  h.setManifestRequest(async () => ({ user: { id: "user-a" }, supporterOwnerships: [{ campaignId: "campaign-a", campaignSlug: "campaign-a", accountId: "account-a", workspaceId: "workspace-a", supporterId: "supporter-a", supporterName: "A" }], volunteerAssignments: [], coordinatorBindings: [] }));
  h.event("SIGNED_IN", "user-a");
  h.rerun();
  await flush();
  assert.equal(h.state.session?.authUserId, "user-a");
  assert.equal(h.state.error, false);
});

test("a manifest for a different principal clears the previous projection", async () => {
  const h = harness();
  await flush();
  assert.equal(h.state.session?.authUserId, "user-a");
  h.setManifestRequest(async () => ({ user: { id: "user-b" }, supporterOwnerships: [], volunteerAssignments: [], coordinatorBindings: [] }));
  h.event("SIGNED_IN", "user-a");
  h.rerun();
  await flush();
  assert.equal(h.state.session, null);
  assert.equal(h.state.error, true);
});

test("a destination for another owned account is never projected", async () => {
  const h = harness();
  h.setDestination({ id: "campaign-supporter:another", workspaceId: "workspace-a", path: "/other" });
  await flush();
  assert.equal(h.state.session, null);
  assert.equal(h.state.error, true);
});

test("unverified or wrong-campaign dashboards cannot establish ownership", async () => {
  const h = harness();
  h.dashboard.supporter.status = "pending";
  await flush();
  assert.equal(h.state.session, null);
  h.dashboard.supporter.status = "verified";
  h.dashboard.campaign.slug = "different";
  h.event("SIGNED_IN", "user-a");
  h.rerun();
  await flush();
  assert.equal(h.state.session, null);
});

test("the duplicate state reports no new signature without claiming ownership", () => {
  const gate = source.indexOf('(publicMessage === "existing_supporter_duplicate" || verificationOutcome === "secure_access_required") ? (');
  const form = source.indexOf('id="public-sign-form"', gate);
  assert.ok(gate > 0 && form > gate);
  assert.match(source.slice(gate, form), /public\.existingSupporterDuplicate/);
  assert.match(source.slice(gate, form), /account\.login\.accessUnavailable/);
  assert.match(source.slice(gate, form), /handleStartNewJourney\(\)/);
  assert.doesNotMatch(source, /if \(publicMessage !== "existing_supporter_duplicate"\) return;\s*setVerificationOutcome\("secure_access_required"\);\s*setAuthPopoverOpen\(true\)/);
});

test("both server duplicate codes select the truthful duplicate state", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const start = app.indexOf('error.code === "screen_verification_existing_supporter"');
  const end = app.indexOf("return;", start);
  assert.ok(start >= 0 && end > start);
  assert.match(app.slice(start, end), /campaign_phone_duplicate/);
  assert.match(app.slice(start, end), /setPublicMessage\("existing_supporter_duplicate"\)/);
});

test("a neutral screen submission receipt does not render the signing success or ownership detail", () => {
  assert.match(source, /const neutralSubmissionReceived = publicMessage === "screen_submission_received"/);
  const start = source.indexOf('{neutralSubmissionReceived ? (');
  const end = source.indexOf(') : supporterSessionChecking ? (', start);
  assert.ok(start >= 0 && end > start);
  const receipt = source.slice(start, end);
  assert.match(receipt, /Request received/);
  assert.match(receipt, /Sign in to check your account/);
  assert.doesNotMatch(receipt, /lastSignedSigner|dashboard|supporter\.name|claim|recorded|signed/i);
  assert.match(source, /!neutralSubmissionReceived && ownedCampaignSignature && supporterSession\?\.dashboard/);
  assert.match(source, /!neutralSubmissionReceived && !hasSignedCampaign && !ownedCampaignSignature/);
});
