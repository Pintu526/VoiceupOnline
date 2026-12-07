import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { webcrypto } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  beginUniversalSupporterEnrollment,
  completeSupporterMobilePasswordRecovery,
  finalizeUniversalSupporterPassword,
  getCurrentSupporterIdentity,
  loginSupporterWithIdentifier,
  requestSecondarySupporterIdentifier,
  requestSupporterIdentifierOtp,
  verifySecondarySupporterIdentifier,
  verifySupporterIdentifierOtp
} from "../src/supporterAuth.ts";
import { loadVoiceupAccessManifest, resolveCampaignSupporterDestination } from "../src/accountAccess.ts";
import { normalizeLoginIdentifier, resolveCampaignVerificationPolicy, isPackageBFutureIdentityContract } from "../src/universalIdentity.ts";
import { validateEnrollmentRequest, genericEnrollmentResponse, normalizeEnrollmentEmail, normalizeEnrollmentPhone, parseIdentifierLinkRequest } from "../supabase/functions/voiceup-universal-identity/logic.ts";

const confirmedAt = "2026-12-07T00:00:00Z";
const owner = { id: "owner", email: "owner@example.test", email_confirmed_at: confirmedAt, phone: "+919876543210", phone_confirmed_at: confirmedAt };

function authClient(user = owner) {
  const calls = [];
  const client = {
    calls,
    auth: {
      getUser: async () => ({ data: { user }, error: null }),
      signInWithPassword: async input => { calls.push(["password", input]); return { data: { user, session: {} }, error: null }; },
      signInWithOtp: async input => { calls.push(["otp", input]); return { data: {}, error: null }; },
      verifyOtp: async input => { calls.push(["verify", input]); return { data: { user, session: {} }, error: null }; },
      updateUser: async input => { calls.push(["update", input]); return { data: { user }, error: null }; },
      signOut: async options => { calls.push(["signOut", options]); return { error: null }; }
    },
    functions: { invoke: async (name, input) => {
      calls.push([name, input.body]);
      const status = input.body.action === "begin_identifier_link" ? "verification_required" : input.body.action === "verify_identifier_link" ? "verified" : undefined;
      return { data: { accepted: true, status }, error: null };
    } }
  };
  return client;
}

test("email and mobile password login use one Supabase principal and unchanged password", async () => {
  const client = authClient();
  const email = await loginSupporterWithIdentifier(" OWNER@EXAMPLE.TEST ", "same-password", client);
  const mobile = await loginSupporterWithIdentifier("+91 (98765) 43210", "same-password", client);
  assert.equal(email.id, mobile.id);
  assert.deepEqual(client.calls, [
    ["password", { email: "owner@example.test", password: "same-password" }],
    ["password", { phone: "+919876543210", password: "same-password" }]
  ]);
});

test("identifier-specific confirmation is required even if the other identifier is verified", async () => {
  for (const [identifier, user] of [
    [owner.email, { ...owner, email_confirmed_at: null }],
    [owner.phone, { ...owner, phone_confirmed_at: null }],
    ["other@example.test", owner]
  ]) {
    const client = authClient(user);
    await assert.rejects(loginSupporterWithIdentifier(identifier, "password", client), /supporter_email_not_confirmed/);
    assert.deepEqual(client.calls.at(-1), ["signOut", { scope: "local" }]);
  }
});

test("mobile-only and email-only enrollment normalize identifiers and transmit no password", async () => {
  for (const phoneOnly of [true, false]) {
    const client = authClient();
    const result = await beginUniversalSupporterEnrollment({
      fullName: " Account Owner ", email: " OWNER@EXAMPLE.TEST ", phone: "+91 98765 43210",
      enableEmailLogin: !phoneOnly, enablePhoneLogin: phoneOnly,
      activationChannels: phoneOnly ? ["sms"] : ["email"]
    }, client);
    const payload = client.calls[0][1];
    assert.equal(payload.fullName, "Account Owner");
    assert.equal(payload.email, phoneOnly ? null : "owner@example.test");
    assert.equal(payload.phone, phoneOnly ? "+919876543210" : null);
    assert.equal("password" in payload, false);
    assert.equal(result.status, "activation_pending");
    assert.equal(validateEnrollmentRequest(payload).valid, true);
  }
});

test("invalid enrollment fails before invoking a public endpoint", async () => {
  const client = authClient();
  const input = { fullName: "Owner", email: "invalid", enableEmailLogin: true, enablePhoneLogin: false, activationChannels: ["email"] };
  await assert.rejects(beginUniversalSupporterEnrollment(input, client), /supporter_identifier_invalid/);
  assert.equal(validateEnrollmentRequest({ ...input, action: "begin_enrollment" }).valid, false);
  assert.deepEqual(client.calls, []);
});

