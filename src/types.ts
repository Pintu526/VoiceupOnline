import type { CampaignGrowthConfiguration } from "./growth/configuration";
import type { PersistedLocationReference } from "./businessOs/location/persistence/PersistedLocationReference.ts";
import type { CampaignStudioPolicy } from "./campaignStudio/policy.ts";
import type { AuthorityIntelligence } from "./businessOs/authorityIntelligence.ts";

export type SignatureSource = "online" | "scan" | "field";

export type VerificationStatus = "verified" | "pending" | "duplicate" | "rejected";

export type PublicSigningConsentSource = "public_web";

export type ConsentCaptureSource = PublicSigningConsentSource | "paper_field_collection";

export type PaperCollectorVerificationStatus =
  | "reported_unverified"
  | "reviewer_attested_collector_assignment"
  | "verified_authenticated_collector"
  | "verified_active_assignment";

export interface FieldCollectionCommunicationTemplates {
  sms?: string;
  whatsapp?: string;
  emailSubject?: string;
  emailBody?: string;
}

export interface FieldCollectionCommunicationConfig {
  emailEnabled?: boolean;
  smsEnabled?: boolean;
  whatsappEnabled?: boolean;
  providerReadiness?: {
    email?: boolean;
    sms?: boolean;
    whatsapp?: boolean;
  };
  activationLinkEnabled?: boolean;
  templates?: Partial<Record<"en" | "hi" | "or", FieldCollectionCommunicationTemplates>>;
}

export interface FieldCollectionConsentConfig {
  requireExplicitPaperConsent: boolean;
  requireConsentPurpose: boolean;
  requireCollectorAttribution: boolean;
  requireVerifiedCollector?: boolean;
  allowSmsOptIn: boolean;
  allowWhatsappOptIn: boolean;
  requireConsentVersionMatch?: boolean;
  paperConsentTextSnapshot?: string;
}

export interface PaperConsentHistoryEntry {
  consentVersion: string;
  consentSource: "paper_field_collection";
  consentPurpose?: string;
  paperConsentRecorded: boolean;
  smsConsent: boolean;
  whatsappConsent: boolean;
  noOngoingCommunications: boolean;
  recordedAt: string;
  serverRecordedAt?: string;
  reportedCaptureAt?: string;
  recordedBy?: string;
  verifiedActorUserId?: string;
  collectorId?: string;
  collectorName?: string;
  collectorVerificationStatus?: PaperCollectorVerificationStatus;
  action: "captured" | "updated" | "approved";
}

export interface PaperCollectorAttribution {
  verificationStatus: PaperCollectorVerificationStatus;
  authenticatedCollector?: boolean;
  proofBasis?: string;
  reportedCollectorId?: string;
  reportedCollectorName?: string;
  verifiedCollectorAccountId?: string;
  verifiedCollectorAssignmentId?: string;
  verifiedCollectorCoordinatorId?: string;
  verifiedCollectorUserId?: string;
  verifiedRole?: string;
  verifiedSource?: "organise_role_assignment" | "coordinator_campaign" | "workspace_resource_member";
  verifiedAt?: string;
}

export interface PublicSigningConsentEvidence {
  accepted: true;
  textSnapshot: string;
  version: string;
  acceptedAt: string;
  source: PublicSigningConsentSource;
  campaignId: string;
  workspaceId: string;
}

export interface PublicParticipationConsentRecord {
  granted: boolean;
  recordedAt: string;
  version: string;
  policyId?: string;
  captureSource: string;
  campaignId: string;
  supporterId: string;
}

export interface PublicCoordinatorApplication {
  requestedLevel?: string;
  requestedGeography?: Record<string, unknown>;
  requestedLocationReference?: PersistedLocationReference | null;
  experience?: string;
  availability?: string;
  coordinatorConsent: PublicParticipationConsentRecord;
  status: "Incomplete" | "Pending Approval" | "Approved" | "Rejected" | "Suspended";
  submittedAt: string;
  updatedAt: string;
  authoritativeCoordinatorId?: string;
  authoritativeSyncedAt?: string;
}

