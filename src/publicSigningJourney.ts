import type { blankSigner } from "./constants";
export { canonicalPublicSigningPhone } from "../supabase/functions/voiceup-public-signing/phone.ts";

export const PUBLIC_SIGNING_JOURNEY_VERSION = "public-signing-v2";
const PUBLIC_SIGNING_STORAGE_PREFIX = "voiceup-public-signing-progress";

export type PublicSigningStepId = "phone" | "otp" | "profile" | "address" | "review" | "done";

export type PublicSigningVerificationOutcome =
  | "new_supporter"
  | "returning_supporter"
  | "secure_access_required"
  | "verification_failed"
  | "lookup_unavailable"
  | "stale";

export function transitionPublicSigningStep(
  currentStep: PublicSigningStepId,
  _verificationComplete: boolean,
  resumeStep: PublicSigningStepId
): { step: PublicSigningStepId; resumeStep: PublicSigningStepId } {
  // Step changes are user actions. Verification state may enable an action,
  // but must never move or reset a partially completed signing journey.
  return { step: currentStep, resumeStep };
}

export function isValidPublicSignerEmail(email: string): boolean {
  const normalized = email.trim();
  return normalized.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);
}

export interface PublicSigningCampaignScope {
  campaignId: string;
  slug: string;
}

export interface PublicSigningStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PublicSigningSubmissionAttempt {
  fingerprint: string;
  idempotencyKey: string;
  consentAcceptedAt: string;
}

interface StoredPublicSigningJourney {
  version: typeof PUBLIC_SIGNING_JOURNEY_VERSION;
  campaignId: string;
  campaignSlug: string;
  step: "phone";
  form: Partial<typeof blankSigner>;
}

function normalizedScope(scope: PublicSigningCampaignScope): PublicSigningCampaignScope {
  return {
    campaignId: scope.campaignId.trim(),
    slug: scope.slug.trim().toLowerCase()
  };
}

export function getPublicSigningJourneyStorageKey(scope: PublicSigningCampaignScope): string {
  const normalized = normalizedScope(scope);
  return [
    PUBLIC_SIGNING_STORAGE_PREFIX,
    PUBLIC_SIGNING_JOURNEY_VERSION,
    encodeURIComponent(normalized.campaignId),
    encodeURIComponent(normalized.slug)
  ].join(":");
}

function getLegacyPublicSigningJourneyStorageKey(campaignId: string): string {
  return `${PUBLIC_SIGNING_STORAGE_PREFIX}-${campaignId}`;
}

export function clearPublicSigningJourney(
  storage: PublicSigningStorage,
  scope: PublicSigningCampaignScope
): void {
  clearPublicSigningAttempt(storage, scope);
  storage.removeItem(getPublicSigningJourneyStorageKey(scope));
  storage.removeItem(getLegacyPublicSigningJourneyStorageKey(scope.campaignId));
}

export function transitionPublicSigningCampaign(
  storage: PublicSigningStorage,
  previous: PublicSigningCampaignScope | null,
  next: PublicSigningCampaignScope
): boolean {
  const normalizedNext = normalizedScope(next);
  storage.removeItem(getLegacyPublicSigningJourneyStorageKey(normalizedNext.campaignId));
  if (!previous) return false;

  const normalizedPrevious = normalizedScope(previous);
  const changed =
    normalizedPrevious.campaignId !== normalizedNext.campaignId ||
    normalizedPrevious.slug !== normalizedNext.slug;
  if (!changed) return false;

  clearPublicSigningJourney(storage, normalizedPrevious);
  clearPublicSigningJourney(storage, normalizedNext);
  return true;
}

export function clearPublicSigningOtpState<T extends {
  otpVerified: boolean;
  verificationMethod?: (typeof blankSigner)["verificationMethod"];
  phoneOwnershipVerified?: boolean;
  emailOwnershipVerified?: boolean;
  otpChallengeId: string;
  otpVerificationToken: string;
}>(form: T): T {
  return {
    ...form,
    otpVerified: false,
    verificationMethod: undefined,
    phoneOwnershipVerified: false,
    emailOwnershipVerified: false,
    otpChallengeId: "",
    otpVerificationToken: ""
  };
}

export function readPublicSigningDraft(
  storage: PublicSigningStorage,
  scope: PublicSigningCampaignScope
): StoredPublicSigningJourney | null {
  const normalized = normalizedScope(scope);
  storage.removeItem(getLegacyPublicSigningJourneyStorageKey(normalized.campaignId));
  const storageKey = getPublicSigningJourneyStorageKey(normalized);
  try {
    const parsed = JSON.parse(storage.getItem(storageKey) ?? "null") as Partial<StoredPublicSigningJourney> | null;
    if (
      !parsed ||
      parsed.version !== PUBLIC_SIGNING_JOURNEY_VERSION ||
      parsed.campaignId !== normalized.campaignId ||
      parsed.campaignSlug !== normalized.slug ||
      !parsed.form
    ) {
      if (parsed) storage.removeItem(storageKey);
      return null;
    }
    return {
      version: PUBLIC_SIGNING_JOURNEY_VERSION,
      campaignId: normalized.campaignId,
      campaignSlug: normalized.slug,
      step: "phone",
      form: clearPublicSigningOtpState({
        ...parsed.form,
        otpVerified: false,
        otpChallengeId: "",
        otpVerificationToken: ""
      })
    };
  } catch {
    storage.removeItem(storageKey);
    return null;
  }
}

