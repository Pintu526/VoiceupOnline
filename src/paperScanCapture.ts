import type {
  Campaign,
  FieldCollectionConsentConfig,
  Organization,
  PaperConsentHistoryEntry,
  ScanCaptureMetadata,
  ScanReviewItem
} from "./types.ts";
import { buildPaperConsentPayload, createConsentVersion, normalizeConsentText } from "./utils/consent.ts";

export const DEFAULT_FIELD_COLLECTION_CONSENT_CONFIG: FieldCollectionConsentConfig = {
  requireExplicitPaperConsent: true,
  requireConsentPurpose: true,
  requireCollectorAttribution: true,
  requireVerifiedCollector: false,
  allowSmsOptIn: true,
  allowWhatsappOptIn: true,
  requireConsentVersionMatch: false
};

export interface ResolvedCampaignPaperConsentPolicy extends FieldCollectionConsentConfig {
  consentTextSnapshot: string;
  consentVersion: string;
}

export function resolveCampaignPaperConsentPolicy(
  campaign?: Pick<Campaign, "consentText" | "fieldCollectionConsentConfig"> | null
): ResolvedCampaignPaperConsentPolicy {
  const cfg = campaign?.fieldCollectionConsentConfig;
  const rawText = cfg?.paperConsentTextSnapshot?.trim()
    || campaign?.consentText?.trim()
    || "Paper support consent recorded on signed field form.";
  const consentTextSnapshot = normalizeConsentText(rawText);
  return {
    requireExplicitPaperConsent: cfg?.requireExplicitPaperConsent !== false,
    requireConsentPurpose: cfg?.requireConsentPurpose !== false,
    requireCollectorAttribution: cfg?.requireCollectorAttribution !== false,
    requireVerifiedCollector: cfg?.requireVerifiedCollector === true,
    allowSmsOptIn: cfg?.allowSmsOptIn !== false,
    allowWhatsappOptIn: cfg?.allowWhatsappOptIn !== false,
    requireConsentVersionMatch: cfg?.requireConsentVersionMatch === true,
    paperConsentTextSnapshot: consentTextSnapshot,
    consentTextSnapshot,
    consentVersion: createConsentVersion(consentTextSnapshot)
  };
}

export function appendPaperConsentHistory(
  existing: readonly PaperConsentHistoryEntry[] | undefined,
  entry: PaperConsentHistoryEntry
): PaperConsentHistoryEntry[] {
  const prior = Array.isArray(existing) ? existing : [];
  const last = prior[0];
  if (
    last
    && last.action === entry.action
    && last.consentVersion === entry.consentVersion
    && last.consentPurpose === entry.consentPurpose
    && last.paperConsentRecorded === entry.paperConsentRecorded
    && last.smsConsent === entry.smsConsent
    && last.whatsappConsent === entry.whatsappConsent
    && last.noOngoingCommunications === entry.noOngoingCommunications
    && last.collectorId === entry.collectorId
    && last.collectorName === entry.collectorName
    && last.recordedAt === entry.recordedAt
  ) {
    return [...prior];
  }
  return [entry, ...prior].slice(0, 50);
}

export function buildStructuredPaperConsent(
  item: Pick<
    ScanReviewItem,
    | "collectorId"
    | "collectorName"
    | "paperConsentRecorded"
    | "smsConsent"
    | "whatsappConsent"
    | "noOngoingCommunications"
    | "consentPurpose"
    | "consentCapturedAt"
    | "consentCapturedBy"
    | "consentVersion"
    | "consentTextSnapshot"
    | "consentHistory"
  >,
  options: {
    campaign?: Pick<Campaign, "consentText" | "fieldCollectionConsentConfig"> | null;
    action: "captured" | "updated" | "approved";
    verifiedActorUserId?: string;
    timestamp?: string;
  }
) {
  const policy = resolveCampaignPaperConsentPolicy(options.campaign);
  const consent = normalizePaperConsent(item);
  const recordedAt = consent.consentCapturedAt || options.timestamp || new Date().toISOString();
  const payload = buildPaperConsentPayload(policy.consentTextSnapshot, recordedAt);
  const smsConsent = policy.allowSmsOptIn ? consent.smsConsent : false;
  const whatsappConsent = policy.allowWhatsappOptIn ? consent.whatsappConsent : false;
  const historyEntry: PaperConsentHistoryEntry = {
    consentVersion: payload.consentVersion,
    consentSource: "paper_field_collection",
    consentPurpose: consent.consentPurpose,
    paperConsentRecorded: consent.paperConsentRecorded,
    smsConsent,
    whatsappConsent,
    noOngoingCommunications: consent.noOngoingCommunications,
    recordedAt,
    recordedBy: consent.consentCapturedBy,
    verifiedActorUserId: options.verifiedActorUserId,
    collectorId: consent.collectorId,
    collectorName: consent.collectorName,
    action: options.action
  };
  return {
    consentVersion: payload.consentVersion,
    consentTextSnapshot: payload.consentTextSnapshot,
    consentSource: "paper_field_collection" as const,
    consentCapturedAt: consent.paperConsentRecorded ? recordedAt : undefined,
    consentCapturedBy: consent.consentCapturedBy,
    smsConsent,
    whatsappConsent,
    consentHistory: appendPaperConsentHistory(item.consentHistory, historyEntry)
  };
}

