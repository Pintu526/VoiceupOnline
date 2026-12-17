import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  SUPPORTER_AUTH_STORAGE_KEY,
  SupporterAuthError,
  getCurrentSupporterIdentity,
  loginSupporterWithEmail,
  logoutSupporter,
  registerSupporterWithEmail,
  registerSupporterWithEmailForContext,
  requestSupporterEmailOtp,
  verifySupporterEmailOtp
} from "../src/supporterAuth.ts";

function fakeClient(overrides = {}) {
  const calls = { signUp: [], signIn: [], signOut: [] };
  const client = {
    auth: {
      async signUp(input) {
        calls.signUp.push(input);
        return overrides.signUp ?? { data: { user: { id: "new-user" }, session: null }, error: null };
      },
      async signInWithPassword(input) {
        calls.signIn.push(input);
        return overrides.signIn ?? {
          data: {
            user: {
              id: "supporter-user",
              email: "supporter@example.com",
              email_confirmed_at: "2026-10-26T09:00:00.000Z"
            },
            session: { access_token: "supporter-only-token" }
          },
          error: null
        };
      },
      async getUser() {
        return overrides.getUser ?? {
          data: {
            user: {
              id: "supporter-user",
              email: "supporter@example.com",
              email_confirmed_at: "2026-10-26T09:00:00.000Z"
            }
          },
          error: null
        };
      },
      async signOut(options) {
        calls.signOut.push(options);
        return { error: null };
      }
    }
  };
  return { client, calls };
}

test("supporter registration requests email confirmation without creating an active session", async () => {
  const { client, calls } = fakeClient();
  const result = await registerSupporterWithEmail(
    "  Supporter@Example.COM ",
    "correct horse battery staple",
    "https://gaumata.cloud/c/gau-samman-ahvaan-abhiyan",
    client
  );

  assert.deepEqual(result, { status: "confirmation_required", email: "supporter@example.com" });
  assert.deepEqual(calls.signUp, [{
    email: "supporter@example.com",
    password: "correct horse battery staple",
    options: { emailRedirectTo: "https://gaumata.cloud/supporter-email-confirmed.html" }
  }]);
  assert.deepEqual(calls.signOut, []);
});

test("email OTP account creation is explicit and existing-account login remains the default", async () => {
  const requests = [];
  const genericRequests = [];
  const client = {
    auth: { signInWithOtp: async (payload) => { requests.push(payload); return { error: null }; } },
    functions: { invoke: async (name, input) => { genericRequests.push([name, input]); return { error: null }; } }
  };
  await requestSupporterEmailOtp("new@example.com", "/login", "https://voiceup.test", client);
  await requestSupporterEmailOtp("new@example.com", "/login", "https://voiceup.test", client, true);
  assert.equal(genericRequests.length, 1);
  assert.equal(genericRequests[0][0], "voiceup-universal-identity");
  assert.equal(genericRequests[0][1].body.action, "request_existing_account_code");
  assert.equal(genericRequests[0][1].body.identifier, "new@example.com");
  assert.equal(requests.length, 1, "ordinary login must never bypass the generic request boundary");
  assert.equal(requests[0].options.shouldCreateUser, true, "explicit onboarding enrollment keeps its existing provider contract");
});

test("registration fails closed when Supabase email confirmation is disabled", async () => {
  const { client, calls } = fakeClient({
    signUp: {
      data: {
        user: { id: "new-user", email_confirmed_at: "2026-10-26T09:00:00.000Z" },
        session: { access_token: "unexpected-token" }
      },
      error: null
    }
  });

  await assert.rejects(
    registerSupporterWithEmail("supporter@example.com", "password", "https://voiceup.live", client),
    (error) => error instanceof SupporterAuthError
      && error.code === "supporter_email_confirmation_not_enforced"
  );
  assert.deepEqual(calls.signOut, [{ scope: "local" }]);
});

test("a signup response without a session does not clear an unrelated shared session", async () => {
  for (const contextual of [false, true]) {
    const { client, calls } = fakeClient({ signUp: {
      data: { user: { id: "other-user", email_confirmed_at: "2026-10-26T09:00:00.000Z" }, session: null },
      error: null
    } });
    const signup = contextual
      ? registerSupporterWithEmailForContext("other@example.test", "password", "/login", "https://voiceup.test", client)
      : registerSupporterWithEmail("other@example.test", "password", "https://voiceup.test", client);
    await assert.rejects(signup, (error) => error instanceof SupporterAuthError && error.code === "supporter_email_confirmation_not_enforced");
    assert.deepEqual(calls.signOut, []);
  }
});

