import type {
  Campaign,
  CampaignContentLanguage,
  ConfirmationChannel,
  ConfirmationQueueItem,
  FieldCollectionCommunicationConfig,
  IntegrationSettings,
  ScanReviewItem,
  Signer
} from "./types.ts";
import { getPublicCampaignUrlForOrigin, resolvePublicOrigin } from "./utils/links.ts";

export const confirmationUrlFormat =
  "https://voiceup.live/c/{campaignSlug}?confirm=<opaque-one-time-token>";

export interface SecureConfirmationLinkDesign {
  campaignId: string;
  supporterId: string;
  tokenType: "opaque";
  expiresInSeconds: number;
  oneTime: true;
  confirmsOnOpen: false;
  requiresExplicitSupportConfirmation: true;
  requiresReSigning: false;
  reviewsMaskedDetails: true;
  backendIssuanceRequired: true;
  storage: "sha256_token_hash_only";
}

export function createSecureConfirmationLinkDesign(
  campaignId: string,
  supporterId = ""
): SecureConfirmationLinkDesign {
  return {
    campaignId,
    supporterId,
    tokenType: "opaque",
    expiresInSeconds: 30 * 24 * 60 * 60,
    oneTime: true,
    confirmsOnOpen: false,
    requiresExplicitSupportConfirmation: true,
    requiresReSigning: false,
    reviewsMaskedDetails: true,
    backendIssuanceRequired: true,
    storage: "sha256_token_hash_only"
  };
}

export function createEnvironmentActivationUrl(
  campaignSlug: string,
  token: string,
  options?: { runtimeOrigin?: string; windowOrigin?: string; configuredPublicUrl?: string; explicitOrigin?: string; production?: boolean }
): string {
  const origin = resolvePublicOrigin({
    explicitOrigin: options?.explicitOrigin || options?.configuredPublicUrl,
    runtimeOrigin: options?.runtimeOrigin || options?.windowOrigin,
    production: options?.production
  });
  const baseUrl = getPublicCampaignUrlForOrigin(campaignSlug, {
    explicitOrigin: origin,
    runtimeOrigin: options?.runtimeOrigin || options?.windowOrigin,
    production: options?.production
  });
  const safeToken = token.trim() || "<opaque-one-time-token>";
  return `${baseUrl}?confirm=${safeToken === "<opaque-one-time-token>" ? safeToken : encodeURIComponent(safeToken)}`;
}

export const confirmationTemplatePreviews = {
  en: "VoiceUp: Your paper support for {campaignName} has been recorded. Confirm your details and communication preferences: {confirmationUrl}",
  hi: "VoiceUp: {campaignName} के लिए आपका कागज़ी समर्थन दर्ज हो गया है। अपने विवरण और संचार प्राथमिकताओं की पुष्टि करें: {confirmationUrl}",
  or: "VoiceUp: {campaignName} ପାଇଁ ଆପଣଙ୍କ କାଗଜ ସମର୍ଥନ ରେକର୍ଡ ହୋଇଛି। ଆପଣଙ୍କ ବିବରଣୀ ଏବଂ ଯୋଗାଯୋଗ ପସନ୍ଦ ନିଶ୍ଚିତ କରନ୍ତୁ: {confirmationUrl}"
} as const;

export const existingAccountTemplatePreviews = {
  en: "VoiceUp: Your paper support for {campaignName} is approved. Access it with your existing account without signing again: {confirmationUrl}",
  hi: "VoiceUp: {campaignName} के लिए आपका कागज़ी समर्थन स्वीकृत हो गया है। दोबारा हस्ताक्षर किए बिना अपने मौजूदा खाते से देखने के लिए खोलें: {confirmationUrl}",
  or: "VoiceUp: {campaignName} ପାଇଁ ଆପଣଙ୍କ କାଗଜ ସମର୍ଥନ ଅନୁମୋଦିତ ହୋଇଛି। ପୁଣି ସାଇନ୍ ନକରି ଆପଣଙ୍କ ବିଦ୍ୟମାନ ଆକାଉଣ୍ଟରେ ଦେଖିବାକୁ ଖୋଲନ୍ତୁ: {confirmationUrl}"
} as const;

export const confirmationEmailSubjects = {
  en: "{campaignName} — Paper Support Confirmation & Account Access",
  hi: "{campaignName} — कागज़ी समर्थन पुष्टि और खाता सक्रियण",
  or: "{campaignName} — କାଗଜ ସମର୍ଥନ ନିଶ୍ଚିତକରଣ ଏବଂ ଆକାଉଣ୍ଟ ସକ୍ରିୟକରଣ"
} as const;

export interface ConfirmationProviderMessage {
  campaignName: string;
  confirmationUrl: string;
  destination: string;
  templateKey: "paper_support_confirmation";
}