type PaperConsentFields = Pick<
  ScanReviewItem,
  "collectorId" | "collectorName" | "paperConsentRecorded" | "smsConsent" |
  "whatsappConsent" | "noOngoingCommunications" | "consentPurpose" |
  "consentCapturedAt" | "consentCapturedBy"
>;

export function normalizePaperConsent(fields: PaperConsentFields) {
  const collectorId = fields.collectorId?.trim() || undefined;
  const collectorName = fields.collectorName?.trim() || undefined;
  const paperConsentRecorded = fields.paperConsentRecorded === true;
  const noOngoingCommunications = fields.noOngoingCommunications === true;
  return {
    collectorId,
    collectorName,
    paperConsentRecorded,
    noOngoingCommunications,
    smsConsent: paperConsentRecorded && !noOngoingCommunications && fields.smsConsent === true,
    whatsappConsent: paperConsentRecorded && !noOngoingCommunications && fields.whatsappConsent === true,
    consentPurpose: fields.consentPurpose?.trim() || undefined,
    consentCapturedAt: paperConsentRecorded ? fields.consentCapturedAt : undefined,
    consentCapturedBy: paperConsentRecorded
      ? fields.consentCapturedBy?.trim() || collectorName || collectorId
      : undefined
  };
}

export function buildPaperCaptureMetadata(fields: ScanCaptureMetadata): ScanCaptureMetadata {
  const consent = normalizePaperConsent(fields);
  return {
    ...fields,
    ...consent,
    sourceBatchId: fields.sourceBatchId.trim(),
    collectorId: consent.collectorId ?? "",
    collectorName: consent.collectorName ?? "",
    consentPurpose: consent.consentPurpose ?? ""
  };
}

