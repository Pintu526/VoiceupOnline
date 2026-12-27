import { resolveCampaignVerificationPolicy, type CampaignVerificationConfiguration } from "../_shared/campaignVerificationPolicy.ts";
import { normalizePublicSigningPhone } from "./phone.ts";

export const CONSENT_REQUIRED_CODE = "consent_required" as const;

export type PublicSigningConsentSource = "public_web";

/** Do not disclose a signer or account when reporting a phone collision. */
export function duplicateSubmissionError(code: string): { status: number; message: string } | null {
  if (code !== "campaign_phone_duplicate" && code !== "screen_verification_existing_supporter") return null;
  return { status: 409, message: "Support cannot be added again with this mobile number." };
}

export type { CampaignVerificationConfiguration };

export function isDirectParticipationPolicy(
  campaign: CampaignVerificationConfiguration
): boolean {
  return resolveCampaignVerificationPolicy(campaign).direct;
}

export function availableCampaignVerificationMethods(
  campaign: CampaignVerificationConfiguration
): Array<"screen_otp" | "phone_otp" | "direct"> {
  const policy = resolveCampaignVerificationPolicy(campaign);
  if (policy.direct) return ["direct"];

  const methods: Array<"screen_otp" | "phone_otp"> = [];
  if (policy.screenEnabled) methods.push("screen_otp");
  if (policy.smsEnabled) methods.push("phone_otp");
  return methods;
}

export const PUBLIC_PARTICIPATION_ACTIONS = [
  "save_draft",
  "submit_support",
  "resume_verified_supporter",
  "update_profile",
  "record_consents",
  "submit_participation_request",
  "read_participation_requests",
  "submit_coordinator_application",
  "sync_coordinator_application_state"
] as const;

export type PublicParticipationAction = (typeof PUBLIC_PARTICIPATION_ACTIONS)[number];

// This checks the response shape, not whether a transaction committed. The
// database RPC must guarantee that its successful signer is authoritative.
export function hasSubmittedSigner(rpcResult: unknown): boolean {
  if (!rpcResult || typeof rpcResult !== "object" || Array.isArray(rpcResult)) return false;
  const result = rpcResult as Record<string, unknown>;
  if (result.ok !== true || result.outcome === "screen_submission_received") return false;
  const signer = result.signer;
  return !!signer && typeof signer === "object" && !Array.isArray(signer)
    && typeof (signer as Record<string, unknown>).id === "string"
    && Boolean(((signer as Record<string, unknown>).id as string).trim());
}

export const PUBLIC_PROFILE_FIELDS = new Set([
  "name", "email", "whatsappNumber", "telegramHandle",
  "selectedAuthorityId", "selectedAuthorityName",
  "countryId", "country", "stateId", "state", "districtId", "district",
  "blockId", "block", "panchayatId", "panchayat", "wardId", "ward",
  "address", "postalCode", "comment", "languagePreference",
  "communicationPreference", "volunteerInterest", "coordinatorInterest",
  "locationReference",
  "profilePhotoPath", "profilePhotoUpdatedAt", "profileCompletion",
  "referredBy", "referredByPhoneOrCode", "referralSource", "referralCode"
]);

export const PUBLIC_SIGNER_TRANSPORT_FIELDS = new Set([
  "phone", "otpVerified", "verificationMethod", "phoneOwnershipVerified", "emailOwnershipVerified",
  "otpChallengeId", "otpVerificationToken"
]);

export function isPublicParticipationAction(value: string): value is PublicParticipationAction {
  return (PUBLIC_PARTICIPATION_ACTIONS as readonly string[]).includes(value);
}

export function hasBase64Image(value: unknown): boolean {
  try {
    return /data:[^;]+;base64,/i.test(JSON.stringify(value));
  } catch {
    return true;
  }
}

export function validateProfileFields(profile: unknown): boolean {
  if (profile === undefined) return true;
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return false;
  return Object.keys(profile as Record<string, unknown>).every((key) => PUBLIC_PROFILE_FIELDS.has(key));
}

export function profileFromSigner(signer: Record<string, unknown>) {
  const profile: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(signer)) {
    if (!PUBLIC_SIGNER_TRANSPORT_FIELDS.has(key) && validateProfileFields({ [key]: value })) {
      profile[key] = value;
    }
  }
  return profile;
}

export function hasUnsupportedSignerFields(signer: Record<string, unknown>) {
  return Object.keys(signer).some((key) =>
    !PUBLIC_SIGNER_TRANSPORT_FIELDS.has(key) && !validateProfileFields({ [key]: signer[key] })
  );
}

export interface ValidatedPublicSigningConsent {
  accepted: true;
  textSnapshot: string;
  version: string;
  acceptedAt: string;
  source: PublicSigningConsentSource;
}