test("secondary identifier conflicts and stale principals cannot update account identifiers", async () => {
  const client = authClient();
  await assert.rejects(requestSecondarySupporterIdentifier("other@example.test", owner.id, client));
  await assert.rejects(requestSecondarySupporterIdentifier(owner.phone, "different-user", client));
  await assert.rejects(verifySecondarySupporterIdentifier(owner.phone, "123456", "different-user", client));
  assert.deepEqual(client.calls, []);
});

test("secondary mobile verification checks the principal again after provider verification", async () => {
  const client = authClient({ ...owner, phone: undefined, phone_confirmed_at: null });
  assert.equal(await requestSecondarySupporterIdentifier(owner.phone, owner.id, client), "verification_required");
  assert.deepEqual(client.calls, [["voiceup-universal-identity", { action: "begin_identifier_link", identifier: owner.phone, expectedAuthUserId: owner.id }]]);
  let reads = 0;
  client.auth.getUser = async () => ({ data: { user: ++reads === 1 ? { ...owner, phone: undefined } : { ...owner, id: "switched-user" } }, error: null });
  await assert.rejects(verifySecondarySupporterIdentifier(owner.phone, "123456", owner.id, client), /supporter_otp_verification_failed/);
  assert.equal(client.calls.at(-1)[1].action, "verify_identifier_link");
  assert.equal(client.calls.some(([kind]) => kind === "update" || kind === "verify"), false);
});

test("mobile OTP login never creates an account and rejects wrong returned ownership", async () => {
  const client = authClient();
  await requestSupporterIdentifierOtp(owner.phone, "/login", "https://voiceup.test", client);
  assert.deepEqual(client.calls[0], ["otp", { phone: owner.phone, options: { channel: "sms", shouldCreateUser: false } }]);
  await assert.rejects(verifySupporterIdentifierOtp("+919000000000", "123456", client), /supporter_otp_verification_failed/);
});

test("mobile reset requires confirmed phone and a stable principal before password update", async () => {
  const unconfirmed = authClient({ ...owner, phone_confirmed_at: null });
  await assert.rejects(completeSupporterMobilePasswordRecovery(owner.phone, "123456", "new-secure-password", unconfirmed));
  assert.equal(unconfirmed.calls.some(([kind]) => kind === "update"), false);
  const switched = authClient();
  switched.auth.getUser = async () => ({ data: { user: { ...owner, id: "other" } }, error: null });
  await assert.rejects(completeSupporterMobilePasswordRecovery(owner.phone, "123456", "new-secure-password", switched));
  assert.equal(switched.calls.some(([kind]) => kind === "update"), false);
  const valid = authClient();
  await completeSupporterMobilePasswordRecovery(owner.phone, "123456", "new-secure-password", valid);
  assert.deepEqual(valid.calls.at(-2), ["update", { password: "new-secure-password" }]);
  assert.deepEqual(valid.calls.at(-1), ["signOut", { scope: "local" }]);
});

test("permanent password finalization rejects principal switches before calling the server", async () => {
  const client = authClient();
  await assert.rejects(finalizeUniversalSupporterPassword("new-secure-password", "other", client));
  assert.deepEqual(client.calls, []);
});

test("mobile-only account manifest preserves exact campaign ownership and permanent identity", async () => {
  const data = {
    schemaVersion: 1, user: { id: owner.id, email: "", phone: owner.phone, permanentAccountId: "permanent-account" },
    platformAdmin: false, hasAuthorizedAccess: true,
    supporterOwnerships: [{ accountId: "historical-link", workspaceId: "tenant-a", campaignId: "campaign-a", supporterId: "historical-supporter", campaignSlug: "campaign-a" }]
  };
  const manifest = await loadVoiceupAccessManifest({ rpc: async () => ({ data, error: null }) });
  assert.equal(manifest.user.permanentAccountId, "permanent-account");
  assert.equal(manifest.user.phone, owner.phone);
  assert.equal(resolveCampaignSupporterDestination(manifest, { campaignId: "campaign-a", campaignSlug: "campaign-a" })?.path, "/account/supporter/historical-link");
  assert.equal(resolveCampaignSupporterDestination(manifest, { campaignId: "campaign-b", campaignSlug: "campaign-b" }), null);
  assert.equal((await getCurrentSupporterIdentity(authClient({ id: owner.id, phone: owner.phone, phone_confirmed_at: confirmedAt }))).id, owner.id);
});

