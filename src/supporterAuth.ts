import { getVoiceupSupabaseClient } from "./voiceupSupabaseClient.ts";
import { VOICEUP_AUTH_STORAGE_KEY } from "./authSession.ts";
import { sanitizeVoiceupLoginReturnPath } from "./campaignAuthContext.ts";
import { canonicalPublicSigningPhone } from "./publicSigningJourney.ts";
import {
  normalizeAccountId,
  normalizeEmailIdentifier,
  normalizeLoginIdentifier,
  normalizePhoneIdentifier,
  type UniversalLoginIdentifierKind
} from "./universalIdentity.ts";

export const SUPPORTER_AUTH_STORAGE_KEY = VOICEUP_AUTH_STORAGE_KEY;
export const SUPPORTER_EMAIL_CONFIRMATION_PATH = "/supporter-email-confirmed.html";
export const SUPPORTER_PASSWORD_RESET_PATH = "/supporter-reset-password.html";

export type SupporterAuthErrorCode =
  | "supporter_auth_unavailable"
  | "supporter_registration_failed"
  | "supporter_email_confirmation_not_enforced"
  | "supporter_login_failed"
  | "supporter_logout_failed"
  | "supporter_email_not_confirmed"
  | "supporter_otp_request_failed"
  | "supporter_otp_verification_failed"
  | "supporter_otp_session_failed"
  | "supporter_recovery_request_failed"
  | "supporter_recovery_verification_failed"
  | "supporter_recovery_update_failed"
  | "supporter_identifier_invalid"
  | "supporter_enrollment_unavailable";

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
  phone?: string;
  phone_confirmed_at?: string | null;
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
}