function normalizeConsentText(value: string): string {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function isIsoTimestamp(value: string): boolean {
  if (!value || Number.isNaN(Date.parse(value))) return false;
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value);
}

export function createConsentVersion(consentText: string): string {
  const normalized = normalizeConsentText(consentText);
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  return `consent-v1-${unsigned.toString(16).padStart(8, "0")}`;
}

export function validatePublicSigningConsent(
  consentInput: unknown,
  campaignConsentText: string
):
  | { ok: true; evidence: ValidatedPublicSigningConsent }
  | { ok: false; code: typeof CONSENT_REQUIRED_CODE; message: string } {
  const configuredConsentText = normalizeConsentText(campaignConsentText);
  if (!configuredConsentText) {
    return {
      ok: false,
      code: CONSENT_REQUIRED_CODE,
      message: "Consent is required before signing this campaign."
    };
  }

  const payload = (consentInput ?? {}) as {
    consentAccepted?: boolean;
    consentText?: string;
    consentVersion?: string;
    consentAcceptedAt?: string;
    consentSource?: string;
  };

  if (payload.consentAccepted !== true) {
    return {
      ok: false,
      code: CONSENT_REQUIRED_CODE,
      message: "Consent is required before signing this campaign."
    };
  }

  const submittedConsentText = normalizeConsentText(payload.consentText ?? "");
  if (!submittedConsentText) {
    return {
      ok: false,
      code: CONSENT_REQUIRED_CODE,
      message: "Consent is required before signing this campaign."
    };
  }

  const consentVersion = String(payload.consentVersion ?? "").trim();
  if (!consentVersion) {
    return {
      ok: false,
      code: CONSENT_REQUIRED_CODE,
      message: "Consent is required before signing this campaign."
    };
  }

  const consentAcceptedAt = String(payload.consentAcceptedAt ?? "").trim();
  if (!isIsoTimestamp(consentAcceptedAt)) {
    return {
      ok: false,
      code: CONSENT_REQUIRED_CODE,
      message: "Consent is required before signing this campaign."
    };
  }

  if (payload.consentSource !== "public_web") {
    return {
      ok: false,
      code: CONSENT_REQUIRED_CODE,
      message: "Consent is required before signing this campaign."
    };
  }

  if (submittedConsentText !== configuredConsentText) {
    return {
      ok: false,
      code: CONSENT_REQUIRED_CODE,
      message: "Consent is required before signing this campaign."
    };
  }

  const expectedVersion = createConsentVersion(configuredConsentText);
  if (consentVersion !== expectedVersion) {
    return {
      ok: false,
      code: CONSENT_REQUIRED_CODE,
      message: "Consent is required before signing this campaign."
    };
  }

  return {
    ok: true,
    evidence: {
      accepted: true,
      textSnapshot: configuredConsentText,
      version: consentVersion,
      acceptedAt: consentAcceptedAt,
      source: "public_web"
    }
  };
}

export function buildCanonicalSubmitSupportConsents(
  consentInput: unknown,
  campaignConsentText: string,
  suppliedConsents: unknown,
  communicationConsent = false
):
  | { ok: true; consents: Record<string, unknown> }
  | { ok: false; code: typeof CONSENT_REQUIRED_CODE; message: string } {
  const validation = validatePublicSigningConsent(consentInput, campaignConsentText);
  if (!validation.ok) return validation;

  const clientPreferences =
    suppliedConsents
    && typeof suppliedConsents === "object"
    && !Array.isArray(suppliedConsents)
      ? { ...(suppliedConsents as Record<string, unknown>) }
      : {};
  const preference = clientPreferences.campaignCommunication;
  if (!(preference && typeof preference === "object"
      && !Array.isArray(preference)
      && (preference as Record<string, unknown>).granted === false)) {
    delete clientPreferences.campaignCommunication;
  }
  const canonicalCampaignConsent = {
    granted: true,
    version: validation.evidence.version,
    policyId: validation.evidence.version
  };

  return {
    ok: true,
    consents: {
      ...clientPreferences,
      // A caller may submit other consent preferences, but campaign-support
      // evidence always comes from the campaign's validated consent contract.
      campaignSupport: canonicalCampaignConsent,
      ...(communicationConsent
        ? { campaignCommunication: canonicalCampaignConsent }
        : {})
    }
  };
}

export function findExistingDuplicateSigner(signers: any[], campaignId: string, signerInput: any): any | null {
  const candidatePhone = normalizePublicSigningPhone(signerInput?.phone);

  return (
    signers.find((signer) => {
      if (signer?.campaignId !== campaignId) return false;
      const signerPhone = normalizePublicSigningPhone(signer?.phone);
      return Boolean(candidatePhone && signerPhone && candidatePhone === signerPhone);
    }) ?? null
  );
}