export interface ConfirmationProviderResult {
  providerMessageId: string;
}

export interface ConfirmationProviderAdapter {
  channel: ConfirmationChannel;
  enabled: boolean;
  send: (message: ConfirmationProviderMessage) => Promise<ConfirmationProviderResult>;
}

function disabledAdapter(channel: ConfirmationChannel): ConfirmationProviderAdapter {
  return {
    channel,
    enabled: false,
    async send() {
      throw new Error(`${channel} confirmation provider is disabled.`);
    }
  };
}

export const smsConfirmationAdapter = disabledAdapter("sms");
export const whatsappConfirmationAdapter = disabledAdapter("whatsapp");
export const emailConfirmationAdapter = disabledAdapter("email");

export const DEFAULT_FIELD_COLLECTION_COMMUNICATION_CONFIG: Required<Pick<
  FieldCollectionCommunicationConfig,
  "emailEnabled" | "smsEnabled" | "whatsappEnabled" | "activationLinkEnabled"
>> & {
  providerReadiness: {
    email: boolean;
    sms: boolean;
    whatsapp: boolean;
  };
} = {
  emailEnabled: false,
  smsEnabled: false,
  whatsappEnabled: false,
  providerReadiness: {
    email: false,
    sms: false,
    whatsapp: false
  },
  activationLinkEnabled: true
};

export function resolveCampaignCommunicationPolicy(
  campaign?: Pick<Campaign, "fieldCollectionCommunicationConfig" | "fieldCollectionConsentConfig"> | null,
  integrations?: Partial<IntegrationSettings> | null
) {
  const cfg = campaign?.fieldCollectionCommunicationConfig;
  const consentCfg = campaign?.fieldCollectionConsentConfig;
  const allowSmsOptIn = consentCfg?.allowSmsOptIn !== false;
  const allowWhatsappOptIn = consentCfg?.allowWhatsappOptIn !== false;

  const smsProviderConfigured = Boolean(
    integrations?.smsProvider && integrations.smsProvider !== "Not configured" && integrations.smsSenderId?.trim()
  );
  const whatsappProviderConfigured = Boolean(
    integrations?.whatsappProvider && integrations.whatsappProvider !== "Not configured" && integrations.whatsappSenderId?.trim()
  );
  const emailProviderConfigured = Boolean(
    integrations?.emailProvider && integrations.emailProvider !== "Not configured" && integrations.emailSender?.trim()
  );

  return {
    emailEnabled: cfg?.emailEnabled === true,
    smsEnabled: allowSmsOptIn && cfg?.smsEnabled === true,
    whatsappEnabled: allowWhatsappOptIn && cfg?.whatsappEnabled === true,
    activationLinkEnabled: cfg?.activationLinkEnabled !== false,
    providerReadiness: {
      email: emailConfirmationAdapter.enabled || (cfg?.providerReadiness?.email === true && (integrations ? emailProviderConfigured : true)),
      sms: smsConfirmationAdapter.enabled || (cfg?.providerReadiness?.sms === true && (integrations ? smsProviderConfigured : true)),
      whatsapp: whatsappConfirmationAdapter.enabled || (cfg?.providerReadiness?.whatsapp === true && (integrations ? whatsappProviderConfigured : true))
    },
    templates: cfg?.templates ?? {}
  };
}

export function renderFieldCollectionNotificationMessage(input: {
  channel: ConfirmationChannel;
  locale?: string;
  campaign: Pick<Campaign, "title" | "localizedContent" | "fieldCollectionCommunicationConfig">;
  supporterName?: string;
  activationUrl: string;
  existingAccountRecognized?: boolean;
}): { locale: CampaignContentLanguage; subject?: string; body: string } {
  const locale: CampaignContentLanguage =
    input.locale === "hi" || input.locale === "or" ? input.locale : "en";
  const localizedTitle = input.campaign.localizedContent?.[locale]?.title?.trim() || input.campaign.title || "VoiceUp Campaign";
  const supporterName = input.supporterName?.trim() || "Supporter";
  const tplMap = input.campaign.fieldCollectionCommunicationConfig?.templates?.[locale];

  const defaultBody = input.existingAccountRecognized
    ? existingAccountTemplatePreviews[locale]
    : confirmationTemplatePreviews[locale];

  const rawBody =
    (input.channel === "email"
      ? tplMap?.emailBody?.trim()
      : input.channel === "whatsapp"
        ? tplMap?.whatsapp?.trim()
        : tplMap?.sms?.trim())
    || defaultBody;

  const body = rawBody
    .split("{campaignName}").join(localizedTitle)
    .split("{supporterName}").join(supporterName)
    .split("{confirmationUrl}").join(input.activationUrl)
    .split("{activationUrl}").join(input.activationUrl);

  if (input.channel !== "email") {
    return { locale, body };
  }

  const rawSubject = tplMap?.emailSubject?.trim() || confirmationEmailSubjects[locale];
  const subject = rawSubject
    .split("{campaignName}").join(localizedTitle)
    .split("{supporterName}").join(supporterName);

  return { locale, subject, body };
}

