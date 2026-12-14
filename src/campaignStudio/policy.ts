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

type CampaignStudioPolicyOverride = {
  version?: unknown;
  signing?: Partial<CampaignStudioPolicy["signing"]>;
  account?: Partial<CampaignStudioPolicy["account"]>;
  phoneClaim?: Partial<CampaignStudioPolicy["phoneClaim"]> & {
    channels?: readonly CampaignStudioPolicy["phoneClaim"]["channels"][number][];
  };
  profile?: Partial<CampaignStudioPolicy["profile"]>;
  organize?: Partial<Omit<CampaignStudioPolicy["organize"], "volunteer" | "coordinator">> & {
    volunteer?: Partial<CampaignStudioPolicy["organize"]["volunteer"]>;
    coordinator?: Partial<CampaignStudioPolicy["organize"]["coordinator"]>;
  };
  growth?: Partial<CampaignStudioPolicy["growth"]>;
  redeem?: Partial<CampaignStudioPolicy["redeem"]>;
};

export function inheritCampaignStudioPolicy(
  override?: CampaignStudioPolicyOverride | null
): CampaignStudioPolicy {
  const source = override && typeof override === "object" ? override : {};
  const inherited: CampaignStudioPolicy = {
    version: source.version === undefined ? DEFAULT_CAMPAIGN_STUDIO_POLICY.version : source.version as 1,
    signing: {
      ...DEFAULT_CAMPAIGN_STUDIO_POLICY.signing,
      ...(source.signing ?? {})
    },
    account: {
      ...DEFAULT_CAMPAIGN_STUDIO_POLICY.account,
      ...(source.account ?? {})
    },
    phoneClaim: {
      ...DEFAULT_CAMPAIGN_STUDIO_POLICY.phoneClaim,
      ...(source.phoneClaim ?? {}),
      channels: source.phoneClaim?.channels
        ? [...source.phoneClaim.channels]
        : [...DEFAULT_CAMPAIGN_STUDIO_POLICY.phoneClaim.channels]
    },
    profile: {
      ...DEFAULT_CAMPAIGN_STUDIO_POLICY.profile,
      ...(source.profile ?? {})
    },
    organize: {
      ...DEFAULT_CAMPAIGN_STUDIO_POLICY.organize,
      ...(source.organize ?? {}),
      volunteer: {
        ...DEFAULT_CAMPAIGN_STUDIO_POLICY.organize.volunteer,
        ...(source.organize?.volunteer ?? {})
      },
      coordinator: {
        ...DEFAULT_CAMPAIGN_STUDIO_POLICY.organize.coordinator,
        ...(source.organize?.coordinator ?? {})
      }
    },
    growth: {
      ...DEFAULT_CAMPAIGN_STUDIO_POLICY.growth,
      ...(source.growth ?? {})
    },
    redeem: {
      ...DEFAULT_CAMPAIGN_STUDIO_POLICY.redeem,
      ...(source.redeem ?? {})
    }
  };
  const errors = validateCampaignStudioPolicy(inherited);
  if (errors.length) throw new Error(`campaign_studio_policy_invalid:${errors.join(",")}`);
  return inherited;
}

/** Fail closed on unsupported versions, unsafe overrides, and mismatched evidence labels. */
export function validateCampaignStudioPolicy(policy: CampaignStudioPolicy): string[] {
  const errors: string[] = [];
  if (!policy || typeof policy !== "object") return ["campaign_studio_policy_invalid"];
  if (policy.version !== 1) errors.push("unsupported_policy_version");
  if (!policy.signing || !Array.isArray(policy.signing.requiredFields) || policy.signing.requiredFields.join(",") !== "name,mobile") errors.push("signing_fields_invalid");
  if (!policy.signing || !policy.signing.consentRequired || policy.signing.duplicateScope !== "campaign_phone" || typeof policy.signing.collectLocationAtSigning !== "boolean") errors.push("signing_security_policy_invalid");
  if (!policy.signing || (policy.signing.verification === "screen_challenge") !== (policy.signing.signatureEvidence === "self_declared")) errors.push("signature_evidence_mismatch");
  if (!policy.account || policy.account.activation !== "email_otp" || policy.account.certificateRequiresVerifiedEmail !== true) errors.push("account_verification_invalid");
  if (!policy.phoneClaim || !policy.phoneClaim.requireProviderVerifiedOtp || !policy.phoneClaim.preserveDisputeAudit ||
      !Array.isArray(policy.phoneClaim.channels) || (policy.phoneClaim.enabled && !policy.phoneClaim.channels.length)) errors.push("phone_claim_security_invalid");
  if (!policy.profile || !policy.profile.locationCollectedAfterActivation || !policy.profile.canonicalLocationRequiredForOrganize) errors.push("profile_location_policy_invalid");
  if (!policy.organize?.volunteer || !policy.organize?.coordinator ||
      policy.organize.volunteer.approval !== "manual" ||
      policy.organize.coordinator.approval !== "manual_higher_authority" ||
      !policy.organize.geographicRoleAssignmentRequiresApproval) errors.push("organize_approval_invalid");
  if (!policy.organize?.volunteer || !policy.organize?.coordinator ||
      !Number.isSafeInteger(policy.organize.volunteer.qualifiedDirectReferrals) ||
      policy.organize.volunteer.qualifiedDirectReferrals < 1 ||
      !Number.isSafeInteger(policy.organize.coordinator.qualifiedApprovedVolunteers) ||
      policy.organize.coordinator.qualifiedApprovedVolunteers < 1) errors.push("organize_threshold_invalid");
  if (!policy.growth || !Number.isSafeInteger(policy.growth.referralLevels) || policy.growth.referralLevels < 1 || policy.growth.referralLevels > 20) errors.push("referral_levels_invalid");
  if (!policy.redeem || !policy.redeem.kycRequired || !policy.redeem.referralQualificationRequired || !policy.redeem.serverAuthoritativeLedger) errors.push("redemption_security_invalid");
  return errors;
}