test("supporter login accepts only a confirmed email identity", async () => {
  const { client, calls } = fakeClient();
  const identity = await loginSupporterWithEmail(" SUPPORTER@example.com ", "password", client);

  assert.deepEqual(identity, { id: "supporter-user", email: "supporter@example.com" });
  assert.deepEqual(calls.signIn, [{ email: "supporter@example.com", password: "password" }]);
  assert.deepEqual(calls.signOut, []);
});

test("supporter login clears any local session returned for an unconfirmed identity", async () => {
  const { client, calls } = fakeClient({
    signIn: {
      data: {
        user: { id: "unconfirmed-user", email: "supporter@example.com", email_confirmed_at: null },
        session: { access_token: "unconfirmed-token" }
      },
      error: null
    }
  });

  await assert.rejects(
    loginSupporterWithEmail("supporter@example.com", "password", client),
    (error) => error instanceof SupporterAuthError && error.code === "supporter_email_not_confirmed"
  );
  assert.deepEqual(calls.signOut, [{ scope: "local" }]);
});

test("supporter logout is local to the supporter session namespace", async () => {
  const { client, calls } = fakeClient();
  await logoutSupporter(client);
  assert.deepEqual(calls.signOut, [{ scope: "local" }]);
});

test("supporter logout reports a returned sign-out error", async () => {
  const client = { auth: { signOut: async () => ({ error: new Error("sign out failed") }) } };
  await assert.rejects(logoutSupporter(client), (error) =>
    error instanceof SupporterAuthError && error.code === "supporter_logout_failed");
});

test("current supporter identity is accepted only from a confirmed isolated session", async () => {
  const { client } = fakeClient();
  assert.deepEqual(await getCurrentSupporterIdentity(client), {
    id: "supporter-user",
    email: "supporter@example.com",
    name: "", phone: undefined, primaryIdentifier: "supporter@example.com", primaryIdentifierKind: "email"
  });

  const unconfirmed = fakeClient({
    getUser: {
      data: {
        user: {
          id: "supporter-user",
          email: "supporter@example.com",
          email_confirmed_at: null
        }
      },
      error: null
    }
  });
  assert.equal(await getCurrentSupporterIdentity(unconfirmed.client), null);
  assert.deepEqual(unconfirmed.calls.signOut, []);
});

test("a stale unconfirmed identity read cannot sign out a newer shared session", async () => {
  let resolveUser;
  let currentSession = "old";
  const client = { auth: {
    getUser: () => new Promise((resolve) => { resolveUser = resolve; }),
    signOut: async () => { currentSession = null; return { error: null }; }
  } };
  const pending = getCurrentSupporterIdentity(client);
  currentSession = "new";
  resolveUser({ data: { user: { id: "old", email: "old@example.com", email_confirmed_at: null } }, error: null });
  assert.equal(await pending, null);
  assert.equal(currentSession, "new");
});

test("failed email OTP verification preserves an existing shared session", async () => {
  let signOuts = 0;
  const client = { auth: {
    verifyOtp: async () => ({ data: { user: null, session: null }, error: { message: "invalid" } }),
    signOut: async () => { signOuts += 1; return { error: null }; }
  } };
  await assert.rejects(verifySupporterEmailOtp("person@example.com", "123456", client),
    (error) => error instanceof SupporterAuthError && error.code === "supporter_otp_verification_failed");
  assert.equal(signOuts, 0);
});

test("supporter and Business OS entry points use the same Supabase client without mixing authorization logic", () => {
  const source = readFileSync(new URL("../src/supporterAuth.ts", import.meta.url), "utf8");
  const backendSource = readFileSync(new URL("../src/backend.ts", import.meta.url), "utf8");

  assert.equal(SUPPORTER_AUTH_STORAGE_KEY, "voiceup-auth-session-v2");
  assert.match(source, /getVoiceupSupabaseClient\(supabaseUrl, supabaseAnonKey\)/);
  assert.match(backendSource, /getVoiceupSupabaseClient\(supabaseUrl!, supabaseAnonKey!\)/);
  assert.doesNotMatch(source, /signInWithSupabase|voiceup_claim_supporter_account|submitPublicSignature/);
});
