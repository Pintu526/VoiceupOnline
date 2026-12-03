import { getVoiceupSupabaseClient } from "./voiceupSupabaseClient.ts";
import { VOICEUP_AUTH_STORAGE_KEY } from "./authSession.ts";
import { sanitizeVoiceupLoginReturnPath } from "./campaignAuthContext.ts";

export const SUPPORTER_AUTH_STORAGE_KEY = VOICEUP_AUTH_STORAGE_KEY;
export const SUPPORTER_EMAIL_CONFIRMATION_PATH = "/supporter-email-confirmed.html";
export const SUPPORTER_PASSWORD_RESET_PATH = "/supporter-reset-password.html";

export type SupporterAuthErrorCode =
  | "supporter_auth_unavailable"
  | "supporter_registration_failed"
  | "supporter_email_confirmation_not_enforced"
  | "supporter_login_failed"
  | "supporter_email_not_confirmed"
  | "supporter_otp_request_failed"
  | "supporter_otp_verification_failed"
  | "supporter_otp_session_failed"
  | "supporter_recovery_request_failed"
  | "supporter_recovery_verification_failed"
  | "supporter_recovery_update_failed";

export class SupporterAuthError extends Error {
  readonly code: SupporterAuthErrorCode;

  constructor(code: SupporterAuthErrorCode) {
    super(code);
    this.name = "SupporterAuthError";
    this.code = code;
  }
}

export interface SupporterAuthUser {
  id: string;
  email?: string;
  email_confirmed_at?: string | null;
  user_metadata?: Record<string, unknown>;
}

export interface SupporterAuthSession {
  user?: SupporterAuthUser;
}

export interface SupporterAuthClient {
  auth: {
    signInAnonymously(): Promise<{
      data: { user: SupporterAuthUser | null; session: SupporterAuthSession | null };
      error: unknown | null;
    }>;
    signUp(input: {
      email: string;
      password: string;
      options: { emailRedirectTo: string };
    }): Promise<{
      data: { user: SupporterAuthUser | null; session: SupporterAuthSession | null };
      error: unknown | null;
    }>;
    signInWithOAuth(input: { provider: "google"; options: { redirectTo: string } }): Promise<{ data: unknown; error: unknown | null }>;
    signInWithPassword(input: { email: string; password: string }): Promise<{
      data: { user: SupporterAuthUser | null; session: SupporterAuthSession | null };
      error: unknown | null;
    }>;
    signInWithOtp(input: {
      email: string;
      options: { emailRedirectTo: string; shouldCreateUser: boolean };
    }): Promise<{ data: unknown | null; error: unknown | null }>;
    verifyOtp(input: { email: string; token: string; type: "email" | "recovery" | "signup" }): Promise<{
      data: { user: SupporterAuthUser | null; session: SupporterAuthSession | null };
      error: unknown | null;
    }>;
    exchangeCodeForSession(code: string): Promise<{
      data: {
        user: SupporterAuthUser | null;
        session: SupporterAuthSession | null;
        redirectType?: string | null;
      };
      error: unknown | null;
    }>;
    setSession(input: { access_token: string; refresh_token: string }): Promise<{
      data: { session: SupporterAuthSession | null };
      error: unknown | null;
    }>;
    getSession(): Promise<{
      data: { session: SupporterAuthSession | null };
      error: unknown | null;
    }>;
    getUser(): Promise<{
      data: { user: SupporterAuthUser | null };
      error: unknown | null;
    }>;
    resetPasswordForEmail(email: string, options: { redirectTo: string }): Promise<{
      data: unknown | null;
      error: unknown | null;
    }>;
    updateUser(input: { password: string }): Promise<{
      data: { user: SupporterAuthUser | null };
      error: unknown | null;
    }>;
    onAuthStateChange(callback: (
      event: string,
      session: SupporterAuthSession | null
    ) => void): {
      data: { subscription: { unsubscribe(): void } };
    };
    signOut(options?: { scope?: "global" | "local" | "others" }): Promise<{ error: unknown | null }>;
  };
}

export interface SupporterIdentity {
  id: string;
  email: string;
  name?: string;
}

export interface SupporterRegistrationResult {
  status: "confirmation_required";
  email: string;
}

let supporterClient: SupporterAuthClient | null | undefined;

export function createSupporterAuthClient(
  supabaseUrl: string,
  supabaseAnonKey: string
): SupporterAuthClient {
  return getVoiceupSupabaseClient(supabaseUrl, supabaseAnonKey) as unknown as SupporterAuthClient;
}

