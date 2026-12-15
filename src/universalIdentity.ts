import { canonicalPublicSigningPhone } from "./publicSigningJourney.ts";

export type UniversalLoginIdentifierKind = "email" | "phone" | "chosen_user_id";

export interface NormalizedLoginIdentifier {
  kind: UniversalLoginIdentifierKind;
  value: string;
}

export type CampaignVerificationMethod = "screen_otp" | "phone_otp" | "direct";

export interface CampaignVerificationPolicyInput {
  screenOtpEnabled?: boolean;
  studioVerificationUsesCampaignFlags?: boolean;
  smsOtpEnabled?: boolean;
  studioPolicy?: {
    signing: { verification: "screen_challenge" | "mobile_otp" };
  };
}

export interface CampaignVerificationPolicy {
  screenEnabled: boolean;
  smsEnabled: boolean;
  direct: boolean;
  selectableMethods: Array<"screen_otp" | "phone_otp">;
  legacyScreenFallback: boolean;
}

export interface PackageBFutureIdentityContract {
  chosenUserId?: string;
  referrerAccountId?: string;
  referrerAssociationPermanent: boolean;
  referrerApprovalStatus: "not_required" | "pending" | "approved" | "rejected";
  profileCompletionStatus: "incomplete" | "complete";
  promotionEligible: boolean;
  gauPointsEligible: boolean;
  certificateDownloadEligible: boolean;
}

export function normalizeEmailIdentifier(value: string): string {
  return value.trim().toLowerCase();
}

// Account IDs use the existing permanent UUID, not a second identifier registry.
export function normalizeAccountId(value: string): string | null {
  const normalized = value.trim().toLowerCase();
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(normalized) ? normalized : null;
}

export function normalizePhoneIdentifier(value: string): string {
  const trimmed = value.trim();
  if (!/^\+?[0-9][0-9 ().-]*$/.test(trimmed)) return "";

  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return "";
  return `+${digits}`;
}

export function normalizeChosenUserId(value: string): string {
  const normalized = value.trim().toLowerCase();
  return /^[a-z][a-z0-9._-]{3,31}$/.test(normalized) ? normalized : "";
}

export function normalizeLoginIdentifier(value: string): NormalizedLoginIdentifier | null {
  const candidate = value.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) {
    return { kind: "email", value: normalizeEmailIdentifier(candidate) };
  }
  // Apply the Indian local default to user input only. Confirmed Auth values
  // still use exact provider-format comparison in normalizePhoneIdentifier.
  const signingPhone = canonicalPublicSigningPhone(candidate);
  const phone = signingPhone?.startsWith("+91") ? signingPhone : normalizePhoneIdentifier(candidate);
  if (phone) return { kind: "phone", value: phone };
  const chosen = normalizeChosenUserId(candidate);
  return chosen ? { kind: "chosen_user_id", value: chosen } : null;
}

export function resolveCampaignVerificationPolicy(
  campaign: CampaignVerificationPolicyInput
): CampaignVerificationPolicy {
  if (campaign.studioPolicy && campaign.studioVerificationUsesCampaignFlags !== true) {
    const screenEnabled = campaign.studioPolicy.signing.verification === "screen_challenge";
    const smsEnabled = campaign.studioPolicy.signing.verification === "mobile_otp";
    return {
      screenEnabled,
      smsEnabled,
      direct: false,
      selectableMethods: screenEnabled ? ["screen_otp"] : ["phone_otp"],
      legacyScreenFallback: false
    };
  }
  const legacyScreenFallback = false;
  const screenEnabled = campaign.screenOtpEnabled === true;
  const smsEnabled = campaign.smsOtpEnabled === true;
  return {
    screenEnabled,
    smsEnabled,
    direct: (campaign.screenOtpEnabled === undefined || campaign.screenOtpEnabled === false) && (campaign.smsOtpEnabled === undefined || campaign.smsOtpEnabled === false),
    selectableMethods: [
      ...(screenEnabled ? ["screen_otp" as const] : []),
      ...(smsEnabled ? ["phone_otp" as const] : [])
    ],
    legacyScreenFallback
  };
}

export function isPackageBFutureIdentityContract(
  value: PackageBFutureIdentityContract
): boolean {
  // This validates a data contract, not authentication or authorization. Chosen
  // IDs must never turn a dependent into an ordinary, approval-free account.
  if (value.chosenUserId !== undefined && (
    !value.chosenUserId || normalizeChosenUserId(value.chosenUserId) !== value.chosenUserId ||
    !value.referrerAccountId?.trim() || value.referrerAssociationPermanent !== true ||
    !["pending", "approved", "rejected"].includes(value.referrerApprovalStatus)
  )) return false;
  if ((value.referrerApprovalStatus === "pending" || value.referrerApprovalStatus === "rejected")) {
    return !value.promotionEligible && !value.gauPointsEligible && !value.certificateDownloadEligible;
  }
  if (value.profileCompletionStatus === "incomplete") {
    return !value.promotionEligible && !value.gauPointsEligible && !value.certificateDownloadEligible;
  }
  return true;
}