test("all four campaign verification combinations preserve truthful direct and screen evidence", () => {
  for (const [screen, sms, methods] of [[false, false, []], [true, false, ["screen_otp"]], [false, true, ["phone_otp"]], [true, true, ["screen_otp", "phone_otp"]]]) {
    const policy = resolveCampaignVerificationPolicy({ screenOtpEnabled: screen, smsOtpEnabled: sms });
    assert.deepEqual(policy.selectableMethods, methods);
    assert.equal(policy.direct, !screen && !sms);
  }
  assert.equal(resolveCampaignVerificationPolicy({}).direct, false);
  assert.equal(normalizeLoginIdentifier("not-a-phone12345678")?.kind, "chosen_user_id");
  assert.equal(isPackageBFutureIdentityContract({ referrerApprovalStatus: "pending", profileCompletionStatus: "complete", promotionEligible: true, gauPointsEligible: false, certificateDownloadEligible: false }), false);
});

function enrollmentHandler({ conflict = false, deliveryFailure = false, verifiedUser = null, reserve = true } = {}) {
  const calls = [];
  let handler;
  const admin = {
    auth: { admin: {
      createUser: async input => { calls.push(["create", input]); return { data: { user: conflict ? null : { id: owner.id } }, error: conflict ? { code: "exists" } : null }; },
      getUserById: async () => ({ data: { user: verifiedUser }, error: null }),
      updateUserById: async (id, input) => { calls.push(["finalize", id, input]); return { error: null }; }
    } },
    rpc: async (name, input) => { calls.push([name, input]); return { data: typeof reserve === "function" ? reserve() : reserve, error: null }; }
  };
  const auth = {
    getUser: async () => ({ data: { user: verifiedUser }, error: null }),
    verifyOtp: async input => { calls.push(["verify-linked", input]); return { data: { user: verifiedUser }, error: null }; },
    signInWithOtp: async input => { calls.push(["send", input]); return { error: deliveryFailure ? { code: "delivery" } : null }; }
  };
  const source = readFileSync(new URL("../supabase/functions/voiceup-universal-identity/index.ts", import.meta.url), "utf8").replace(/import\s*\{[\s\S]*?\}\s*from\s*"[^"]+";/g, "");
  const context = vm.createContext({
    Deno: { serve: callback => { handler = callback; }, env: { get: key => key === "SUPABASE_URL" ? "https://local-auth.test" : "test-key" } },
    createAdminClient: () => admin, createUserClient: () => ({ auth }),
    parseJson: req => req.json(), corsHeaders: {},
    jsonResponse: (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
    validateEnrollmentRequest, genericEnrollmentResponse, normalizeEnrollmentEmail, normalizeEnrollmentPhone, parseIdentifierLinkRequest,
    fetch: async (url, input) => { calls.push(["auth-update", url, input]); return new Response(JSON.stringify({ id: verifiedUser?.id }), { status: 200 }); },
    AbortSignal, Response, crypto: webcrypto, atob, console: { info() {}, warn() {}, error() {} }
  });
  vm.runInContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText, context);
  return { calls, request: (body, claims) => handler(new Request("https://local.test", {
    method: "POST", body: JSON.stringify(body),
    headers: claims ? { Authorization: `Bearer header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature` } : {}
  })) };
}

test("public enrollment gives identical responses for new, conflicting, and delivery-failed accounts", async () => {
  const body = { action: "begin_enrollment", fullName: "Owner", email: owner.email, phone: owner.phone, activationChannels: ["email", "sms"], supporterId: "untrusted-supporter" };
  const responses = [];
  for (const options of [{}, { conflict: true }, { deliveryFailure: true }]) {
    const endpoint = enrollmentHandler(options);
    const response = await endpoint.request(body);
    assert.equal(response.status, 202);
    responses.push(await response.text());
    assert.equal(endpoint.calls.some(([kind]) => kind === "finalize" || kind === "voiceup_bind_account_enrollment_context"), false);
    assert.equal("phone" in endpoint.calls[0][1], false);
    assert.equal(endpoint.calls.filter(([kind]) => kind === "send").length, 1);
  }
  assert.equal(new Set(responses).size, 1);
});

test("unauthenticated password finalization cannot reserve or update passwords", async () => {
  const endpoint = enrollmentHandler();
  const response = await endpoint.request({ action: "finalize_enrollment_password", expectedAuthUserId: owner.id, password: "new-secure-password" });
  assert.equal(response.status, 401);
  assert.deepEqual(endpoint.calls, []);
});