export function getSupporterAuthClient(): SupporterAuthClient {
  if (supporterClient !== undefined) {
    if (!supporterClient) throw new SupporterAuthError("supporter_auth_unavailable");
    return supporterClient;
  }

  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  supporterClient = supabaseUrl && supabaseAnonKey
    ? createSupporterAuthClient(supabaseUrl, supabaseAnonKey)
    : null;

  if (!supporterClient) throw new SupporterAuthError("supporter_auth_unavailable");
  return supporterClient;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function confirmationRedirectUrl(origin: string, returnPath = "/login"): string {
  const redirect = new URL(SUPPORTER_EMAIL_CONFIRMATION_PATH, origin);
  const safeReturnPath = sanitizeVoiceupLoginReturnPath(returnPath);
  if (safeReturnPath !== "/login") redirect.searchParams.set("return_to", safeReturnPath);
  return redirect.toString();
}

function passwordResetRedirectUrl(origin: string): string {
  return new URL(SUPPORTER_PASSWORD_RESET_PATH, origin).toString();
}

async function clearLocalSupporterSession(client: SupporterAuthClient): Promise<void> {
  await client.auth.signOut({ scope: "local" });
}

export async function registerSupporterWithEmail(
  email: string,
  password: string,
  origin = window.location.origin,
  client = getSupporterAuthClient()
): Promise<SupporterRegistrationResult> {
  const normalizedEmail = normalizeEmail(email);
  const { data, error } = await client.auth.signUp({
    email: normalizedEmail,
    password,
    options: { emailRedirectTo: confirmationRedirectUrl(origin) }
  });

  if (error) throw new SupporterAuthError("supporter_registration_failed");

  // Supporter accounts must never become usable before mailbox ownership is
  // confirmed. Supabase returns a session here only when email confirmation is
  // disabled, which is a deployment configuration error for this flow.
  if (data.session || data.user?.email_confirmed_at) {
    // A response with no session did not sign anyone in. Clearing shared
    // auth here could sign out an unrelated account in another tab.
    if (data.session) await clearLocalSupporterSession(client);
    throw new SupporterAuthError("supporter_email_confirmation_not_enforced");
  }

  return { status: "confirmation_required", email: normalizedEmail };
}

export async function registerSupporterWithEmailForContext(
  email: string,
  password: string,
  returnPath: string,
  origin = window.location.origin,
  client = getSupporterAuthClient()
): Promise<SupporterRegistrationResult> {
  const normalizedEmail = normalizeEmail(email);
  const { data, error } = await client.auth.signUp({
    email: normalizedEmail,
    password,
    options: { emailRedirectTo: confirmationRedirectUrl(origin, returnPath) }
  });

  if (error) throw new SupporterAuthError("supporter_registration_failed");
  if (data.session || data.user?.email_confirmed_at) {
    if (data.session) await clearLocalSupporterSession(client);
    throw new SupporterAuthError("supporter_email_confirmation_not_enforced");
  }
  return { status: "confirmation_required", email: normalizedEmail };
}

export async function loginSupporterWithEmail(
  email: string,
  password: string,
  client = getSupporterAuthClient()
): Promise<SupporterIdentity> {
  const { data, error } = await client.auth.signInWithPassword({
    email: normalizeEmail(email),
    password
  });

  if (error || !data.session || !data.user) {
    throw new SupporterAuthError("supporter_login_failed");
  }

  if (!data.user.email_confirmed_at) {
    await clearLocalSupporterSession(client);
    throw new SupporterAuthError("supporter_email_not_confirmed");
  }

  return {
    id: data.user.id,
    email: normalizeEmail(data.user.email ?? email)
  };
}

export async function getCurrentSupporterIdentity(
  client = getSupporterAuthClient()
): Promise<SupporterIdentity | null> {
  const { data, error } = await client.auth.getUser();
  const user = data.user;
  if (error || !user?.id || !user.email) return null;
  if (!user.email_confirmed_at) {
    // This is a read of shared authentication state. An async response may
    // describe a previous principal after another tab has signed in; it must
    // never clear the current principal's session.
    return null;
  }
  const metadata = user.user_metadata;
  const name = typeof metadata?.full_name === "string"
    ? metadata.full_name.trim()
    : typeof metadata?.name === "string"
      ? metadata.name.trim()
      : "";
  return { id: user.id, email: normalizeEmail(user.email), name };
}

export async function requestSupporterEmailOtp(
  email: string,
  returnPath = "/login",
  origin = window.location.origin,
  client = getSupporterAuthClient(),
  allowAccountCreation = false
): Promise<void> {
  const normalizedEmail = normalizeEmail(email);
  const { error } = await client.auth.signInWithOtp({
    email: normalizedEmail,
    options: {
      emailRedirectTo: confirmationRedirectUrl(origin, returnPath),
      shouldCreateUser: allowAccountCreation
    }
  });
  if (error) throw new SupporterAuthError("supporter_otp_request_failed");
}

export async function verifySupporterEmailOtp(
  email: string,
  token: string,
  client = getSupporterAuthClient()
): Promise<SupporterIdentity> {
  const normalizedToken = token.trim();
  if (!/^\d{6,10}$/.test(normalizedToken)) {
    throw new SupporterAuthError("supporter_otp_verification_failed");
  }
  const { data, error } = await client.auth.verifyOtp({
    email: normalizeEmail(email),
    token: normalizedToken,
    type: "email"
  });
  if (error || !data.session || !data.user?.id || !data.user.email || !data.user.email_confirmed_at) {
    // A failed verification did not establish a session and must not sign out
    // an existing account in this or another tab.
    if (data.session) await clearLocalSupporterSession(client);
    throw new SupporterAuthError("supporter_otp_verification_failed");
  }
  return { id: data.user.id, email: normalizeEmail(data.user.email) };
}

/**
 * Establish a real Supabase session before a non-email OTP challenge. An
 * anonymous session is not granted workspace authority until the server
 * consumes a provider-verified proof bound to the same auth user id.
 */
export async function ensureSupporterOtpSession(
  client = getSupporterAuthClient()
): Promise<{ id: string; anonymous: boolean }> {
  const current = await client.auth.getUser();
  if (!current.error && current.data.user?.id) {
    return { id: current.data.user.id, anonymous: !current.data.user.email };
  }
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.session || !data.user?.id) {
    throw new SupporterAuthError("supporter_otp_session_failed");
  }
  return { id: data.user.id, anonymous: true };
}