export type ParticipationRequestType = "volunteer" | "coordinator";

export type ParticipationRequestStatus =
  | "pending"
  | "escalated"
  | "approved"
  | "rejected"
  | "assigned"
  | "withdrawn";

export type ParticipationRequestLevel =
  | "national"
  | "state"
  | "district"
  | "block"
  | "panchayat"
  | "ward";

export interface ParticipationRequestGeographicScope {
  countryId?: string;
  country?: string;
  stateId?: string;
  state?: string;
  districtId?: string;
  district?: string;
  blockId?: string;
  block?: string;
  panchayatId?: string;
  panchayat?: string;
  wardId?: string;
  ward?: string;
  locationReference?: PersistedLocationReference | null;
}

export interface ParticipationRequestConsentEvidence {
  granted: true;
  recordedAt: string;
  version: string;
  policyId?: string;
  textSnapshot: string;
  captureSource: string;
  campaignId: string;
  supporterId: string;
}

export interface ParticipationRequestRoutingMetadata {
  candidateApproverType?: "coordinator" | "workspace_resource_member";
  candidateApproverId?: string;
  approvalScope: ParticipationRequestGeographicScope;
  nextLevel: ParticipationRequestLevel | "campaign_owner";
  routingPath: Array<ParticipationRequestLevel | "campaign_owner">;
  resolvedAt: string;
  resolution: "candidate_resolved" | "no_authoritative_approver";
}

export interface ParticipationRequestAuditMetadata {
  source: string;
  requestId?: string;
  clientHash?: string;
  submittedBy: "verified_supporter";
}

export interface ParticipationRequest {
  id: string;
  workspaceId: string;
  applicationKey: string;
  resourceType: string;
  resourceId: string;
  requesterSupporterId: string;
  requestType: ParticipationRequestType;
  requestedRole: ParticipationRequestType;
  preferredLevel?: ParticipationRequestLevel;
  minimumAcceptableLevel?: ParticipationRequestLevel;
  geographicScope: ParticipationRequestGeographicScope;
  skills: string[];
  areasOfInterest: string[];
  motivation?: string;
  experience?: string;
  availability?: string;
  preferredWorkingArea?: string;
  status: ParticipationRequestStatus;
  routingMetadata: ParticipationRequestRoutingMetadata;
  escalationState: "none" | "required";
  consentEvidence: ParticipationRequestConsentEvidence;
  submittedAt: string;
  updatedAt: string;
  auditMetadata: ParticipationRequestAuditMetadata;
}

export interface ParticipationRequestSubmission {
  requestType: ParticipationRequestType;
  requestedRole: ParticipationRequestType;
  preferredLevel?: ParticipationRequestLevel;
  minimumAcceptableLevel?: ParticipationRequestLevel;
  geographicScope: ParticipationRequestGeographicScope;
  skills?: string[];
  areasOfInterest?: string[];
  motivation?: string;
  experience?: string;
  availability?: string;
  preferredWorkingArea?: string;
  consent: {
    granted: true;
    version: string;
    policyId?: string;
  };
}

export type PublicParticipationRequestStage =
  | "pending_review"
  | "awaiting_assignment"
  | "escalated"
  | "approved"
  | "rejected"
  | "assigned"
  | "withdrawn";

export interface PublicParticipationRequest {
  id: string;
  requestType: ParticipationRequestType;
  requestedRole: ParticipationRequestType;
  campaign: {
    id: string;
    slug: string;
    title: string;
  };
  status: ParticipationRequestStatus;
  preferredLevel?: ParticipationRequestLevel;
  minimumAcceptableLevel?: ParticipationRequestLevel;
  geographicScope: Pick<
    ParticipationRequestGeographicScope,
    "country" | "state" | "district" | "block" | "panchayat" | "ward" | "locationReference"
  >;
  currentStage: PublicParticipationRequestStage;
  submittedAt: string;
  updatedAt: string;
}

export type SupporterConfirmationStatus =
  | "pending_confirmation"
  | "not_requested"
  | "confirmed"
  | "expired"
  | "suppressed";