test("existing accounts keep their password after fresh OTP authentication", async () => {
  const endpoint = enrollmentHandler({ verifiedUser: owner });
  const response = await endpoint.request({ action: "finalize_enrollment_password", expectedAuthUserId: owner.id, password: "replacement-password" }, {
    sub: owner.id, amr: [{ method: "otp", timestamp: Math.floor(Date.now() / 1000) }]
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "existing_account_authenticated");
  assert.deepEqual(endpoint.calls, []);
});

test("stale, mismatched, and password-only authentication cannot finalize enrollment", async () => {
  const pendingUser = { ...owner, app_metadata: { voiceup_enrollment_pending: true } };
  for (const claims of [
    { sub: owner.id, amr: [{ method: "otp", timestamp: Math.floor(Date.now() / 1000) - 301 }] },
    { sub: "other-user", amr: [{ method: "otp", timestamp: Math.floor(Date.now() / 1000) }] },
    { sub: owner.id, amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) }] }
  ]) {
    const endpoint = enrollmentHandler({ verifiedUser: pendingUser });
    const response = await endpoint.request({ action: "finalize_enrollment_password", expectedAuthUserId: owner.id, password: "new-secure-password" }, claims);
    assert.equal(response.status, 401);
    assert.deepEqual(endpoint.calls, []);
  }
});

test("only the winning server reservation may set an enrollment password", async () => {
  let reservations = 0;
  const endpoint = enrollmentHandler({
    verifiedUser: { ...owner, app_metadata: { voiceup_enrollment_pending: true } },
    reserve: () => ++reservations === 1
  });
  const request = { action: "finalize_enrollment_password", expectedAuthUserId: owner.id, password: "new-secure-password" };
  const claims = { sub: owner.id, amr: [{ method: "otp", timestamp: Math.floor(Date.now() / 1000) }] };
  const responses = await Promise.all([endpoint.request(request, claims), endpoint.request(request, claims)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  assert.equal(endpoint.calls.filter(([kind]) => kind === "finalize").length, 1);
  assert.equal(endpoint.calls.find(([kind]) => kind === "finalize")[2].app_metadata.voiceup_enrollment_pending, false);
});

test("server binds secondary identifier changes to the expected bearer principal", async () => {
  const endpoint = enrollmentHandler({ verifiedUser: { ...owner, phone: "", phone_confirmed_at: null } });
  const body = { action: "begin_identifier_link", identifier: owner.phone, expectedAuthUserId: "switched-account" };
  assert.equal((await endpoint.request(body)).status, 401);
  assert.deepEqual(endpoint.calls, []);
  body.expectedAuthUserId = owner.id;
  assert.equal((await endpoint.request(body)).status, 200);
  const update = endpoint.calls.find(([kind]) => kind === "auth-update");
  assert.equal(update[1], "https://local-auth.test/auth/v1/user");
  assert.deepEqual(JSON.parse(update[2].body), { phone: owner.phone });
  assert.equal(endpoint.calls.some(([kind]) => kind === "finalize"), false);
});

test("server refuses identifier replacement and verifies secondary identity without changing password", async () => {
  const endpoint = enrollmentHandler({ verifiedUser: owner });
  assert.equal((await endpoint.request({ action: "begin_identifier_link", identifier: "another@example.test", expectedAuthUserId: owner.id })).status, 409);
  assert.deepEqual(endpoint.calls, []);
  const verified = await endpoint.request({ action: "verify_identifier_link", identifier: owner.phone, expectedAuthUserId: owner.id, code: "123456" });
  assert.equal(verified.status, 200);
  assert.equal((await verified.json()).status, "verified");
  assert.equal(endpoint.calls[0][1].type, "phone_change");
  assert.equal(endpoint.calls.some(([kind]) => kind === "finalize" || kind === "auth-update"), false);
});

test("universal identity Edge source typechecks against the installed Supabase SDK offline", () => {
  const workspace = fileURLToPath(new URL("../", import.meta.url)).replaceAll("\\", "/");
  const entry = fileURLToPath(new URL("../supabase/functions/voiceup-universal-identity/index.ts", import.meta.url)).replaceAll("\\", "/");
  const shim = `${workspace}tests/package-a-deno-globals.virtual.d.ts`;
  const options = { noEmit: true, strict: true, skipLibCheck: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"] };
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) => name === shim
    ? ts.createSourceFile(name, "declare const Deno: { env: { get(key: string): string | undefined }; serve(handler: (request: Request) => Response | Promise<Response>): void };", languageVersion)
    : getSourceFile(name, languageVersion, onError, shouldCreateNewSourceFile);
  host.resolveModuleNames = (modules, containingFile) => modules.map(name =>
    ts.resolveModuleName(name === "https://esm.sh/@supabase/supabase-js@2" ? "@supabase/supabase-js" : name, containingFile, options, ts.sys).resolvedModule
  );
  const program = ts.createProgram([entry, shim], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: name => name, getCurrentDirectory: () => workspace, getNewLine: () => "\n"
  }));
});
