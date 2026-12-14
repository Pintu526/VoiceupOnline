export type OnboardingOtpChannel = "email" | "sms" | "whatsapp";

export interface OnboardingAuthClaims {
  sub?: unknown;
  email?: unknown;
  is_anonymous?: unknown;
  session_id?: unknown;
  amr?: unknown;
}

export interface OnboardingAuthUser {
  id?: unknown;
  is_anonymous?: unknown;
  email?: unknown;
  email_confirmed_at?: unknown;
  phone?: unknown;
  phone_confirmed_at?: unknown;
  last_sign_in_at?: unknown;
  app_metadata?: unknown;
}

export interface OnboardingEmailAuthEvidence {
  authEventKey: string;
  otpTimestamp: number;
  sessionId: string;
  userId: string;
  email: string;
  authEventDeadline: number;
}

export function resolveOnboardingDefaultChannel(
  configuredDefault: OnboardingOtpChannel | undefined,
  operationalChannels: OnboardingOtpChannel[]
): OnboardingOtpChannel {
  if (configuredDefault && operationalChannels.includes(configuredDefault)) return configuredDefault;
  return operationalChannels.includes("email") ? "email" : operationalChannels[0] ?? "email";
}

export function resolveOnboardingProofExpiry(
  authEventDeadline: number,
  now = Date.now(),
  proofWindowMs = 10 * 60_000
): number {
  return Math.min(now + proofWindowMs, authEventDeadline);
}

export function resolveOnboardingEmailAuthEvidence(
  claims: OnboardingAuthClaims,
  user: OnboardingAuthUser,
  now = Date.now(),
  freshnessWindowMs = 10 * 60_000
): OnboardingEmailAuthEvidence | null {
  const userId = typeof user.id === "string" ? user.id : "";
  const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
  const sessionId = typeof claims.session_id === "string" ? claims.session_id.trim() : "";
  const lastSignInAt = typeof user.last_sign_in_at === "string"
    ? Date.parse(user.last_sign_in_at)
    : Number.NaN;
  const amrEntries = Array.isArray(claims.amr) ? claims.amr : [];
  const otpEntry = amrEntries.length === 1 &&
    amrEntries[0] &&
    typeof amrEntries[0] === "object" &&
    (amrEntries[0] as { method?: unknown }).method === "otp"
      ? amrEntries[0] as { timestamp?: unknown }
      : undefined;
  const otpTimestamp = typeof otpEntry?.timestamp === "number"
    ? otpEntry.timestamp
    : Number.NaN;
  const otpTimestampMs = otpTimestamp * 1000;
  const appMetadata = user.app_metadata && typeof user.app_metadata === "object"
    ? user.app_metadata as { provider?: unknown }
    : {};
  const authEventDeadline = otpTimestampMs + freshnessWindowMs;

  if (
    !userId ||
    claims.sub !== userId ||
    claims.is_anonymous === true ||
    !otpEntry ||
    !email ||
    typeof claims.email !== "string" ||
    claims.email.trim().toLowerCase() !== email ||
    appMetadata.provider !== "email" ||
    !user.email_confirmed_at ||
    !sessionId ||
    !Number.isFinite(otpTimestampMs) ||
    !Number.isFinite(lastSignInAt) ||
    otpTimestampMs > now ||
    now - otpTimestampMs > freshnessWindowMs ||
    Math.abs(lastSignInAt - otpTimestampMs) > 60_000
  ) {
    return null;
  }

  return {
    authEventKey: `${userId}:${sessionId}:${otpTimestamp}:${email}`,
    otpTimestamp,
    sessionId,
    userId,
    email,
    authEventDeadline
  };
}

export function isAuthenticatedOnboardingIdentity(
  user: OnboardingAuthUser,
  channel: OnboardingOtpChannel,
  identifier: string
): boolean {
  if (!user.id || user.is_anonymous === true) return false;
  const authenticatedEmail = typeof user.email === "string" && Boolean(user.email_confirmed_at)
    ? user.email.trim().toLowerCase()
    : "";
  const authenticatedPhone = typeof user.phone === "string" && Boolean(user.phone_confirmed_at)
    ? user.phone.trim()
    : "";
  if (channel === "email") {
    return Boolean(authenticatedEmail && authenticatedEmail === identifier.trim().toLowerCase());
  }
  return Boolean(authenticatedPhone && normalizePhoneDigits(authenticatedPhone) === normalizePhoneDigits(identifier));
}

function normalizePhoneDigits(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (/^0[6-9][0-9]{9}$/.test(digits)) return `91${digits.slice(1)}`;
  if (/^[6-9][0-9]{9}$/.test(digits)) return `91${digits}`;
  return digits;
}

export function createOnboardingEmailProofIssuer() {
  const inFlight = new Map<string, Promise<{ status: "issued" | "active" | "invalid" }>>();
  return (
    authEventKey: string,
    issue: (authEventKey: string) => Promise<{ status: "issued" | "active" | "invalid" }>
  ) => {
    const existing = inFlight.get(authEventKey);
    if (existing) return existing;
    const pending = issue(authEventKey);
    inFlight.set(authEventKey, pending);
    void pending.finally(() => {
      if (inFlight.get(authEventKey) === pending) inFlight.delete(authEventKey);
    });
    return pending;
  };
}

export function canRedeemOnboardingProof(state: {
  consumedAt?: string | null;
  expiresAt?: string | null;
  authEventKey?: string | null;
  expectedAuthEventKey: string;
}, now = Date.now()): boolean {
  if (!state.authEventKey || state.authEventKey !== state.expectedAuthEventKey || state.consumedAt) return false;
  const expiresAt = state.expiresAt ? Date.parse(state.expiresAt) : Number.NaN;
  return Number.isFinite(expiresAt) && expiresAt > now;
}

export function normalizeOnboardingCompletionUrls<T extends {
  campaign: { slug: string; shareUrl: string; adminUrl: string };
  shareUrl: string;
  shortUrl: string;
  qrValue: string;
}>(result: T, canonicalShareUrl: string, canonicalAdminUrl: string): T {
  return {
    ...result,
    campaign: {
      ...result.campaign,
      shareUrl: canonicalShareUrl,
      adminUrl: canonicalAdminUrl
    },
    shareUrl: canonicalShareUrl,
    shortUrl: canonicalShareUrl,
    qrValue: canonicalShareUrl
  };
}