export function writePublicSigningDraft(
  storage: PublicSigningStorage,
  scope: PublicSigningCampaignScope,
  form: typeof blankSigner
): void {
  const normalized = normalizedScope(scope);
  const value: StoredPublicSigningJourney = {
    version: PUBLIC_SIGNING_JOURNEY_VERSION,
    campaignId: normalized.campaignId,
    campaignSlug: normalized.slug,
    step: "phone",
    form: clearPublicSigningOtpState(form)
  };
  storage.setItem(getPublicSigningJourneyStorageKey(normalized), JSON.stringify(value));
  storage.removeItem(getLegacyPublicSigningJourneyStorageKey(normalized.campaignId));
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonicalize(item)])
  );
}

export function createPublicSigningSubmissionAttempt(
  previous: PublicSigningSubmissionAttempt | null,
  submissionPayload: unknown,
  createIdempotencyKey: () => string,
  now: () => string = () => new Date().toISOString()
): PublicSigningSubmissionAttempt {
  const fingerprint = JSON.stringify(canonicalize(submissionPayload));
  if (previous?.fingerprint === fingerprint) return previous;
  return {
    fingerprint,
    idempotencyKey: createIdempotencyKey(),
    consentAcceptedAt: now()
  };
}

// Keep the same transaction key after a transient network failure or refresh.
// The entry is scoped to the campaign and this browser tab (sessionStorage).
const PUBLIC_SIGNING_ATTEMPT_PREFIX = "voiceup-public-signing-attempt-v1";

export function getPublicSigningAttemptStorageKey(scope: PublicSigningCampaignScope): string {
  const normalized = normalizedScope(scope);
  return `${PUBLIC_SIGNING_ATTEMPT_PREFIX}:${encodeURIComponent(normalized.campaignId)}:${encodeURIComponent(normalized.slug)}`;
}

export function readPublicSigningAttempt(
  storage: PublicSigningStorage,
  scope: PublicSigningCampaignScope
): PublicSigningSubmissionAttempt | null {
  const key = getPublicSigningAttemptStorageKey(scope);
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") throw new Error("invalid attempt");
    const value = parsed as Record<string, unknown>;
    if (typeof value.fingerprint !== "string" || value.fingerprint.length > 20000 ||
        typeof value.idempotencyKey !== "string" || value.idempotencyKey.length > 200 ||
        typeof value.consentAcceptedAt !== "string" ||
        !Number.isFinite(Date.parse(value.consentAcceptedAt)) ||
        Date.now() - Date.parse(value.consentAcceptedAt) > 10 * 60 * 1000 ||
        Date.parse(value.consentAcceptedAt) > Date.now() + 60 * 1000) {
      throw new Error("expired attempt");
    }
    return {
      fingerprint: value.fingerprint,
      idempotencyKey: value.idempotencyKey,
      consentAcceptedAt: value.consentAcceptedAt
    };
  } catch {
    storage.removeItem(key);
    return null;
  }
}

export function writePublicSigningAttempt(
  storage: PublicSigningStorage,
  scope: PublicSigningCampaignScope,
  attempt: PublicSigningSubmissionAttempt
): void {
  storage.setItem(getPublicSigningAttemptStorageKey(scope), JSON.stringify(attempt));
}

export function clearPublicSigningAttempt(
  storage: PublicSigningStorage,
  scope: PublicSigningCampaignScope
): void {
  storage.removeItem(getPublicSigningAttemptStorageKey(scope));
}

export function formatPublicSigningBackendError(error: {
  message: string;
  code?: string;
}): string {
  return error.code ? `${error.message} (${error.code})` : error.message;
}

interface PublicSigningErrorResponse {
  clone?: () => PublicSigningErrorResponse;
  json?: () => Promise<unknown>;
}

export async function readPublicSigningBackendError(
  response?: PublicSigningErrorResponse
): Promise<{ message: string; code?: string } | null> {
  try {
    const readableResponse = response?.clone?.() ?? response;
    const payload = await readableResponse?.json?.();
    if (!payload || typeof payload !== "object") return null;
    const safePayload = payload as { error?: unknown; message?: unknown; code?: unknown };
    const message =
      typeof safePayload.error === "string"
        ? safePayload.error
        : typeof safePayload.message === "string"
          ? safePayload.message
          : "";
    if (!message) return null;
    return {
      message,
      code: typeof safePayload.code === "string" ? safePayload.code : undefined
    };
  } catch {
    return null;
  }
}