export type ConfirmationChannel = "sms" | "whatsapp" | "email";

export type ConfirmationQueueStatus =
  | "queued"
  | "blocked_no_consent"
  | "blocked_provider_disabled"
  | "blocked_invalid_destination"
  | "blocked_invalid_mobile"
  | "ready"
  | "sending"
  | "sent"
  | "delivered"
  | "failed"
  | "suppressed"
  | "cancelled";

export type CampaignCategory =
  | "Civic"
  | "Environment"
  | "Education"
  | "Health"
  | "Transport"
  | "Housing"
  | "Other";

export type BillingPlan =
  | "Free Trial"
  | "Starter"
  | "Growth"
  | "Pro Movement"
  | "Enterprise"
  | "Professional";

export type SubscriptionStatus = "Trial" | "Active" | "Past due" | "Cancelled" | "Suspended";
export type BillingCadence =
  | "monthly"
  | "quarterly"
  | "yearly"
  | "campaign_duration"
  | "supporter_count"
  | "feature_based"
  | "enterprise_quote";
export type PrepaidWalletMode = "online_payment" | "cash" | "donation" | "manual";

// ─── Plan/subscription entitlement engine ──────────────────────────────────
// These types back the centralized entitlement engine in `src/entitlements/`.
// Never add plan-name comparisons elsewhere in the app; extend these types
// and `src/entitlements/featureKeys.ts` instead.
export type EntitlementAddOnKind =
  | "storage_mb"
  | "operator_seats"
  | "sms_credits"
  | "whatsapp_credits"
  | "ocr_pages"
  | "ai_credits"
  | "feature";

export interface PurchasedEntitlementAddOn {
  id: string;
  kind: EntitlementAddOnKind;
  featureKey?: string;
  quantity: number;
  priceInr: number;
  purchasedAt: string;
  expiresAt?: string;
}

export type EntitlementLifecycleAction =
  | "plan_upgraded"
  | "plan_downgrade_scheduled"
  | "plan_downgrade_applied"
  | "subscription_renewed"
  | "subscription_extended"
  | "subscription_suspended"
  | "subscription_reactivated"
  | "subscription_cancelled"
  | "billing_cycle_changed"
  | "add_on_purchased"
  | "entitlements_backfilled";

