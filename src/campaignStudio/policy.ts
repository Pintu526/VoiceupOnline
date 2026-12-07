/** CampaignOS configuration contract v1. No authority or reward is granted by this client-side policy. */
export interface CampaignStudioPolicy {
  version: 1;
  signing: {
    requiredFields: readonly ["name", "mobile"];
    verification: "screen_challenge" | "mobile_otp";
    signatureEvidence: "self_declared" | "phone_verified";
    consentRequired: true;
    duplicateScope: "campaign_phone";
    collectLocationAtSigning: boolean;
  };
  account: {
    activation: "email_otp";
    subsequentLogin: "email_password";
    certificateRequiresVerifiedEmail: true;
  };
  phoneClaim: {
    enabled: boolean;
    channels: Array<"sms" | "whatsapp" | "voice">;
    requireProviderVerifiedOtp: true;
    preserveDisputeAudit: true;
  };
  profile: { locationCollectedAfterActivation: true; canonicalLocationRequiredForOrganize: true };
  organize: {
    enabled: boolean;
    invitationPath: boolean;
    selfPromotionPath: boolean;
    volunteer: { qualifiedDirectReferrals: number; approval: "manual" };
    coordinator: { qualifiedApprovedVolunteers: number; approval: "manual_higher_authority" };
    geographicRoleAssignmentRequiresApproval: true;
  };
  growth: { enabled: boolean; allowProvisionalPoints: true; referralLevels: number };
  redeem: {
    enabled: boolean;
    kycRequired: true;
    referralQualificationRequired: true;
    allowPartialRedemption: true;
    serverAuthoritativeLedger: true;
  };
}

export const DEFAULT_CAMPAIGN_STUDIO_POLICY: CampaignStudioPolicy = {
  version: 1,
  signing: {
    requiredFields: ["name", "mobile"], verification: "screen_challenge",
    signatureEvidence: "self_declared", consentRequired: true,
    duplicateScope: "campaign_phone", collectLocationAtSigning: false
  },
  account: { activation: "email_otp", subsequentLogin: "email_password", certificateRequiresVerifiedEmail: true },
  phoneClaim: {
    enabled: true, channels: ["sms", "whatsapp", "voice"],
    requireProviderVerifiedOtp: true, preserveDisputeAudit: true
  },
  profile: { locationCollectedAfterActivation: true, canonicalLocationRequiredForOrganize: true },
  organize: {
    enabled: true, invitationPath: true, selfPromotionPath: true,
    volunteer: { qualifiedDirectReferrals: 3, approval: "manual" },
    coordinator: { qualifiedApprovedVolunteers: 3, approval: "manual_higher_authority" },
    geographicRoleAssignmentRequiresApproval: true
  },
  growth: { enabled: true, allowProvisionalPoints: true, referralLevels: 6 },
  redeem: {
    enabled: true, kycRequired: true, referralQualificationRequired: true,
    allowPartialRedemption: true, serverAuthoritativeLedger: true
  }
};

/** Fail closed on unsupported versions, unsafe overrides, and mismatched evidence labels. */
export function validateCampaignStudioPolicy(policy: CampaignStudioPolicy): string[] {
  const errors: string[] = [];
  if (policy.version !== 1) errors.push("unsupported_policy_version");
  if (policy.signing.requiredFields.join(",") !== "name,mobile") errors.push("signing_fields_invalid");
  if (!policy.signing.consentRequired || policy.signing.duplicateScope !== "campaign_phone" || typeof policy.signing.collectLocationAtSigning !== "boolean") errors.push("signing_security_policy_invalid");
  if ((policy.signing.verification === "screen_challenge") !== (policy.signing.signatureEvidence === "self_declared")) errors.push("signature_evidence_mismatch");
  if (policy.account.activation !== "email_otp" || policy.account.certificateRequiresVerifiedEmail !== true) errors.push("account_verification_invalid");
  if (!policy.phoneClaim.requireProviderVerifiedOtp || !policy.phoneClaim.preserveDisputeAudit || (policy.phoneClaim.enabled && !policy.phoneClaim.channels.length)) errors.push("phone_claim_security_invalid");
  if (!policy.profile.locationCollectedAfterActivation || !policy.profile.canonicalLocationRequiredForOrganize) errors.push("profile_location_policy_invalid");
  if (policy.organize.volunteer.approval !== "manual" || policy.organize.coordinator.approval !== "manual_higher_authority" || !policy.organize.geographicRoleAssignmentRequiresApproval) errors.push("organize_approval_invalid");
  if (!Number.isSafeInteger(policy.organize.volunteer.qualifiedDirectReferrals) || policy.organize.volunteer.qualifiedDirectReferrals < 1 || !Number.isSafeInteger(policy.organize.coordinator.qualifiedApprovedVolunteers) || policy.organize.coordinator.qualifiedApprovedVolunteers < 1) errors.push("organize_threshold_invalid");
  if (!Number.isSafeInteger(policy.growth.referralLevels) || policy.growth.referralLevels < 1 || policy.growth.referralLevels > 20) errors.push("referral_levels_invalid");
  if (!policy.redeem.kycRequired || !policy.redeem.referralQualificationRequired || !policy.redeem.serverAuthoritativeLedger) errors.push("redemption_security_invalid");
  return errors;
}