export function hasValidConfirmationPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

export function hasValidConfirmationEmail(email: string | undefined): boolean {
  const trimmed = email?.trim().toLowerCase() ?? "";
  return Boolean(trimmed) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function maskConfirmationDestination(destination: string) {
  const trimmed = destination.trim();
  if (trimmed.includes("@")) {
    const [local, domain] = trimmed.split("@");
    const maskedLocal = local.length > 1 ? `${local[0]}***` : "***";
    return `${maskedLocal}@${domain ?? ""}`;
  }
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  return `${"•".repeat(Math.min(8, digits.length - 4))}${digits.slice(-4)}`;
}

interface QueueConfirmationInput {
  workspaceId: string;
  campaign: Pick<Campaign, "id" | "title" | "slug" | "localizedContent" | "fieldCollectionConsentConfig" | "fieldCollectionCommunicationConfig">;
  signer: Pick<
    Signer,
    | "id"
    | "name"
    | "phone"
    | "email"
    | "sourceScanItemId"
    | "languagePreference"
    | "paperConsentRecorded"
    | "smsConsent"
    | "whatsappConsent"
    | "noOngoingCommunications"
    | "consentVersion"
    | "existingAccountRecognized"
    | "status"
  >;
  currentQueue: ConfirmationQueueItem[];
  createId: (prefix: string) => string;
  now?: string;
  activationToken?: string;
  windowOrigin?: string;
  runtimeOrigin?: string;
  integrations?: Partial<IntegrationSettings> | null;
}

export function createConfirmationQueueItems({
  workspaceId,
  campaign,
  signer,
  currentQueue,
  createId,
  now = new Date().toISOString(),
  activationToken,
  windowOrigin,
  runtimeOrigin,
  integrations
}: QueueConfirmationInput): ConfirmationQueueItem[] {
  if (signer.status === "duplicate" || signer.status === "rejected") {
    return [];
  }

  const policy = resolveCampaignCommunicationPolicy(campaign, integrations);
  const locale: CampaignContentLanguage =
    signer.languagePreference === "hi" || signer.languagePreference === "or"
      ? signer.languagePreference
      : "en";
  const activationUrl = createEnvironmentActivationUrl(
    campaign.slug || campaign.id,
    activationToken || "<opaque-one-time-token>",
    { runtimeOrigin: runtimeOrigin || windowOrigin }
  );

  const candidateChannels: ConfirmationChannel[] = [];
  if (signer.smsConsent || policy.smsEnabled) candidateChannels.push("sms");
  if (signer.whatsappConsent || policy.whatsappEnabled) candidateChannels.push("whatsapp");
  if (policy.emailEnabled) candidateChannels.push("email");

  const uniqueChannels = [...new Set(candidateChannels)];
  const created: ConfirmationQueueItem[] = [];

  for (const channel of uniqueChannels) {
    const alreadyQueued = currentQueue.some(
      (item) =>
        item.workspaceId === workspaceId &&
        item.campaignId === campaign.id &&
        item.supporterId === signer.id &&
        item.channel === channel &&
        item.templateKey === "paper_support_confirmation"
    );
    if (alreadyQueued) continue;

    const hasChannelConsent =
      signer.paperConsentRecorded === true
      && !signer.noOngoingCommunications
      && (channel === "sms"
        ? signer.smsConsent === true
        : channel === "whatsapp"
          ? signer.whatsappConsent === true
          : true);

    const channelEnabled =
      channel === "sms"
        ? policy.smsEnabled
        : channel === "whatsapp"
          ? policy.whatsappEnabled
          : policy.emailEnabled;
    const providerReady = policy.providerReadiness[channel];
    const rawDest = channel === "email" ? signer.email ?? "" : signer.phone ?? "";
    const validDest = channel === "email"
      ? hasValidConfirmationEmail(rawDest)
      : hasValidConfirmationPhone(rawDest);

    if (!channelEnabled && !((channel === "sms" && signer.smsConsent) || (channel === "whatsapp" && signer.whatsappConsent))) {
      continue;
    }

    let status: ConfirmationQueueItem["status"];
    let lastErrorCode: string | undefined;
    let failureReason: string | undefined;

    if (!hasChannelConsent) {
      status = "blocked_no_consent";
      lastErrorCode = "consent_not_granted";
      failureReason = "Authoritative paper communication consent was not granted.";
    } else if (!validDest) {
      status = "blocked_invalid_destination";
      lastErrorCode = "invalid_destination";
      failureReason = channel === "email" ? "Supporter email is missing or invalid." : "Supporter phone is missing or invalid.";
    } else if (!channelEnabled || !providerReady) {
      status = "blocked_provider_disabled";
      lastErrorCode = "provider_disabled";
      failureReason = "Paid or unconfigured delivery provider remains disabled by default.";
    } else {
      status = "queued";
    }

    const rendered = renderFieldCollectionNotificationMessage({
      channel,
      locale,
      campaign,
      supporterName: signer.name,
      activationUrl,
      existingAccountRecognized: signer.existingAccountRecognized
    });

    created.push({
      id: createId("confirm"),
      workspaceId,
      campaignId: campaign.id,
      supporterId: signer.id,
      reviewItemId: signer.sourceScanItemId,
      channel,
      templateKey: "paper_support_confirmation",
      locale,
      destinationMasked: validDest ? maskConfirmationDestination(rawDest) : "missing",
      status,
      attemptCount: 0,
      maxAttempts: 5,
      providerReady,
      existingAccountRecognized: signer.existingAccountRecognized === true,
      consentVersion: signer.consentVersion,
      renderedSubject: rendered.subject,
      renderedPreview: rendered.body,
      createdAt: now,
      updatedAt: now,
      lastErrorCode,
      failureReason
    });
  }

  return created;
}

export function retryConfirmationQueueItem(
  item: ConfirmationQueueItem,
  context: {
    campaign: Pick<Campaign, "fieldCollectionConsentConfig" | "fieldCollectionCommunicationConfig">;
    signer?: Pick<Signer, "paperConsentRecorded" | "smsConsent" | "whatsappConsent" | "noOngoingCommunications" | "phone" | "email">;
    integrations?: Partial<IntegrationSettings> | null;
    now?: string;
  }
): ConfirmationQueueItem {
  const maxAttempts = item.maxAttempts ?? 5;
  if (item.attemptCount >= maxAttempts) {
    return item;
  }
  const now = context.now ?? new Date().toISOString();
  const policy = resolveCampaignCommunicationPolicy(context.campaign, context.integrations);
  const channelEnabled =
    item.channel === "sms"
      ? policy.smsEnabled
      : item.channel === "whatsapp"
        ? policy.whatsappEnabled
        : policy.emailEnabled;
  const providerReady = policy.providerReadiness[item.channel];
  const hasConsent = context.signer
    ? context.signer.paperConsentRecorded === true
      && !context.signer.noOngoingCommunications
      && (item.channel === "sms"
        ? context.signer.smsConsent === true
        : item.channel === "whatsapp"
          ? context.signer.whatsappConsent === true
          : true)
    : item.status !== "blocked_no_consent";

  if (!hasConsent) {
    return {
      ...item,
      status: "blocked_no_consent",
      attemptCount: item.attemptCount + 1,
      updatedAt: now,
      lastErrorCode: "consent_not_granted",
      failureReason: "Authoritative communication consent is missing or withdrawn."
    };
  }
  if (!channelEnabled || !providerReady) {
    return {
      ...item,
      status: "blocked_provider_disabled",
      providerReady: false,
      attemptCount: item.attemptCount + 1,
      updatedAt: now,
      lastErrorCode: "provider_disabled",
      failureReason: "Channel provider remains disabled by configuration."
    };
  }
  return {
    ...item,
    status: "queued",
    providerReady: true,
    attemptCount: item.attemptCount + 1,
    updatedAt: now,
    lastErrorCode: undefined,
    failureReason: undefined
  };
}

export function scanHasApplicableConfirmationConsent(
  scan: Pick<ScanReviewItem, "paperConsentRecorded" | "smsConsent" | "whatsappConsent" | "noOngoingCommunications"> & {
    parsedSigner?: Pick<ScanReviewItem["parsedSigner"], "phone">;
  }
) {
  return Boolean(
    !scan.noOngoingCommunications &&
      hasValidConfirmationPhone(scan.parsedSigner?.phone ?? "") &&
      (scan.smsConsent || scan.whatsappConsent)
  );
}

export function getPaperSupporterConfirmationStatus(
  scan: Pick<ScanReviewItem, "paperConsentRecorded" | "smsConsent" | "whatsappConsent" | "noOngoingCommunications"> & {
    parsedSigner?: Pick<ScanReviewItem["parsedSigner"], "phone">;
  },
  isDuplicate: boolean
) {
  if (isDuplicate) return "suppressed" as const;
  return scanHasApplicableConfirmationConsent(scan)
    ? "pending_confirmation" as const
    : "not_requested" as const;
}