export interface EntitlementAuditEntry {
  id: string;
  at: string;
  actor: string;
  action: EntitlementLifecycleAction;
  fromPlan?: BillingPlan;
  toPlan?: BillingPlan;
  fromStatus?: SubscriptionStatus;
  toStatus?: SubscriptionStatus;
  reason?: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface ScheduledPlanChange {
  toPlan: BillingPlan;
  effectiveAt: string;
  requestedAt: string;
}

export type AuthorityTargetLevel = "district" | "state" | "country";
export type AuthoritySelectionMode = "admin_enforced" | "public_choice";
export type LocationGovernanceLevel = "none" | "state" | "district" | "block" | "panchayat";
export type CampaignGeographyMode = "india_detailed" | "global";
export type CampaignScope = "local" | "city" | "state_province" | "national" | "global";

export type UserRole = "platform_owner" | "organization_admin" | "campaign_admin" | "reviewer" | "viewer";

export type AuditAction =
  | "campaign.created"
  | "campaign.saved"
  | "campaign.cloned"
  | "campaign.archived"
  | "campaign.published"
  | "campaign.signed"
  | "campaign.admin_provisioned"
  | "location.added"
  | "location.deleted"
  | "scan.approved"
  | "scan.approval_requested"
  | "scan.approval_retried"
  | "scan.approval_conflict"
  | "scan.duplicate_blocked"
  | "scan.validation_failed"
  | "scan.consent_missing"
  | "scan.batch_started"
  | "scan.batch_completed"
  | "scan.batch_partial_failure"
  | "signer.status_updated"
  | "integration.updated"
  | "auth.login";

export type SignerRequiredField = keyof Pick<
  Signer,
  | "name"
  | "email"
  | "phone"
  | "address"
  | "postalCode"
  | "country"
  | "state"
  | "district"
  | "block"
  | "panchayat"
>;

/**
 * Optional, additive multilingual campaign content.
 * Existing Campaign fields remain authoritative for legacy records.
 * Missing translations must not overwrite stored campaign content.
 */
export interface CampaignLocalizedContent {
  title?: string;
  description?: string;
  appealContent?: string;
  consentText?: string;
  donationCaption?: string;
  socialShareText?: string;
  thankYouMessage?: string;
  participantUpdateMessage?: string;
  qrLabel?: string;
}

export type CampaignContentLanguage = "en" | "hi" | "or";

export type CampaignLocalizedContentMap =
  Partial<Record<CampaignContentLanguage, CampaignLocalizedContent>>;
export interface Campaign {
  objectives?: string;
  /** Optional language-specific content; absent on legacy campaigns. */
  localizedContent?: CampaignLocalizedContentMap;
  /** Versioned CampaignOS behavior policy; absent campaigns retain their legacy behavior. */
  studioPolicy?: CampaignStudioPolicy;
  id: string;
  title: string;
  slug: string;
  category: CampaignCategory;
  description: string;
  appealContent: string;
  authorityTargetLevel: AuthorityTargetLevel;
  authoritySelectionMode: AuthoritySelectionMode;
  selectedAuthorityId: string;
  /** Further recipients and copies, by the id of an authority of the workspace. */
  /** How this campaign appears on the homepage of the organisation's own web address. Only `true` shows it. */
  publicDirectoryVisible?: boolean;
  featured?: boolean;
  displayOrder?: number;
  secondaryAuthorityIds?: string[];
  ccAuthorityIds?: string[];
  geographyMode?: CampaignGeographyMode;
  campaignScope?: CampaignScope;
  country?: string;
  donationEnabled: boolean;
  donationLockedBySaas: boolean;
  donationCaption: string;
  donationUpiId: string;
  donationQrImage: string;
  donationPaymentDetails: string;
  donationAllowOneTime: boolean;
  donationAllowRecurring: boolean;
  state: string;
  district: string;
  block: string;
  panchayat: string;
  location: string;
  postalCode: string;
  /** Additive workspace-only canonical/custom location persistence. */
  locationReference?: PersistedLocationReference | null;
  startDate: string;
  endDate: string;
  goal: number;
  status: "Draft" | "Published" | "Paused" | "Closed";
  consentText: string;
  /** Configurable mandatory paper consent requirements for Field Collection. */
  fieldCollectionConsentConfig?: FieldCollectionConsentConfig;
  /** Configurable Field Collection supporter communications & activation links (disabled by default). */
  fieldCollectionCommunicationConfig?: FieldCollectionCommunicationConfig;
  /** Campaign Admin opt-in. Missing means disabled. Server enforces independently. */
  smsOtpEnabled?: boolean;
  /** Campaign-level screen challenge policy; missing retains legacy policy during migration. */
  screenOtpEnabled?: boolean;
  requiredFields: SignerRequiredField[];
  requiredFieldsLockedBySaas: boolean;
  authorityLockedBySaas: boolean;
  publishingLockedBySaas: boolean;
  goalLockedBySaas: boolean;
  datesLockedBySaas: boolean;
  maxSignersAllowed: number;
  maxScansAllowed: number;
  shareUrl: string;
  adminUrl: string;
  adminEmail: string;
  adminPasscode: string;
  /**
   * Backward-compatible, optional provisioning status for the real Supabase
   * Auth-backed Campaign Admin assignment. Undefined (legacy campaigns saved
   * before this field existed) is treated the same as "unprovisioned" by the
   * UI. Never itself a credential -- purely a display/workflow state.
   */
  adminProvisioningStatus?: "unprovisioned" | "provisioned" | "provisioning_failed";
  qrLabel: string;
  campaignMedia?: import("./campaignStudio/media").CampaignFile[];
  heroImage: string;
  heroImagePosition: string;
  heroImageZoom: number;
  campaignVideoUrl: string;
  socialShareText: string;
  thankYouMessage: string;
  participantUpdateMessage: string;
  signerLocationRestrictionLevel?: LocationGovernanceLevel;
  growthConfiguration?: CampaignGrowthConfiguration;
  archivedAt?: string;
  clonedFromCampaignId?: string;
}

export interface Signer {
  id: string;
  campaignId: string;
  name: string;
  email: string;
  phone: string;
  whatsappNumber: string;
  telegramHandle: string;
  otpVerified: boolean;
  verificationMethod?: "phone_otp" | "email_otp" | "whatsapp_otp" | "screen_otp" | "direct";
  phoneOwnershipVerified?: boolean;
  emailOwnershipVerified?: boolean;
  accountId?: string;
  dependentAccountId?: string;
  selectedAuthorityId: string;
  selectedAuthorityName: string;
  country?: string;
  state: string;
  district: string;
  block: string;
  panchayat: string;
  address: string;
  postalCode: string;
  /** Server-validated canonical identity or an explicitly unverified location record. */
  locationReference?: PersistedLocationReference | null;
  comment: string;
  source: SignatureSource;
  status: VerificationStatus;
  signedAt: string;
  referralCode?: string;
  referredBy?: string;
  referredByPhoneOrCode?: string;
  referralSource?: "url" | "manual";
  reviewerNote?: string;
  scanFileName?: string;
  scanFileUrl?: string;
  scanFilePath?: string;
  sourceScanItemId?: string;
  sourceBatchId?: string;
  collectorId?: string;
  collectorName?: string;
  collectorAccountId?: string;
  collectorAssignmentId?: string;
  collectorCoordinatorId?: string;
  collectorVerificationStatus?: PaperCollectorVerificationStatus;
  collectorAttribution?: PaperCollectorAttribution;
  verifiedCollectorAccountId?: string;
  verifiedCollectorUserId?: string;
  existingAccountRecognized?: boolean;
  activatedAt?: string;
  requiresReSigning?: boolean;
  capturedAt?: string;
  reportedCaptureAt?: string;
  serverRecordedAt?: string;
  paperConsentRecorded?: boolean;
  smsConsent?: boolean;
  whatsappConsent?: boolean;
  noOngoingCommunications?: boolean;
  consentPurpose?: string;
  consentCapturedAt?: string;
  consentCapturedBy?: string;
  verifiedReviewerUserId?: string;
  reviewedAt?: string;
  capturedByUserId?: string;
  confirmationStatus?: SupporterConfirmationStatus;
  approvalKey?: string;
  sourceRowFingerprint?: string;
  consentAccepted?: boolean;
  consentTextSnapshot?: string;
  consentVersion?: string;
  consentAcceptedAt?: string;
  consentSource?: ConsentCaptureSource;
  consentCampaignId?: string;
  consentWorkspaceId?: string;
  consentEvidence?: PublicSigningConsentEvidence | (Omit<PublicSigningConsentEvidence, "source"> & {
    source: ConsentCaptureSource;
    collectorId?: string;
    collectorName?: string;
    capturedByUserId?: string;
    reviewedByUserId?: string;
  });
  consentHistory?: PaperConsentHistoryEntry[];
  profilePhotoPath?: string;
  profilePhotoUpdatedAt?: string;
  supportSubmittedAt?: string;
  digitalSupportedAt?: string;
  profileUpdatedAt?: string;
  draftUpdatedAt?: string;
  canonicalPhone?: string;
  languagePreference?: string;
  communicationPreference?: {
    email?: boolean;
    sms?: boolean;
    whatsapp?: boolean;
  };
  volunteerInterest?: boolean;
  coordinatorInterest?: boolean;
  consents?: Partial<Record<
    "campaignSupport" | "campaignCommunication" | "coordinatorContact" | "photoUsage",
    PublicParticipationConsentRecord
  >>;
  coordinatorApplication?: PublicCoordinatorApplication;
}

export interface ConfirmationQueueItem {
  id: string;
  workspaceId: string;
  campaignId: string;
  supporterId: string;
  reviewItemId?: string;
  channel: ConfirmationChannel;
  templateKey: "paper_support_confirmation";
  locale?: "en" | "hi" | "or";
  destinationMasked: string;
  status: ConfirmationQueueStatus;
  attemptCount: number;
  maxAttempts?: number;
  providerReady?: boolean;
  existingAccountRecognized?: boolean;
  consentVersion?: string;
  renderedSubject?: string;
  renderedPreview?: string;
  createdAt: string;
  updatedAt?: string;
  sentAt?: string;
  failedAt?: string;
  lastErrorCode?: string;
  failureReason?: string;
  providerMessageId?: string;
}

export interface ScanCaptureMetadata {
  ocrDiagnosticId?: string;
  sourceBatchId: string;
  collectorId: string;
  collectorName: string;
  collectorAccountId?: string;
  collectorAssignmentId?: string;
  collectorCoordinatorId?: string;
  capturedAt: string;
  paperConsentRecorded: boolean;
  smsConsent: boolean;
  whatsappConsent: boolean;
  noOngoingCommunications: boolean;
  consentPurpose: string;
  consentCapturedAt?: string;
  consentCapturedBy?: string;
  consentVersion?: string;
  consentTextSnapshot?: string;
  consentSource?: "paper_field_collection";
  capturedByUserId?: string;
}

export interface AuthorityRule {
  id: string;
  name: string;
  department: string;
  position: string;
  level: AuthorityTargetLevel | "any";
  state: string;
  district: string;
  block?: string;
  panchayat?: string;
  address: string;
  phone: string;
  category: CampaignCategory | "Any";
  locationKeyword: string;
  postalPrefix: string;
  email: string;
  submissionMethod: "Email" | "Portal" | "Physical office";
  confidence: number;
  /** Additive jurisdiction identity; legacy labels remain available to older readers. */
  jurisdictionLocationReference?: PersistedLocationReference | null;
  /** Optional additive electoral constituency metadata for reusable MP/MLA routing. */
  constituencyCode?: string;
  constituencyName?: string;
  constituencyReservation?: "GEN" | "SC" | "ST";
  party?: string;
  electoralVerification?: {
    status: "verified" | "conflict" | "unverified";
    sourceUrl: string;
    jurisdictionSourceUrl: string;
    retrievedOn: string;
  };
  intelligence?: AuthorityIntelligence;
}

export interface Organization {
  id: string;
  name: string;
  plan: BillingPlan;
  subscriptionStatus: SubscriptionStatus;
  trialEndsAt: string;
  monthlySignatureLimit: number;
  monthlyScanLimit: number;
  monthlyMessageLimit: number;
  bonusSignatureCredits: number;
  bonusScanCredits: number;
  bonusMessageCredits: number;
  customBranding: boolean;
  customDomain: string;
  ownerEmail: string;
  billingEmail: string;
  seats: number;
  paymentReference: string;
  billingCadence?: BillingCadence;
  campaignDurationDays?: number;
  supporterCountEstimate?: number;
  enabledFeatureKeys?: string[];
  prepaidWalletEnabled?: boolean;
  prepaidWalletMode?: PrepaidWalletMode;
  signaturePriceInr?: number;
  signatureWalletBalanceInr?: number;
  signaturePinPrefix?: string;
  lastSignaturePin?: string;
  locationGovernance?: {
    state?: string;
    district?: string;
    block?: string;
    panchayat?: string;
    lockLevel?: LocationGovernanceLevel;
    /** Additive; legacy governance labels remain authoritative for old clients. */
    locationReference?: PersistedLocationReference | null;
  };
  // Entitlement engine bookkeeping. All optional/backfillable so campaigns and
  // organizations created before this architecture keep working unchanged --
  // see `src/entitlements/migration.ts`.
  subscriptionId?: string;
  renewsAt?: string;
  billingCycleAnchor?: string;
  suspendedAt?: string;
  suspendedReason?: string;
  cancelledAt?: string;
  cancelAtPeriodEnd?: boolean;
  scheduledPlanChange?: ScheduledPlanChange | null;
  addOns?: PurchasedEntitlementAddOn[];
  entitlementAuditLog?: EntitlementAuditEntry[];
  bonusStorageMb?: number;
  bonusOperatorSeats?: number;
  bonusSmsCredits?: number;
  bonusWhatsappCredits?: number;
  bonusOcrPages?: number;
  bonusAiCredits?: number;
}

export interface AuditLogEntry {
  id: string;
  action: AuditAction;
  actor: string;
  campaignId?: string;
  description: string;
  createdAt: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface IntegrationSettings {
  razorpayKeyId: string;
  razorpayPlanReference: string;
  whatsappProvider: "Not configured" | "Gupshup" | "MSG91" | "Interakt" | "AiSensy" | "Twilio" | "Airtel IQ";
  whatsappSenderId: string;
  smsProvider: "Not configured" | "MSG91" | "Gupshup" | "Twilio" | "Airtel IQ";
  smsSenderId: string;
  emailProvider: "Not configured" | "Resend" | "SendGrid" | "Amazon SES";
  emailSender: string;
  storageProvider: "Supabase Storage" | "AWS S3" | "Not configured";
  storageBucket: string;
  analyticsProvider: "Not configured" | "Vercel Analytics" | "PostHog" | "Plausible";
  analyticsKey: string;
}

export interface SubscriptionPlan {
  name: BillingPlan;
  price: string;
  description?: string;
  monthlyPriceInr: number | null;
  quarterlyPriceInr?: number | null;
  yearlyPriceInr?: number | null;
  campaignDurationPriceInr?: number | null;
  supporterPriceInr?: number | null;
  pricePerSignatureInr?: number | null;
  monthlySignatureLimit: number;
  monthlyScanLimit: number;
  monthlyMessageLimit: number;
  campaignLimit: number | "Unlimited";
  supporterLimit: number | "Unlimited";
  features: string[];
  featureKeys: string[];
  voiceupBranding: boolean;
  providerReadyIntegrations: boolean;
  recommended?: boolean;
}

export type CommercialPackageType = "signatures" | "scans" | "messages" | "bundle";

export interface CommercialPackage {
  id: string;
  name: string;
  type: CommercialPackageType;
  priceInr: number;
  signatureCredits: number;
  scanCredits: number;
  messageCredits: number;
  description: string;
  active: boolean;
}

export interface ScanReviewItem {
  id: string;
  campaignId: string;
  fileName: string;
  fileUrl?: string;
  extractedText: string;
  parsedSigner: Omit<
    Signer,
    "id" | "campaignId" | "source" | "status" | "signedAt" | "accountId" | "dependentAccountId"
  >;
  status: "Needs review" | "Approved" | "Rejected";
  createdAt: string;
  filePath?: string;
  sourceBatchId?: string;
  collectorId?: string;
  collectorName?: string;
  collectorAccountId?: string;
  collectorAssignmentId?: string;
  collectorCoordinatorId?: string;
  collectorVerificationStatus?: PaperCollectorVerificationStatus;
  collectorAttribution?: PaperCollectorAttribution;
  verifiedCollectorAccountId?: string;
  verifiedCollectorUserId?: string;
  capturedAt?: string;
  reportedCaptureAt?: string;
  serverRecordedAt?: string;
  paperConsentRecorded?: boolean;
  smsConsent?: boolean;
  whatsappConsent?: boolean;
  noOngoingCommunications?: boolean;
  consentPurpose?: string;
  consentCapturedAt?: string;
  consentCapturedBy?: string;
  consentVersion?: string;
  consentTextSnapshot?: string;
  consentSource?: "paper_field_collection";
  consentHistory?: PaperConsentHistoryEntry[];
  capturedByUserId?: string;
  reviewedByUserId?: string;
  reviewedAt?: string;
  uploadFingerprint?: string;
  sourceRowFingerprint?: string;
  approvalKey?: string;
  supporterId?: string;
  reviewVersion?: number;
  historicalLinkUncertain?: boolean;
  /** OCR/GPS/PIN evidence is unverified until a user confirms a canonical candidate. */
  locationReference?: PersistedLocationReference | null;
}

export interface SuggestedFeature {
  title: string;
  benefit: string;
  tier: BillingPlan;
}