export function updatePaperScanDraft(
  item: ScanReviewItem,
  updates: Partial<
    PaperConsentFields & Pick<ScanReviewItem, "consentVersion" | "consentTextSnapshot" | "consentSource" | "consentHistory">
  >,
  campaign?: Pick<Campaign, "consentText" | "fieldCollectionConsentConfig"> | null
): ScanReviewItem {
  const next = { ...item, ...updates };
  const structured = buildStructuredPaperConsent(next, { campaign, action: "updated" });
  return {
    ...next,
    smsConsent: structured.smsConsent,
    whatsappConsent: structured.whatsappConsent,
    consentCapturedAt: structured.consentCapturedAt,
    consentCapturedBy: structured.consentCapturedBy,
    consentVersion: structured.consentVersion,
    consentTextSnapshot: structured.consentTextSnapshot,
    consentSource: structured.consentSource,
    consentHistory: structured.consentHistory
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function hasConflictingCollectorClaims(
  item: Pick<ScanReviewItem, "collectorId" | "collectorAssignmentId" | "collectorAccountId" | "collectorCoordinatorId">
): boolean {
  const assign = item.collectorAssignmentId?.trim().toLowerCase() ?? "";
  const account = item.collectorAccountId?.trim().toLowerCase() ?? "";
  const coordinator = item.collectorCoordinatorId?.trim().toLowerCase() ?? "";
  const collectorId = item.collectorId?.trim().toLowerCase() ?? "";
  const verifiedUuids = [assign, account, coordinator].filter(Boolean);
  if (verifiedUuids.some((val) => !UUID_PATTERN.test(val))) return true;
  if (collectorId && UUID_PATTERN.test(collectorId) && verifiedUuids.length > 0 && !verifiedUuids.includes(collectorId)) {
    return true;
  }
  return false;
}

export function hasCompletePaperConsent(
  item: ScanReviewItem,
  policy?: ResolvedCampaignPaperConsentPolicy
): boolean {
  const consent = normalizePaperConsent(item);
  const activePolicy = policy ?? DEFAULT_FIELD_COLLECTION_CONSENT_CONFIG;
  if (activePolicy.requireExplicitPaperConsent && !consent.paperConsentRecorded) return false;
  if (activePolicy.requireConsentPurpose && !consent.consentPurpose) return false;
  if (hasConflictingCollectorClaims(item)) return false;
  if (
    activePolicy.requireVerifiedCollector
    && !item.collectorAssignmentId?.trim()
    && !item.collectorAccountId?.trim()
    && !item.collectorCoordinatorId?.trim()
  ) {
    return false;
  }
  if (
    activePolicy.requireCollectorAttribution
    && !consent.collectorId
    && !consent.collectorName
    && !item.collectorAssignmentId?.trim()
    && !item.collectorAccountId?.trim()
    && !item.collectorCoordinatorId?.trim()
  ) {
    return false;
  }
  if (consent.paperConsentRecorded && (!consent.consentCapturedAt || !Number.isFinite(Date.parse(consent.consentCapturedAt)))) {
    return false;
  }
  if (!activePolicy.allowSmsOptIn && consent.smsConsent) return false;
  if (!activePolicy.allowWhatsappOptIn && consent.whatsappConsent) return false;
  if (
    activePolicy.requireConsentVersionMatch
    && "consentVersion" in activePolicy
    && item.consentVersion
    && item.consentVersion !== activePolicy.consentVersion
  ) {
    return false;
  }
  return true;
}

const CANONICAL_LEVEL_RANKS: Record<string, number> = {
  none: 0,
  state: 1,
  district: 2,
  block: 3,
  panchayat: 4
};

/**
 * Verifies canonical location containment against the campaign/organization
 * restriction policy using dataset + canonicalNodeId + lineageSnapshot identity
 * rather than display-label matching.
 */
export function doesPaperLocationSatisfyCanonicalJurisdiction(
  campaign: Pick<Campaign, "signerLocationRestrictionLevel" | "locationReference" | "geographyMode" | "country">,
  organizationGovernance: Organization["locationGovernance"] | undefined,
  candidate: ScanReviewItem["locationReference"] | null | undefined
): boolean {
  const campaignLevel = (campaign.signerLocationRestrictionLevel ?? "none").toLowerCase();
  const isGlobal = campaign.geographyMode === "global"
    || (Boolean(campaign.country?.trim()) && campaign.country?.trim().toLowerCase() !== "india");
  const orgLevel = isGlobal ? "none" : (organizationGovernance?.lockLevel ?? "none").toLowerCase();
  const cRank = CANONICAL_LEVEL_RANKS[campaignLevel] ?? -1;
  const oRank = CANONICAL_LEVEL_RANKS[orgLevel] ?? -1;
  if (cRank < 0 || oRank < 0) return false;

  const effectiveLevel = oRank > cRank ? orgLevel : campaignLevel;
  const scopeRef = oRank > cRank ? organizationGovernance?.locationReference : campaign.locationReference;
  if (effectiveLevel === "none") return true;

  if (
    !candidate
    || candidate.verificationState !== "canonical_verified"
    || !scopeRef
    || scopeRef.verificationState !== "canonical_verified"
  ) {
    return false;
  }
  if (
    candidate.authority !== scopeRef.authority
    || candidate.sourceDataset !== scopeRef.sourceDataset
    || candidate.datasetVersion !== scopeRef.datasetVersion
  ) {
    return false;
  }

  const scopeNodes = [...(scopeRef.lineageSnapshot ?? []), scopeRef];
  const scopeNode = scopeNodes.find((entry) => entry.level === effectiveLevel);
  if (!scopeNode?.canonicalNodeId) return false;

  const candidateNodes = [...(candidate.lineageSnapshot ?? []), candidate];
  return candidateNodes.some((entry) => entry.canonicalNodeId === scopeNode.canonicalNodeId);
}

export function isSafePrivateStorageKey(
  path: string | undefined,
  expectedWorkspaceId?: string,
  expectedCampaignId?: string
): boolean {
  if (!path) return false;
  const trimmed = path.trim();
  if (
    !trimmed
    || /^(?:[a-z][a-z\d+.-]*:|\/\/|\\)/i.test(trimmed)
    || trimmed.startsWith("/")
    || trimmed.includes("..")
  ) {
    return false;
  }
  const segments = trimmed.split("/").filter(Boolean);
  if (segments.length < 3) return false;
  if (expectedWorkspaceId && segments[0] !== expectedWorkspaceId) return false;
  if (expectedCampaignId && segments[1] !== expectedCampaignId) return false;
  return true;
}

export async function uploadPrivatePaperCapture(
  file: File,
  upload: (file: File) => Promise<{ path: string }>
): Promise<string> {
  const { path } = await upload(file);
  const objectKey = path?.trim();
  if (!objectKey || /^(?:[a-z][a-z\d+.-]*:|\/|\\)/i.test(objectKey) || objectKey.includes("..")) {
    throw new Error("Private storage did not return an object key.");
  }
  return objectKey;
}

export function stripInlinePaperEvidence(item: ScanReviewItem): ScanReviewItem {
  const isUnsafeInline = (value: string | undefined) => {
    const trimmed = value?.trim() ?? "";
    if (!trimmed) return false;
    return /^(?:data:|blob:|https?:|file:|\/\/)/i.test(trimmed) || trimmed.includes("..");
  };
  const { fileUrl, filePath, parsedSigner } = item;
  const unsafeTopUrl = Boolean(fileUrl);
  const unsafeTopPath = isUnsafeInline(filePath);
  const unsafeSignerUrl = Boolean(parsedSigner?.scanFileUrl);
  const unsafeSignerPath = isUnsafeInline(parsedSigner?.scanFilePath);
  if (!unsafeTopUrl && !unsafeTopPath && !unsafeSignerUrl && !unsafeSignerPath) return item;
  return {
    ...item,
    fileUrl: undefined,
    filePath: unsafeTopPath ? undefined : filePath,
    parsedSigner: {
      ...parsedSigner,
      scanFileUrl: undefined,
      scanFilePath: unsafeSignerPath ? undefined : parsedSigner?.scanFilePath
    }
  };
}

export const paperReviewCopy = {
  en: {
    validationFailed: "Validation failed",
    consentMissing: "Consent incomplete",
    staleConflict: "Review changed",
    reviewChanged: "The review has changed or is still saving. Reload the workspace if it does not resolve, then review the row before approving again.",
    recordConsent: "Review the paper consent and enter its purpose and the collector’s name or ID before approving.",
    batchProgress: "Processed",
    retryFailed: "Retry failed records",
    retryingFailed: "Retrying failed records...",
    batchOutcomesHeading: "Batch approval outcomes",
    matchedSupporterRef: "Existing supporter",
    collectorAttributionLabel: "Collector attribution",
    verifiedCollectorBadge: "Authenticated verified collector",
    reviewerAttestedAssignmentBadge: "Reviewer-attested collector assignment (not custody proof)",
    commPolicyHeading: "Paper Supporter Confirmation & Activation Policy",
    commDisabledDefaultNotice: "Paid SMS and WhatsApp providers remain disabled by default until configured and enabled.",
    enableEmailConfirmLabel: "Enable post-approval email confirmation",
    enableSmsConfirmLabel: "Enable post-approval SMS confirmation (requires opt-in & SMS provider)",
    enableWhatsappConfirmLabel: "Enable post-approval WhatsApp confirmation (requires opt-in & WhatsApp provider)",
    templateLocaleLabel: "Notification language",
    emailSubjectTemplateLabel: "Email subject template",
    smsTemplateLabel: "SMS template",
    whatsappTemplateLabel: "WhatsApp template",
    emailBodyTemplateLabel: "Email body template",
    retryNotificationLabel: "Retry notification",
    existingAccountBadge: "Existing VoiceUp account recognized (no re-signing required)",
    activationBannerTitle: "Paper Support Recorded — Activate Access",
    activationNoResigningNote: "Your paper signature is already approved. No second signature is required to link or view your support.",
    offlineBanner: "Offline mode: review edits are saved safely on this device without images and will reconcile when back online.",
    restoreDraftsLabel: "Restore saved drafts",
    discardDraftsLabel: "Discard",
    staleDraftSkippedLabel: "skipped due to newer server revision",
    autoEnhanceLabel: "Auto contrast & shadow cleanup",
    rotateLeftLabel: "Rotate -90°",
    pauseBatchLabel: "Pause batch",
    resumeBatchLabel: "Resume batch",
    sideBySideHeading: "Side-by-side Evidence & Extracted Data",
    keyboardShortcutsHint: "Shortcuts: Alt+Left / Alt+Right (navigate), Alt+Enter (approve)",
    conflictAlertLabel: "Possible duplicate or identity conflict detected in this campaign",
    roleDashboardHeading: "Field Collection Operations & Role Dashboards",
    collectorViewLabel: "Collector",
    volunteerViewLabel: "Volunteer",
    coordinatorViewLabel: "Coordinator",
    adminViewLabel: "Campaign Admin",
    dailyTargetLabel: "Daily target progress",
    auditHistoryHeading: "Field Collection Audit History",
    reportedCollectorBadge: "Reported / historical collector",
    reportedTimeLabel: "Reported capture time",
    serverTimeLabel: "Server commit time",
    verifiedReviewerLabel: "Verified reviewer",
    consentVersionLabel: "Consent version",
    consentSourcePaper: "Paper field collection",
    consentHistoryHeading: "Consent & attribution history",
    privateStorageOnly: "Private encrypted storage key",
    consentPolicyHeading: "Paper Field Collection Consent Policy",
    requireConsentLabel: "Require explicit signed paper consent before approval",
    requirePurposeLabel: "Require documented consent purpose",
    requireCollectorLabel: "Require collector ID or collector name attribution",
    requireVerifiedCollectorLabel: "Require verified active CP1 / Organise collector assignment",
    allowSmsOptInLabel: "Allow paper SMS follow-up opt-in",
    allowWhatsappOptInLabel: "Allow paper WhatsApp follow-up opt-in",
    batchReselectionRequiredLabel: "File reselection required (SHA-256 verified)",
    batchStagedResumeLabel: "Resume staged files from this device",
    batchReselectActionLabel: "Reselect interrupted files",
    batchReselectMismatchLabel: "Selected file does not match interrupted batch SHA-256 checksum.",
    storageErrorHeading: "Local recovery storage error",
    serverScopedNotice: "Server-verified role & jurisdiction scope active",
    outboxHiddenNotice: "Communication outbox totals are hidden for Collector and Volunteer roles.",
    dashboardAuthDenied: "Role dashboard access could not be authorized by server.",
    outcomeLabels: {
      approved: "Approved",
      already_approved: "Already approved",
      duplicate_blocked: "Duplicate blocked",
      validation_failed: "Validation failed",
      consent_missing: "Consent missing",
      stale_conflict: "Version conflict",
      failed: "Failed"
    }
  },
  hi: {
    validationFailed: "सत्यापन विफल",
    consentMissing: "सहमति अधूरी",
    staleConflict: "समीक्षा बदल गई",
    reviewChanged: "समीक्षा बदल गई है या अभी सहेजी जा रही है। यदि समस्या बनी रहे, तो कार्यक्षेत्र फिर से लोड करें और अनुमोदन से पहले पंक्ति की समीक्षा करें।",
    recordConsent: "अनुमोदन से पहले कागज़ पर दी गई सहमति की समीक्षा करें और उसका उद्देश्य तथा संग्रहकर्ता का नाम या आईडी दर्ज करें।",
    batchProgress: "संसाधित",
    retryFailed: "विफल रिकॉर्ड पुनः प्रयास करें",
    retryingFailed: "विफल रिकॉर्ड पुनः प्रयास किए जा रहे हैं...",
    batchOutcomesHeading: "बैच अनुमोदन परिणाम",
    matchedSupporterRef: "मौजूदा समर्थक",
    collectorAttributionLabel: "संग्रहकर्ता श्रेय",
    verifiedCollectorBadge: "प्रमाणित सत्यापित संग्रहकर्ता",
    reviewerAttestedAssignmentBadge: "समीक्षक-सत्यापित संग्रहकर्ता कार्यभार (भौतिक संग्रह प्रमाण नहीं)",
    commPolicyHeading: "कागज़ी समर्थक पुष्टि और सक्रियण नीति",
    commDisabledDefaultNotice: "भुगतान आधारित एसएमएस और व्हाट्सऐप प्रदाता कॉन्फ़िगर व सक्रिय होने तक डिफ़ॉल्ट रूप से बंद रहते हैं।",
    enableEmailConfirmLabel: "अनुमोदन के बाद ईमेल पुष्टि सक्रिय करें",
    enableSmsConfirmLabel: "अनुमोदन के बाद एसएमएस पुष्टि सक्रिय करें (अनुमति व प्रदाता आवश्यक)",
    enableWhatsappConfirmLabel: "अनुमोदन के बाद व्हाट्सऐप पुष्टि सक्रिय करें (अनुमति व प्रदाता आवश्यक)",
    templateLocaleLabel: "सूचना भाषा",
    emailSubjectTemplateLabel: "ईमेल विषय टेम्पलेट",
    smsTemplateLabel: "एसएमएस टेम्पलेट",
    whatsappTemplateLabel: "व्हाट्सऐप टेम्पलेट",
    emailBodyTemplateLabel: "ईमेल संदेश टेम्पलेट",
    retryNotificationLabel: "सूचना पुनः प्रयास करें",
    existingAccountBadge: "मौजूदा VoiceUp खाता पहचाना गया (पुनः हस्ताक्षर आवश्यक नहीं)",
    activationBannerTitle: "कागज़ी समर्थन दर्ज — खाता एक्सेस सक्रिय करें",
    activationNoResigningNote: "आपका कागज़ी समर्थन पहले ही स्वीकृत है। इसे अपने खाते से जोड़ने या देखने के लिए दोबारा हस्ताक्षर आवश्यक नहीं हैं।",
    offlineBanner: "ऑफ़लाइन मोड: समीक्षा संपादन सुरक्षित रूप से सहेजे जा रहे हैं और ऑनलाइन होने पर मिलान होंगे।",
    restoreDraftsLabel: "सहेजे गए ड्राफ्ट पुनर्स्थापित करें",
    discardDraftsLabel: "हटाएँ",
    staleDraftSkippedLabel: "नए सर्वर संस्करण के कारण छोड़ा गया",
    autoEnhanceLabel: "स्वतः कंट्रास्ट और छाया सुधार",
    rotateLeftLabel: "-90° घुमाएँ",
    pauseBatchLabel: "बैच रोकें",
    resumeBatchLabel: "बैच फिर शुरू करें",
    sideBySideHeading: "समानांतर साक्ष्य और निकाले गए विवरण",
    keyboardShortcutsHint: "शॉर्टकट: Alt+Left / Alt+Right (बदलें), Alt+Enter (अनुमोदन)",
    conflictAlertLabel: "इस अभियान में संभावित डुप्लीकेट या पहचान संघर्ष पाया गया",
    roleDashboardHeading: "क्षेत्रीय संग्रह संचालन और भूमिका डैशबोर्ड",
    collectorViewLabel: "संग्रहकर्ता",
    volunteerViewLabel: "स्वयंसेवक",
    coordinatorViewLabel: "समन्वयक",
    adminViewLabel: "अभियान व्यवस्थापक",
    dailyTargetLabel: "दैनिक लक्ष्य प्रगति",
    auditHistoryHeading: "क्षेत्रीय संग्रह ऑडिट इतिहास",
    reportedCollectorBadge: "सूचित / ऐतिहासिक संग्रहकर्ता",
    reportedTimeLabel: "सूचित संग्रह समय",
    serverTimeLabel: "सर्वर दर्ज समय",
    verifiedReviewerLabel: "सत्यापित समीक्षक",
    consentVersionLabel: "सहमति संस्करण",
    consentSourcePaper: "कागज़ क्षेत्रीय संग्रह",
    consentHistoryHeading: "सहमति और श्रेय इतिहास",
    privateStorageOnly: "निजी एन्क्रिप्टेड स्टोरेज कुंजी",
    consentPolicyHeading: "कागज़ क्षेत्रीय संग्रह सहमति नीति",
    requireConsentLabel: "अनुमोदन से पहले स्पष्ट हस्ताक्षरित कागज़ सहमति अनिवार्य करें",
    requirePurposeLabel: "दस्तावेज़ीकृत सहमति उद्देश्य अनिवार्य करें",
    requireCollectorLabel: "संग्रहकर्ता आईडी या नाम श्रेय अनिवार्य करें",
    requireVerifiedCollectorLabel: "सत्यापित सक्रिय CP1 / Organise संग्रहकर्ता असाइनमेंट अनिवार्य करें",
    allowSmsOptInLabel: "कागज़ पर एसएमएस संपर्क अनुमति स्वीकार करें",
    allowWhatsappOptInLabel: "कागज़ पर व्हाट्सऐप संपर्क अनुमति स्वीकार करें",
    batchReselectionRequiredLabel: "फ़ाइल पुनः चुनना आवश्यक है (SHA-256 सत्यापित)",
    batchStagedResumeLabel: "इस डिवाइस पर सहेजी गई फ़ाइलों से बैच फिर शुरू करें",
    batchReselectActionLabel: "अधूरा बैच फिर शुरू करने के लिए फ़ाइलें चुनें",
    batchReselectMismatchLabel: "चयनित फ़ाइल अधूरे बैच के SHA-256 चेकसम से मेल नहीं खाती।",
    storageErrorHeading: "स्थानीय रिकवरी संग्रहण त्रुटि",
    serverScopedNotice: "सर्वर द्वारा सत्यापित भूमिका और कार्यक्षेत्र सीमा लागू है",
    outboxHiddenNotice: "संग्रहकर्ता और स्वयंसेवक भूमिकाओं के लिए आउटबॉक्स आँकड़े छिपाए गए हैं।",
    dashboardAuthDenied: "भूमिका डैशबोर्ड एक्सेस सर्वर द्वारा प्रमाणित नहीं हो सका।",
    outcomeLabels: {
      approved: "अनुमोदित",
      already_approved: "पहले से अनुमोदित",
      duplicate_blocked: "डुप्लीकेट अवरुद्ध",
      validation_failed: "सत्यापन विफल",
      consent_missing: "सहमति अधूरी",
      stale_conflict: "संस्करण संघर्ष",
      failed: "विफल"
    }
  },
  or: {
    validationFailed: "ଯାଞ୍ଚ ବିଫଳ",
    consentMissing: "ସମ୍ମତି ଅସମ୍ପୂର୍ଣ୍ଣ",
    staleConflict: "ସମୀକ୍ଷା ବଦଳିଛି",
    reviewChanged: "ସମୀକ୍ଷା ବଦଳିଛି କିମ୍ବା ଏବେ ମଧ୍ୟ ସଞ୍ଚୟ ହେଉଛି। ସମସ୍ୟା ରହିଲେ, କାର୍ଯ୍ୟକ୍ଷେତ୍ର ପୁନଃ ଲୋଡ୍ କରନ୍ତୁ ଏବଂ ଅନୁମୋଦନ ପୂର୍ବରୁ ଧାଡ଼ିଟି ଯାଞ୍ଚ କରନ୍ତୁ।",
    recordConsent: "ଅନୁମୋଦନ ପୂର୍ବରୁ କାଗଜରେ ଦିଆଯାଇଥିବା ସମ୍ମତି ଯାଞ୍ଚ କରି ତାହାର ଉଦ୍ଦେଶ୍ୟ ଓ ସଂଗ୍ରାହକଙ୍କ ନାମ କିମ୍ବା ID ଲେଖନ୍ତୁ।",
    batchProgress: "ପ୍ରକ୍ରିୟାକୃତ",
    retryFailed: "ବିଫଳ ରେକର୍ଡ୍ ପୁନଃଚେଷ୍ଟା କରନ୍ତୁ",
    retryingFailed: "ବିଫଳ ରେକର୍ଡ୍ ପୁନଃଚେଷ୍ଟା ହେଉଛି...",
    batchOutcomesHeading: "ବ୍ୟାଚ୍ ଅନୁମୋଦନ ଫଳାଫଳ",
    matchedSupporterRef: "ବିଦ୍ୟମାନ ସମର୍ଥକ",
    collectorAttributionLabel: "ସଂଗ୍ରାହକ ଶ୍ରେୟ",
    verifiedCollectorBadge: "ପ୍ରମାଣିତ ଯାଞ୍ଚକୃତ ସଂଗ୍ରାହକ",
    reviewerAttestedAssignmentBadge: "ସମୀକ୍ଷକ-ପ୍ରମାଣିତ ସଂଗ୍ରାହକ ଦାୟିତ୍ୱ (ଭୌତିକ ସଂଗ୍ରହ ପ୍ରମାଣ ନୁହେଁ)",
    commPolicyHeading: "କାଗଜ ସମର୍ଥକ ନିଶ୍ଚିତକରଣ ଏବଂ ସକ୍ରିୟକରଣ ନୀତି",
    commDisabledDefaultNotice: "ଦେୟଯୁକ୍ତ SMS ଓ WhatsApp ପ୍ରଦାତା କନଫିଗର ଓ ସକ୍ରିୟ ନହେବା ପର୍ଯ୍ୟନ୍ତ ଡିଫଲ୍ଟ ଭାବରେ ବନ୍ଦ ରହିଥାଏ।",
    enableEmailConfirmLabel: "ଅନୁମୋଦନ ପରେ ଇମେଲ୍ ନିଶ୍ଚିତକରଣ ସକ୍ରିୟ କରନ୍ତୁ",
    enableSmsConfirmLabel: "ଅନୁମୋଦନ ପରେ SMS ନିଶ୍ଚିତକରଣ ସକ୍ରିୟ କରନ୍ତୁ (ସମ୍ମତି ଓ ପ୍ରଦାତା ଆବଶ୍ୟକ)",
    enableWhatsappConfirmLabel: "ଅନୁମୋଦନ ପରେ WhatsApp ନିଶ୍ଚିତକରଣ ସକ୍ରିୟ କରନ୍ତୁ (ସମ୍ମତି ଓ ପ୍ରଦାତା ଆବଶ୍ୟକ)",
    templateLocaleLabel: "ସୂଚନା ଭାଷା",
    emailSubjectTemplateLabel: "ଇମେଲ୍ ବିଷୟ ଟେମ୍ପଲେଟ୍",
    smsTemplateLabel: "SMS ଟେମ୍ପଲେଟ୍",
    whatsappTemplateLabel: "WhatsApp ଟେମ୍ପଲେଟ୍",
    emailBodyTemplateLabel: "ଇମେଲ୍ ବାର୍ତ୍ତା ଟେମ୍ପଲେଟ୍",
    retryNotificationLabel: "ସୂଚନା ପୁନଃଚେଷ୍ଟା କରନ୍ତୁ",
    existingAccountBadge: "ବିଦ୍ୟମାନ VoiceUp ଆକାଉଣ୍ଟ ଚିହ୍ନଟ ହୋଇଛି (ପୁଣି ସାଇନ୍ ଆବଶ୍ୟକ ନୁହେଁ)",
    activationBannerTitle: "କାଗଜ ସମର୍ଥନ ରେକର୍ଡ ହୋଇଛି — ଆକାଉଣ୍ଟ ସକ୍ରିୟ କରନ୍ତୁ",
    activationNoResigningNote: "ଆପଣଙ୍କ କାଗଜ ସମର୍ଥନ ପୂର୍ବରୁ ଅନୁମୋଦିତ। ଆକାଉଣ୍ଟ ସହ ଯୋଡ଼ିବା ପାଇଁ ପୁଣି ସାଇନ୍ ଆବଶ୍ୟକ ନୁହେଁ।",
    offlineBanner: "ଅଫଲାଇନ୍ ମୋଡ୍: ସମୀକ୍ଷା ପରିବର୍ତ୍ତନ ସୁରକ୍ଷିତ ଭାବରେ ସଞ୍ଚିତ ହେଉଛି ଏବଂ ଅନଲାଇନ୍ ହେଲେ ସମନ୍ୱୟ ହେବ।",
    restoreDraftsLabel: "ସଞ୍ଚିତ ଡ୍ରାଫ୍ଟ ପୁନଃସ୍ଥାପନ କରନ୍ତୁ",
    discardDraftsLabel: "ବାତିଲ୍ କରନ୍ତୁ",
    staleDraftSkippedLabel: "ନୂତନ ସର୍ଭର ସଂସ୍କରଣ ଯୋଗୁଁ ଛଡ଼ାଗଲା",
    autoEnhanceLabel: "ସ୍ୱୟଂଚାଳିତ କଣ୍ଟ୍ରାଷ୍ଟ ଓ ଛାୟା ସୁଧାର",
    rotateLeftLabel: "-90° ଘୂରାନ୍ତୁ",
    pauseBatchLabel: "ବ୍ୟାଚ୍ ଅଟକାନ୍ତୁ",
    resumeBatchLabel: "ବ୍ୟାଚ୍ ପୁଣି ଆରମ୍ଭ କରନ୍ତୁ",
    sideBySideHeading: "ପାଖାପାଖି ପ୍ରମାଣ ଏବଂ ଉଦ୍ଧୃତ ତଥ୍ୟ",
    keyboardShortcutsHint: "ସର୍ଟକଟ୍: Alt+Left / Alt+Right (ବଦଳାନ୍ତୁ), Alt+Enter (ଅନୁମୋଦନ)",
    conflictAlertLabel: "ଏହି ଅଭିଯାନରେ ସମ୍ଭାବ୍ୟ ନକଲ କିମ୍ବା ପରିଚୟ ଦ୍ୱନ୍ଦ୍ୱ ମିଳିଛି",
    roleDashboardHeading: "କ୍ଷେତ୍ର ସଂଗ୍ରହ ପରିଚାଳନା ଏବଂ ଭୂମିକା ଡ୍ୟାସବୋର୍ଡ",
    collectorViewLabel: "ସଂଗ୍ରାହକ",
    volunteerViewLabel: "ସ୍ୱେଚ୍ଛାସେବୀ",
    coordinatorViewLabel: "ସମନ୍ୱୟକ",
    adminViewLabel: "ଅଭିଯାନ ପରିଚାଳକ",
    dailyTargetLabel: "ଦୈନିକ ଲକ୍ଷ୍ୟ ପ୍ରଗତି",
    auditHistoryHeading: "କ୍ଷେତ୍ର ସଂଗ୍ରହ ଅଡିଟ୍ ଇତିହାସ",
    reportedCollectorBadge: "ରିପୋର୍ଟ କରାଯାଇଥିବା / ଐତିହାସିକ ସଂଗ୍ରାହକ",
    reportedTimeLabel: "ରିପୋର୍ଟ କରାଯାଇଥିବା ସଂଗ୍ରହ ସମୟ",
    serverTimeLabel: "ସର୍ଭର ଦାଖଲ ସମୟ",
    verifiedReviewerLabel: "ଯାଞ୍ଚକୃତ ସମୀକ୍ଷକ",
    consentVersionLabel: "ସମ୍ମତି ସଂସ୍କରଣ",
    consentSourcePaper: "କାଗଜ କ୍ଷେତ୍ର ସଂଗ୍ରହ",
    consentHistoryHeading: "ସମ୍ମତି ଓ ଶ୍ରେୟ ଇତିହାସ",
    privateStorageOnly: "ଘରୋଇ ଏନକ୍ରିପ୍ଟେଡ୍ ଷ୍ଟୋରେଜ୍ କୀ",
    consentPolicyHeading: "କାଗଜ କ୍ଷେତ୍ର ସଂଗ୍ରହ ସମ୍ମତି ନୀତି",
    requireConsentLabel: "ଅନୁମୋଦନ ପୂର୍ବରୁ ସ୍ପଷ୍ଟ ସ୍ୱାକ୍ଷରିତ କାଗଜ ସମ୍ମତି ବାଧ୍ୟତାମୂଳକ କରନ୍ତୁ",
    requirePurposeLabel: "ଦସ୍ତାବିଜୀକୃତ ସମ୍ମତି ଉଦ୍ଦେଶ୍ୟ ବାଧ୍ୟତାମୂଳକ କରନ୍ତୁ",
    requireCollectorLabel: "ସଂଗ୍ରାହକ ID କିମ୍ବା ନାମ ଶ୍ରେୟ ବାଧ୍ୟତାମୂଳକ କରନ୍ତୁ",
    requireVerifiedCollectorLabel: "ଯାଞ୍ଚକୃତ ସକ୍ରିୟ CP1 / Organise ସଂଗ୍ରାହକ ଦାୟିତ୍ୱ ବାଧ୍ୟତାମୂଳକ କରନ୍ତୁ",
    allowSmsOptInLabel: "କାଗଜରେ SMS ଯୋଗାଯୋଗ ଅନୁମତି ଗ୍ରହଣ କରନ୍ତୁ",
    allowWhatsappOptInLabel: "କାଗଜରେ WhatsApp ଯୋଗାଯୋଗ ଅନୁମତି ଗ୍ରହଣ କରନ୍ତୁ",
    batchReselectionRequiredLabel: "ଫାଇଲ୍ ପୁନଃ ଚୟନ ଆବଶ୍ୟକ (SHA-256 ଯାଞ୍ଚିତ)",
    batchStagedResumeLabel: "ଏହି ଡିଭାଇସରେ ସଞ୍ଚିତ ଫାଇଲରୁ ବ୍ୟାଚ୍ ପୁଣି ଆରମ୍ଭ କରନ୍ତୁ",
    batchReselectActionLabel: "ଅଧା ରହିଥିବା ବ୍ୟାଚ୍ ପୁଣି ଆରମ୍ଭ କରିବାକୁ ଫାଇଲ୍ ଚୟନ କରନ୍ତୁ",
    batchReselectMismatchLabel: "ଚୟନିତ ଫାଇଲ୍ ଅଧା ବ୍ୟାଚର SHA-256 ଚେକସମ୍ ସହ ମେଳ ଖାଉନାହିଁ।",
    storageErrorHeading: "ସ୍ଥାନୀୟ ରିକଭରି ଷ୍ଟୋରେଜ୍ ତ୍ରୁଟି",
    serverScopedNotice: "ସର୍ଭର-ଯାଞ୍ଚିତ ଭୂମିକା ଏବଂ ଅଧିକାର କ୍ଷେତ୍ର ସୀମା ସକ୍ରିୟ ଅଛି",
    outboxHiddenNotice: "ସଂଗ୍ରାହକ ଏବଂ ସ୍ୱେଚ୍ଛାସେବୀ ଭୂମିକା ପାଇଁ ଆଉଟବକ୍ସ ସଂଖ୍ୟା ଲୁଚାଯାଇଛି।",
    dashboardAuthDenied: "ସର୍ଭର ଦ୍ୱାରା ଭୂମିକା ଡ୍ୟାସବୋର୍ଡ ଅଧିକାର ଯାଞ୍ଚ ହୋଇପାରିଲା ନାହିଁ।",
    outcomeLabels: {
      approved: "ଅନୁମୋଦିତ",
      already_approved: "ପୂର୍ବରୁ ଅନୁମୋଦିତ",
      duplicate_blocked: "ନକଲ ଅବରୋଧିତ",
      validation_failed: "ଯାଞ୍ଚ ବିଫଳ",
      consent_missing: "ସମ୍ମତି ଅସମ୍ପୂର୍ଣ୍ଣ",
      stale_conflict: "ସଂସ୍କରଣ ଦ୍ୱନ୍ଦ୍ୱ",
      failed: "ବିଫଳ"
    }
  }
} as const;

export async function savePrivatePaperReview(
  item: ScanReviewItem,
  file: File,
  upload: (file: File) => Promise<{ path: string }>,
  prepareReview: (uploaded: ScanReviewItem) => Promise<ScanReviewItem>,
  persist: (review: ScanReviewItem) => void
): Promise<void> {
  const path = await uploadPrivatePaperCapture(file, upload);
  const uploaded = { ...stripInlinePaperEvidence(item), filePath: path };
  const review = await prepareReview(uploaded);
  persist({ ...stripInlinePaperEvidence(review), filePath: path });
}