export interface SupporterAuthSession {
  user?: SupporterAuthUser;
  access_token?: string;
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
      options: { emailRedirectTo: string; data?: Record<string, unknown> };
    } | {
      phone: string;
      password: string;
      options: { channel: "sms"; data?: Record<string, unknown> };
    }): Promise<{
      data: { user: SupporterAuthUser | null; session: SupporterAuthSession | null };
      error: unknown | null;
    }>;
    signInWithOAuth(input: { provider: "google"; options: { redirectTo: string } }): Promise<{ data: unknown; error: unknown | null }>;
    signInWithPassword(input: { email: string; password: string } | { phone: string; password: string }): Promise<{
      data: { user: SupporterAuthUser | null; session: SupporterAuthSession | null };
      error: unknown | null;
    }>;
    signInWithOtp(input: {
      email: string;
      options: { emailRedirectTo: string; shouldCreateUser: boolean };
    } | {
      phone: string;
      options: { channel: "sms"; shouldCreateUser: boolean };
    }): Promise<{ data: unknown | null; error: unknown | null }>;
    verifyOtp(input:
      | { email: string; token: string; type: "email" | "recovery" | "signup" | "email_change" }
      | { phone: string; token: string; type: "sms" | "phone_change" }
    ): Promise<{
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
    updateUser(input: { password?: string; email?: string; phone?: string }): Promise<{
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
  functions: {
    invoke<T>(name: string, input: { body: Record<string, unknown>; headers?: Record<string, string> }): Promise<{
      data: T | null;
      error: unknown | null;
    }>;
  };
  rpc<T>(name: string, args?: Record<string, unknown>): Promise<{
    data: T | null;
    error: unknown | null;
  }>;
}

export interface SupporterIdentity {
  id: string;
  permanentAccountId?: string;
  email: string;
  phone?: string;
  primaryIdentifier?: string;
  primaryIdentifierKind?: UniversalLoginIdentifierKind | "account_id";
  name?: string;
  passwordEnrollmentPending?: true;
  dependentAccount?: true;
}

function isDependentAuthUser(user: SupporterAuthUser | null | undefined): boolean {
  return Boolean(user?.app_metadata?.voiceup_dependent_principal === true &&
    user.app_metadata?.voiceup_internal_principal === true &&
    normalizeAccountId(String(user.app_metadata?.voiceup_account_id ?? "")));
}

export interface UniversalSupporterEnrollmentInput {
  fullName: string;
  email?: string;
  phone?: string;
  enableEmailLogin: boolean;
  enablePhoneLogin: boolean;
  activationChannels: Array<"email" | "sms">;
  campaignId?: string;
  campaignSlug?: string;
  supporterId?: string;
}

export interface UniversalSupporterEnrollmentResult {
  status: "activation_pending";
  activationChannels: Array<"email" | "sms">;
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
  return normalizeEmailIdentifier(email);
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

export async function loginSupporterWithIdentifier(
  identifier: string,
  password: string,
  client = getSupporterAuthClient()
): Promise<SupporterIdentity> {
  const permanentAccountId = normalizeAccountId(identifier);
  if (permanentAccountId) {
    const { data: native, error } = await client.functions.invoke<{
      access_token?: string; refresh_token?: string; user?: { id?: string };
    }>("voiceup-account-password", { body: { accountId: permanentAccountId, password } });
    if (error || !native?.access_token || !native.refresh_token || !native.user?.id) {
      throw new SupporterAuthError("supporter_login_failed");
    }
    const expected = native.user.id;
    const { data: accepted, error: sessionError } = await client.auth.setSession({ access_token: native.access_token, refresh_token: native.refresh_token });
    const { data: current, error: userError } = await client.auth.getUser();
    if (sessionError || userError || accepted.session?.user?.id !== expected || current.user?.id !== expected) {
      await clearLocalSupporterSession(client);
      throw new SupporterAuthError("supporter_login_failed");
    }
    const identity = await getCurrentSupporterIdentity(client);
    if (!identity || identity.id !== expected) {
      await clearLocalSupporterSession(client);
      throw new SupporterAuthError("supporter_login_failed");
    }
    return { ...identity, permanentAccountId };
  }
  const normalized = normalizeLoginIdentifier(identifier);
  if (!normalized || normalized.kind === "chosen_user_id") {
    throw new SupporterAuthError("supporter_login_failed");
  }
  const credentials = normalized.kind === "email"
    ? { email: normalized.value, password }
    : { phone: normalized.value, password };
  const { data, error } = await client.auth.signInWithPassword(credentials);
  if (error || !data.session || !data.user) {
    throw new SupporterAuthError("supporter_login_failed");
  }
  const emailConfirmed = Boolean(data.user.email && data.user.email_confirmed_at);
  const phoneConfirmed = Boolean(data.user.phone && data.user.phone_confirmed_at);
  if (
    (normalized.kind === "email" &&
      (!emailConfirmed ||
       normalizeEmail(data.user.email ?? "") !== normalized.value)) ||
    (normalized.kind === "phone" &&
      (!phoneConfirmed ||
       normalizePhoneIdentifier(data.user.phone ?? "") !== normalized.value))
  ) {
    await clearLocalSupporterSession(client);
    throw new SupporterAuthError("supporter_email_not_confirmed");
  }
  return {
    id: data.user.id,
    email: normalizeEmail(data.user.email ?? ""),
    phone: normalizePhoneIdentifier(data.user.phone ?? "") || undefined,
    primaryIdentifier: normalized.value,
    primaryIdentifierKind: normalized.kind,
    ...(data.user.app_metadata?.voiceup_enrollment_pending === true ? { passwordEnrollmentPending: true } : {})
  };
}

export async function beginUniversalSupporterEnrollment(
  input: UniversalSupporterEnrollmentInput,
  client = getSupporterAuthClient()
): Promise<UniversalSupporterEnrollmentResult> {
  const fullName = input.fullName.trim();
  const email = input.enableEmailLogin ? normalizeEmail(input.email ?? "") : "";
  const phone = input.enablePhoneLogin ? canonicalPublicSigningPhone(input.phone?.trim()) : "";
  const channels = Array.from(new Set(input.activationChannels)).filter(
    (channel): channel is "email" | "sms" => channel === "email" || channel === "sms"
  );
  if (!fullName || fullName.length > 160 ||
      (input.enableEmailLogin && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
      email.length > 254 || (input.enablePhoneLogin && !phone) ||
      (!email && !phone) || channels.length === 0 ||
      (channels.includes("email") && !email) || (channels.includes("sms") && !phone)) {
    throw new SupporterAuthError("supporter_identifier_invalid");
  }
  const { error } = await client.functions.invoke<{ accepted?: boolean }>("voiceup-universal-identity", {
    body: {
      action: "begin_enrollment",
      fullName,
      email: email || null,
      phone: phone || null,

      activationChannels: channels,
      campaignId: input.campaignId ?? null,
      campaignSlug: input.campaignSlug ?? null,
      supporterId: input.supporterId ?? null
    }
  });
  if (error) throw new SupporterAuthError("supporter_enrollment_unavailable");
  // The edge endpoint deliberately returns the same accepted response for new,
  // conflicting, and already-registered identifiers to prevent enumeration.
  return { status: "activation_pending", activationChannels: channels };
}

export async function getUniversalSupporterEnrollmentStatus(
  expectedAuthUserId: string,
  client = getSupporterAuthClient()
): Promise<"password_required" | "existing_account_authenticated"> {
  const { data: current, error: identityError } =
    await client.auth.getUser();

  if (
    identityError ||
    current.user?.id !== expectedAuthUserId ||
    !(current.user.email_confirmed_at || current.user.phone_confirmed_at)
  ) {
    throw new SupporterAuthError("supporter_enrollment_unavailable");
  }

  const { data, error } = await client.functions.invoke<{ status?: string }>(
    "voiceup-universal-identity",
    {
      body: {
        action: "get_enrollment_status",
        expectedAuthUserId
      }
    }
  );

  if (
    error ||
    (data?.status !== "password_required" &&
     data?.status !== "existing_account_authenticated")
  ) {
    throw new SupporterAuthError("supporter_enrollment_unavailable");
  }

  return data.status;
}

export async function finalizeUniversalSupporterPassword(
  password: string,
  expectedAuthUserId: string,
  client = getSupporterAuthClient()
): Promise<"password_activated" | "existing_account_authenticated"> {
  if (password.length < 12 || password.length > 128 || !expectedAuthUserId) {
    throw new SupporterAuthError("supporter_identifier_invalid");
  }

  const { data: current, error: identityError } = await client.auth.getUser();

  if (
    identityError ||
    current.user?.id !== expectedAuthUserId ||
    !(current.user.email_confirmed_at || current.user.phone_confirmed_at)
  ) {
    throw new SupporterAuthError("supporter_enrollment_unavailable");
  }

  const { data, error } = await client.functions.invoke<{ status?: string }>(
    "voiceup-universal-identity",
    {
      body: {
        action: "finalize_enrollment_password",
        expectedAuthUserId,
        password
      }
    }
  );

  if (
    error ||
    (data?.status !== "password_activated" &&
     data?.status !== "existing_account_authenticated")
  ) {
    throw new SupporterAuthError("supporter_enrollment_unavailable");
  }

  return data.status;
}

export async function requestSupporterIdentifierOtp(
  identifier: string,
  returnPath = "/login",
  origin = window.location.origin,
  client = getSupporterAuthClient()
): Promise<Exclude<UniversalLoginIdentifierKind, "chosen_user_id">> {
  const normalized = normalizeLoginIdentifier(identifier);
  if (!normalized || normalized.kind === "chosen_user_id") {
    throw new SupporterAuthError("supporter_identifier_invalid");
  }
  const redirectTo = normalized.kind === "email" ? confirmationRedirectUrl(origin, returnPath) : undefined;
  const { error } = await client.functions.invoke("voiceup-universal-identity", {
    body: { action: "request_existing_account_code", identifier: normalized.value, redirectTo }
  });
  if (error) throw new SupporterAuthError("supporter_otp_request_failed");
  return normalized.kind;
}

export async function verifySupporterIdentifierOtp(
  identifier: string,
  token: string,
  client = getSupporterAuthClient()
): Promise<SupporterIdentity> {
  const normalized = normalizeLoginIdentifier(identifier);
  if (!normalized || normalized.kind === "chosen_user_id" || !/^\d{6,10}$/.test(token.trim())) {
    throw new SupporterAuthError("supporter_otp_verification_failed");
  }
  const verification = normalized.kind === "email"
    ? { email: normalized.value, token: token.trim(), type: "email" as const }
    : { phone: normalized.value, token: token.trim(), type: "sms" as const };
  const { data, error } = await client.auth.verifyOtp(verification);
  if (
    error || !data.session || !data.user?.id ||
    (normalized.kind === "email" &&
      (!data.user.email_confirmed_at ||
       normalizeEmail(data.user.email ?? "") !== normalized.value)) ||
    (normalized.kind === "phone" &&
      (!data.user.phone_confirmed_at ||
       normalizePhoneIdentifier(data.user.phone ?? "") !== normalized.value))
  ) {
    throw new SupporterAuthError("supporter_otp_verification_failed");
  }
  return {
    id: data.user.id,
    email: data.user.email_confirmed_at ? normalizeEmail(data.user.email ?? "") : "",
    phone: data.user.phone_confirmed_at ? normalizePhoneIdentifier(data.user.phone ?? "") || undefined : undefined,
    primaryIdentifier: normalized.value,
    primaryIdentifierKind: normalized.kind,
    ...(data.user.app_metadata?.voiceup_enrollment_pending === true ? { passwordEnrollmentPending: true } : {})
  };
}

export async function requestSecondarySupporterIdentifier(
  identifier: string,
  expectedAuthUserId: string,
  client = getSupporterAuthClient(),
  replaceExisting = false
): Promise<"already_verified" | "verification_required"> {
  const normalized = normalizeLoginIdentifier(identifier);
  if (!normalized || normalized.kind === "chosen_user_id") {
    throw new SupporterAuthError("supporter_identifier_invalid");
  }

  const { data, error } = await client.auth.getUser();
  const user = data.user;

  if (
    error || !user || user.id !== expectedAuthUserId ||
    !(user.email_confirmed_at || user.phone_confirmed_at)
  ) {
    throw new SupporterAuthError("supporter_enrollment_unavailable");
  }

  const existing = normalized.kind === "email"
    ? normalizeEmail(user.email ?? "")
    : normalizePhoneIdentifier(user.phone ?? "");

  const confirmed = normalized.kind === "email"
    ? user.email_confirmed_at
    : user.phone_confirmed_at;

  if (existing && existing !== normalized.value && !replaceExisting) {
    throw new SupporterAuthError("supporter_enrollment_unavailable");
  }

  if (existing === normalized.value && confirmed) {
    return "already_verified";
  }

  const { data: updated, error: updateError } = await client.functions.invoke<{ status?: string }>(
    "voiceup-universal-identity", {
      body: { action: "begin_identifier_link", identifier: normalized.value, expectedAuthUserId, ...(replaceExisting ? { replaceExisting } : {}) }
    }
  );
  const { data: after, error: afterError } = await client.auth.getUser();
  if (updateError || afterError || after.user?.id !== expectedAuthUserId ||
      (updated?.status !== "verification_required" && updated?.status !== "already_verified")) {
    throw new SupporterAuthError("supporter_otp_request_failed");
  }

  return updated.status;
}

export async function verifySecondarySupporterIdentifier(
  identifier: string,
  token: string,
  expectedAuthUserId: string,
  client = getSupporterAuthClient(),
  options?: { replaceExisting?: boolean; currentEmailCode?: boolean }
): Promise<"verified" | "current_email_code_required"> {
  const normalized = normalizeLoginIdentifier(identifier);

  if (
    !normalized || normalized.kind === "chosen_user_id" ||
    !/^\d{6,10}$/.test(token.trim())
  ) {
    throw new SupporterAuthError("supporter_otp_verification_failed");
  }

  const { data: before, error: beforeError } =
    await client.auth.getUser();

  if (
    beforeError ||
    before.user?.id !== expectedAuthUserId ||
    !(before.user.email_confirmed_at || before.user.phone_confirmed_at)
  ) {
    throw new SupporterAuthError("supporter_enrollment_unavailable");
  }

  const existing = normalized.kind === "email"
    ? normalizeEmail(before.user.email ?? "")
    : normalizePhoneIdentifier(before.user.phone ?? "");

  if (existing && existing !== normalized.value && !options?.replaceExisting) {
    throw new SupporterAuthError("supporter_enrollment_unavailable");
  }

  const { data: verified, error } = await client.functions.invoke<{ status?: string }>(
    "voiceup-universal-identity", {
      body: { action: "verify_identifier_link", identifier: normalized.value, code: token.trim(), expectedAuthUserId, ...options }
    }
  );

  if (error || (verified?.status !== "verified" && verified?.status !== "current_email_code_required")) {
    throw new SupporterAuthError("supporter_otp_verification_failed");
  }

  const { data: after, error: afterError } =
    await client.auth.getUser();

  const user = after.user;

  if (!afterError && user?.id === expectedAuthUserId && normalized.kind === "email" &&
      options?.replaceExisting && !options.currentEmailCode && verified.status === "current_email_code_required") {
    return verified.status;
  }
  if (
    afterError || !user || user.id !== expectedAuthUserId ||
    (normalized.kind === "email" &&
      (!user.email_confirmed_at ||
       normalizeEmail(user.email ?? "") !== normalized.value)) ||
    (normalized.kind === "phone" &&
      (!user.phone_confirmed_at ||
       normalizePhoneIdentifier(user.phone ?? "") !== normalized.value))
  ) {
    throw new SupporterAuthError("supporter_otp_verification_failed");
  }
  return "verified";
}

export async function getCurrentSupporterIdentity(
  client = getSupporterAuthClient()
): Promise<SupporterIdentity | null> {
  const { data, error } = await client.auth.getUser();
  const user = data.user;
  if (error || !user?.id) return null;
  if (isDependentAuthUser(user)) {
    const permanentAccountId = normalizeAccountId(String(user.app_metadata?.voiceup_account_id ?? ""));
    if (!permanentAccountId) return null;
    return {
      id: user.id,
      permanentAccountId,
      email: "",
      primaryIdentifier: permanentAccountId,
      primaryIdentifierKind: "account_id",
      dependentAccount: true
    };
  }
  const emailConfirmed = Boolean(user.email && user.email_confirmed_at);
  const phoneConfirmed = Boolean(user.phone && user.phone_confirmed_at);
  if (!emailConfirmed && !phoneConfirmed) {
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
  const email = emailConfirmed ? normalizeEmail(user.email ?? "") : "";
  const phone = phoneConfirmed ? normalizePhoneIdentifier(user.phone ?? "") || undefined : undefined;
  return {
    id: user.id,
    email,
    phone,
    primaryIdentifier: email || phone,
    primaryIdentifierKind: email ? "email" : "phone",
    name,
    ...(user.app_metadata?.voiceup_enrollment_pending === true ? { passwordEnrollmentPending: true } : {})
  };
}

export async function requestSupporterEmailOtp(
  email: string,
  returnPath = "/login",
  origin = window.location.origin,
  client = getSupporterAuthClient(),
  allowAccountCreation = false
): Promise<void> {
  const normalizedEmail = normalizeEmail(email);
  if (!allowAccountCreation) {
    // Legacy email-only callers must use the same generic request boundary as
    // mobile/dual-ID login. Auth may otherwise distinguish a missing account.
    await requestSupporterIdentifierOtp(normalizedEmail, returnPath, origin, client);
    return;
  }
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
  const identifier = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier) || identifier.length > 254) {
    throw new SupporterAuthError("supporter_recovery_request_failed");
  }
  const { error } = await client.functions.invoke("voiceup-universal-identity", {
    body: {
      action: "request_existing_account_code", identifier, recovery: true,
      redirectTo: passwordResetRedirectUrl(origin)
    }
  });
  if (error) throw new SupporterAuthError("supporter_recovery_request_failed");
}

async function updateRecoveredPassword(
  client: SupporterAuthClient,
  identity: SupporterAuthUser,
  session: SupporterAuthSession,
  identifier: string,
  password: string
): Promise<void> {
  if (!session.access_token) throw new SupporterAuthError("supporter_recovery_verification_failed");
  const { data, error } = await client.auth.getUser();
  if (error || data.user?.id !== identity.id) throw new SupporterAuthError("supporter_recovery_verification_failed");
  try {
    const result = await client.functions.invoke<{ status?: string }>("voiceup-universal-identity", {
      body: { action: "complete_account_recovery", expectedAuthUserId: identity.id, identifier, password },
      headers: { Authorization: "Bearer " + session.access_token }
    });
    if (result.error || result.data?.status !== "password_updated") throw new SupporterAuthError("supporter_recovery_update_failed");
  } finally {
    const { data: current } = await client.auth.getUser();
    if (current.user?.id === identity.id) await clearLocalSupporterSession(client);
  }
}

export async function completeSupporterPasswordRecovery(
  email: string,
  token: string,
  newPassword: string,
  client = getSupporterAuthClient()
): Promise<void> {
  const normalizedEmail = normalizeEmail(email);
  const normalizedToken = token.trim();
  if (!/^\d{6,10}$/.test(normalizedToken) || newPassword.length < 12 || newPassword.length > 128) {
    throw new SupporterAuthError("supporter_recovery_verification_failed");
  }
  // Only a successful recovery-type OTP can authorize a password update.
  const { data, error } = await client.auth.verifyOtp({
    email: normalizedEmail, token: normalizedToken, type: "recovery"
  });
  if (error || !data.session || !data.user?.id || !data.user.email_confirmed_at ||
      normalizeEmail(data.user.email ?? "") !== normalizedEmail) {
    throw new SupporterAuthError("supporter_recovery_verification_failed");
  }
  await updateRecoveredPassword(client, data.user, data.session, normalizedEmail, newPassword);
}

export async function requestSupporterMobilePasswordRecovery(
  phone: string,
  client = getSupporterAuthClient()
): Promise<void> {
  const identifier = normalizeLoginIdentifier(phone);
  const normalizedPhone = identifier?.kind === "phone" ? identifier.value : null;
  if (!normalizedPhone) throw new SupporterAuthError("supporter_recovery_request_failed");
  const { error } = await client.functions.invoke("voiceup-universal-identity", {
    body: { action: "request_existing_account_code", identifier: normalizedPhone, recovery: true }
  });
  if (error) throw new SupporterAuthError("supporter_recovery_request_failed");
}

export async function completeSupporterMobilePasswordRecovery(
  phone: string,
  token: string,
  newPassword: string,
  client = getSupporterAuthClient()
): Promise<void> {
  const identifier = normalizeLoginIdentifier(phone);
  const normalizedPhone = identifier?.kind === "phone" ? identifier.value : null;
  if (!normalizedPhone || !/^\d{6,10}$/.test(token.trim()) || newPassword.length < 12 || newPassword.length > 128) {
    throw new SupporterAuthError("supporter_recovery_verification_failed");
  }
  const { data, error } = await client.auth.verifyOtp({
    phone: normalizedPhone,
    token: token.trim(),
    type: "sms"
  });
  if (error || !data.session || !data.user?.id || !data.user.phone_confirmed_at ||
      normalizePhoneIdentifier(data.user.phone ?? "") !== normalizedPhone) {
    throw new SupporterAuthError("supporter_recovery_verification_failed");
  }
  await updateRecoveredPassword(client, data.user, data.session, normalizedPhone, newPassword);
}

export async function logoutSupporter(client = getSupporterAuthClient()): Promise<void> {
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) throw new SupporterAuthError("supporter_logout_failed");
}