/** Confirm an email/password signup with the code from the Confirm signup template. */
export async function verifySupporterSignupOtp(
  email: string,
  token: string,
  client = getSupporterAuthClient()
): Promise<SupporterIdentity> {
  const normalizedToken = token.trim();
  if (!/^\d{6,10}$/.test(normalizedToken)) {
    throw new SupporterAuthError("supporter_otp_verification_failed");
  }
  const { data, error } = await client.auth.verifyOtp({
    email: normalizeEmail(email), token: normalizedToken, type: "signup"
  });
  if (error || !data.session || !data.user?.id || !data.user.email || !data.user.email_confirmed_at) {
    throw new SupporterAuthError("supporter_otp_verification_failed");
  }
  return { id: data.user.id, email: normalizeEmail(data.user.email) };
}

export async function requestSupporterPasswordRecovery(
  email: string,
  origin = window.location.origin,
  client = getSupporterAuthClient()
): Promise<void> {
  const { error } = await client.auth.resetPasswordForEmail(normalizeEmail(email), {
    redirectTo: passwordResetRedirectUrl(origin)
  });
  if (error) throw new SupporterAuthError("supporter_recovery_request_failed");
}

export async function completeSupporterPasswordRecovery(
  email: string,
  token: string,
  newPassword: string,
  client = getSupporterAuthClient()
): Promise<void> {
  const normalizedEmail = normalizeEmail(email);
  const normalizedToken = token.trim();
  if (!/^\d{6,10}$/.test(normalizedToken) || newPassword.length < 12) {
    throw new SupporterAuthError("supporter_recovery_verification_failed");
  }
  // Only a successful recovery-type OTP can authorize a password update.
  const { data, error } = await client.auth.verifyOtp({
    email: normalizedEmail, token: normalizedToken, type: "recovery"
  });
  if (error || !data.session || !data.user?.id ||
      normalizeEmail(data.user.email ?? "") !== normalizedEmail) {
    throw new SupporterAuthError("supporter_recovery_verification_failed");
  }
  try {
    const { data: verified, error: verifyError } = await client.auth.getUser();
    if (verifyError || verified.user?.id !== data.user.id ||
        normalizeEmail(verified.user.email ?? "") !== normalizedEmail) {
      throw new SupporterAuthError("supporter_recovery_verification_failed");
    }
    const { error: updateError } = await client.auth.updateUser({ password: newPassword });
    if (updateError) throw new SupporterAuthError("supporter_recovery_update_failed");
  } finally {
    await clearLocalSupporterSession(client);
  }
}

export async function logoutSupporter(client = getSupporterAuthClient()): Promise<void> {
  await clearLocalSupporterSession(client);
}
