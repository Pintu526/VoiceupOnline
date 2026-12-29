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

export interface AuthorityValidationResult {
  ok: true;
  selectedAuthorityId: string;
  selectedAuthorityName: string;
}

export type AuthorityValidationErrorCode =
  | "invalid_authority_recipient"
  | "authority_selection_required"
  | "authority_configuration_incomplete"
  | "location_required_for_authority"
  | "location_authority_mismatch";

export interface AuthorityValidationFailure {
  ok: false;
  code: AuthorityValidationErrorCode;
}

export interface AuthorityRuleLite {
  id?: unknown;
  name?: unknown;
  district?: unknown;
  constituencyCode?: unknown;
  level?: unknown;
}

export interface ElectoralCrosswalkLookup {
  mode: "explicit" | "auto_single_block" | "ambiguous_split_block" | "district_selection_required" | "unmapped";
  requiresExplicitSelection: boolean;
  candidates: ReadonlyArray<{ acCode: string }>;
  likely?: ReadonlyArray<{ acCode: string }>;
  inDistrictCodes?: readonly string[];
}

function normalizePlaceToken(value: unknown): string {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

function verifyLocationReferenceMatchesPlace(
  locationReference: unknown,
  signerDistrict: string,
  signerBlock: string,
  canonicalizeDistrict?: (raw: string) => string | null
): boolean {
  if (!locationReference || typeof locationReference !== "object" || Array.isArray(locationReference)) {
    return true;
  }
  const ref = locationReference as Record<string, unknown>;
  if (ref.verificationState !== "canonical_verified") return true;
  const lineage = [
    ...(Array.isArray(ref.lineageSnapshot) ? ref.lineageSnapshot : []),
    ref
  ].filter((n): n is Record<string, unknown> => Boolean(n && typeof n === "object" && !Array.isArray(n)));

  const refDistrictNode = [...lineage].reverse().find((n) => n.level === "district");
  if (refDistrictNode && signerDistrict) {
    const refLabel = String(refDistrictNode.labelSnapshot ?? "").trim();
    if (refLabel) {
      const a = canonicalizeDistrict ? canonicalizeDistrict(refLabel) : normalizePlaceToken(refLabel);
      const b = canonicalizeDistrict ? canonicalizeDistrict(signerDistrict) : normalizePlaceToken(signerDistrict);
      if (a && b && a !== b) return false;
      if ((!a || !b) && normalizePlaceToken(refLabel) !== normalizePlaceToken(signerDistrict)) return false;
    }
  }
  const refBlockNode = [...lineage].reverse().find(
    (n) => n.level === "block" || [
      "municipality", "municipal_corporation", "nagar_panchayat",
      "notified_area_council", "town_panchayat", "other_local_body"
    ].includes(String(n.entityKind ?? ""))
  );
  if (refBlockNode && signerBlock) {
    const refBlock = normalizePlaceToken(refBlockNode.labelSnapshot);
    if (refBlock && refBlock !== normalizePlaceToken(signerBlock)) return false;
  }
  return true;
}

/**
 * Authoritative FAIL-CLOSED server-side validation for signer authority selection on `submit_support`.
 * - Single-AC blocks auto-resolve canonically; if that exact AC is missing from campaign config, FAIL CLOSED
 *   with `authority_configuration_incomplete` (never falls through to another constituency).
 * - Unmapped electoral locations NEVER accept arbitrary statewide recipients.
 * - Split blocks accept ONLY constituencies intersecting that block (rejects same-district outside block).
 * - Urban and district-only places require explicit selection from the district's verified constituencies.
 * - Canonical `locationReference` labels must match supplied `district` / `block` text.
 * - Never trusts client-supplied `selectedAuthorityName`.
 * - Non-electoral campaigns and existing GSAA remain completely unchanged.
 */
export function validateSignerAuthoritySelection(input: {
  campaign: Record<string, unknown>;
  authorities: readonly AuthorityRuleLite[];
  selectedAuthorityId: unknown;
  locationReference?: unknown;
  signerDistrict?: string;
  signerBlock?: string;
  canonicalizeDistrict?: (raw: string) => string | null;
  crosswalk?: ElectoralCrosswalkLookup | null;
}): AuthorityValidationResult | AuthorityValidationFailure {
  const selectionMode = String(input.campaign?.authoritySelectionMode ?? "admin_enforced");
  const rawId = typeof input.selectedAuthorityId === "string" ? input.selectedAuthorityId.trim() : "";
  const named = (input.authorities ?? []).filter(
    (a) =>
      typeof a?.id === "string" &&
      a.id.trim().length > 0 &&
      typeof a?.name === "string" &&
      a.name.trim().length > 0 &&
      a.name.trim() !== "New Authority"
  );
  const electoral = named.filter(
    (a) => typeof a.constituencyCode === "string" && a.constituencyCode.trim().length > 0
  );

  // Preserve non-electoral campaigns, admin-enforced campaigns, and GSAA untouched.
  if (selectionMode !== "public_choice" || named.length === 0 || electoral.length === 0) {
    if (!rawId) return { ok: true, selectedAuthorityId: "", selectedAuthorityName: "" };
    const match = named.find((a) => a.id === rawId);
    if (!match) return { ok: false, code: "invalid_authority_recipient" };
    return { ok: true, selectedAuthorityId: String(match.id), selectedAuthorityName: String(match.name) };
  }

  // Enforce consistency between verified canonical locationReference and submitted text.
  if (
    !verifyLocationReferenceMatchesPlace(
      input.locationReference,
      String(input.signerDistrict ?? "").trim(),
      String(input.signerBlock ?? "").trim(),
      input.canonicalizeDistrict
    )
  ) {
    return { ok: false, code: "location_authority_mismatch" };
  }

  const cw = input.crosswalk ?? null;
  // Fail closed on unmapped locations: never accept arbitrary statewide electoral recipients.
  if (!cw || cw.mode === "unmapped") {
    return { ok: false, code: rawId ? "invalid_authority_recipient" : "location_required_for_authority" };
  }

  const likelyCodes = new Set((cw.likely ?? cw.candidates).map((c) => c.acCode.toUpperCase()));
  const likelyOptions = electoral.filter((a) => likelyCodes.has(String(a.constituencyCode).toUpperCase()));
  const districtCodes = new Set(
    (cw.inDistrictCodes ?? cw.candidates.map((c) => c.acCode)).map((code) => code.toUpperCase())
  );
  const districtOptions = electoral.filter((a) => districtCodes.has(String(a.constituencyCode).toUpperCase()));

  // Verified single-constituency block (or explicit AC): NEVER fall through to another constituency!
  if (cw.mode === "auto_single_block" || cw.mode === "explicit") {
    if (likelyOptions.length === 1) {
      return {
        ok: true,
        selectedAuthorityId: String(likelyOptions[0].id),
        selectedAuthorityName: String(likelyOptions[0].name)
      };
    }
    return { ok: false, code: "authority_configuration_incomplete" };
  }

  // Split multi-AC block: only constituencies intersecting the block are eligible.
  if (cw.mode === "ambiguous_split_block") {
    if (likelyOptions.length === 0) return { ok: false, code: "authority_configuration_incomplete" };
    if (!rawId) return { ok: false, code: "authority_selection_required" };
    const match = likelyOptions.find((a) => a.id === rawId);
    if (!match) return { ok: false, code: "invalid_authority_recipient" };
    return { ok: true, selectedAuthorityId: String(match.id), selectedAuthorityName: String(match.name) };
  }

  // District-only or urban municipality/town: explicit choice strictly within that district.
  if (districtOptions.length === 0) return { ok: false, code: "authority_configuration_incomplete" };
  if (!rawId) return { ok: false, code: "authority_selection_required" };
  const match = districtOptions.find((a) => a.id === rawId);
  if (!match) return { ok: false, code: "invalid_authority_recipient" };
  return { ok: true, selectedAuthorityId: String(match.id), selectedAuthorityName: String(match.name) };
}
