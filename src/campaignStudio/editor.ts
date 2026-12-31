import type { Campaign, CampaignCategory, CampaignLocalizedContentMap, SignerRequiredField } from "../types.ts";
import { canonicalContainsNode } from "../businessOs/location/persistence/LocationReferenceGovernance.ts";
import type { PersistedCanonicalLocationReference, PersistedLocationVerificationState } from "../businessOs/location/persistence/PersistedLocationReference.ts";

export const extendedStudioConfigurationKeys = ["objectives", "authorityTargetLevel", "authoritySelectionMode", "selectedAuthorityId", "secondaryAuthorityIds", "ccAuthorityIds",
  "geographyMode", "campaignScope", "country", "state", "district", "block", "panchayat", "location", "postalCode",
  "locationReference", "signerLocationRestrictionLevel", "campaignMedia", "heroImage", "heroImagePosition", "heroImageZoom", "campaignVideoUrl",
  "donationEnabled", "donationUpiId", "donationQrImage", "donationPaymentDetails", "donationAllowOneTime", "donationAllowRecurring"] as const;
type ExtendedStudioConfiguration = { [K in Exclude<(typeof extendedStudioConfigurationKeys)[number], "objectives">]?: Campaign[K] | null };

export type CampaignStudioVerificationMode = "existing" | "screen" | "sms" | "both" | "direct";

export interface CampaignStudioConfiguration extends ExtendedStudioConfiguration {
  objectives?: string | null;
  title: string;
  description: string;
  appealContent: string;
  consentText: string;
  screenOtpEnabled: boolean | null;
  smsOtpEnabled: boolean | null;
  requiredFields?: SignerRequiredField[] | null;
  goal?: number | null;
  category?: CampaignCategory | null;
  startDate?: string | null;
  endDate?: string | null;
  thankYouMessage?: string | null;
  socialShareText?: string | null;
  participantUpdateMessage?: string | null;
  qrLabel?: string | null;
  donationCaption?: string | null;
  localizedContent?: CampaignLocalizedContentMap | null;
  studioVerificationUsesCampaignFlags?: boolean;
}

export interface CampaignStudioEditorRevision {
  id: string;
  sequence: number;
  status: "draft" | "published" | "superseded";
  checksum: string;
  createdAt: string;
  configuration: CampaignStudioConfiguration;
}

export interface StudioAuthorityOption {
  id: string;
  name: string;
  level: string;
  category: string;
  state?: string;
  district?: string;
  block?: string;
  panchayat?: string;
  jurisdictionLocationReference?: Pick<PersistedCanonicalLocationReference,
    "verificationState" | "authority" | "sourceDataset" | "datasetVersion" | "canonicalNodeId">
    | { verificationState: Exclude<PersistedLocationVerificationState, "canonical_verified"> }
    | null;
}

export function studioAuthorityMatches(configuration: CampaignStudioConfiguration, authority: StudioAuthorityOption): boolean {
  if (configuration.category && authority.category !== "Any" && authority.category !== configuration.category) return false;
  if (configuration.authorityTargetLevel && authority.level !== "any" && authority.level !== configuration.authorityTargetLevel) return false;
  const scope = authority.jurisdictionLocationReference;
  if (scope) {
    const location = configuration.locationReference;
    return scope.verificationState === "canonical_verified" && location?.verificationState === "canonical_verified"
      && scope.authority === location.authority && scope.sourceDataset === location.sourceDataset
      && scope.datasetVersion === location.datasetVersion && canonicalContainsNode(location, scope.canonicalNodeId);
  }
  return (["state", "district", "block", "panchayat"] as const).every(field =>
    !authority[field] || authority[field] === configuration[field]
  );
}

export interface CampaignStudioEditorState {
  context?: { slug: string; organizationName: string; authorities: StudioAuthorityOption[] };
  current: CampaignStudioConfiguration;
  currentChecksum: string;
  versionedVerification?: boolean;
  published: boolean;
  campaignStatus?: "Draft" | "Published" | "Paused" | "Closed";
  firstPublicationEligible?: boolean;
  hasMoreRevisions?: boolean;
  canManageDelegations?: boolean;
  revisions: CampaignStudioEditorRevision[];
}

export function studioVerificationMode(configuration: CampaignStudioConfiguration): CampaignStudioVerificationMode {
  if (configuration.screenOtpEnabled === null) return "existing";
  if (configuration.screenOtpEnabled) return configuration.smsOtpEnabled ? "both" : "screen";
  return configuration.smsOtpEnabled ? "sms" : "direct";
}

export function setStudioVerificationMode(
  configuration: CampaignStudioConfiguration,
  mode: CampaignStudioVerificationMode,
  basis: CampaignStudioConfiguration
): CampaignStudioConfiguration {
  if (mode === "existing") {
    const next = { ...configuration, screenOtpEnabled: basis.screenOtpEnabled, smsOtpEnabled: basis.smsOtpEnabled };
    if (basis.studioVerificationUsesCampaignFlags === undefined) delete next.studioVerificationUsesCampaignFlags;
    else next.studioVerificationUsesCampaignFlags = basis.studioVerificationUsesCampaignFlags;
    return next;
  }
  return { ...configuration, studioVerificationUsesCampaignFlags: true, screenOtpEnabled: mode === "screen" || mode === "both", smsOtpEnabled: mode === "sms" || mode === "both" };
}

export function isStudioConfigurationReady(configuration: CampaignStudioConfiguration): boolean {
  return Boolean(configuration.title.trim() && configuration.consentText.trim());
}

export function sameStudioConfiguration(left: CampaignStudioConfiguration, right: CampaignStudioConfiguration): boolean {
  const keys: (keyof CampaignStudioConfiguration)[] = ["title", "description", "appealContent", "consentText",
    "screenOtpEnabled", "smsOtpEnabled", "requiredFields", "goal", "category", "startDate", "endDate",
    "thankYouMessage", "socialShareText", "participantUpdateMessage", "qrLabel", "donationCaption", "localizedContent", "studioVerificationUsesCampaignFlags", ...extendedStudioConfigurationKeys];
  return keys.every(key => JSON.stringify(left[key] ?? null) === JSON.stringify(right[key] ?? null));
}

export function studioConfigurationFromCampaign(campaign: Campaign): CampaignStudioConfiguration {
  const source = campaign as Campaign & { objectives?: string };
  const result: CampaignStudioConfiguration = {
    title: source.title, description: source.description, appealContent: source.appealContent, consentText: source.consentText,
    screenOtpEnabled: source.screenOtpEnabled ?? null, smsOtpEnabled: source.smsOtpEnabled ?? null,
    requiredFields: source.requiredFields, goal: source.goal, category: source.category,
    startDate: source.startDate, endDate: source.endDate, thankYouMessage: source.thankYouMessage,
    socialShareText: source.socialShareText, participantUpdateMessage: source.participantUpdateMessage,
    qrLabel: source.qrLabel, donationCaption: source.donationCaption, localizedContent: source.localizedContent ?? null,
    studioVerificationUsesCampaignFlags: (source as Campaign & { studioVerificationUsesCampaignFlags?: boolean }).studioVerificationUsesCampaignFlags === true
  };
  for (const key of extendedStudioConfigurationKeys) if (key !== "campaignMedia" || source[key] != null) Object.assign(result, { [key]: source[key] ?? null });
  return result;
}
