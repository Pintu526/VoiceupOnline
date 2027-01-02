import { here, tell } from "./i18n/phrases";
import { loadCampaignAdminOperationalState } from "./backend";
import { AdminPortalPage } from "./pages/AdminPortalPage";
import { loadCampaignStudioEditor, saveCampaignStudioDraft, saveCampaignStudioEditor } from "./backend";
import { sameStudioConfiguration, studioConfigurationFromCampaign } from "./campaignStudio/editor";
import { useTranslation } from "./i18n";
import SharedMediaPage from "./pages/SharedMediaPage.tsx";
import { FieldCollectionRoute } from "./components/FieldCollectionRoute";
import type { Tab } from "./components/NavButton";
import { purgeGrowthExecutionStorage } from "./growth/commands/storage";
import { canRenderWorkspaceHydration, scheduleWorkspaceAuthorization } from "./workspaceHydration";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import * as Toast from "@radix-ui/react-toast";
import {
  initialAuthorities,
  initialCampaigns,
  initialCommercialPackages,
  initialIntegrationSettings,
  initialOrganization,
  initialSigners
} from "./data";
import {
  approveScanReviewItem,
  assignCurrentWorkspaceMemberAsCampaignAdmin,
  clearCustomerSessionToken,
  createPublicParticipationIdempotencyKey,
  createTrialWorkspace,
  discardWorkspaceEditingContext,
  administrativeAdmissionDependencies,
  getAuthContext,
  getCurrentAuthSession,
  getCurrentAuthUser,
  getCurrentWorkspaceId,
  invalidateWorkspaceEditingContext,
  getPlatformCampaignCatalogClient,
  getSelectedWorkspaceId,
  invokeWorkspaceLocationCatalog,
  isBackendConfigured,
  isWorkspaceEditingContextCurrent,
  getWorkspaceHydrationDeadline,
  revalidateWorkspaceHydration,
  isSupabaseAuthAvailable,
  isSupabaseStorageAvailable,
  loadAuthoritativeFieldCollectionState,
  loadPublicCampaign,
  loadPublicCampaignJourney,
  loadRemoteState,
  mutatePublicParticipation,
  readOwnParticipationRequests,
  reloadRemoteState,
  provisionWorkspaceMember,
  recordScanApprovalBatchAudit,
  requestOtp as requestPublicOtp,
  resolveCampaignAdminAssignmentContext,
  saveRemoteState,
  selectAuthorizedPlatformCampaign,
  signInWithSupabase,
  signOutSupabase,
  subscribeWorkspaceEditingContextInvalidation,
  submitParticipationRequest,
  submitPublicSignatureSecure,
  uploadFileToStorage,
  uploadPrivateFileToStorage,
  uploadPublicSupporterPhoto,
  createSignedStorageUrl,
  openAuthorizedPrivateScanEvidence,
  listFieldCollectionCommunications,
  verifyOtp as verifyPublicOtp,
  verifySecureFieldUploadAccess,
  syncWorkspaceSaveBaseline
} from "./backend";
import type { PublicCampaignJourney, PublicCampaignPayload } from "./backend";
import type { PlatformCampaignCatalogEntry } from "./platformCampaignCatalog";
import { WorkspaceEditingContextError, type WorkspaceEditingContext } from "./workspaceEditingContext";
import {
  ProvisionWorkspaceMemberError,
  PublicSignatureSubmissionError,
  WorkspaceSaveError
} from "./backend";
import {
  isSupporterClaimGrant,
  type SupporterAccountClaimGrant,
  type SupporterAccountLink
} from "./supporterAccountClaim";
import { consumeUnifiedLoginHandoff } from "./accountAccess";
import { getSupporterAuthClient } from "./supporterAuth";
import { resolveCampaignVerificationPolicy } from "./universalIdentity";
import { LocationBrowserCatalogClient } from "./businessOs/location/browser/LocationBrowserCatalogClient.ts";
import { createIndiaLgdCatalogReader } from "./businessOs/location/ui/IndiaLgdCatalogReader.ts";
import {
  applyCampaignAdminProvisioningFailure,
  applyCampaignAdminProvisioningSuccess,
  CAMPAIGN_ADMIN_PROVISIONING_MESSAGES,
  evaluateCampaignAdminProvisioningGate,
  formatCampaignAdminProvisioningFailure
} from "./utils/campaignAdminProvisioning";
import {
  createId,
  createScanReviewItem,
  getCampaignMetrics,
  getCampaignSigners,
  groupSignersByLocation,
  groupSignersByDay,
  groupSignersByWeek,
  makePublicSigner,
  parseSignerFromText
} from "./lib";
import {
  countScanApprovalResult,
  createScanApprovalCounts,
  sanitizePaperReviewPayload,
  sanitizePaperSupporterFields,
  attachScanApprovalMeta,
  createPaperBatchRowOutcome,
  mergeApprovedPaperSupporters,
  type PaperBatchRowOutcome,
  type PaperScanApprovalRunOptions,
  type ScanApprovalCounts
} from "./scanApproval";
import {
  createConfirmationQueueItems,
  getPaperSupporterConfirmationStatus
} from "./confirmationQueue";
import { resolvePublicOrigin } from "./utils/links";
import { buildPrivateScanStoragePath, validateScanImageFile } from "./mobileScanCapture";
import { buildStructuredPaperConsent, stripInlinePaperEvidence } from "./paperScanCapture";
import { clearAccountFieldCollectionRecovery } from "./fieldCollectionRecovery";
import { SerializedApprovalSyncQueue, executeCoordinatedApprovalReconciliation } from "./fieldCollectionApprovalCoordinator";
import {
  analyzeBusinessOsDocumentWithProviders,
  createDocumentDiagnosticId,
  DOCUMENT_CAMERA_RECOMMENDATION_MESSAGE,
  logDocumentIntelligenceStage,
  logFieldCollectionTrace,
  resolveConfiguredOcrPipelineOptions
} from "./documentIntelligence";
import {
  buildApprovalKey,
  buildSourceRowFingerprint,
  buildUploadFingerprint,
  sha256Blob
} from "./shared/deduplication/supporterIdentity";
import {
  CAMPAIGN_ADMIN_ACCESS_MESSAGES,
  CAMPAIGN_ADMIN_SESSION_MARKER_SCHEMA_VERSION,
  createSecureFieldUploadVerificationCoordinator,
  evaluateCampaignAdminLoginAccess,
  evaluateCampaignAdminSecureFieldUploadAccess,
  evaluateSecureFieldUploadAccess,
  isCampaignAdminSessionMarkerValid,
  isSupabaseSessionOwnedBy,
  reconcileAuthenticatedAdminSlugs,
  resolveSupabaseSessionOwnership,
  SECURE_FIELD_UPLOAD_UNPROVISIONED_MESSAGE,
  shouldSignOutCampaignAdminSupabaseSession,
  type CampaignAdminSecureFieldUploadAccess,
  type CampaignAdminSessionMarkerExpectation,
  type SecureFieldUploadAccess
} from "./secureFieldUploadAuth";

// Either the base membership-only secure field-upload access result, or the Campaign
// Admin-layered result (which additionally requires an exact session marker match plus
// subscription/entitlement gates). Both share the same `available`/`message`/`userId`/
// `workspaceId`/`role` shape and differ only in the possible `reason` literals.
type AnySecureFieldUploadAccess = SecureFieldUploadAccess | CampaignAdminSecureFieldUploadAccess;
import {
  addLocationOverride,
  clearLocationDeletion,
  emptyLocationDeletions,
  removeLocationOption,
  type LocationDeletionLevel,
  type LocationDeletions,
  type LocationOverrideReferences,
  type LocationOverrides,
  type LocationWithPin
} from "./locationManagement";
import type {
  AuthorityRule,
  AuditLogEntry,
  BillingCadence,
  BillingPlan,
  Campaign,
  CommercialPackage,
  ConfirmationQueueItem,
  IntegrationSettings,
  Organization,
  ParticipationRequestSubmission,
  PublicParticipationRequest,
  ScanCaptureMetadata,
  ScanReviewItem,
  Signer
} from "./types";

// Refactored imports
import { usePersistentState } from "./hooks/usePersistentState";
import {
  createBrowserPersistenceScope,
  scopedBrowserPersistenceKey
} from "./browserPersistenceScope";
import {
  blankAdminLogin,
  blankAppLogin,
  blankScanTemplate,
  blankSigner,
  emptyMetrics,
  storagePrefix
} from "./constants";
import {
  getCampaignAdminSlug,
  getIsCampaignOsRoute,
  getIsAppRoute,
  getIsVoiceupAccountRoute,
  getIsVoiceupLoginRoute,
  getCertificateVerificationRoute,
  getIsLandingPageRoute,
  getIsSaasAdminPasswordResetRoute,
  getIsStartRoute,
  getIsSaasAdminRoute,
  getLegalPage,
  campaignSlugInPath,
  getPublicCampaignSlug,
  getSupporterAccountDashboardId,
  getSupporterPortalCode
} from "./utils/routing";
import { resolveFieldCollectionRoute } from "./utils/routing";
import { canPreviewDeferredCampaignOperations } from "./entitlements/campaignModuleReadiness";
import { updateSeoMetadata } from "./utils/seo";
import {
  clearCampaignAdminSupabaseSession,
  clearPlatformAdminSession,
  clearSupabaseSessionOwnership,
  createAdminPasscode,
  getCampaignAdminEmail,
  getCurrentActorEmail,
  hasConfiguredPlatformAdminFallback,
  hasRestoredPlatformAdminSession,
  matchesConfiguredPlatformAdminCredentials,
  readAuthenticatedAdminSlugs,
  readCampaignAdminSupabaseSession,
  readSupabaseSessionOwnership,
  writeCampaignAdminSupabaseSession,
  writePlatformAdminSession,
  writeSupabaseSessionOwnership,
  writeAuthenticatedAdminSlugs
} from "./utils/auth";
import { fileToDataUrl } from "./utils/files";
import { parseCsv, getCsvColumns, getCsvValue } from "./utils/csv";
import {
  getAppealAuthority,
  getConfiguredAppealAuthority,
  getAuthorityDepartmentLabel,
  getAuthorityPositionLabel,
  addressesOwnMla,
  getSignerSelectedAuthority,
  normalizeAuthorityLevel
} from "./utils/authority";
import { loadElectoralResolver } from "./businessOs/electoral/electoralGateway";
import {
  createUnverifiedLocationReference,
  legacyLocationPathKey
} from "./businessOs/location/persistence/LocationReferenceGovernance.ts";
import {
  getCreateCampaignBlockReason,
  getDefaultMessageLimit,
  getEffectiveScanLimit,
  getEffectiveSignatureLimit,
  getMonthlySignerCount,
  getMonthlyScanCount,
  getPublishCampaignBlockReason,
  getSigningBlockReason,
  getSubscriptionBlockReason,
  getSubscriptionPlan
} from "./utils/subscription";
import {
  applyCancelSubscription,
  applyChangeBillingCycle,
  applyDowngradePlan,
  applyExtendSubscriptionDuration,
  applyPurchaseAddOn,
  applyReactivateSubscription,
  applyRenewSubscription,
  applyScheduledPlanChangeIfDue,
  applySuspendSubscription,
  applyUpgradePlan,
  backfillOrganizationEntitlements,
  getCampaignEntitlements,
  type AddOnPurchaseRequest
} from "./entitlements";
import {
  applyLocationGovernanceToCampaign,
  applySignerLocationRestriction,
  createRemoteState,
  getCampaignAdminUrl,
  getCampaignGoalValue,
  getCampaignPublicUrl,
  isWithinLocationRestriction,
  getTomorrowDate,
  startOfToday,
  renderCampaignMessage,
  signerFieldLabel
} from "./utils/campaign";
import {
  createReferralCode,
  findReferrer,
  getSupporterReferralCode,
  normalizeReferralCode
} from "./utils/referrals";
import { buildPublicWebConsentPayload } from "./utils/consent";
import {
  appendGrowthLifecycleEventIntent,
  applyGrowthLifecycleEvent,
  createEmptyGrowthRuntimeState,
  getSupporterGrowthPortal,
  getSupporterGrowthSnapshot,
  type GrowthRuntimeState,
  type GrowthShareContext
} from "./growth/lifecycle";
import { GrowthEventPriority, GrowthEventType } from "./growth/events";
import {
  SupporterGrowthPortalLoading,
  SupporterGrowthPortalNotFound
} from "./growth/supporter";
import { PublicCampaignJourneyPage } from "./growth/supporter/SupporterGrowthPortalPage";
import { publicCampaignSlugsMatch } from "../supabase/functions/_shared/publicCampaignSlug";
import {
  clearPublicSigningJourney,
  clearPublicSigningAttempt,
  readPublicSigningAttempt,
  writePublicSigningAttempt,
  clearPublicSigningOtpState,
  createPublicSigningSubmissionAttempt,
  formatPublicSigningBackendError,
  isValidPublicSignerEmail,
  transitionPublicSigningCampaign,
  type PublicSigningCampaignScope,
  type PublicSigningSubmissionAttempt,
  type PublicSigningVerificationOutcome
} from "./publicSigningJourney";
import {
  GOUDHAN_CAMPAIGN_SLUG,
  isGaumataPublicHostname,
  isGoudhanProductionCampaign
} from "./config/goudhanProduction";
import { toPublicParticipationRequest } from "./movementRequests";
import { portalPlace } from "./movement/portalHost";
import { withOrganiserSettings } from "./movement/organiserSettings";
import { CampaignWayBack } from "./movement/CampaignWayBack";

import { MarketingHomePage } from "./pages/MarketingHomePage";
import { CampaignOsLandingPage } from "./pages/CampaignOsLandingPage";
import type {
  OnboardingCompletionPayload,
  OnboardingCompletionResult
} from "./pages/OnboardingWizard";
import { LegalPage } from "./pages/LegalPage";
import { SaasAppLoginPage } from "./pages/SaasAppLoginPage";
import { administrativePortalForPath } from "./businessOs/roles/administrativeAdmissionController";
import { useAdministrativeAdmission } from "./businessOs/roles/useAdministrativeAdmission";
import { CampaignOsApplicationAdmin } from "./businessOs/roles/CampaignOsApplicationAdmin";
import { ADMIN_LOGIN_SESSION_CONFLICT_MESSAGE, canStartAdministrativeLogin } from "./businessOs/roles/administrativeLoginSession";
import { SaasAdminPasswordResetPage } from "./pages/SaasAdminPasswordResetPage";
import { VoiceupLoginPage } from "./pages/VoiceupLoginPage";
import { VoiceupAccountPage } from "./pages/VoiceupAccountPage";
import { CertificateVerificationPage } from "./certificates/CertificateVerificationPage";
import { readCampaignAuthContext } from "./campaignAuthContext";
import { lazy, Suspense } from "react";
import {
  PublicCampaignNotFound,
  PublicCampaignLoading
} from "./pages/PublicCampaignRouteStates";

const PublicCampaignPage = lazy(async () => ({
  default: (await import("./pages/PublicCampaignPage")).PublicCampaignPage
}));
import {
  CampaignAdminLoginPage,
  CampaignAdminNotFound
} from "./pages/CampaignAdminLoginPage";

// Layout
const AppShell = lazy(async () => ({
  default: (await import("./layouts/AppShell")).AppShell
}));

function getInitialWorkspaceTab():
  | "dashboard"
  | "command"
  | "plan"
  | "fund"
  | "prove"
  | "campaigns"
  | "public"
  | "movement"
  | "coordinators"
  | "growth"
  | "gaupoints"
  | "scans"
  | "reports"
  | "engagement"
  | "activity"
  | "saas"
  | "ideas" {
  if (typeof window === "undefined") return "command";
  const queryTab = new URLSearchParams(window.location.search).get("tab");
  const validTabs = new Set(["dashboard", "command", "plan", "act", "fund", "prove", "campaigns", "public", "movement", "coordinators", "growth", "gaupoints", "scans", "reports", "engagement", "activity", "saas"]);
  if (queryTab && validTabs.has(queryTab)) return queryTab as ReturnType<typeof getInitialWorkspaceTab>;
  return "command";
}

const MovementPortal = lazy(() => import("./movement/MovementPortal").then(module => ({ default: module.MovementPortal })));
// ─── Route detection (computed once, outside component) ──────────────────────
const publicCampaignSlug = getPublicCampaignSlug();
const supporterPortalCode = getSupporterPortalCode();
const adminCampaignSlug = getCampaignAdminSlug();
const isAppRoute = getIsAppRoute();
const appCampaignContext = isAppRoute && typeof window !== "undefined"
  ? readCampaignAuthContext(window.location.search)
  : null;
const isVoiceupLoginRoute = getIsVoiceupLoginRoute();
const isVoiceupAccountRoute = getIsVoiceupAccountRoute();
const certificateVerificationRoute = getCertificateVerificationRoute();
const supporterAccountDashboardId = getSupporterAccountDashboardId();
const isSaasAdminRoute = getIsSaasAdminRoute();
const administrativePortal = administrativePortalForPath(window.location.pathname);
const isSaasAdminPasswordResetRoute = getIsSaasAdminPasswordResetRoute();
const legalPage = getLegalPage();
const isLandingPageRoute = getIsLandingPageRoute();
const isCampaignOsRoute = getIsCampaignOsRoute();
const isStartRoute = getIsStartRoute();
const isPublicCampaignRoute = Boolean(publicCampaignSlug);
const isSupporterPortalRoute = Boolean(supporterPortalCode);
const isCampaignAdminRoute = Boolean(adminCampaignSlug);
const usesWorkspaceHydration = isAppRoute || isSaasAdminRoute;

function slugifyOnboardingValue(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function createUniqueOnboardingSlug(payload: OnboardingCompletionPayload, campaigns: Campaign[]): string {
  const base =
    slugifyOnboardingValue(payload.campaignName) ||
    slugifyOnboardingValue(payload.campaignGoal) ||
    "voice-campaign";
  const existingSlugs = new Set(campaigns.map((campaign) => campaign.slug));
  let slug = base;
  let suffix = 2;
  while (existingSlugs.has(slug)) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }
  return slug;
}

function createUniqueCampaignSlug(slugValue: string, campaigns: Campaign[]): string {
  const base = slugifyOnboardingValue(slugValue) || `campaign-${Date.now()}`;
  const existingSlugs = new Set(campaigns.map((campaign) => campaign.slug));
  let slug = base;
  let suffix = 2;
  while (existingSlugs.has(slug)) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }
  return slug;
}

function prepareUniqueCampaignCommit(
  campaign: Campaign,
  campaigns: Campaign[],
  organization: Organization
): Campaign {
  const id = campaign.id;
  const slug = createUniqueCampaignSlug(campaign.slug, campaigns.filter(existing => existing.id !== id));
  return {
    ...campaign,
    id,
    slug,
    shareUrl: getCampaignPublicUrl(organization, { slug }),
    adminUrl: getCampaignAdminUrl(organization, { slug })
  };
}

function toTitleCase(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function buildOnboardingTitle(payload: OnboardingCompletionPayload): string {
  const name = payload.campaignName.trim();
  return name ? toTitleCase(name) : "New Voiceup Campaign";
}

function inferOnboardingGoal(goalText: string): number {
  const numberMatch = goalText.replace(/,/g, "").match(/\d{2,}/);
  if (!numberMatch) return 100;
  const parsed = Number(numberMatch[0]);
  if (!Number.isFinite(parsed)) return 100;
  return Math.min(Math.max(parsed, 25), 1000000);
}

function inferOnboardingCategory(text: string): Campaign["category"] {
  const normalized = text.toLowerCase();
  if (/cow|forest|tree|river|water|pollution|climate|animal|environment/.test(normalized)) return "Environment";
  if (/school|student|college|education|teacher/.test(normalized)) return "Education";
  if (/blood|health|hospital|doctor|medicine|clinic/.test(normalized)) return "Health";
  if (/road|bus|train|traffic|transport|metro/.test(normalized)) return "Transport";
  if (/house|housing|rent|slum|apartment/.test(normalized)) return "Housing";
  return "Civic";
}

function buildOnboardingDescription(payload: OnboardingCompletionPayload): string {
  const goal = payload.campaignGoal.trim();
  const business = payload.businessName.trim();
  const country = payload.country.trim();
  return `${business} is launching a public campaign in ${country} to ${goal.charAt(0).toLowerCase()}${goal.slice(1)} Add your voice and help build visible support.`;
}

function buildOnboardingAppeal(payload: OnboardingCompletionPayload, campaignTitle: string): string {
  return `I support "${campaignTitle}" and request the relevant authority, community leaders, and stakeholders to take timely action. ${payload.campaignGoal.trim()}`;
}

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

function describeSupabaseAuthError(errorMessage: string): string {
  const normalized = errorMessage.toLowerCase();
  if (normalized.includes("invalid login credentials") || normalized.includes("invalid credentials")) {
    return "Wrong email or password.";
  }
  if (normalized.includes("user not found") || normalized.includes("email not found")) {
    return "Unknown user.";
  }
  if (normalized.includes("email not confirmed")) {
    return "Email address is not confirmed.";
  }
  if (normalized.includes("network") || normalized.includes("fetch") || normalized.includes("failed to fetch")) {
    return "Supabase is unavailable or unreachable.";
  }
  return errorMessage;
}

// Exact, safe SaaS Admin messages (see the Campaign Admin equivalents in
// `secureFieldUploadAuth.ts` for the parallel pattern). Never expose a UUID, token, or raw
// Supabase error string to the user.
const SAAS_ADMIN_AUTH_FAILURE_MESSAGE = "SaaS Admin email or password is incorrect.";
const SAAS_ADMIN_SESSION_DISCONNECTED_MESSAGE =
  "SaaS Admin session is not connected to Supabase. Sign out and sign in again.";

type StartupMode = "pending" | "local-mvp" | "saas-workspace" | "campaign-admin";

function App() {
  const browserPersistenceScope = createBrowserPersistenceScope({
    publicCampaignSlug,
    campaignAdminSlug: adminCampaignSlug,
    workspaceId: !isPublicCampaignRoute && !isCampaignAdminRoute ? getSelectedWorkspaceId() : undefined
  });
  const persistentKey = (suffix: string) => scopedBrowserPersistenceKey(
    `${storagePrefix}-${suffix}`,
    createBrowserPersistenceScope({
      publicCampaignSlug,
      campaignAdminSlug: adminCampaignSlug,
      workspaceId: !isPublicCampaignRoute && !isCampaignAdminRoute ? getSelectedWorkspaceId() : undefined
    })
  );
  // ─── Persistent state ────────────────────────────────────────────────────
  const [campaigns, setCampaigns] = usePersistentState<Campaign[]>(
    persistentKey("campaigns"),
    initialCampaigns,
    browserPersistenceScope.storage,
    () => persistentKey("campaigns")
  );
  const [signers, setSigners] = usePersistentState<Signer[]>(
    persistentKey("signers"),
    initialSigners,
    browserPersistenceScope.storage,
    () => persistentKey("signers")
  );
  const [authorities, setAuthorities] = usePersistentState<AuthorityRule[]>(
    persistentKey("authorities"),
    initialAuthorities,
    browserPersistenceScope.storage,
    () => persistentKey("authorities")
  );
  const [organization, setOrganization] = usePersistentState<Organization>(
    persistentKey("organization"),
    initialOrganization,
    browserPersistenceScope.storage,
    () => persistentKey("organization")
  );
  // One-time (per-load), idempotent backfill for entitlement fields that did
  // not exist on older campaigns/organizations, plus applying any downgrade
  // that was scheduled for a date that has now passed. Neither step touches
  // campaigns, signers, scans, or any other data -- guaranteeing zero data
  // loss across the plan/upgrade/downgrade lifecycle.
  useEffect(() => {
    setOrganization((current) => applyScheduledPlanChangeIfDue(backfillOrganizationEntitlements(current)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organization.id]);
  const [scanItems, setScanItems] = usePersistentState<ScanReviewItem[]>(
    persistentKey("scan-items"),
    [],
    browserPersistenceScope.storage,
    () => persistentKey("scan-items")
  );
  const [confirmationQueue, setConfirmationQueue] = usePersistentState<ConfirmationQueueItem[]>(
    persistentKey("confirmation-queue"),
    [],
    browserPersistenceScope.storage,
    () => persistentKey("confirmation-queue")
  );
  const [auditLogs, setAuditLogs] = usePersistentState<AuditLogEntry[]>(
    persistentKey("audit-logs"),
    [],
    browserPersistenceScope.storage,
    () => persistentKey("audit-logs")
  );
  const [growthRuntime, setGrowthRuntime] = usePersistentState<GrowthRuntimeState>(
    persistentKey("growth-runtime"),
    createEmptyGrowthRuntimeState(),
    browserPersistenceScope.storage,
    () => persistentKey("growth-runtime")
  );
  const [integrations, setIntegrations] = usePersistentState<IntegrationSettings>(
    persistentKey("integrations"),
    initialIntegrationSettings,
    browserPersistenceScope.storage,
    () => persistentKey("integrations")
  );
  const [commercialPackages, setCommercialPackages] = usePersistentState<CommercialPackage[]>(
    persistentKey("commercial-packages"),
    initialCommercialPackages,
    browserPersistenceScope.storage,
    () => persistentKey("commercial-packages")
  );
  const [locationOverrides, setLocationOverrides] = usePersistentState<LocationOverrides>(
    persistentKey("location-overrides"),
    {},
    browserPersistenceScope.storage,
    () => persistentKey("location-overrides")
  );
  const [locationOverrideReferences, setLocationOverrideReferences] =
    usePersistentState<LocationOverrideReferences>(
      persistentKey("location-override-references"),
      {},
      browserPersistenceScope.storage,
    () => persistentKey("location-override-references")
    );
  const [locationDeletions, setLocationDeletions] = usePersistentState<LocationDeletions>(
    persistentKey("location-deletions"),
    emptyLocationDeletions,
    browserPersistenceScope.storage,
    () => persistentKey("location-deletions")
  );

  // ─── UI state ────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<Tab>(() => getInitialWorkspaceTab());
  const [theme, setTheme] = usePersistentState<"light" | "dark">(
    persistentKey("theme"),
    "light",
    browserPersistenceScope.storage,
    () => persistentKey("theme")
  );
  const [commandOpen, setCommandOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");
  const [toast, setToast] = useState({ open: false, title: "", description: "" });
  const [activeCampaignId, setActiveCampaignId] = useState(initialCampaigns[0]?.id ?? "");
  const [campaignDraft, setCampaignDraft] = useState<Campaign | null>(campaigns[0] ?? null);
  const [campaignFormMode, setCampaignFormMode] = useState<"create" | "edit">("edit");
  const [publicForm, setPublicForm] = useState(blankSigner);
  const [publicMessage, setPublicMessage] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpInput, setOtpInput] = useState("");
  const [otpMessage, setOtpMessage] = useState("");
  const [publicOtpExpiresAt, setPublicOtpExpiresAt] = useState(0);
  const [lastSignedSigner, setLastSignedSigner] = useState<Signer | null>(null);
  const [supporterAccountClaimGrant, setSupporterAccountClaimGrant] =
    useState<SupporterAccountClaimGrant | null>(null);
  const [linkedSupporterAccount, setLinkedSupporterAccount] =
    useState<SupporterAccountLink | null>(null);
  const [lastPublicOtpVerificationToken, setLastPublicOtpVerificationToken] = useState("");
  const [publicMovementRequests, setPublicMovementRequests] =
    useState<PublicParticipationRequest[]>([]);
  const [publicMovementRequestsLoading, setPublicMovementRequestsLoading] = useState(false);
  const [publicMovementRequestsError, setPublicMovementRequestsError] = useState("");
  const publicMovementRequestLoadRef = useRef<{
    key: string;
    promise: Promise<PublicParticipationRequest[]>;
  } | null>(null);
  const publicMovementRequestLoadGenerationRef = useRef(0);
  const publicSigningCampaignRef = useRef<PublicSigningCampaignScope | null>(null);
  const publicSigningSubmissionRef = useRef<PublicSigningSubmissionAttempt | null>(null);
  const publicSigningIdentityGenerationRef = useRef(0);
  const publicSigningAuthUserIdRef = useRef<string | null | undefined>(undefined);
  const publicSupporterLookupGenerationRef = useRef(0);
  const publicSupporterLookupRef = useRef<{
    key: string;
    promise: Promise<PublicSigningVerificationOutcome>;
  } | null>(null);
  const [publicCampaignPayload, setPublicCampaignPayload] = useState<PublicCampaignPayload | null>(null);
  const [adminCampaignPayload, setAdminCampaignPayload] = useState<PublicCampaignPayload | null>(null);
  const [publicCampaignJourney, setPublicCampaignJourney] = useState<PublicCampaignJourney | null>(null);
  const [journeyUnreachable, setJourneyUnreachable] = useState(false);
  const [publicCampaignJourneyLoading, setPublicCampaignJourneyLoading] = useState(
    isBackendConfigured && isSupporterPortalRoute
  );
  const [onboardingOpen, setOnboardingOpen] = useState(isStartRoute);
  const [broadcastMessage, setBroadcastMessage] = useState("");
  const [copiedMessage, setCopiedMessage] = useState("");
  const [locationCsvFile, setLocationCsvFile] = useState<File | null>(null);
  const [authorityCsvFile, setAuthorityCsvFile] = useState<File | null>(null);
  const [csvUploadMessage, setCsvUploadMessage] = useState("");
  const [scanText, setScanText] = useState(blankScanTemplate);
  const [isScanning, setIsScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState("");
  const [backendLoading, setBackendLoading] = useState(isBackendConfigured);
  const [backendMessage, setBackendMessage] = useState(
    isBackendConfigured
      ? "Connecting to shared campaign database..."
      : "Local preview mode: configure Supabase for public links across devices."
  );
  const [remoteStateLoaded, setRemoteStateLoaded] = useState(!isBackendConfigured);
  const [workspaceEditingContext, setWorkspaceEditingContext] = useState<WorkspaceEditingContext | null>(null);
  const [workspaceContextEpoch, setWorkspaceContextEpoch] = useState(0);
  const [, setWorkspaceViewEpoch] = useState(0);
  const onboardingLoadInFlightRef = useRef(false);
  const [onboardingLoadPending, setOnboardingLoadPending] = useState(false);
  const [platformCatalogRefreshRevision, setPlatformCatalogRefreshRevision] = useState(0);
  const pendingPlatformCampaignRef = useRef<{ workspaceId: string; campaignId: string } | null>(null);
  const [startupMode, setStartupMode] = useState<StartupMode>(
    isBackendConfigured ? "pending" : "local-mvp"
  );
  const [adminLogin, setAdminLogin] = useState(blankAdminLogin);
  const [adminLoginMessage, setAdminLoginMessage] = useState("");
  const [campaignAdminProvisioningPending, setCampaignAdminProvisioningPending] = useState(false);
  const [campaignAdminProvisioningMessage, setCampaignAdminProvisioningMessage] = useState("");
  const campaignAdminProvisioningInFlightRef = useRef(false);
  const activeWorkspaceEditingContextRef = useRef<WorkspaceEditingContext | null>(null);
  activeWorkspaceEditingContextRef.current = workspaceEditingContext;
  const latestRemoteStateInputsRef = useRef({
    campaigns,
    activeCampaignId,
    signers,
    authorities,
    organization,
    scanItems,
    locationOverrides,
    locationOverrideReferences,
    locationDeletions,
    auditLogs,
    integrations,
    commercialPackages
  });
  latestRemoteStateInputsRef.current = {
    campaigns,
    activeCampaignId,
    signers,
    authorities,
    organization,
    scanItems,
    locationOverrides,
    locationOverrideReferences,
    locationDeletions,
    auditLogs,
    integrations,
    commercialPackages
  };
  const autosavesInFlightRef = useRef(new Set<ReturnType<typeof saveRemoteState>>());
  const approvalSyncInFlightRef = useRef(false);
  const approvalSyncQueueRef = useRef(new SerializedApprovalSyncQueue());
  const campaignSaveInFlightRef = useRef(false);
  const cp2Translation = useTranslation();
  const [appLogin, setAppLogin] = useState(blankAppLogin);
  const [appLoginMessage, setAppLoginMessage] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("passwordReset") === "success"
      ? "Password updated successfully. Sign in with your new password."
      : "";
  });
  const [authContextLoading, setAuthContextLoading] = useState(isBackendConfigured);
  const authValidationGenerationRef = useRef(0);
  const [isPlatformAdminAuthenticated, setIsPlatformAdminAuthenticated] = useState(false);
  const [isCustomerWorkspaceAuthenticated, setIsCustomerWorkspaceAuthenticated] = useState(false);
  const [saasSection, setSaasSection] = useState<
    "organization" | "usage" | "packages" | "integrations" | "otp" | "governance" | "plans" | "entitlements"
  >("organization");
  const [authenticatedAdminSlugs, setAuthenticatedAdminSlugs] = useState<
    Record<string, boolean>
  >(() => readAuthenticatedAdminSlugs());
  const [secureFieldUploadAccess, setSecureFieldUploadAccess] = useState<AnySecureFieldUploadAccess>(
    () => evaluateSecureFieldUploadAccess({
      supabaseConfigured: isBackendConfigured,
      storageProvider: initialIntegrationSettings.storageProvider,
      currentWorkspaceId: getCurrentWorkspaceId()
    })
  );
  const [campaignAdminSupabaseSessionOwned, setCampaignAdminSupabaseSessionOwned] = useState(false);
  // Single source of truth for ordering secure-upload verification writes: every write to
  // secureFieldUploadAccess (sync reset or async verification) is coordinated by generation id.
  // A synchronous reset always invalidates any in-flight async verification so a stale result
  // can never overwrite a newer/authoritative state.
  const verificationCoordinatorRef = useRef(createSecureFieldUploadVerificationCoordinator());
  // Set while submitCampaignAdminLogin() is running its own (correctly-authenticated) secure
  // field-upload verification. Prevents the unrelated restore/refresh effect below -- which
  // reacts to the authenticatedAdminSlugs update fired at the start of login -- from racing
  // ahead with a stale getCurrentAuthUser() lookup (made before sign-in resolves) and briefly
  // or permanently overwriting the login handler's correct result with "unauthenticated".
  const campaignAdminLoginInFlightRef = useRef(false);
  const [campaignAdminHandoffChecking, setCampaignAdminHandoffChecking] = useState(isCampaignAdminRoute);

  function resetSecureFieldUploadAccess(access: AnySecureFieldUploadAccess) {
    verificationCoordinatorRef.current.reset();
    setSecureFieldUploadAccess(access);
    setCampaignAdminSupabaseSessionOwned(false);
  }

  async function verifyAndApplySecureFieldUploadAccess(
    workspaceId: string,
    knownUser?: { id: string } | null,
    campaignAdminContext?: CampaignAdminSessionMarkerExpectation
  ): Promise<{ access: AnySecureFieldUploadAccess; applied: boolean }> {
    const requestId = verificationCoordinatorRef.current.beginVerification();
    const baseAccess = await verifySecureFieldUploadAccess(workspaceId, integrations.storageProvider, knownUser);
    // Campaign Admin secure field-upload access additionally requires an exact-context
    // session marker (never an old/incomplete one) plus active subscription +
    // `campaign_admin_access` + `field_collection` + `secure_upload` -- these gates are
    // layered on top of, never in place of, the base membership check above.
    const access = campaignAdminContext
      ? evaluateCampaignAdminSecureFieldUploadAccess({
          baseAccess,
          sessionMarkerValid: isCampaignAdminSessionMarkerValid(
            readCampaignAdminSupabaseSession(campaignAdminContext.slug),
            campaignAdminContext
          ),
          ...getCampaignAdminEntitlementGates()
        })
      : baseAccess;
    const applied = verificationCoordinatorRef.current.isCurrent(requestId);
    if (applied) setSecureFieldUploadAccess(access);
    return { access, applied };
  }

  function getCampaignAdminEntitlementGates() {
    const entitlements = getCampaignEntitlements(organization);
    const subscriptionActive = !entitlements.isSuspended && !entitlements.isCancelled && !entitlements.isExpired;
    return {
      subscriptionActive,
      hasCampaignAdminAccessFeature: entitlements.features.campaign_admin_access === true,
      hasFieldCollectionFeature: entitlements.features.field_collection === true,
      hasSecureUploadFeature: entitlements.features.secure_upload === true
    };
  }

  const [platformAdminSupabaseSessionOwned, setPlatformAdminSupabaseSessionOwned] = useState(
    () => readSupabaseSessionOwnership()?.source === "platform_admin"
  );

  // ─── Derived / memoised ──────────────────────────────────────────────────
  const activeCampaign = useMemo(() => {
    if (publicCampaignSlug) {
      return publicCampaignPayload &&
        publicCampaignSlugsMatch(publicCampaignPayload.campaign.slug, publicCampaignSlug)
        ? publicCampaignPayload.campaign
        : campaigns.find((c) => publicCampaignSlugsMatch(c.slug, publicCampaignSlug));
    }
    if (adminCampaignSlug) {
      return campaigns.find((c) => c.slug === adminCampaignSlug);
    }
    if (campaignFormMode === "create" && campaignDraft) {
      return campaignDraft;
    }
    return campaigns.find((c) => c.id === activeCampaignId) ?? campaigns[0];
  }, [activeCampaignId, campaignDraft, campaignFormMode, campaigns, publicCampaignPayload]);
  const campaignAdminWorkspaceId =
    isCampaignAdminRoute &&
    adminCampaignPayload &&
    activeCampaign &&
    adminCampaignPayload.campaign.id === activeCampaign.id &&
    publicCampaignSlugsMatch(adminCampaignPayload.campaign.slug, adminCampaignSlug)
      ? adminCampaignPayload.workspaceId?.trim() ?? ""
      : "";

  const [campaignOperationsStatus, setCampaignOperationsStatus] =
    useState<"loading" | "ready" | "error">("loading");
  const [campaignOperationsRetry, setCampaignOperationsRetry] = useState(0);

  const operationalCampaignId = activeCampaign?.id ?? "";
  const operationalCampaignSlug = activeCampaign?.slug ?? "";
  const operationalAdminAuthenticated =
    Boolean(authenticatedAdminSlugs[operationalCampaignSlug]);

  useEffect(() => {
    if (
      !isCampaignAdminRoute ||
      backendLoading ||
      !campaignAdminWorkspaceId ||
      !operationalCampaignId ||
      !operationalCampaignSlug ||
      !operationalAdminAuthenticated
    ) {
      if (isCampaignAdminRoute) {
        setSigners([]);
        setScanItems([]);
        setAuditLogs([]);
      }
      return;
    }

    setSigners([]);
    setScanItems([]);
    setAuditLogs([]);
    setCampaignOperationsStatus("loading");
    setBackendMessage("Loading authorized campaign data...");

    let cancelled = false;

    async function hydrateCampaignOperations() {
      try {
        const principal = await getCurrentAuthUser();
        if (cancelled) return;
        if (!principal?.id) {
          throw new Error("Campaign authentication unavailable.");
        }

        const marker = readCampaignAdminSupabaseSession(
          operationalCampaignSlug
        );

        if (
          !marker ||
          marker.userId !== principal.id ||
          marker.workspaceId !== campaignAdminWorkspaceId ||
          marker.resourceId !== operationalCampaignId
        ) {
          if (cancelled) return;
          throw new Error("Campaign authorization context changed.");
        }

        const state = await loadCampaignAdminOperationalState(
          campaignAdminWorkspaceId,
          operationalCampaignId,
          operationalCampaignSlug
        );

        const currentPrincipal = await getCurrentAuthUser();
        const currentMarker = readCampaignAdminSupabaseSession(
          operationalCampaignSlug
        );

        if (
          cancelled ||
          currentPrincipal?.id !== principal.id ||
          currentMarker?.userId !== principal.id ||
          currentMarker?.workspaceId !== campaignAdminWorkspaceId ||
          currentMarker?.resourceId !== operationalCampaignId
        ) {
          if (cancelled) return;
          throw new Error("Campaign authorization context changed.");
        }

        setSigners(state.signers);
        setScanItems(state.scanItems);
        setAuditLogs(state.auditLogs);
        setCampaignOperationsStatus("ready");
        setBackendMessage("Campaign operational data loaded.");
      } catch {
        if (!cancelled) {
          setSigners([]);
          setScanItems([]);
          setAuditLogs([]);
          setCampaignOperationsStatus("error");
          setBackendMessage("Unable to load authorized campaign data.");
        }
      }
    }

    const { data: authSubscription } =
      getSupporterAuthClient().auth.onAuthStateChange((event, session) => {
        if (!["INITIAL_SESSION", "SIGNED_IN", "SIGNED_OUT", "USER_UPDATED", "TOKEN_REFRESHED"].includes(event)) return;

        const marker = readCampaignAdminSupabaseSession(
          operationalCampaignSlug
        );

        if (
          event !== "SIGNED_OUT" &&
          marker?.userId &&
          marker.userId === session?.user?.id
        ) return;

        cancelled = true;

        setSigners([]);
        setScanItems([]);
        setAuditLogs([]);

        clearCampaignAdminSupabaseSession(
          operationalCampaignSlug
        );

        setAuthenticatedAdminSlugs(current => ({
          ...current,
          [operationalCampaignSlug]: false
        }));

        setBackendMessage(
          "Campaign authorization must be verified again."
        );
      });

    void hydrateCampaignOperations();

    return () => {
      cancelled = true;
      authSubscription.subscription.unsubscribe();
    };
  }, [
    isCampaignAdminRoute,
    backendLoading,
    campaignAdminWorkspaceId,
    operationalCampaignId,
    operationalCampaignSlug,
    operationalAdminAuthenticated,
    campaignOperationsRetry
  ]);

  const publicParticipationSlug = publicCampaignSlug || activeCampaign?.slug || "";

  useEffect(() => {
    if (!isPublicCampaignRoute || !isBackendConfigured) return;
    try {
      const { data } = getSupporterAuthClient().auth.onAuthStateChange((event, session) => {
        if (!["INITIAL_SESSION", "SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"].includes(event)) return;
        const nextUserId = event === "SIGNED_OUT" ? null : session?.user?.id;
        if (nextUserId === undefined) return;
        const previousUserId = publicSigningAuthUserIdRef.current;
        publicSigningAuthUserIdRef.current = nextUserId;
        // Keep an anonymous signing journey when the guest subsequently signs in.
        // Only a known authenticated principal changing or signing out clears it.
        if (!previousUserId || previousUserId === nextUserId) return;
        publicSigningIdentityGenerationRef.current += 1;
        publicSigningSubmissionRef.current = null;
        publicSupporterLookupGenerationRef.current += 1;
        publicSupporterLookupRef.current = null;
        publicMovementRequestLoadGenerationRef.current += 1;
        publicMovementRequestLoadRef.current = null;
        if (typeof window !== "undefined" && publicSigningCampaignRef.current) {
          clearPublicSigningJourney(window.sessionStorage, publicSigningCampaignRef.current);
        }
        setPublicForm(blankSigner);
        setPublicMessage("");
        setOtpCode("");
        setOtpInput("");
        setOtpMessage("");
        setPublicOtpExpiresAt(0);
        setLastPublicOtpVerificationToken("");
        setLastSignedSigner(null);
        setSupporterAccountClaimGrant(null);
        setLinkedSupporterAccount(null);
        setPublicMovementRequests([]);
        setPublicMovementRequestsLoading(false);
        setPublicMovementRequestsError("");
      });
      return () => data.subscription.unsubscribe();
    } catch {
      return undefined;
    }
  }, []);

  useEffect(() => {
    if (!isPublicCampaignRoute || !activeCampaign || typeof window === "undefined") return;
    const nextScope = {
      campaignId: activeCampaign.id,
      slug: publicParticipationSlug
    };
    const campaignChanged = transitionPublicSigningCampaign(
      window.sessionStorage,
      publicSigningCampaignRef.current,
      nextScope
    );
    publicSigningCampaignRef.current = nextScope;
    if (!campaignChanged) return;

    publicSigningIdentityGenerationRef.current += 1;
    publicSigningSubmissionRef.current = null;
    publicSupporterLookupGenerationRef.current += 1;
    publicSupporterLookupRef.current = null;
    setPublicForm(blankSigner);
    setPublicMessage("");
    setOtpCode("");
    setOtpInput("");
    setOtpMessage("");
    setPublicOtpExpiresAt(0);
    setLastPublicOtpVerificationToken("");
    setLastSignedSigner(null);
    setSupporterAccountClaimGrant(null);
    setLinkedSupporterAccount(null);
    publicMovementRequestLoadGenerationRef.current += 1;
    publicMovementRequestLoadRef.current = null;
    setPublicMovementRequests([]);
    setPublicMovementRequestsLoading(false);
    setPublicMovementRequestsError("");
  }, [activeCampaign?.id, activeCampaign?.slug, publicParticipationSlug]);

  useEffect(() => {
    if (!publicOtpExpiresAt) return;
    const remaining = publicOtpExpiresAt - Date.now();
    if (remaining <= 0) {
      publicSigningSubmissionRef.current = null;
      if (typeof window !== "undefined" && publicSigningCampaignRef.current) {
        clearPublicSigningAttempt(window.sessionStorage, publicSigningCampaignRef.current);
      }
      setPublicForm((current) => clearPublicSigningOtpState(current));
      setOtpCode("");
      setOtpInput("");
      setOtpMessage("Your verification expired. Request a new code.");
      setPublicMessage("Your verification expired. Request a new code and verify again.");
      setPublicOtpExpiresAt(0);
      setLastPublicOtpVerificationToken("");
      publicMovementRequestLoadGenerationRef.current += 1;
      publicMovementRequestLoadRef.current = null;
      setPublicMovementRequests([]);
      setPublicMovementRequestsLoading(false);
      setPublicMovementRequestsError("otp_verification_required");
      return;
    }
    const timer = window.setTimeout(() => setPublicOtpExpiresAt(Date.now()), remaining);
    return () => window.clearTimeout(timer);
  }, [publicOtpExpiresAt]);
  const campaignAdminSessionEmail =
    isCampaignAdminRoute && activeCampaign
      ? readCampaignAdminSupabaseSession(activeCampaign.slug)?.email ?? ""
      : "";
  const secureFieldUploadAvailable =
    secureFieldUploadAccess.available &&
    isSupabaseStorageAvailable &&
    integrations.storageProvider === "Supabase Storage";
  const campaignSigners = useMemo(
    () => {
      if (!activeCampaign) return [];
      if (isPublicCampaignRoute) {
        return lastSignedSigner?.campaignId === activeCampaign.id ? [lastSignedSigner] : [];
      }
      return getCampaignSigners(activeCampaign.id, signers);
    },
    [activeCampaign, lastSignedSigner, signers]
  );
  const lastSignedGrowthSnapshot = useMemo(
    () =>
      lastSignedSigner
        ? getSupporterGrowthSnapshot(growthRuntime, lastSignedSigner.campaignId, lastSignedSigner.id)
        : undefined,
    [growthRuntime, lastSignedSigner]
  );
  const lastSignedGrowthPortal = useMemo(
    () => (lastSignedSigner ? getSupporterGrowthPortal(growthRuntime, lastSignedSigner.id) : undefined),
    [growthRuntime, lastSignedSigner]
  );
  const canAccessPlatformAdmin = isPlatformAdminAuthenticated;
  const [administrativeAdmissionEpoch, setAdministrativeAdmissionEpoch] = useState(0);
  const campaignOsAdmission = useAdministrativeAdmission(
    administrativePortal === "campaignos" ? "campaignos" : null,
    isBackendConfigured && !authContextLoading && !isPlatformAdminAuthenticated,
    administrativeAdmissionDependencies,
    administrativeAdmissionEpoch
  );
  const isCampaignOsApplicationAdmin = administrativePortal === "campaignos"
    && !canAccessPlatformAdmin
    && campaignOsAdmission.status === "granted"
    && campaignOsAdmission.admission === "application_admin";
  const campaignOsAdmissionPending = administrativePortal === "campaignos"
    && isBackendConfigured
    && !canAccessPlatformAdmin
    && (campaignOsAdmission.status === "idle" || campaignOsAdmission.status === "loading");
  const canAccessCustomerWorkspace = isCustomerWorkspaceAuthenticated || isPlatformAdminAuthenticated;
  const campaignCreationBlockReason = getCreateCampaignBlockReason(
    organization,
    campaigns,
    isBackendConfigured
  );
  const metrics = useMemo(
    () =>
      isPublicCampaignRoute && publicCampaignPayload?.metrics
        ? publicCampaignPayload.metrics
        : activeCampaign
          ? getCampaignMetrics(activeCampaign, signers)
          : emptyMetrics,
    [activeCampaign, publicCampaignPayload, signers]
  );
  const authorityMatch = useMemo(
    () =>
      activeCampaign
        ? (() => {
            const requiresConfirmedPublicAuthority =
              isPublicCampaignRoute &&
              isGoudhanProductionCampaign(activeCampaign, organization) &&
              typeof window !== "undefined" &&
              isGaumataPublicHostname(window.location.hostname);
            const authority = requiresConfirmedPublicAuthority
              ? getConfiguredAppealAuthority(activeCampaign, authorities)
              : getAppealAuthority(activeCampaign, authorities);
            return authority ? { authority, score: 100 } : undefined;
          })()
        : undefined,
    [activeCampaign, authorities, organization]
  );
  const dailyTotals = useMemo(() => groupSignersByDay(campaignSigners), [campaignSigners]);
  const weeklyTotals = useMemo(() => groupSignersByWeek(campaignSigners), [campaignSigners]);
  const stateTotals = useMemo(
    () => groupSignersByLocation(campaignSigners, "state"),
    [campaignSigners]
  );
  const districtTotals = useMemo(
    () => groupSignersByLocation(campaignSigners, "district"),
    [campaignSigners]
  );
  const blockTotals = useMemo(
    () => groupSignersByLocation(campaignSigners, "block"),
    [campaignSigners]
  );
  const panchayatTotals = useMemo(
    () => groupSignersByLocation(campaignSigners, "panchayat"),
    [campaignSigners]
  );

  // ─── Effects ─────────────────────────────────────────────────────────────
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen((current) => !current);
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  useEffect(() => subscribeWorkspaceEditingContextInvalidation((reason) => {
    setWorkspaceEditingContext(null);
    if (reason === "authentication_changed" || reason === "logout") {
      purgeGrowthExecutionStorage();
      setIsPlatformAdminAuthenticated(false);
      setAdministrativeAdmissionEpoch((current) => current + 1);
    }
    if (!isPublicCampaignRoute && !isCampaignAdminRoute) {
      setRemoteStateLoaded(false);
      setWorkspaceContextEpoch((current) => current + 1);
    }
    if (isBackendConfigured && (usesWorkspaceHydration || isCampaignAdminRoute)) {
      const generation = ++authValidationGenerationRef.current;
      setAuthContextLoading(true);
      void Promise.resolve().then(() => getAuthContext())
        .then((context) => {
          if (generation !== authValidationGenerationRef.current) return;
          setIsPlatformAdminAuthenticated(Boolean(context.platformAdmin));
          setIsCustomerWorkspaceAuthenticated(Boolean(context.workspaceMember || context.customerWorkspace));
        })
        .catch(() => {
          if (generation !== authValidationGenerationRef.current) return;
          setIsPlatformAdminAuthenticated(false);
          setIsCustomerWorkspaceAuthenticated(false);
        })
        .finally(() => {
          if (generation === authValidationGenerationRef.current) {
            setAuthContextLoading(false);
          }
        });
    }
  }), []);

  useEffect(() => {
    if (!isBackendConfigured || !usesWorkspaceHydration || !workspaceEditingContext) return;
    const renewal = scheduleWorkspaceAuthorization({
      deadline: () => getWorkspaceHydrationDeadline(workspaceEditingContext),
      renew: () => revalidateWorkspaceHydration(workspaceEditingContext),
      onVisibilityChanged: () => setWorkspaceViewEpoch(value => value + 1),
      onRejected: () => invalidateWorkspaceEditingContext("manual"),
      isOnline: () => navigator.onLine,
      now: Date.now,
      setTimer: (callback, delay) => window.setTimeout(callback, delay),
      clearTimer: timer => window.clearTimeout(timer)
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") renewal.check();
    };
    window.addEventListener("online", renewal.check);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      renewal.dispose();
      window.removeEventListener("online", renewal.check);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [workspaceEditingContext]);

  useEffect(() => {
    if (!usesWorkspaceHydration && !isCampaignAdminRoute) {
      setAuthContextLoading(false);
      return;
    }
    if (!isBackendConfigured) {
      const restored = hasRestoredPlatformAdminSession();
      setIsPlatformAdminAuthenticated(restored);
      setStartupMode("local-mvp");
      setAuthContextLoading(false);
      return;
    }
    let isCancelled = false;

    async function validateSession() {
      const generation = ++authValidationGenerationRef.current;
      setAuthContextLoading(true);
      try {
        const context = await getAuthContext();
        if (isCancelled || generation !== authValidationGenerationRef.current) return;
        setIsPlatformAdminAuthenticated(Boolean(context.platformAdmin));
        setIsCustomerWorkspaceAuthenticated(Boolean(context.workspaceMember || context.customerWorkspace));
      } catch {
        if (isCancelled || generation !== authValidationGenerationRef.current) return;
        setIsPlatformAdminAuthenticated(false);
        setIsCustomerWorkspaceAuthenticated(false);
      } finally {
        if (!isCancelled && generation === authValidationGenerationRef.current) {
          setAuthContextLoading(false);
        }
      }
    }

    void validateSession();
    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isCampaignAdminRoute) {
      setCampaignAdminHandoffChecking(false);
      return;
    }
    if (backendLoading || !activeCampaign) return;
    if (authenticatedAdminSlugs[activeCampaign.slug]) {
      setCampaignAdminHandoffChecking(false);
      return;
    }

    let isCancelled = false;
    async function activateUnifiedCampaignAdminHandoff() {
      try {
        const authenticatedUser = await getCurrentAuthUser();
        const workspaceId = campaignAdminWorkspaceId;
        if (!workspaceId || !adminCampaignPayload?.organization) return;
        if (!authenticatedUser || !consumeUnifiedLoginHandoff({
          userId: authenticatedUser.id,
          workspaceId,
          resourceId: activeCampaign!.id,
          resourceSlug: activeCampaign!.slug
        })) return;

        const assignmentContext = await resolveCampaignAdminAssignmentContext(
          workspaceId,
          activeCampaign!.id,
          activeCampaign!.slug,
          authenticatedUser.id,
          "voiceup",
          "campaign_admin"
        );
        const entitlements = getCampaignEntitlements(adminCampaignPayload.organization);
        const loginAccess = evaluateCampaignAdminLoginAccess({
          authenticatedUserId: authenticatedUser.id,
          resourceId: activeCampaign!.id,
          resourceSlug: activeCampaign!.slug,
          assignment: assignmentContext.assignment,
          workspaceMembershipActive: assignmentContext.workspaceMembershipActive,
          hasValidWorkspaceMembershipRole: assignmentContext.hasValidWorkspaceMembershipRole,
          subscriptionActive: !entitlements.isSuspended && !entitlements.isCancelled && !entitlements.isExpired,
          hasCampaignAdminAccessFeature: entitlements.features.campaign_admin_access === true
        });
        if (isCancelled) return;
        if (!loginAccess.authorized) {
          setAdminLoginMessage(loginAccess.message);
          return;
        }

        writeCampaignAdminSupabaseSession({
          slug: activeCampaign!.slug,
          userId: authenticatedUser.id,
          workspaceId,
          resourceId: activeCampaign!.id,
          email: (authenticatedUser.email ?? "").trim().toLowerCase(),
          schemaVersion: CAMPAIGN_ADMIN_SESSION_MARKER_SCHEMA_VERSION,
          applicationKey: "voiceup",
          role: "campaign_admin",
          resourceType: "campaign",
          issuedAt: new Date().toISOString()
        });
        const nextAuth = { ...authenticatedAdminSlugs, [activeCampaign!.slug]: true };
        setAuthenticatedAdminSlugs(nextAuth);
        writeAuthenticatedAdminSlugs(nextAuth);
        setAdminLoginMessage("");
      } catch {
        if (!isCancelled) setAdminLoginMessage(CAMPAIGN_ADMIN_ACCESS_MESSAGES.authenticationFailure);
      } finally {
        if (!isCancelled) setCampaignAdminHandoffChecking(false);
      }
    }

    void activateUnifiedCampaignAdminHandoff();
    return () => { isCancelled = true; };
  }, [activeCampaign, authenticatedAdminSlugs, backendLoading, organization, campaignAdminWorkspaceId, adminCampaignPayload]);

  useEffect(() => {
    if (!isCampaignAdminRoute && (!usesWorkspaceHydration || !remoteStateLoaded
      || !isWorkspaceEditingContextCurrent(workspaceEditingContext))) return;
    const campaignAdminAccessActive = Boolean(
      activeCampaign && authenticatedAdminSlugs[activeCampaign.slug]
    );
    if (!activeCampaign || (isCampaignAdminRoute && !campaignAdminAccessActive)) {
      resetSecureFieldUploadAccess(
        evaluateSecureFieldUploadAccess({
          supabaseConfigured: isBackendConfigured,
          storageProvider: integrations.storageProvider,
          currentWorkspaceId: getCurrentWorkspaceId()
        })
      );
      return;
    }

    if (campaignAdminLoginInFlightRef.current) return;

    const activeCampaignSlug = activeCampaign.slug;
    const activeCampaignId = activeCampaign.id;
    const routeIsCampaignAdmin = isCampaignAdminRoute;
    async function refreshSecureFieldUploadAccess() {
      if (routeIsCampaignAdmin) {
        if (!campaignAdminWorkspaceId) return;
        // Reconcile the restored/reloaded authenticatedAdminSlugs flag against the
        // campaignAdminSupabaseSession marker and the currently authenticated Supabase user
        // before trusting this slug enough to run secure field-upload verification. This
        // prevents an orphaned slug flag (e.g. left over from a stale/QA session, or a slug
        // whose Supabase sign-in never completed) from silently reusing an unrelated ambient
        // Supabase session's access as this slug's secure field-upload result.
        const marker = readCampaignAdminSupabaseSession(activeCampaignSlug);
        const currentUser = await getCurrentAuthUser();
        const reconciliation = reconcileAuthenticatedAdminSlugs(
          activeCampaignSlug,
          authenticatedAdminSlugs,
          marker,
          currentUser?.id ?? ""
        );
        if (!reconciliation.authenticated) {
          if (reconciliation.nextAuthenticatedAdminSlugs !== authenticatedAdminSlugs) {
            setAuthenticatedAdminSlugs(reconciliation.nextAuthenticatedAdminSlugs);
            writeAuthenticatedAdminSlugs(reconciliation.nextAuthenticatedAdminSlugs);
          }
          clearCampaignAdminSupabaseSession(activeCampaignSlug);
          resetSecureFieldUploadAccess(
            evaluateSecureFieldUploadAccess({
              supabaseConfigured: isBackendConfigured,
              storageProvider: integrations.storageProvider,
              currentWorkspaceId: getCurrentWorkspaceId()
            })
          );
          return;
        }

        const { access, applied } = await verifyAndApplySecureFieldUploadAccess(
          campaignAdminWorkspaceId,
          currentUser,
          {
            slug: activeCampaignSlug,
            resourceId: activeCampaignId,
            workspaceId: campaignAdminWorkspaceId,
            userId: currentUser?.id ?? "",
            applicationKey: "voiceup",
            role: "campaign_admin"
          }
        );
        if (!applied) return;
        setCampaignAdminSupabaseSessionOwned(
          shouldSignOutCampaignAdminSupabaseSession(marker, access)
        );
        return;
      }

      const { applied } = await verifyAndApplySecureFieldUploadAccess(getCurrentWorkspaceId());
      if (applied) setCampaignAdminSupabaseSessionOwned(false);
    }

    void refreshSecureFieldUploadAccess();
  }, [activeCampaign, authenticatedAdminSlugs, integrations.storageProvider, remoteStateLoaded, workspaceEditingContext, campaignAdminWorkspaceId]);

  useEffect(() => {
    if (!isBackendConfigured) return;
    if (authContextLoading) return;

    const shouldUseSaasWorkspace =
      !isCampaignAdminRoute && (isCustomerWorkspaceAuthenticated || isPlatformAdminAuthenticated);
    const nextMode: StartupMode = isCampaignAdminRoute
      ? "campaign-admin"
      : shouldUseSaasWorkspace
        ? "saas-workspace"
        : "local-mvp";

    setStartupMode(nextMode);

    if (nextMode === "local-mvp" && !isPublicCampaignRoute) {
      setRemoteStateLoaded(true);
      setBackendLoading(false);
      setBackendMessage("Local MVP mode active. Sign in to load your SaaS workspace.");
    }

    if (import.meta.env.DEV) {
      console.info(
        `[startup] mode=${nextMode} auth=${shouldUseSaasWorkspace ? "authenticated-workspace" : "anonymous-local"}`
      );
    }
  }, [
    authContextLoading,
    isCampaignAdminRoute,
    isCustomerWorkspaceAuthenticated,
    isPlatformAdminAuthenticated,
    isPublicCampaignRoute
  ]);

  useEffect(() => {
    if (!supporterPortalCode) {
      setPublicCampaignJourney(null);
      setPublicCampaignJourneyLoading(false);
      return;
    }
    if (!isSupporterPortalRoute) return;
    let isCancelled = false;
    async function loadJourney() {
      try {
        const journey = await loadPublicCampaignJourney(supporterPortalCode);
        if (!isCancelled) setPublicCampaignJourney(journey);
      } catch {
        if (!isCancelled) { setPublicCampaignJourney(null); setJourneyUnreachable(true); }
      } finally {
        if (!isCancelled) setPublicCampaignJourneyLoading(false);
      }
    }
    void loadJourney();
    return () => { isCancelled = true; };
  }, [isSupporterPortalRoute, supporterPortalCode]);

  useEffect(() => {
    updateSeoMetadata(activeCampaign, legalPage, isPublicCampaignRoute);
  }, [activeCampaign]);

  useEffect(() => {
    if (campaignFormMode === "create") return;
    if (!campaigns.some((c) => c.id === activeCampaignId)) {
      setActiveCampaignId(campaigns[0]?.id ?? "");
    }
  }, [activeCampaignId, campaignFormMode, campaigns]);

  useEffect(() => {
    if (!isBackendConfigured) return;
    if (!isPublicCampaignRoute && !isCampaignAdminRoute && (!usesWorkspaceHydration || startupMode !== "saas-workspace")) return;
    if (onboardingLoadInFlightRef.current || onboardingLoadPending) return;
    let isCancelled = false;

    async function loadSharedState() {
      try {
        if (isPublicCampaignRoute && publicCampaignSlug) {
          const publicCampaign = await loadPublicCampaign(publicCampaignSlug);
          if (isCancelled) return;
          setPublicCampaignPayload(publicCampaign);
          if (publicCampaign) {
            setCampaigns([publicCampaign.campaign]);
            setSigners([]);
            setAuthorities(publicCampaign.authorities ?? []);
            if (publicCampaign.organization) setOrganization(publicCampaign.organization);
            setActiveCampaignId(publicCampaign.campaign.id);
            setCampaignFormMode("edit");
            setBackendMessage("Published campaign loaded.");
          } else {
            setCampaigns([]);
            setSigners([]);
            setBackendMessage("Campaign link was not found or is not published.");
          }
          return;
        }

        if (isCampaignAdminRoute && adminCampaignSlug) {
          const campaignForAdminRoute = await loadPublicCampaign(adminCampaignSlug);
          if (isCancelled) return;
          setAdminCampaignPayload(campaignForAdminRoute);
          if (campaignForAdminRoute) {
            setCampaigns([campaignForAdminRoute.campaign]);
            setSigners([]);
            setAuthorities(campaignForAdminRoute.authorities ?? []);
            if (campaignForAdminRoute.organization) setOrganization(campaignForAdminRoute.organization);
            setActiveCampaignId(campaignForAdminRoute.campaign.id);
            setCampaignFormMode("edit");
            setBackendMessage("Campaign loaded for admin login.");
          } else {
            setCampaigns([]);
            setSigners([]);
            setBackendMessage("Campaign admin link was not found.");
          }
          return;
        }

        setRemoteStateLoaded(false);
        const remoteLoad = await loadRemoteState();
        if (isCancelled || onboardingLoadInFlightRef.current) {
          if (remoteLoad) discardWorkspaceEditingContext(remoteLoad.context);
          return;
        }
        const remoteState = remoteLoad?.state ?? null;

        if (remoteLoad && remoteState && isWorkspaceEditingContextCurrent(remoteLoad.context)) {
          if (!remoteState.organization) {
            throw new Error("Authorized workspace organization is missing.");
          }
          const remoteCampaigns = remoteState.campaigns ?? [];
          const pendingPlatformCampaign = pendingPlatformCampaignRef.current;
          const selectedPlatformCampaignId = pendingPlatformCampaign
            && pendingPlatformCampaign.workspaceId === remoteLoad.context.workspaceId
            && remoteCampaigns.some((campaign) => campaign.id === pendingPlatformCampaign.campaignId)
              ? pendingPlatformCampaign.campaignId
              : "";
          setCampaigns(remoteState.campaigns ?? []);
          setSigners(remoteState.signers ?? []);
          setAuthorities(remoteState.authorities ?? initialAuthorities);
          setOrganization(remoteState.organization);
          setScanItems(remoteState.scanItems ?? []);
          setActiveCampaignId(
            selectedPlatformCampaignId
            || remoteState.activeCampaignId
            || remoteCampaigns[0]?.id
            || ""
          );
          setLocationOverrides(remoteState.locationOverrides ?? {});
          setLocationOverrideReferences(remoteState.locationOverrideReferences ?? {});
          setLocationDeletions(remoteState.locationDeletions ?? emptyLocationDeletions);
          setAuditLogs(remoteState.auditLogs ?? []);
          setIntegrations(remoteState.integrations ?? initialIntegrationSettings);
          setCommercialPackages(remoteState.commercialPackages ?? initialCommercialPackages);
          setWorkspaceEditingContext(remoteLoad.context);
          if (selectedPlatformCampaignId) {
            pendingPlatformCampaignRef.current = null;
            setCampaignFormMode("edit");
            setActiveTab("dashboard");
          }
          setRemoteStateLoaded(true);
          setBackendMessage(`Shared campaign database connected (${remoteCampaigns.length} campaign(s)).`);
        } else {
          if (remoteLoad) {
            discardWorkspaceEditingContext(remoteLoad.context);
            if (remoteState) throw new WorkspaceEditingContextError("Workspace load is no longer current.", "stale_load");
          }
          setCampaigns([]);
          setSigners([]);
          setAuthorities(initialAuthorities);
          setOrganization(initialOrganization);
          setScanItems([]);
          setActiveCampaignId("");
          setCampaignDraft(null);
          setCampaignFormMode("edit");
          setLocationOverrides({});
          setLocationOverrideReferences({});
          setLocationDeletions(emptyLocationDeletions);
          setAuditLogs([]);
          setIntegrations(initialIntegrationSettings);
          setCommercialPackages(initialCommercialPackages);
          setWorkspaceEditingContext(null);
          setRemoteStateLoaded(true);
          setBackendMessage("Shared campaign database connected (0 campaign(s)).");
        }
      } catch (error) {
        if (isCancelled || onboardingLoadInFlightRef.current) return;
        setWorkspaceEditingContext(null);
        setBackendMessage(
          isPublicCampaignRoute
            ? "Campaign could not be loaded. Please retry."
            : `Shared database error: ${error instanceof Error ? error.message : "Unable to connect"}`
        );
      } finally {
        if (!isCancelled) {
          if (isPublicCampaignRoute || isCampaignAdminRoute) {
            setRemoteStateLoaded(true);
          }
          setBackendLoading(false);
        }
      }
    }

    void loadSharedState();
    return () => { isCancelled = true; };
  }, [
    adminCampaignSlug,
    isCampaignAdminRoute,
    isPublicCampaignRoute,
    startupMode,
    workspaceContextEpoch,
    onboardingLoadPending,
    setAuthorities, setAuditLogs, setCampaigns, setCommercialPackages,
    setIntegrations, setLocationDeletions, setLocationOverrideReferences, setLocationOverrides,
    setOrganization, setScanItems, setSigners
  ]);

  useEffect(() => {
    if (
      !isBackendConfigured ||
      startupMode !== "saas-workspace" ||
      !remoteStateLoaded ||
      onboardingLoadPending ||
      !workspaceEditingContext ||
      isPublicCampaignRoute ||
      isCampaignAdminRoute
    ) return;
    const timeoutId = window.setTimeout(() => {
      if (onboardingLoadInFlightRef.current || campaignAdminProvisioningInFlightRef.current || campaignSaveInFlightRef.current || approvalSyncInFlightRef.current || approvalSyncQueueRef.current.isInFlight()) return;
      const state = createRemoteState({
        campaigns,
        activeCampaignId,
        signers,
        authorities,
        organization,
        scanItems,
        locationOverrides, locationOverrideReferences, locationDeletions, auditLogs, integrations, commercialPackages
      });
      const autosave = saveRemoteState(workspaceEditingContext, state);
      autosavesInFlightRef.current.add(autosave);
      void autosave
        .then((outcome) => {
          if (outcome === "unchanged") return;
          setBackendMessage("Saved to shared campaign database.");
          if (canAccessPlatformAdmin) {
            setPlatformCatalogRefreshRevision((current) => current + 1);
          }
        })
        .catch((error) =>
          setBackendMessage(`Shared database save error: ${error instanceof Error ? error.message : "Unable to save"}`)
        )
        .finally(() => autosavesInFlightRef.current.delete(autosave));
    }, 700);
    return () => window.clearTimeout(timeoutId);
  }, [
    canAccessPlatformAdmin, isCampaignAdminRoute, startupMode,
    activeCampaignId, authorities, auditLogs, campaigns, commercialPackages, integrations,
    campaignAdminProvisioningPending, locationDeletions, locationOverrideReferences, locationOverrides, organization,
    remoteStateLoaded, scanItems, signers
    , workspaceEditingContext, onboardingLoadPending
  ]);

  useEffect(() => {
    if (campaignFormMode === "edit") {
      setCampaignDraft(activeCampaign ?? null);
    }
  }, [activeCampaign, campaignFormMode]);

  useEffect(() => {
    const slugFromPath = campaignSlugInPath(window.location.pathname);
    if (!slugFromPath) return;
    const campaignFromPath = campaigns.find((c) =>
      publicCampaignSlugsMatch(c.slug, slugFromPath)
    );
    if (campaignFromPath) {
      setCampaignFormMode("edit");
      setActiveCampaignId(campaignFromPath.id);
      setActiveTab("public");
    }
  }, [campaigns]);

  useEffect(() => {
    if (!adminCampaignSlug) return;
    const campaignFromPath = campaigns.find((c) => c.slug === adminCampaignSlug);
    if (campaignFromPath) {
      setCampaignFormMode("edit");
      setActiveCampaignId(campaignFromPath.id);
      setActiveTab((current) =>
        current === "saas" || current === "ideas" ? "dashboard" : current
      );
    }
  }, [adminCampaignSlug, campaigns]);

  useEffect(() => {
    if (!appCampaignContext) return;
    const contextualCampaign = campaigns.find((candidate) =>
      candidate.id === appCampaignContext.campaignId
      && publicCampaignSlugsMatch(candidate.slug, appCampaignContext.campaignSlug)
    );
    if (!contextualCampaign) return;
    setCampaignFormMode("edit");
    setActiveCampaignId(contextualCampaign.id);
    setCampaignDraft(contextualCampaign);
  }, [campaigns]);

  // ─── Business logic handlers ──────────────────────────────────────────────
  async function completeOnboardingCampaign(
    payload: OnboardingCompletionPayload
  ): Promise<OnboardingCompletionResult> {
    if (isBackendConfigured) {
      if (onboardingLoadInFlightRef.current) {
        throw new Error("Onboarding is already in progress.");
      }
      onboardingLoadInFlightRef.current = true;
      setOnboardingLoadPending(true);
      try {
      await Promise.allSettled([...autosavesInFlightRef.current]);
      const response = await createTrialWorkspace(payload);
      const onboardingLoad = await loadRemoteState();
      const onboardingState = onboardingLoad?.state;
      const loadedCampaign = onboardingState?.campaigns?.find(
        (campaign) => campaign.id === response.result.campaign.id
      );
      if (
        !onboardingLoad
        || !onboardingState
        || onboardingLoad.context.workspaceId !== response.result.workspaceId
        || onboardingState.organization?.id !== response.result.organization.id
        || !loadedCampaign
      ) {
        if (onboardingLoad) discardWorkspaceEditingContext(onboardingLoad.context);
        throw new Error("Secure onboarding workspace could not be verified after creation.");
      }
      setOrganization(onboardingState.organization);
      setCampaigns(onboardingState.campaigns ?? []);
      setSigners(onboardingState.signers ?? []);
      setAuthorities(onboardingState.authorities ?? initialAuthorities);
      setScanItems(onboardingState.scanItems ?? []);
      setLocationOverrides(onboardingState.locationOverrides ?? {});
      setLocationOverrideReferences(onboardingState.locationOverrideReferences ?? {});
      setLocationDeletions(onboardingState.locationDeletions ?? emptyLocationDeletions);
      setAuditLogs(onboardingState.auditLogs ?? []);
      setIntegrations(onboardingState.integrations ?? initialIntegrationSettings);
      setCommercialPackages(onboardingState.commercialPackages ?? initialCommercialPackages);
      setCampaignDraft(loadedCampaign);
      setCampaignFormMode("edit");
      setActiveCampaignId(loadedCampaign.id);
      setWorkspaceEditingContext(onboardingLoad.context);
      setRemoteStateLoaded(true);
      setIsCustomerWorkspaceAuthenticated(true);
      setBackendMessage(
        response.result.restored
          ? `Restored trial workspace for ${response.result.campaign.title}.`
          : `Created trial campaign "${response.result.campaign.title}" in secure workspace.`
      );
      return response.result;
      } finally {
        setRemoteStateLoaded(false);
        onboardingLoadInFlightRef.current = false;
        setOnboardingLoadPending(false);
      }
    }

    const restoredCampaign = payload.returningSession
      ? campaigns.find(
          (campaign) =>
            campaign.id === payload.returningSession?.campaignId ||
            campaign.slug === payload.returningSession?.slug
        )
      : undefined;

    if (restoredCampaign && payload.returningSession) {
      const returningSession = payload.returningSession;
      const restoredOrganization = organization.trialEndsAt
        ? organization
        : { ...organization, trialEndsAt: getTomorrowDate(), subscriptionStatus: "Trial" as const };
      const restoredWithUrls = {
        ...restoredCampaign,
        shareUrl: getCampaignPublicUrl(restoredOrganization, restoredCampaign),
        adminUrl: getCampaignAdminUrl(restoredOrganization, restoredCampaign)
      };
      setOrganization(restoredOrganization);
      setCampaigns((current) =>
        current.map((campaign) =>
          campaign.id === restoredWithUrls.id ? restoredWithUrls : campaign
        )
      );
      setCampaignDraft(restoredWithUrls);
      setCampaignFormMode("edit");
      setActiveCampaignId(restoredWithUrls.id);
      setIsCustomerWorkspaceAuthenticated(true);
      setBackendMessage(`Restored trial workspace for ${restoredWithUrls.title}.`);
      const restoreLog: AuditLogEntry = {
        id: createId("audit"),
        action: "auth.login",
        actor: payload.email || payload.mobileNumber,
        campaignId: restoredWithUrls.id,
        description: `Restored passwordless trial workspace for "${restoredWithUrls.title}"`,
        createdAt: new Date().toISOString(),
        metadata: {
          userId: returningSession.userId,
          tenantId: returningSession.tenantId,
          workspaceId: returningSession.workspaceId,
          source: payload.tracking.utmSource || "direct",
          deviceId: payload.tracking.deviceId
        }
      };
      setAuditLogs((current) => [restoreLog, ...current].slice(0, 500));

      return {
        campaign: restoredWithUrls,
        organization: restoredOrganization,
        userId: returningSession.userId,
        tenantId: returningSession.tenantId,
        workspaceId: returningSession.workspaceId,
        shareUrl: restoredWithUrls.shareUrl,
        shortUrl: restoredWithUrls.shareUrl,
        qrValue: restoredWithUrls.shareUrl,
        trialEndsAt: restoredOrganization.trialEndsAt,
        restored: true
      };
    }

    const blockReason = getCreateCampaignBlockReason(organization, campaigns, isBackendConfigured);
    if (blockReason) {
      throw new Error(blockReason);
    }

    const trialPlan = getSubscriptionPlan("Free Trial");
    const campaignTitle = buildOnboardingTitle(payload);
    const slug = createUniqueOnboardingSlug(payload, campaigns);
    const campaignId = createId("cmp");
    const userId = createId("guest");
    const tenantId = createId("tenant");
    const workspaceId = createId("workspace");
    const goal = inferOnboardingGoal(payload.campaignGoal);
    const campaignLimit =
      trialPlan.supporterLimit === "Unlimited" ? goal : Math.min(goal, trialPlan.supporterLimit);
    const nextOrganization: Organization = {
      ...organization,
      id: tenantId,
      name: payload.businessName.trim(),
      plan: trialPlan.name,
      subscriptionStatus: "Trial",
      trialEndsAt: getTomorrowDate(),
      monthlySignatureLimit: trialPlan.monthlySignatureLimit,
      monthlyScanLimit: trialPlan.monthlyScanLimit,
      monthlyMessageLimit: trialPlan.monthlyMessageLimit,
      bonusSignatureCredits: 0,
      bonusScanCredits: 0,
      bonusMessageCredits: 0,
      customBranding: false,
      ownerEmail: payload.email.trim(),
      billingEmail: payload.email.trim(),
      seats: 1,
      paymentReference: "",
      billingCadence: "monthly",
      campaignDurationDays: 30,
      supporterCountEstimate: campaignLimit,
      enabledFeatureKeys: trialPlan.featureKeys,
      prepaidWalletEnabled: false,
      prepaidWalletMode: "online_payment",
      signaturePriceInr: trialPlan.pricePerSignatureInr ?? 0,
      signatureWalletBalanceInr: 0,
      signaturePinPrefix: "VUP"
    };

    const campaignShell: Campaign = {
      id: campaignId,
      title: campaignTitle,
      slug,
      category: inferOnboardingCategory(`${payload.campaignName} ${payload.campaignGoal}`),
      description: buildOnboardingDescription(payload),
      appealContent: buildOnboardingAppeal(payload, campaignTitle),
      authorityTargetLevel: "country",
      authoritySelectionMode: "admin_enforced",
      selectedAuthorityId: "",
      geographyMode: "global",
      campaignScope: payload.country === "Other" ? "global" : "national",
      country: payload.country,
      donationEnabled: false,
      donationLockedBySaas: false,
      donationCaption: "Support this campaign with a voluntary contribution.",
      donationUpiId: "",
      donationQrImage: "",
      donationPaymentDetails: "",
      donationAllowOneTime: true,
      donationAllowRecurring: false,
      state: "",
      district: "",
      block: "",
      panchayat: "",
      location: payload.country,
      postalCode: "",
      locationReference: createUnverifiedLocationReference(
        { country: payload.country },
        "onboarding_country"
      ),
      startDate: new Date().toISOString().slice(0, 10),
      endDate: addDaysIso(30),
      goal,
      status: "Published",
      consentText: "I consent to this organization storing my details and using them only for this campaign.",
      screenOtpEnabled: false,
      smsOtpEnabled: false,
      requiredFields: ["name", "phone"],
      requiredFieldsLockedBySaas: false,
      authorityLockedBySaas: false,
      publishingLockedBySaas: false,
      goalLockedBySaas: false,
      datesLockedBySaas: false,
      maxSignersAllowed: campaignLimit,
      maxScansAllowed: trialPlan.monthlyScanLimit,
      shareUrl: getCampaignPublicUrl(nextOrganization, { slug }),
      adminUrl: getCampaignAdminUrl(nextOrganization, { slug }),
      adminEmail: payload.email.trim(),
      adminPasscode: createAdminPasscode(),
      qrLabel: "VOICEUP-GLOBAL-TRIAL",
      heroImage: "",
      heroImagePosition: "center center",
      heroImageZoom: 120,
      campaignVideoUrl: "",
      socialShareText: `Add your voice to ${campaignTitle}.`,
      thankYouMessage: `Thank you for signing ${campaignTitle}. Share this campaign: {{url}}`,
      participantUpdateMessage:
        `{{campaign}} update: {{verified}} verified supporters have joined. Share this campaign: {{url}}`,
      signerLocationRestrictionLevel: "none"
    };
    const publishedCampaign = applyLocationGovernanceToCampaign(campaignShell, nextOrganization);
    const onboardingLogs: AuditLogEntry[] = [
      {
        id: createId("audit"),
        action: "campaign.created",
        actor: payload.email || payload.mobileNumber,
        campaignId: publishedCampaign.id,
        description: `Created public onboarding campaign "${publishedCampaign.title}"`,
        createdAt: new Date().toISOString(),
        metadata: {
          userId,
          tenantId,
          workspaceId,
          source: payload.tracking.utmSource || "direct",
          medium: payload.tracking.utmMedium,
          campaign: payload.tracking.utmCampaign,
          referralCode: payload.tracking.referralCode,
          deviceId: payload.tracking.deviceId,
          language: payload.language,
          country: payload.country
        }
      },
      {
        id: createId("audit"),
        action: "campaign.published",
        actor: payload.email || payload.mobileNumber,
        campaignId: publishedCampaign.id,
        description: `Published campaign from 60-second onboarding`,
        createdAt: new Date().toISOString(),
        metadata: {
          shareUrl: publishedCampaign.shareUrl,
          trialEndsAt: nextOrganization.trialEndsAt,
          smsWelcomePrepared: true,
          whatsappWelcomePrepared: true,
          emailWelcomePrepared: true
        }
      },
      {
        id: createId("audit"),
        action: "integration.updated",
        actor: "system",
        campaignId: publishedCampaign.id,
        description: "Queued welcome email, WhatsApp, SMS, trial explanation, premium education, and next steps",
        createdAt: new Date().toISOString(),
        metadata: {
          communicationSetupPrepared: true,
          analyticsEvents: payload.analyticsEvents.length,
          landingPath: payload.tracking.landingPath
        }
      }
    ];

    setOrganization(nextOrganization);
    setCampaigns((current) => [...current, publishedCampaign]);
    setCampaignDraft(publishedCampaign);
    setCampaignFormMode("edit");
    setActiveCampaignId(publishedCampaign.id);
    setIsCustomerWorkspaceAuthenticated(true);
    setAuditLogs((current) => [...onboardingLogs, ...current].slice(0, 500));
    setBackendMessage(
      isBackendConfigured
        ? `Created trial campaign "${publishedCampaign.title}". Syncing to shared database...`
        : `Created trial campaign "${publishedCampaign.title}" in local preview mode.`
    );

    return {
      campaign: publishedCampaign,
      organization: nextOrganization,
      userId,
      tenantId,
      workspaceId,
      shareUrl: publishedCampaign.shareUrl,
      shortUrl: publishedCampaign.shareUrl,
      qrValue: publishedCampaign.shareUrl,
      trialEndsAt: nextOrganization.trialEndsAt,
      restored: false
    };
  }

  function saveCampaign(event: FormEvent) {
    event.preventDefault();
    if (!campaignDraft) return;
    const campaignAdminMarker = isCampaignAdminRoute && activeCampaign
      ? readCampaignAdminSupabaseSession(activeCampaign.slug)
      : null;
    if (
      isCampaignAdminRoute &&
      (
        campaignFormMode === "create" ||
        !activeCampaign ||
        campaignDraft.id !== activeCampaign.id ||
        campaignAdminMarker?.resourceId !== activeCampaign.id ||
        !publicCampaignSlugsMatch(campaignDraft.slug, adminCampaignSlug)
      )
    ) {
      setBackendMessage("Campaign Admin access is limited to the assigned campaign.");
      return;
    }
    if (isBackendConfigured) { void persistCampaignDraft(campaignDraft); return; }
    const draftWithSlugUrls = {
      ...campaignDraft,
      shareUrl: getCampaignPublicUrl(organization, campaignDraft),
      adminUrl: getCampaignAdminUrl(organization, campaignDraft)
    };
    const governedCampaignDraft = applyLocationGovernanceToCampaign(draftWithSlugUrls, organization);
    const isExistingCampaign = campaigns.some((campaign) => campaign.id === governedCampaignDraft.id);
    const isCreateCommit = campaignFormMode === "create" || !isExistingCampaign;
    const campaignToCommit = isCreateCommit
      ? prepareUniqueCampaignCommit(governedCampaignDraft, campaigns, organization)
      : governedCampaignDraft;
    if (isCreateCommit) {
      const blockReason = getCreateCampaignBlockReason(organization, campaigns, isBackendConfigured);
      if (blockReason) {
        throw new Error(blockReason);
      }
    }
    setCampaigns((current) => {
      if (isCreateCommit) {
        return [...current, campaignToCommit];
      }
      return current.map((c) => (c.id === campaignToCommit.id ? campaignToCommit : c));
    });
    setActiveCampaignId(campaignToCommit.id);
    setCampaignDraft(campaignToCommit);
    setCampaignFormMode("edit");
    addAuditLog(
      isCreateCommit ? "campaign.created" : "campaign.saved",
      `${isCreateCommit ? "Created" : "Saved"} campaign "${campaignToCommit.title}"`,
      campaignToCommit.id
    );
    if (isCreateCommit) void assignCampaignCreator(campaignToCommit);
  }

  async function persistCampaignDraft(draft: Campaign) {
    if (campaignSaveInFlightRef.current || !workspaceEditingContext) return;
    campaignSaveInFlightRef.current = true;
    const context = workspaceEditingContext;
    const previous = campaigns.find(campaign => campaign.id === draft.id) ?? null;
    setBackendMessage(cp2Translation.t("cp2Functional.saving"));
    try {
      await Promise.allSettled([...autosavesInFlightRef.current]);
      if (getCurrentWorkspaceId() !== context.workspaceId) throw new Error("campaign_studio_stale");
      if (previous) {
        let loaded = await loadCampaignStudioEditor(draft.id);
        if (loaded.workspaceId !== context.workspaceId || !sameStudioConfiguration(loaded.state.current, studioConfigurationFromCampaign(previous))) {
          throw new Error("campaign_studio_stale");
        }
        // CAM-06-FLUSH: ensure newly added local authorities (e.g. electoral-* added <700ms ago)
        // are saved in w->'authorities' before editor_save validates them, without mutating live campaigns.
        const referencedAuthorityIds = [
          draft.selectedAuthorityId,
          ...(draft.secondaryAuthorityIds ?? []),
          ...(draft.ccAuthorityIds ?? [])
        ].filter((id): id is string => Boolean(id));
        const serverAuthorityIds = new Set((loaded.state.context?.authorities ?? []).map(item => item.id));
        const localAuthorityIds = new Set(authorities.map(item => item.id));
        if (referencedAuthorityIds.some(id => !serverAuthorityIds.has(id) && localAuthorityIds.has(id))) {
          const flushPromise = saveRemoteState(context, createRemoteState({
            campaigns,
            activeCampaignId,
            signers,
            authorities,
            organization,
            scanItems,
            locationOverrides, locationOverrideReferences, locationDeletions, auditLogs, integrations, commercialPackages
          }));
          autosavesInFlightRef.current.add(flushPromise);
          try {
            await flushPromise;
          } finally {
            autosavesInFlightRef.current.delete(flushPromise);
          }
          loaded = await loadCampaignStudioEditor(draft.id);
          if (loaded.workspaceId !== context.workspaceId || !sameStudioConfiguration(loaded.state.current, studioConfigurationFromCampaign(previous))) {
            throw new Error("campaign_studio_stale");
          }
        }
        await saveCampaignStudioEditor(context.workspaceId, draft.id, loaded.state, studioConfigurationFromCampaign(draft));
        // Published state stays unchanged while its revision is being prepared.
      } else {
        await saveCampaignStudioDraft(context.workspaceId, applyLocationGovernanceToCampaign({ ...draft,
          shareUrl: getCampaignPublicUrl(organization, draft), adminUrl: getCampaignAdminUrl(organization, draft)
        }, organization), null);
      }
      const refreshed = await reloadRemoteState(context);
      const refreshedState = refreshed?.state;
      if (!refreshed || !refreshedState || refreshed.context.workspaceId !== context.workspaceId) throw new Error("campaign_studio_stale");
      // Campaign Studio revisions govern configuration (including secondaryAuthorityIds and ccAuthorityIds).
      // Only homepage placement settings stay directly on the live campaign so cp2_base_checksum remains valid.
      setCampaigns(refreshedState.campaigns.map(campaign => campaign.id === draft.id ? withOrganiserSettings(campaign, previous, draft) : campaign));
      setWorkspaceEditingContext(refreshed.context);
      setActiveCampaignId(draft.id);
      setCampaignFormMode("edit");
      setCampaignDraft(previous ? draft : refreshedState.campaigns.find(campaign => campaign.id === draft.id) ?? draft);
      setPlatformCatalogRefreshRevision(current => current + 1);
      setBackendMessage(cp2Translation.t("cp2Functional.savedDraft"));
      if (!previous) await assignCampaignCreator(draft);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (/campaign_studio_stale/i.test(code)) {
        setBackendMessage(cp2Translation.t("cp2Studio.stale"));
      } else if (/campaign_studio_authority_invalid|campaign_studio_configuration_invalid/i.test(code)) {
        setBackendMessage(cp2Translation.t("cp2Studio.invalid"));
      } else if (/forbidden|locked|campaign_studio_publish_unavailable/i.test(code)) {
        setBackendMessage(cp2Translation.t("cp2Studio.denied"));
      } else {
        setBackendMessage(cp2Translation.t("cp2Functional.saveFailed"));
      }
    } finally { campaignSaveInFlightRef.current = false; }
  }

  async function assignCampaignCreator(campaign: Campaign) {
    if (!isBackendConfigured) return;
    const [session, user] = await Promise.all([getCurrentAuthSession(), getCurrentAuthUser()]);
    if (!session || !user?.email) return;

    try {
      await assignCurrentWorkspaceMemberAsCampaignAdmin({
        workspaceId: getCurrentWorkspaceId(),
        campaignId: campaign.id,
        campaignSlug: campaign.slug
      });
      const assignedCampaign = applyCampaignAdminProvisioningSuccess(campaign, user.email);
      setCampaigns((current) => current.map((item) => (item.id === assignedCampaign.id ? assignedCampaign : item)));
      setCampaignDraft((current) => (current?.id === assignedCampaign.id ? assignedCampaign : current));
      addAuditLog("campaign.admin_provisioned", `Assigned the campaign creator as Campaign Admin for "${assignedCampaign.title}"`, assignedCampaign.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Campaign Admin assignment could not be completed.";
      showToast("Campaign Admin assignment pending", message);
    }
  }

  /**
   * Provisions (or safely re-provisions/replaces) the real Supabase Auth user and
   * workspace/resource assignment for a Campaign Admin, via the `provision-workspace-member`
   * Edge Function. This is the ONLY place a real Campaign Admin credential is created --
   * `campaign.adminPasscode` is never treated as authoritative and the submitted password is
   * never persisted into the workspace JSON blob.
   *
   * Requires the campaign to already be saved (present in `campaigns`), since provisioning
   * needs a stable campaign id to assign against, and requires the `campaign_admin_access`
   * entitlement (centralized via `getCampaignEntitlements`, never an ad-hoc plan check).
   * Calling this NEVER touches the SaaS Admin's own Supabase session -- it only forwards the
   * already-authenticated session's bearer token to the Edge Function via `functions.invoke`.
   */
  async function provisionCampaignAdminAccount(email: string) {
    if (isCampaignAdminRoute) {
      setCampaignAdminProvisioningMessage("Campaign Admins cannot provision Campaign Admin access.");
      return;
    }
    if (!campaignDraft) return;
    if (!workspaceEditingContext) {
      setCampaignAdminProvisioningMessage("Reload the authorized workspace before provisioning Campaign Admin access.");
      return;
    }

    const isSavedCampaign = campaigns.some((campaign) => campaign.id === campaignDraft.id);
    const entitlements = getCampaignEntitlements(organization);
    const gate = evaluateCampaignAdminProvisioningGate({
      isSavedCampaign,
      email,
      hasCampaignAdminAccessFeature: entitlements.features.campaign_admin_access === true,
      provisioningInProgress: campaignAdminProvisioningInFlightRef.current
    });

    if (!gate.allowed) {
      setCampaignAdminProvisioningMessage(gate.message);
      return;
    }

    // Fail-fast: provisioning calls a protected Edge Function that requires a real Supabase
    // user JWT. Never attempt the call without first confirming a real session (session +
    // user + access token all present) is actually held locally.
    const saasAdminSession = await getCurrentAuthSession();
    if (!saasAdminSession) {
      setCampaignAdminProvisioningMessage(SAAS_ADMIN_SESSION_DISCONNECTED_MESSAGE);
      return;
    }

    const trimmedEmail = email.trim();
    const wasAlreadyProvisioned = campaignDraft.adminProvisioningStatus === "provisioned";
    let refreshContext = workspaceEditingContext;

    campaignAdminProvisioningInFlightRef.current = true;
    setCampaignAdminProvisioningPending(true);
    setCampaignAdminProvisioningMessage(CAMPAIGN_ADMIN_PROVISIONING_MESSAGES.inProgress);
    try {
      const assignmentResult = await provisionWorkspaceMember({
        workspaceId: refreshContext.workspaceId,
        applicationKey: "voiceup",
        role: "campaign_admin",
        email: trimmedEmail,
        assignment: {
          resourceType: "campaign",
          resourceId: campaignDraft.id,
          resourceSlug: campaignDraft.slug
        }
      });

      // Only the email is saved for display/compatibility. The password is never
      // persisted -- Campaign Admin login is verified live against Supabase Auth.
      const provisionedCampaign = applyCampaignAdminProvisioningSuccess(campaignDraft, trimmedEmail);
      const saveProvisionedCampaignState = async () => {
        await Promise.allSettled([...autosavesInFlightRef.current]);
        setRemoteStateLoaded(false);
        const refreshedLoad = await reloadRemoteState(refreshContext);
        const refreshedState = refreshedLoad?.state;
        const refreshedCampaigns = refreshedState?.campaigns ?? [];
        const refreshedCampaign = refreshedCampaigns.find((campaign) => campaign.id === provisionedCampaign.id);
        if (!refreshedLoad || !refreshedState || !refreshedCampaign) {
          throw new Error("Reload the workspace before saving the provisioned Campaign Admin.");
        }
        refreshContext = refreshedLoad.context;
        const updatedProvisionedCampaign = {
          ...refreshedCampaign,
          adminEmail: provisionedCampaign.adminEmail,
          adminPasscode: "",
          adminProvisioningStatus: provisionedCampaign.adminProvisioningStatus
        };
        const updatedCampaigns = refreshedCampaigns.map((campaign) =>
          campaign.id === updatedProvisionedCampaign.id ? updatedProvisionedCampaign : campaign
        );
        await saveRemoteState(refreshContext, createRemoteState({
          ...refreshedState,
          campaigns: updatedCampaigns
        }));
        return { updatedCampaigns, updatedProvisionedCampaign };
      };
      try {
        let savedState;
        try {
          savedState = await saveProvisionedCampaignState();
        } catch (error) {
          if (!(error instanceof WorkspaceSaveError) || error.status !== 409 || error.code !== "workspace_state_conflict") {
            throw error;
          }
          savedState = await saveProvisionedCampaignState();
        }

        setCampaigns(savedState.updatedCampaigns);
        setCampaignDraft(savedState.updatedProvisionedCampaign);
        setWorkspaceEditingContext(refreshContext);
        setRemoteStateLoaded(true);
        addAuditLog(
          "campaign.admin_provisioned",
          `Provisioned Campaign Admin access for "${provisionedCampaign.title}"`,
          provisionedCampaign.id
        );
        setCampaignAdminProvisioningMessage(assignmentResult.authUserAction === "create" ? "Campaign Admin assigned. The recipient must complete secure account verification before signing in." : "Campaign Admin assigned. Existing account credentials are unchanged.");
      } catch (persistError) {
        discardWorkspaceEditingContext(refreshContext);
        setWorkspaceEditingContext(null);
        setRemoteStateLoaded(false);
        const persistFailure =
          persistError instanceof Error ? persistError.message : "Unable to save the updated Campaign Admin state.";
        setCampaignAdminProvisioningMessage(
          `Campaign Admin access was created, but the workspace save failed: ${persistFailure}`
        );
        return;
      }
    } catch (error) {
      if (error instanceof ProvisionWorkspaceMemberError && error.code) {
        // Developer-only observability; never shown to the user and never includes the password.
        console.warn(`Campaign Admin provisioning failed (${error.code}).`);
      }
      const safeMessage = error instanceof Error ? error.message : "Unable to provision Campaign Admin access.";
      setCampaignAdminProvisioningMessage(formatCampaignAdminProvisioningFailure(safeMessage));
      if (!wasAlreadyProvisioned) {
        const failedCampaign = applyCampaignAdminProvisioningFailure(campaignDraft);
        setCampaigns((current) => current.map((c) => (c.id === failedCampaign.id ? failedCampaign : c)));
        setCampaignDraft(failedCampaign);
      }
    } finally {
      setCampaignAdminProvisioningPending(false);
      campaignAdminProvisioningInFlightRef.current = false;
    }
  }


  function createCampaign() {
    if (isCampaignAdminRoute) {
      setBackendMessage("Campaign Admins cannot create campaigns.");
      return;
    }
    const slug = `new-campaign-${Date.now()}`;
    const campaign: Campaign = applyLocationGovernanceToCampaign({
      id: createId("cmp"),
      title: "New Public Campaign",
      slug,
      category: "Civic",
      description: "Describe the public issue, requested action, and why citizens should support it.",
      appealContent:
        "I support this appeal and request the selected authority to take appropriate action for the public cause described in this campaign.",
      authorityTargetLevel: "district",
      authoritySelectionMode: "admin_enforced",
      selectedAuthorityId: "",
      geographyMode: "global",
      campaignScope: "city",
      country: "",
      donationEnabled: false,
      donationLockedBySaas: false,
      donationCaption: "Support this campaign with a voluntary contribution.",
      donationUpiId: "",
      donationQrImage: "",
      donationPaymentDetails: "",
      donationAllowOneTime: true,
      donationAllowRecurring: false,
      state: "",
      district: "",
      block: "",
      panchayat: "",
      location: "City / District / Ward",
      postalCode: "",
      startDate: new Date().toISOString().slice(0, 10),
      endDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      goal: 1000,
      status: "Draft",
      consentText:
        "I consent to this organization storing my details and using them only for this campaign submission.",
      screenOtpEnabled: false,
      smsOtpEnabled: false,
      requiredFields: ["name", "phone"],
      requiredFieldsLockedBySaas: false,
      authorityLockedBySaas: false,
      publishingLockedBySaas: false,
      goalLockedBySaas: false,
      datesLockedBySaas: false,
      maxSignersAllowed: 0,
      maxScansAllowed: 0,
      shareUrl: getCampaignPublicUrl(organization, { slug }),
      adminUrl: getCampaignAdminUrl(organization, { slug }),
      adminEmail: organization.ownerEmail || organization.billingEmail || "",
      // No real Campaign Admin credential is created here. `adminPasscode` is
      // intentionally left blank -- a real Supabase Auth user + workspace/resource
      // assignment must be provisioned explicitly (see `provisionCampaignAdminAccount`)
      // before Campaign Admin login is possible for this campaign.
      adminPasscode: "",
      adminProvisioningStatus: "unprovisioned",
      qrLabel: "VOICEUP-GLOBAL-CAMPAIGN",
      heroImage: "",
      heroImagePosition: "center center",
      heroImageZoom: 120,
      campaignVideoUrl: "",
      socialShareText: "Join this public campaign and add your voice.",
      thankYouMessage:
        "Thank you for signing {{campaign}}. Your voice has been recorded. Track campaign progress here: {{url}}",
      participantUpdateMessage:
        "{{campaign}} update: {{verified}} verified supporters have joined so far. Share this campaign: {{url}}",
      signerLocationRestrictionLevel: "none"
    }, organization);
    setActiveCampaignId("");
    setCampaignDraft(campaign);
    setCampaignFormMode("create");
    setActiveTab("campaigns");
  }

  function cloneCampaign() {
    if (isCampaignAdminRoute) {
      setBackendMessage("Campaign Admins cannot clone campaigns.");
      return;
    }
    if (!campaignDraft) return;
    const sourceSlug = campaignDraft.slug.trim() || `campaign-${Date.now()}`;
    const slug = `${sourceSlug}-copy-${Date.now()}`;
    const clonedCampaign: Campaign = applyLocationGovernanceToCampaign({
      ...campaignDraft,
      campaignMedia: undefined,
      id: createId("cmp"),
      title: `Copy of ${campaignDraft.title || "Untitled campaign"}`,
      slug,
      status: "Draft",
      shareUrl: getCampaignPublicUrl(organization, { slug }),
      adminUrl: getCampaignAdminUrl(organization, { slug }),
      clonedFromCampaignId: campaignDraft.id,
      archivedAt: undefined
    }, organization);
    setCampaignDraft(clonedCampaign);
    setCampaignFormMode("create");
    setActiveTab("campaigns");
    addAuditLog("campaign.cloned", `Prepared clone draft from "${campaignDraft.title}"`, campaignDraft.id);
    showToast("Campaign cloned", "Review the cloned draft, then create it as a new campaign.");
  }

  function archiveCampaign() {
    if (isCampaignAdminRoute) {
      setBackendMessage("Campaign Admins cannot archive campaigns.");
      return;
    }
    if (!campaignDraft) return;
    const isExistingCampaign = campaigns.some((campaign) => campaign.id === campaignDraft.id);
    if (!isExistingCampaign || campaignFormMode === "create") {
      showToast("Archive unavailable", "Create or save this campaign before archiving it.");
      return;
    }
    const archivedCampaign = applyLocationGovernanceToCampaign({
      ...campaignDraft,
      status: "Closed" as const,
      archivedAt: new Date().toISOString(),
      shareUrl: getCampaignPublicUrl(organization, campaignDraft),
      adminUrl: getCampaignAdminUrl(organization, campaignDraft)
    }, organization);
    setCampaigns((current) =>
      current.map((campaign) => (campaign.id === archivedCampaign.id ? archivedCampaign : campaign))
    );
    setCampaignDraft(archivedCampaign);
    setCampaignFormMode("edit");
    setActiveCampaignId(archivedCampaign.id);
    addAuditLog("campaign.archived", `Archived campaign "${archivedCampaign.title}"`, archivedCampaign.id);
    showToast("Campaign archived", "The campaign was marked Closed and remains available in the workspace.");
  }

  function deleteCampaign() {
    if (isCampaignAdminRoute) {
      setBackendMessage("Campaign Admins cannot delete campaigns.");
      return;
    }
    if (!activeCampaign || campaignFormMode === "create") return;
    const deletedCampaignId = activeCampaign.id;
    const deletedCampaignTitle = activeCampaign.title || "Untitled campaign";
    const remainingCampaigns = campaigns.filter((campaign) => campaign.id !== deletedCampaignId);
    const nextActiveCampaign = remainingCampaigns[0] ?? null;

    setCampaigns(remainingCampaigns);
    setSigners((current) => current.filter((signer) => signer.campaignId !== deletedCampaignId));
    setScanItems((current) => current.filter((item) => item.campaignId !== deletedCampaignId));
    setActiveCampaignId(nextActiveCampaign?.id ?? "");
    setCampaignDraft(nextActiveCampaign);
    setCampaignFormMode("edit");
    setActiveTab("dashboard");
    showToast("Campaign deleted", `Deleted campaign "${deletedCampaignTitle}" from this workspace.`);
  }

  function refreshCampaignStudioPublication(campaignId: string) {
    if (!isCampaignAdminRoute) {
      const context = workspaceEditingContext;
      if (!context || campaignSaveInFlightRef.current) return;
      campaignSaveInFlightRef.current = true;
      void Promise.allSettled([...autosavesInFlightRef.current]).then(() => reloadRemoteState(context)).then(refreshed => {
        const refreshedState = refreshed?.state;
        if (!refreshed || !refreshedState || refreshed.context.workspaceId !== context.workspaceId || getCurrentWorkspaceId() !== context.workspaceId) return;
        setCampaigns(refreshedState.campaigns);
        setOrganization(refreshedState.organization);
        setWorkspaceEditingContext(refreshed.context);
        setCampaignDraft(current => current?.id === campaignId
          ? refreshedState.campaigns.find(campaign => campaign.id === campaignId) ?? current : current);
        setPlatformCatalogRefreshRevision(current => current + 1);
      }).catch(() => setBackendMessage(cp2Translation.t("cp2Functional.saveFailed")))
        .finally(() => { campaignSaveInFlightRef.current = false; });
      return;
    }
    if (!activeCampaign || activeCampaign.id !== campaignId) return;
    void loadPublicCampaign(activeCampaign.slug).then(result => {
      if (result?.campaign.id !== campaignId) return;
      setCampaigns(current => current.map(campaign => campaign.id === campaignId
        ? { ...campaign, ...result.campaign, studioPolicy: result.campaign.studioPolicy } : campaign));
      setCampaignDraft(current => current?.id === campaignId
        ? { ...current, ...result.campaign, studioPolicy: result.campaign.studioPolicy } : current);
    }).catch(() => setBackendMessage(cp2Translation.t("cp2Functional.saveFailed")));
  }

  function publishCampaign() {
    if (!campaignDraft) return;
    if (isBackendConfigured) return;
    if (campaignDraft.publishingLockedBySaas && isCampaignAdminRoute) {
      setBackendMessage("Publishing is locked for this campaign.");
      return;
    }
    const blockReason = getPublishCampaignBlockReason(campaignDraft, organization, campaigns);
    if (blockReason) {
      setBackendMessage(blockReason);
      if (canAccessPlatformAdmin) {
        setActiveTab("saas");
      }
      return;
    }
    if (organization.subscriptionStatus === "Trial" && !organization.trialEndsAt) {
      setOrganization({ ...organization, trialEndsAt: getTomorrowDate() });
    }
    const governedPublishedCampaign = applyLocationGovernanceToCampaign({
      ...campaignDraft,
      status: "Published" as const,
      shareUrl: getCampaignPublicUrl(organization, campaignDraft),
      adminUrl: getCampaignAdminUrl(organization, campaignDraft)
    }, organization);
    const isExistingCampaign = campaigns.some((campaign) => campaign.id === governedPublishedCampaign.id);
    const isCreateCommit = campaignFormMode === "create" || !isExistingCampaign;
    const publishedCampaign = isCreateCommit
      ? prepareUniqueCampaignCommit(governedPublishedCampaign, campaigns, organization)
      : governedPublishedCampaign;
    setCampaignDraft(publishedCampaign);
    setCampaigns((current) => {
      if (isCreateCommit) {
        return [...current, publishedCampaign];
      }
      return current.map((c) => (c.id === publishedCampaign.id ? publishedCampaign : c));
    });
    setActiveCampaignId(publishedCampaign.id);
    setCampaignFormMode("edit");
    addAuditLog("campaign.published", `Published campaign "${publishedCampaign.title}"`, publishedCampaign.id);
  }

  async function submitPublicSignature(event: FormEvent) {
    event.preventDefault();
    const identityGeneration = publicSigningIdentityGenerationRef.current;
    const form = event.currentTarget as HTMLFormElement;
    if (!activeCampaign) {
      setPublicMessage("Create and publish a campaign before collecting signatures.");
      return;
    }
    const signingBlockReason = getSigningBlockReason(activeCampaign, organization, signers);
    if (signingBlockReason) { setPublicMessage(signingBlockReason); return; }
    if (getMonthlySignerCount(signers) >= getEffectiveSignatureLimit(organization)) {
      setPublicMessage("This campaign owner has reached the available signature credits. Please ask them to upgrade or recharge.");
      return;
    }
    if (
      activeCampaign.maxSignersAllowed > 0 &&
      getCampaignSigners(activeCampaign.id, signers).length >= activeCampaign.maxSignersAllowed
    ) {
      setPublicMessage("This campaign has reached its signer limit.");
      return;
    }
    const directParticipation = resolveCampaignVerificationPolicy(activeCampaign).direct;
    const publicVerificationComplete = directParticipation || Boolean(
      publicForm.otpVerificationToken &&
      (publicForm.otpVerified || publicForm.verificationMethod === "screen_otp")
    );
    if (!publicVerificationComplete) {
      setPublicMessage("Please complete verification before signing.");
      return;
    }
    if (isBackendConfigured && !publicForm.otpVerificationToken && !directParticipation) {
      publicSigningSubmissionRef.current = null;
      setPublicForm((current) => clearPublicSigningOtpState(current));
      setOtpCode("");
      setOtpInput("");
      setPublicOtpExpiresAt(0);
      setLastPublicOtpVerificationToken("");
      setPublicMessage("Your verification expired. Request a new code and verify again.");
      return;
    }
    const hasAppealConsent = Boolean(
      (form.elements.namedItem("supportAppealConsent") as HTMLInputElement | null)?.checked
    );
    const hasCampaignConsent = Boolean(
      (form.elements.namedItem("campaignConsent") as HTMLInputElement | null)?.checked
    );
    const hasCommunicationConsent = Boolean(
      (form.elements.namedItem("campaignCommunicationConsent") as HTMLInputElement | null)?.checked
    );
    if (!hasAppealConsent || !hasCampaignConsent) {
      setPublicMessage("consent_required");
      return;
    }
    const restrictedPublicForm = applySignerLocationRestriction(activeCampaign, publicForm, organization);
    if (!isWithinLocationRestriction(activeCampaign, restrictedPublicForm, organization)) {
      setPublicMessage("Your selected location is outside this campaign's restricted signing area.");
      return;
    }
    const requiredFields = activeCampaign.requiredFields ?? [];
    const phaseOneEmail = restrictedPublicForm.email.trim();
    if (
      isGoudhanProductionCampaign(activeCampaign, organization) &&
      !isValidPublicSignerEmail(phaseOneEmail)
    ) {
      setPublicMessage("Enter a valid email address to sign this campaign.");
      return;
    }
    const missingRequiredField = requiredFields.find(
      (field) => !restrictedPublicForm[field]?.trim()
    );
    if (missingRequiredField) {
      setPublicMessage(`${signerFieldLabel(missingRequiredField)} is required to sign this campaign.`);
      return;
    }
    if (authorities.some((item) => item.constituencyCode)) await loadElectoralResolver();
    const signerAuthority = getSignerSelectedAuthority(
      activeCampaign,
      restrictedPublicForm.selectedAuthorityId,
      authorities,
      { district: restrictedPublicForm.district, block: restrictedPublicForm.block }
    );
    if (!signerAuthority.id && addressesOwnMla(activeCampaign, authorities)) {
      setPublicMessage("Choose your Assembly constituency, so that your appeal goes to your own MLA.");
      return;
    }
    const referralInput = restrictedPublicForm.referredByPhoneOrCode?.trim() ?? "";
    const localReferrer = isBackendConfigured
      ? undefined
      : findReferrer(campaignSigners, activeCampaign.id, referralInput);
    if (!isBackendConfigured && referralInput && !localReferrer) {
      setPublicMessage("Referring supporter could not be confirmed. Remove the referral or enter a verified supporter number/code.");
      return;
    }
    if (localReferrer && localReferrer.phone.replace(/\D/g, "") === restrictedPublicForm.phone.replace(/\D/g, "")) {
      setPublicMessage("You cannot refer yourself. Remove the referral or enter another verified supporter.");
      return;
    }
    const referredBy = localReferrer ? getSupporterReferralCode(localReferrer) : "";
    const signerReferralCode = createReferralCode(
      activeCampaign.id,
      restrictedPublicForm.phone || restrictedPublicForm.email || restrictedPublicForm.name || `${Date.now()}`
    );
    if (isBackendConfigured) {
      try {
        const signerPayload = {
          ...restrictedPublicForm,
          selectedAuthorityId: signerAuthority.id,
          selectedAuthorityName: signerAuthority.name,
          referralCode: signerReferralCode,
          referredBy,
          referredByPhoneOrCode: referralInput,
          referralSource: referralInput ? restrictedPublicForm.referralSource ?? "manual" : undefined
        };
        const consentTemplate = buildPublicWebConsentPayload(activeCampaign.consentText ?? "");
        const submissionAttempt = createPublicSigningSubmissionAttempt(
          publicSigningSubmissionRef.current ?? (typeof window !== "undefined"
            ? readPublicSigningAttempt(window.sessionStorage, { campaignId: activeCampaign.id, slug: publicParticipationSlug })
            : null),
          {
            campaignId: activeCampaign.id,
            slug: publicParticipationSlug,
            action: "submit_support",
            signer: signerPayload,
            consent: {
              consentAccepted: consentTemplate.consentAccepted,
              consentText: consentTemplate.consentText,
              consentVersion: consentTemplate.consentVersion,
              consentSource: consentTemplate.consentSource
            },
            communicationConsent: hasCommunicationConsent
          },
          () => createPublicParticipationIdempotencyKey("support")
        );
        publicSigningSubmissionRef.current = submissionAttempt;
        if (typeof window !== "undefined") {
          writePublicSigningAttempt(window.sessionStorage, { campaignId: activeCampaign.id, slug: publicParticipationSlug }, submissionAttempt);
        }
        const consentPayload = {
          ...consentTemplate,
          consentAcceptedAt: submissionAttempt.consentAcceptedAt
        };
        const result = await submitPublicSignatureSecure(
          publicParticipationSlug,
          signerPayload,
          consentPayload,
          hasCommunicationConsent,
          submissionAttempt.idempotencyKey
        );
        if (identityGeneration !== publicSigningIdentityGenerationRef.current) return;
        publicSigningSubmissionRef.current = null;
        if (typeof window !== "undefined") {
          clearPublicSigningAttempt(window.sessionStorage, { campaignId: activeCampaign.id, slug: publicParticipationSlug });
        }
        if (typeof window !== "undefined" && publicSigningCampaignRef.current) {
          clearPublicSigningJourney(window.sessionStorage, publicSigningCampaignRef.current);
        }
        setPublicForm(blankSigner);
        setOtpCode("");
        setOtpInput("");
        setOtpMessage("");
        setPublicOtpExpiresAt(0);
        if (result.outcome === "screen_submission_received") {
          setLastPublicOtpVerificationToken("");
          setLastSignedSigner(null);
          setLinkedSupporterAccount(null);
          setSupporterAccountClaimGrant(null);
          setPublicMovementRequests([]);
          setPublicMovementRequestsError("");
          setPublicMessage("screen_submission_received");
          return true;
        }
        setLastPublicOtpVerificationToken(signerPayload.otpVerificationToken);
        setLastSignedSigner(result.signer);
        setLinkedSupporterAccount(null);
        setSupporterAccountClaimGrant(
          isSupporterClaimGrant(result.supporterAccountClaimGrant)
            ? result.supporterAccountClaimGrant
            : null
        );
        setPublicMovementRequests([]);
        setPublicMovementRequestsError("");
        if (result.signer.status !== "duplicate") {
          recordGrowthLifecycle(
            result.signer.referredBy || result.signer.referredByPhoneOrCode ? "referral_signed" : "supporter_signed",
            result.signer,
            [result.signer, ...campaignSigners.filter((signer) => signer.id !== result.signer.id)]
          );
        }
        setPublicCampaignPayload((current) =>
          current?.campaign.id === activeCampaign.id
            ? { ...current, metrics: result.metrics }
            : current
        );
        setPublicMessage(result.message);
        return result.signer;
      } catch (error) {
        if (identityGeneration !== publicSigningIdentityGenerationRef.current) return;
        if (error instanceof PublicSignatureSubmissionError && error.code === "consent_required") {
          setPublicMessage("consent_required");
          return;
        }
        if (
          error instanceof PublicSignatureSubmissionError &&
          (error.code === "screen_verification_existing_supporter" ||
            error.code === "campaign_phone_duplicate")
        ) {
          publicSigningSubmissionRef.current = null;
          if (typeof window !== "undefined") {
            clearPublicSigningAttempt(window.sessionStorage, { campaignId: activeCampaign.id, slug: publicParticipationSlug });
          }
          setPublicMessage("existing_supporter_duplicate");
          return;
        }
        if (
          error instanceof PublicSignatureSubmissionError &&
          (error.code === "otp_verification_required" || error.code === "invalid_idempotency_key")
        ) {
          publicSigningSubmissionRef.current = null;
          if (typeof window !== "undefined") {
            clearPublicSigningAttempt(window.sessionStorage, { campaignId: activeCampaign.id, slug: publicParticipationSlug });
          }
          setPublicForm((current) => clearPublicSigningOtpState(current));
          setOtpCode("");
          setOtpInput("");
          setOtpMessage("");
          setPublicOtpExpiresAt(0);
          setLastPublicOtpVerificationToken("");
        }
        setPublicMessage(
          error instanceof PublicSignatureSubmissionError
            ? formatPublicSigningBackendError(error)
            : "Signature submission failed. Please retry."
        );
      }
      return;
    }
    const consentPayload = buildPublicWebConsentPayload(activeCampaign.consentText ?? "");
    const signer = makePublicSigner(
      activeCampaign.id,
      {
        ...restrictedPublicForm,
        selectedAuthorityId: signerAuthority.id,
        selectedAuthorityName: signerAuthority.name,
        referralCode: signerReferralCode,
        referredBy,
        referredByPhoneOrCode: referralInput,
        referralSource: referralInput ? restrictedPublicForm.referralSource ?? "manual" : undefined,
        comment: `Accepted published appeal to ${signerAuthority.name}: ${activeCampaign.appealContent || activeCampaign.description}`
      },
      campaignSigners
    );
      signer.consentAccepted = true;
      signer.consentTextSnapshot = consentPayload.consentText;
      signer.consentVersion = consentPayload.consentVersion;
      signer.consentAcceptedAt = consentPayload.consentAcceptedAt;
      signer.consentSource = consentPayload.consentSource;
      signer.consentCampaignId = activeCampaign.id;
      signer.consentWorkspaceId = getCurrentWorkspaceId();
      signer.consentEvidence = {
        accepted: true,
        textSnapshot: consentPayload.consentText,
        version: consentPayload.consentVersion,
        acceptedAt: consentPayload.consentAcceptedAt,
        source: consentPayload.consentSource,
        campaignId: activeCampaign.id,
        workspaceId: getCurrentWorkspaceId()
      };
    const nextSigners = [signer, ...signers.filter((item) => item.id !== signer.id)];
    setSigners(nextSigners);
    if (signer.status !== "duplicate") {
      recordGrowthLifecycle(
        signer.referredBy || signer.referredByPhoneOrCode ? "referral_signed" : "supporter_signed",
        signer,
        nextSigners
      );
    }
    addAuditLog("campaign.signed", `${signer.name} signed "${activeCampaign.title}"`, activeCampaign.id);
    setPublicForm(blankSigner);
    publicSigningSubmissionRef.current = null;
    setOtpCode("");
    setOtpInput("");
    setOtpMessage("");
    setPublicOtpExpiresAt(0);
    setLastPublicOtpVerificationToken("");
    setLastSignedSigner(signer);
    setSupporterAccountClaimGrant(null);
    setLinkedSupporterAccount(null);
    setPublicMessage(
      signer.status === "duplicate"
        ? "Thanks. This looks like a duplicate, so it was sent to review."
        : "Thank you. Your signature has been recorded."
    );
    return signer;
  }

  function startNewPublicSigningJourney() {
    publicSigningIdentityGenerationRef.current += 1;
    publicSigningSubmissionRef.current = null;
    publicSupporterLookupGenerationRef.current += 1;
    publicSupporterLookupRef.current = null;
    if (typeof window !== "undefined" && publicSigningCampaignRef.current) {
      clearPublicSigningJourney(window.sessionStorage, publicSigningCampaignRef.current);
    }
    setPublicForm((current) => ({
      ...blankSigner,
      referredByPhoneOrCode: current.referredByPhoneOrCode,
      referralSource: current.referralSource
    }));
    setPublicMessage("");
    setOtpCode("");
    setOtpInput("");
    setOtpMessage("");
    setPublicOtpExpiresAt(0);
    setLastPublicOtpVerificationToken("");
    setLastSignedSigner(null);
    setSupporterAccountClaimGrant(null);
    setLinkedSupporterAccount(null);
    publicMovementRequestLoadGenerationRef.current += 1;
    publicMovementRequestLoadRef.current = null;
    setPublicMovementRequests([]);
    setPublicMovementRequestsLoading(false);
    setPublicMovementRequestsError("");
  }

  async function sendOtp(method?: "screen_otp" | "phone_otp") {
    const identityGeneration = publicSigningIdentityGenerationRef.current;
    const phone = publicForm.phone.trim();
    if (!phone) { setOtpMessage("Enter phone number before requesting OTP."); return false; }
    publicSigningSubmissionRef.current = null;
    publicSupporterLookupGenerationRef.current += 1;
    publicSupporterLookupRef.current = null;
    if (typeof window !== "undefined" && publicSigningCampaignRef.current) {
      clearPublicSigningJourney(window.sessionStorage, publicSigningCampaignRef.current);
    }
    setPublicForm((current) => clearPublicSigningOtpState(current));
    setOtpCode("");
    setOtpInput("");
    setPublicOtpExpiresAt(0);
    setLastPublicOtpVerificationToken("");
    publicMovementRequestLoadGenerationRef.current += 1;
    publicMovementRequestLoadRef.current = null;
    setPublicMovementRequests([]);
    setPublicMovementRequestsLoading(false);
    setPublicMovementRequestsError("");
    setOtpMessage("Requesting verification code...");
    try {
      const result = await requestPublicOtp(phone, "public-signing", {
        slug: isGoudhanProductionCampaign(activeCampaign, organization)
          ? GOUDHAN_CAMPAIGN_SLUG
          : publicParticipationSlug,
        campaignId: activeCampaign?.id ?? "",
        verificationMethod: method
      });
      if (identityGeneration !== publicSigningIdentityGenerationRef.current) return false;
      const otp = result.screenOtp ?? result.otp;
      setPublicOtpExpiresAt(Date.now() + 10 * 60 * 1000);
      setOtpCode(otp ?? "");
      setPublicForm((current) => current.phone.trim() === phone
        ? {
            ...current,
            otpVerified: false,
            verificationMethod: result.verificationMethod,
            phoneOwnershipVerified: false,
            emailOwnershipVerified: false,
            otpChallengeId: result.challengeId,
            otpVerificationToken: ""
          }
        : current
      );
      setOtpMessage(
        result.screenOtp
          ? `Verification code: ${result.screenOtp}`
          : result.message
      );
      return true;
    } catch (error) {
      if (identityGeneration !== publicSigningIdentityGenerationRef.current) return false;
      setPublicForm((current) => clearPublicSigningOtpState(current));
      setPublicOtpExpiresAt(0);
      setOtpMessage(
        error instanceof PublicSignatureSubmissionError
          ? formatPublicSigningBackendError(error)
          : "Verification code could not be sent. Please retry."
      );
      return false;
    }
  }

  async function resolveVerifiedPublicSupporter(
    phone: string,
    verificationToken: string
  ): Promise<PublicSigningVerificationOutcome> {
    if (!isBackendConfigured || !activeCampaign?.slug || !verificationToken) {
      return "lookup_unavailable";
    }
    const key = `${activeCampaign.id}:${phone}:${verificationToken}`;
    const existing = publicSupporterLookupRef.current;
    const withTimeout = async (promise: Promise<PublicSigningVerificationOutcome>) => {
      let timeoutId = 0;
      try {
        return await Promise.race([
          promise,
          new Promise<PublicSigningVerificationOutcome>((resolve) => {
            timeoutId = window.setTimeout(() => resolve("lookup_unavailable"), 12_000);
          })
        ]);
      } finally {
        window.clearTimeout(timeoutId);
      }
    };
    if (existing?.key === key) return withTimeout(existing.promise);

    const generation = ++publicSupporterLookupGenerationRef.current;
    const lookup = (async (): Promise<PublicSigningVerificationOutcome> => {
      try {
        const resumed = await mutatePublicParticipation({
          slug: publicParticipationSlug,
          action: "resume_verified_supporter",
          phone,
          otpVerificationToken: verificationToken,
          idempotencyKey: createPublicParticipationIdempotencyKey("resume")
        });
        if (generation !== publicSupporterLookupGenerationRef.current) return "stale";
        if (!resumed.signer) return "new_supporter";

        const restoredSigner = resumed.signer;
        setPublicForm((current) => {
          if (current.phone.trim() !== phone) return current;
          const restored = Object.fromEntries(
            Object.keys(blankSigner)
              .filter((field) => field in restoredSigner)
              .map((field) => [field, restoredSigner[field as keyof Signer]])
          );
          return {
            ...current,
            ...restored,
            phone,
            otpVerified: true,
            phoneOwnershipVerified: true,
            otpChallengeId: current.otpChallengeId,
            otpVerificationToken: verificationToken
          };
        });
        setPublicCampaignPayload((current) =>
          current?.campaign.id === activeCampaign.id
            ? { ...current, metrics: resumed.metrics }
            : current
        );
        if (restoredSigner.status !== "verified") {
          setPublicMovementRequests([]);
          return "new_supporter";
        }
        setLastSignedSigner(restoredSigner);
        void hydratePublicMovementRequests(phone, verificationToken);
        return "returning_supporter";
      } catch (error) {
        if (generation !== publicSupporterLookupGenerationRef.current) return "stale";
        if (
          error instanceof PublicSignatureSubmissionError &&
          error.code === "idempotency_conflict"
        ) {
          return "secure_access_required";
        }
        return "lookup_unavailable";
      }
    })();
    publicSupporterLookupRef.current = { key, promise: lookup };
    void lookup.finally(() => {
      if (publicSupporterLookupRef.current?.promise === lookup) {
        publicSupporterLookupRef.current = null;
      }
    });
    return withTimeout(lookup);
  }

  async function retryVerifiedPublicSupporterLookup(): Promise<PublicSigningVerificationOutcome> {
    if (
      !publicForm.phoneOwnershipVerified ||
      publicForm.verificationMethod === "screen_otp" ||
      !publicForm.otpVerificationToken
    ) {
      return "secure_access_required";
    }
    return resolveVerifiedPublicSupporter(
      publicForm.phone.trim(),
      publicForm.otpVerificationToken
    );
  }

  async function verifyOtp(): Promise<PublicSigningVerificationOutcome> {
    const identityGeneration = publicSigningIdentityGenerationRef.current;
    const phone = publicForm.phone.trim();
    if (!publicForm.otpChallengeId) {
      setOtpMessage("Request a verification code first.");
      return "verification_failed";
    }
    if (!otpInput.trim()) {
      setOtpMessage("Enter the verification code.");
      return "verification_failed";
    }
    setOtpMessage("Completing verification...");
    try {
      const result = await verifyPublicOtp(
        publicForm.otpChallengeId,
        phone,
        otpInput,
        "public-signing",
        {
          slug: publicParticipationSlug,
          campaignId: activeCampaign?.id ?? ""
        }
      );
      if (identityGeneration !== publicSigningIdentityGenerationRef.current) return "stale";
      setOtpCode("");
      setPublicOtpExpiresAt(0);
      setLastPublicOtpVerificationToken(result.verificationToken);
      setPublicForm((current) => current.phone.trim() === phone
        ? {
            ...current,
            otpVerified: result.phoneOwnershipVerified === true,
            verificationMethod: result.verificationMethod,
            phoneOwnershipVerified: result.phoneOwnershipVerified === true,
            emailOwnershipVerified: false,
            otpVerificationToken: result.verificationToken
          }
        : current
      );
      setOtpMessage("");
      setPublicMessage("");
      if (result.verificationMethod === "screen_otp") {
        // Screen OTP authorizes a new signing attempt, never phone ownership or account recovery.
        // The server rejects existing supporters and unbound post-sign mutations.
        return "new_supporter";
      }
      if (result.phoneOwnershipVerified !== true) {
        return "secure_access_required";
      }
      return resolveVerifiedPublicSupporter(phone, result.verificationToken);
    } catch (error) {
      if (identityGeneration !== publicSigningIdentityGenerationRef.current) return "stale";
      const message =
        error instanceof PublicSignatureSubmissionError
          ? formatPublicSigningBackendError(error)
          : "Verification failed. Please retry.";
      if (
        /expir|challenge not found/i.test(message) ||
        (
          error instanceof PublicSignatureSubmissionError &&
          (error.code === "otp_verification_required" || error.code === "invalid_idempotency_key")
        )
      ) {
        publicSigningSubmissionRef.current = null;
        setPublicForm((current) => clearPublicSigningOtpState(current));
        setOtpCode("");
        setOtpInput("");
        setPublicOtpExpiresAt(0);
        setLastPublicOtpVerificationToken("");
      }
      setOtpMessage(message);
      return "verification_failed";
    }
  }

  async function saveVerifiedPublicDraft() {
    // An unbound screen-OTP challenge can only submit support, not save a draft.
    if (publicForm.verificationMethod === "screen_otp") return;
    if (!isBackendConfigured || !activeCampaign || !publicParticipationSlug || !publicForm.otpVerificationToken) return;
    try {
      const saved = await mutatePublicParticipation({
        slug: publicParticipationSlug,
        action: "save_draft",
        phone: publicForm.phone,
        otpVerificationToken: publicForm.otpVerificationToken,
        idempotencyKey: createPublicParticipationIdempotencyKey("draft"),
        payload: {
          profile: {
            name: publicForm.name,
            email: publicForm.email,
            whatsappNumber: publicForm.whatsappNumber,
            telegramHandle: publicForm.telegramHandle,
            selectedAuthorityId: publicForm.selectedAuthorityId,
            selectedAuthorityName: publicForm.selectedAuthorityName,
            country: publicForm.country,
            state: publicForm.state,
            district: publicForm.district,
            block: publicForm.block,
            panchayat: publicForm.panchayat,
            address: publicForm.address,
            postalCode: publicForm.postalCode,
            locationReference: publicForm.locationReference,
            comment: publicForm.comment,
            referredBy: publicForm.referredBy,
            referredByPhoneOrCode: publicForm.referredByPhoneOrCode,
            referralSource: publicForm.referralSource,
            ...(normalizeReferralCode(publicForm.referralCode)
              ? { referralCode: normalizeReferralCode(publicForm.referralCode) }
              : {})
          },
          baseUpdatedAt: lastSignedSigner?.profileUpdatedAt ?? lastSignedSigner?.draftUpdatedAt
        }
      });
      if (saved.signer?.status === "verified") setLastSignedSigner(saved.signer);
    } catch (error) {
      if (
        error instanceof PublicSignatureSubmissionError &&
        (error.code === "otp_verification_required" || error.code === "invalid_idempotency_key")
      ) {
        publicSigningSubmissionRef.current = null;
        setPublicForm((current) => clearPublicSigningOtpState(current));
        setOtpCode("");
        setOtpInput("");
        setOtpMessage("");
        setPublicOtpExpiresAt(0);
        setLastPublicOtpVerificationToken("");
      }
      setPublicMessage(
        error instanceof PublicSignatureSubmissionError
          ? formatPublicSigningBackendError(error)
          : "Verified draft could not be saved."
      );
    }
  }

  async function updatePublicCommunicationConsent(granted: boolean) {
    if (!isBackendConfigured || !activeCampaign || !publicParticipationSlug || !publicForm.otpVerificationToken) return;
    if (publicForm.verificationMethod === "screen_otp" && !lastSignedSigner) return;
    const policy = buildPublicWebConsentPayload(activeCampaign.consentText ?? "");
    try {
      await mutatePublicParticipation({
        slug: publicParticipationSlug,
        action: "record_consents",
        phone: publicForm.phone,
        otpVerificationToken: publicForm.otpVerificationToken,
        idempotencyKey: createPublicParticipationIdempotencyKey("consent"),
        payload: {
          consents: {
            campaignCommunication: {
              granted,
              version: policy.consentVersion,
              policyId: policy.consentVersion
            }
          }
        }
      });
    } catch (error) {
      if (
        error instanceof PublicSignatureSubmissionError &&
        (error.code === "otp_verification_required" || error.code === "invalid_idempotency_key")
      ) {
        publicSigningSubmissionRef.current = null;
        setPublicForm((current) => clearPublicSigningOtpState(current));
        setOtpCode("");
        setOtpInput("");
        setOtpMessage("");
        setPublicOtpExpiresAt(0);
        setLastPublicOtpVerificationToken("");
      }
      setPublicMessage(
        error instanceof PublicSignatureSubmissionError
          ? formatPublicSigningBackendError(error)
          : "Communication preference could not be saved."
      );
    }
  }

  async function submitPublicCoordinatorApplication() {
    if (!isBackendConfigured || !activeCampaign || !publicParticipationSlug || !lastSignedSigner || !lastPublicOtpVerificationToken) {
      setPublicMessage("Verify your phone and complete support before applying.");
      return;
    }
    const policy = buildPublicWebConsentPayload(activeCampaign.consentText ?? "");
    try {
      const application = await mutatePublicParticipation({
        slug: publicParticipationSlug,
        action: "submit_coordinator_application",
        phone: lastSignedSigner.phone,
        otpVerificationToken: lastPublicOtpVerificationToken,
        idempotencyKey: createPublicParticipationIdempotencyKey("coordinator-application"),
        payload: {
          application: {
            requestedLevel: "field_coordinator",
            requestedGeography: {
              country: lastSignedSigner.country ?? "",
              state: lastSignedSigner.state,
              district: lastSignedSigner.district,
              block: lastSignedSigner.block,
              panchayat: lastSignedSigner.panchayat
            },
            requestedLocationReference: lastSignedSigner.locationReference ?? null,
            experience: "",
            availability: "",
            coordinatorConsent: {
              granted: true,
              version: policy.consentVersion,
              policyId: policy.consentVersion
            }
          }
        }
      });
      if (application.signer) setLastSignedSigner(application.signer);
      setPublicMessage(application.message);
    } catch (error) {
      setPublicMessage(
        error instanceof PublicSignatureSubmissionError
          ? formatPublicSigningBackendError(error)
          : "Coordinator application could not be submitted."
      );
    }
  }

  async function hydratePublicMovementRequests(
    phone: string,
    verificationToken: string,
    force = false
  ): Promise<PublicParticipationRequest[]> {
    if (!isBackendConfigured || !activeCampaign || !publicParticipationSlug) {
      return [];
    }
    const key = `${activeCampaign.id}:${phone}:${verificationToken}`;
    if (!force && publicMovementRequestLoadRef.current?.key === key) {
      return publicMovementRequestLoadRef.current.promise;
    }

    const generation = publicMovementRequestLoadGenerationRef.current + 1;
    publicMovementRequestLoadGenerationRef.current = generation;
    setPublicMovementRequestsLoading(true);
    setPublicMovementRequestsError("");
    const promise = readOwnParticipationRequests({
      slug: publicParticipationSlug,
      phone,
      otpVerificationToken: verificationToken
    });
    publicMovementRequestLoadRef.current = { key, promise };

    try {
      const requests = await promise;
      if (publicMovementRequestLoadGenerationRef.current === generation) {
        setPublicMovementRequests(requests);
      }
      return requests;
    } catch (error) {
      if (publicMovementRequestLoadGenerationRef.current === generation) {
        setPublicMovementRequestsError(
          error instanceof PublicSignatureSubmissionError && error.code
            ? error.code
            : "request_read_failed"
        );
      }
      return [];
    } finally {
      if (publicMovementRequestLoadGenerationRef.current === generation) {
        setPublicMovementRequestsLoading(false);
      }
      if (publicMovementRequestLoadRef.current?.promise === promise) {
        publicMovementRequestLoadRef.current = null;
      }
    }
  }

  async function refreshPublicMovementRequests() {
    if (!lastSignedSigner || !lastPublicOtpVerificationToken) return;
    await hydratePublicMovementRequests(
      lastSignedSigner.phone,
      lastPublicOtpVerificationToken,
      true
    );
  }

  async function submitPublicMovementRequest(
    request: ParticipationRequestSubmission,
    idempotencyKey: string
  ): Promise<PublicParticipationRequest> {
    const identityGeneration = publicSigningIdentityGenerationRef.current;
    if (
      !isBackendConfigured
      || !activeCampaign
      || !publicParticipationSlug
      || !lastSignedSigner
      || !lastPublicOtpVerificationToken
    ) {
      const message = "Verify your phone and complete support before applying.";
      setPublicMessage(message);
      throw new Error(message);
    }
    try {
      const result = await submitParticipationRequest({
        slug: publicParticipationSlug,
        phone: lastSignedSigner.phone,
        otpVerificationToken: lastPublicOtpVerificationToken,
        idempotencyKey,
        request
      });
      if (identityGeneration !== publicSigningIdentityGenerationRef.current) {
        throw new Error("signing_identity_changed");
      }
      setPublicMessage(result.message);
      const publicRequest = toPublicParticipationRequest(result.request, activeCampaign);
      setPublicMovementRequests((current) => [
        publicRequest,
        ...current.filter(
          (item) => item.id !== publicRequest.id && item.requestType !== publicRequest.requestType
        )
      ]);
      return publicRequest;
    } catch (error) {
      if (identityGeneration !== publicSigningIdentityGenerationRef.current) throw error;
      if (
        error instanceof PublicSignatureSubmissionError
        && (error.code === "otp_verification_required" || error.code === "invalid_idempotency_key")
      ) {
        publicSigningSubmissionRef.current = null;
        setPublicForm((current) => clearPublicSigningOtpState(current));
        setOtpCode("");
        setOtpInput("");
        setOtpMessage("");
        setPublicOtpExpiresAt(0);
        setLastPublicOtpVerificationToken("");
      }
      setPublicMessage(
        error instanceof PublicSignatureSubmissionError
          ? formatPublicSigningBackendError(error)
          : "Your application could not be submitted. Please retry."
      );
      throw error;
    }
  }

  async function uploadLastSupporterPhoto(file: File) {
    if (!activeCampaign || !lastSignedSigner || lastSignedSigner.campaignId !== activeCampaign.id) {
      throw new Error("Complete signing before adding an optional photo.");
    }
    if (!lastPublicOtpVerificationToken) {
      throw new Error("Verify your phone again before adding a private photo.");
    }
    const result = await uploadPublicSupporterPhoto({
      slug: publicParticipationSlug,
      supporterId: lastSignedSigner.id,
      phone: lastSignedSigner.phone,
      otpVerificationToken: lastPublicOtpVerificationToken,
      file
    });
    setLastSignedSigner(result.signer);
    setPublicMessage(result.message);
  }

  async function uploadScan(file: File, metadata?: ScanCaptureMetadata): Promise<boolean> {
    if (!activeCampaign) { setScanMessage("Create a campaign before uploading scanned signatures."); return false; }
    if (
      activeCampaign.maxScansAllowed > 0 &&
      scanItems.filter((item) => item.campaignId === activeCampaign.id).length >= activeCampaign.maxScansAllowed
    ) {
      setScanMessage("This campaign has reached its scan upload limit.");
      return false;
    }
    if (getMonthlyScanCount(scanItems) >= getEffectiveScanLimit(organization)) {
      setScanMessage("This organization has reached available scan credits. Upgrade or recharge the workspace plan.");
      return false;
    }
    const validationError = validateScanImageFile(file);
    if (validationError) {
      setScanMessage(
        validationError === "file_too_large"
          ? "The image exceeds the 12 MB secure-upload limit."
          : "Choose a supported image file."
      );
      return false;
    }
    if (!secureFieldUploadAvailable) {
      setScanMessage(secureFieldUploadAccess.message || SECURE_FIELD_UPLOAD_UNPROVISIONED_MESSAGE);
      return false;
    }

    const capturedAt = metadata?.capturedAt || new Date().toISOString();
    const ocrDiagnosticId = metadata?.ocrDiagnosticId || createDocumentDiagnosticId(file.name);
    const sourceBatchId = metadata?.sourceBatchId.trim() || `batch-${capturedAt.slice(0, 10)}`;
    const baseItem = createScanReviewItem(activeCampaign.id, file.name, scanText);
    const workspaceId = secureFieldUploadAccess.workspaceId || getCurrentWorkspaceId();
    const privatePath = buildPrivateScanStoragePath(
      activeCampaign.id,
      sourceBatchId,
      baseItem.id,
      file.name
    );
    setIsScanning(true);
    setScanMessage(`Securely uploading ${file.name}. Handwriting may need manual correction.`);
    try {
      const uploadFingerprint = buildUploadFingerprint({
        workspaceId,
        campaignId: activeCampaign.id,
        fileSha256: await sha256Blob(file),
        fileSize: file.size
      });
      const sourceRowFingerprint = buildSourceRowFingerprint({
        workspaceId,
        campaignId: activeCampaign.id,
        uploadFingerprint,
        sourceReference: "row:0"
      });
      const uploaded = await uploadPrivateFileToStorage("campaign-private", privatePath, file);
      const initialConsentDraft = buildStructuredPaperConsent({
        collectorId: metadata?.collectorId.trim() || undefined,
        collectorName: metadata?.collectorName.trim() || undefined,
        paperConsentRecorded: metadata?.paperConsentRecorded ?? false,
        smsConsent: metadata?.smsConsent ?? false,
        whatsappConsent: metadata?.whatsappConsent ?? false,
        noOngoingCommunications: metadata?.noOngoingCommunications ?? false,
        consentPurpose: metadata?.consentPurpose.trim() || undefined,
        consentCapturedAt: metadata?.consentCapturedAt,
        consentCapturedBy: metadata?.consentCapturedBy?.trim() || undefined
      }, {
        campaign: activeCampaign,
        action: "captured",
        verifiedActorUserId: secureFieldUploadAccess.userId,
        timestamp: capturedAt
      });
      const commonItem = stripInlinePaperEvidence({
        ...baseItem,
        fileUrl: undefined,
        filePath: uploaded.path,
        uploadFingerprint,
        sourceRowFingerprint,
        reviewVersion: 1,
        sourceBatchId,
        collectorId: metadata?.collectorId.trim() || undefined,
        collectorName: metadata?.collectorName.trim() || undefined,
        capturedByUserId: secureFieldUploadAccess.userId || undefined,
        capturedAt,
        paperConsentRecorded: metadata?.paperConsentRecorded ?? false,
        noOngoingCommunications: metadata?.noOngoingCommunications ?? false,
        consentPurpose: metadata?.consentPurpose.trim() || undefined,
        ...initialConsentDraft
      });
      try {
        const workspaceId = getCurrentWorkspaceId();
        const canonicalLocationReader = workspaceId
          ? createIndiaLgdCatalogReader(new LocationBrowserCatalogClient({
              access: { type: "workspace", workspaceId },
              transport: invokeWorkspaceLocationCatalog
            }))
          : undefined;
        const ocrPipelineOptions = resolveConfiguredOcrPipelineOptions();
        const documentResult = await analyzeBusinessOsDocumentWithProviders(
          file,
          ocrDiagnosticId,
          canonicalLocationReader,
          {
            ...ocrPipelineOptions,
            application: "voiceup"
          }
        );
        const extractedText = documentResult.rawText.trim() || scanText;
        const legacyParsedSigner = parseSignerFromText(documentResult.normalizedText);
        const parsedSigner = {
          ...legacyParsedSigner,
          name: documentResult.fields.name,
          phone: documentResult.fields.mobile,
          address: documentResult.fields.village,
          block: documentResult.fields.block ?? legacyParsedSigner.block,
          panchayat: documentResult.fields.panchayat ?? documentResult.fields.village,
          district: documentResult.fields.district,
          state: documentResult.fields.state
        };
        const item = {
          ...commonItem,
          extractedText,
          parsedSigner
        };
        logFieldCollectionTrace("REVIEW_OBJECT_BEFORE_SAVE", {
          diagnosticId: ocrDiagnosticId,
          ocrTextLength: documentResult.rawText.length,
          extractedName: parsedSigner.name,
          extractedMobile: parsedSigner.phone,
          reviewItemId: item.id,
          reviewItem: item
        });
        logDocumentIntelligenceStage(ocrDiagnosticId, "10. Final object passed to Human Verify", {
          reviewItem: item,
          documentIntelligence: documentResult
        });
        setScanItems((current) => [item, ...current]);
        setScanText(extractedText);
        setScanMessage(
          documentResult.cameraRecommended
            ? DOCUMENT_CAMERA_RECOMMENDATION_MESSAGE
            : "Private upload and OCR completed. Review this signer before approval."
        );
      } catch (ocrError) {
        const failureMessage = ocrError instanceof Error ? ocrError.message : "Unknown OCR execution error";
        logDocumentIntelligenceStage(ocrDiagnosticId, "6. Raw OCR text (first 500 characters)", {
          rawText: "",
          rawTextLength: 0,
          unavailableReason: "OCR_EXECUTION_FAILED",
          error: failureMessage
        });
        logDocumentIntelligenceStage(ocrDiagnosticId, "7. OCR confidence", {
          confidence: null,
          unavailableReason: "OCR_EXECUTION_FAILED"
        });
        logDocumentIntelligenceStage(ocrDiagnosticId, "8-9. Parsed fields and extraction reasons", {
          fields: {
            name: { value: "", reason: "OCR_EXECUTION_FAILED" },
            mobile: { value: "", reason: "OCR_EXECUTION_FAILED" },
            village: { value: "", reason: "OCR_EXECUTION_FAILED" },
            district: { value: "", reason: "OCR_EXECUTION_FAILED" },
            state: { value: "", reason: "OCR_EXECUTION_FAILED" }
          },
          fallbackSource: "Existing scan text template because OCR execution failed"
        });
        logDocumentIntelligenceStage(ocrDiagnosticId, "10. Final object passed to Human Verify", {
          reviewItem: commonItem
        });
        setScanItems((current) => [commonItem, ...current]);
        setScanMessage("Private upload completed. OCR could not read the file, so the record remains ready for manual review.");
      }
      return true;
    } catch (error) {
      setScanMessage(
        `Secure upload failed. No scan record was created. ${error instanceof Error ? error.message : "Unable to upload file."}`
      );
      return false;
    } finally {
      setIsScanning(false);
    }
  }

  function createManualScanItem() {
    if (!activeCampaign) { setScanMessage("Create a campaign before adding scanned signatures."); return; }
    const baseItem = createScanReviewItem(activeCampaign.id, "manual-scan-entry.txt", scanText);
    if (
      !baseItem.parsedSigner.name.trim() &&
      !baseItem.parsedSigner.phone.trim() &&
      !baseItem.parsedSigner.email.trim()
    ) {
      setScanMessage("Enter a supporter name, phone number, or email before creating a manual review item.");
      return;
    }
    const workspaceId = secureFieldUploadAccess.workspaceId || getCurrentWorkspaceId();
    const uploadFingerprint = buildUploadFingerprint({
      workspaceId,
      campaignId: activeCampaign.id,
      fileSha256: `legacy-review:${baseItem.id}`,
      fileSize: 0
    });
    const item = stripInlinePaperEvidence({
      ...baseItem,
      fileUrl: undefined,
      uploadFingerprint,
      sourceRowFingerprint: buildSourceRowFingerprint({
        workspaceId,
        campaignId: activeCampaign.id,
        uploadFingerprint,
        sourceReference: `review:${baseItem.id}`
      }),
      consentSource: "paper_field_collection" as const,
      capturedByUserId: secureFieldUploadAccess.userId || undefined,
      reviewVersion: 1
    });
    setScanItems((current) => [item, ...current]);
    setScanMessage("Manual scan review item created.");
  }

  function updateScanParsedSigner(
    scanId: string,
    field: keyof ScanReviewItem["parsedSigner"],
    value: string
  ) {
    setScanItems((current) =>
      current.map((item) =>
        item.id === scanId
          ? (() => {
              const parsedSigner = { ...item.parsedSigner, [field]: value };
              const locationField = ["country", "state", "district", "block", "panchayat", "postalCode", "address"]
                .includes(String(field));
              const locationReference = locationField
                ? createUnverifiedLocationReference(parsedSigner, "scan_manual_review", {
                    sourceRecordId: item.id
                  })
                : item.locationReference ?? item.parsedSigner.locationReference;
              return {
                ...item,
                locationReference,
                parsedSigner: { ...parsedSigner, locationReference }
              };
            })()
          : item
      )
    );
  }

  async function approveScan(
    scans: ScanReviewItem | ScanReviewItem[],
    options?: PaperScanApprovalRunOptions
  ): Promise<ScanApprovalCounts> {
    const requestedScans = Array.isArray(scans) ? scans : [scans];
    const counts = createScanApprovalCounts();
    if (!activeCampaign) {
      counts.failed = requestedScans.length;
      return counts;
    }

    const campaignId = activeCampaign.id;
    const workspaceId = secureFieldUploadAccess.workspaceId || getCurrentWorkspaceId();
    const approvalContext = activeWorkspaceEditingContextRef.current;
    if (!isBackendConfigured || !workspaceId || !approvalContext || approvalContext.workspaceId !== workspaceId) {
      counts.failed = requestedScans.length;
      counts.operatorMessage = "Reload the authorized workspace before approving Field Collection records.";
      return counts;
    }

    const batchId = `field-approval:${campaignId}:${requestedScans.map((scan) => scan.id).sort().join(",")}`;
    attachScanApprovalMeta(counts, { batchId });
    return approvalSyncQueueRef.current.enqueue(workspaceId, async () => {
    approvalSyncInFlightRef.current = true;
    try {
    if (requestedScans.length > 1) {
      try {
        await recordScanApprovalBatchAudit({
          workspaceId,
          campaignId,
          batchId,
          resultCode: "batch_started",
          counts: { totalRequested: requestedScans.length }
        });
      } catch {
        // The per-row transactional contract remains authoritative if batch telemetry fails.
      }
    }

    const completedSupporterIds = new Set<string>();
    const completedActivations = new Map<string, { activationToken?: string; existingAccountRecognized?: boolean }>();
    const publicOrigin = typeof window !== "undefined" ? resolvePublicOrigin({ runtimeOrigin: window.location.origin }) : "https://voiceup.live";
    const outcomes: PaperBatchRowOutcome[] = [];
    let processedCount = 0;
    for (const scan of requestedScans) {
      const sourceReference = scan.filePath ? "row:0" : `review:${scan.id}`;
      const uploadFingerprint = scan.uploadFingerprint ?? buildUploadFingerprint({
        workspaceId,
        campaignId,
        fileSha256: scan.filePath ? `legacy:${scan.filePath}` : `legacy-review:${scan.id}`,
        fileSize: 0
      });
      const sourceRowFingerprint = scan.sourceRowFingerprint ?? buildSourceRowFingerprint({
        workspaceId,
        campaignId,
        uploadFingerprint,
        sourceReference
      });
      const approvalKey = buildApprovalKey({
        workspaceId,
        campaignId,
        reviewItemId: scan.id,
        sourceRowFingerprint
      });
      const reviewPayload: ScanReviewItem = {
        ...scan,
        uploadFingerprint,
        sourceRowFingerprint,
        approvalKey,
        reviewVersion: scan.reviewVersion ?? 1
      };
      const cleanReviewPayload = stripInlinePaperEvidence(sanitizePaperReviewPayload(reviewPayload));
      const cleanSupporterFields = sanitizePaperSupporterFields(scan.parsedSigner);
      const structuredConsent = buildStructuredPaperConsent(cleanReviewPayload, {
        campaign: activeCampaign,
        action: "approved",
        verifiedActorUserId: secureFieldUploadAccess.userId
      });
      const result = await approveScanReviewItem({
        workspaceId,
        campaignId,
        reviewItemId: scan.id,
        expectedVersion: scan.reviewVersion ?? 1,
        uploadFingerprint,
        sourceReference,
        sourceRowFingerprint,
        approvalKey,
        reviewPayload: { ...cleanReviewPayload, publicOrigin } as ScanReviewItem & { publicOrigin: string },
        supporterFields: {
          ...cleanSupporterFields,
          scanFileName: cleanReviewPayload.fileName,
          scanFilePath: cleanReviewPayload.filePath,
          sourceBatchId: cleanReviewPayload.sourceBatchId,
          collectorId: cleanReviewPayload.collectorId,
          collectorName: cleanReviewPayload.collectorName,
          collectorAccountId: cleanReviewPayload.collectorAccountId,
          collectorAssignmentId: cleanReviewPayload.collectorAssignmentId,
          collectorCoordinatorId: cleanReviewPayload.collectorCoordinatorId,
          locationReference: cleanReviewPayload.locationReference ?? cleanSupporterFields.locationReference,
          capturedAt: cleanReviewPayload.capturedAt || cleanReviewPayload.createdAt,
          paperConsentRecorded: cleanReviewPayload.paperConsentRecorded,
          smsConsent: structuredConsent.smsConsent,
          whatsappConsent: structuredConsent.whatsappConsent,
          noOngoingCommunications: cleanReviewPayload.noOngoingCommunications ?? false,
          consentPurpose: cleanReviewPayload.consentPurpose,
          consentCapturedAt: structuredConsent.consentCapturedAt,
          consentCapturedBy: structuredConsent.consentCapturedBy,
          confirmationStatus: getPaperSupporterConfirmationStatus(cleanReviewPayload, false),
          reviewerNote: "Imported from scanned hard copy."
        },
        consent: {
          paperConsentRecorded: cleanReviewPayload.paperConsentRecorded === true,
          smsConsent: structuredConsent.smsConsent,
          whatsappConsent: structuredConsent.whatsappConsent,
          noOngoingCommunications: cleanReviewPayload.noOngoingCommunications ?? false,
          consentPurpose: cleanReviewPayload.consentPurpose,
          consentCapturedAt: structuredConsent.consentCapturedAt,
          consentCapturedBy: structuredConsent.consentCapturedBy,
          consentVersion: structuredConsent.consentVersion
        }
      });
      countScanApprovalResult(counts, result.code);
      outcomes.push(createPaperBatchRowOutcome(scan, result));
      processedCount += 1;
      options?.onProgress?.({
        batchId,
        completed: processedCount,
        total: requestedScans.length,
        currentReviewItemId: scan.id
      });
      if (requestedScans.length === 1) counts.operatorMessage = result.message;
      if (result.code === "approval_completed" && result.supporterId) {
        completedSupporterIds.add(result.supporterId);
        completedActivations.set(result.supporterId, {
          activationToken: result.activationToken,
          existingAccountRecognized: result.existingAccountRecognized
        });
      }
    }
    attachScanApprovalMeta(counts, { outcomes });

    if (requestedScans.length > 1) {
      const hasPartialFailure = counts.skippedDuplicate > 0
        || counts.validationFailed > 0
        || counts.consentMissing > 0
        || counts.staleConflict > 0
        || counts.failed > 0;
      try {
        await recordScanApprovalBatchAudit({
          workspaceId,
          campaignId,
          batchId,
          resultCode: hasPartialFailure ? "batch_partial_failure" : "batch_completed",
          counts: {
            totalRequested: requestedScans.length,
            approved: counts.approved,
            alreadyApproved: counts.skippedAlreadyApproved,
            duplicatesBlocked: counts.skippedDuplicate,
            validationFailed: counts.validationFailed,
            consentMissing: counts.consentMissing,
            staleConflict: counts.staleConflict,
            systemFailed: counts.failed
          }
        });
      } catch {
        // Approval results remain committed independently of batch telemetry.
      }
    }

    try {
      const authoritative = await loadAuthoritativeFieldCollectionState(workspaceId, campaignId);
      const activeAfterLoad = activeWorkspaceEditingContextRef.current;
      if (!activeAfterLoad || activeAfterLoad.contextId !== approvalContext.contextId || activeAfterLoad.workspaceId !== workspaceId) {
        return counts;
      }
      const approvedReviews = authoritative.reviewItems.filter((item) => item.status === "Approved").map(stripInlinePaperEvidence);
      const authoritativeReviewIds = new Set(approvedReviews.map((item) => item.id));
      const authoritativeReviewById = new Map(authoritative.reviewItems.map((item) => [item.id, item]));
      const authoritativeAuditIds = new Set(authoritative.auditLogs.map((entry) => entry.id));

      const buildLiveClientState = () => {
        const live = latestRemoteStateInputsRef.current;
        const liveScanItems = [
          ...approvedReviews,
          ...live.scanItems
            .filter((item) => !authoritativeReviewIds.has(item.id))
            .map((item) => {
              const serverItem = authoritativeReviewById.get(item.id);
              const cleaned = stripInlinePaperEvidence(item);
              return serverItem
                ? {
                    ...cleaned,
                    reviewVersion: serverItem.reviewVersion ?? cleaned.reviewVersion,
                    historicalLinkUncertain: serverItem.historicalLinkUncertain ?? cleaned.historicalLinkUncertain
                  }
                : cleaned;
            })
        ];
        const liveSigners = mergeApprovedPaperSupporters(live.signers, authoritative.supporters);
        const liveAuditLogs = [
          ...authoritative.auditLogs,
          ...live.auditLogs.filter((entry) => !authoritativeAuditIds.has(entry.id))
        ].slice(0, 500);
        return createRemoteState({
          campaigns: live.campaigns,
          activeCampaignId: live.activeCampaignId,
          signers: liveSigners,
          authorities: live.authorities,
          organization: live.organization,
          scanItems: liveScanItems,
          locationOverrides: live.locationOverrides,
          locationOverrideReferences: live.locationOverrideReferences,
          locationDeletions: live.locationDeletions,
          auditLogs: liveAuditLogs,
          integrations: live.integrations,
          commercialPackages: live.commercialPackages
        });
      };

      let reconciledResult: Awaited<ReturnType<typeof executeCoordinatedApprovalReconciliation<ReturnType<typeof createRemoteState>>>> = null;
      try {
        reconciledResult = await executeCoordinatedApprovalReconciliation({
          approvalContext,
          expectedWorkspaceId: workspaceId,
          getActiveContext: () => activeWorkspaceEditingContextRef.current,
          getLatestClientState: buildLiveClientState,
          syncBaseline: syncWorkspaceSaveBaseline
        });
      } catch (syncError) {
        if (syncError instanceof WorkspaceEditingContextError) {
          return counts;
        }
      }

      const activeAfterSync = activeWorkspaceEditingContextRef.current;
      if (!activeAfterSync || activeAfterSync.contextId !== approvalContext.contextId || activeAfterSync.workspaceId !== workspaceId) {
        return counts;
      }

      const reconciledState = reconciledResult?.reconciledState ?? null;
      if (reconciledState) {
        const reconciledSigners = mergeApprovedPaperSupporters(reconciledState.signers ?? [], authoritative.supporters);
        const reconciledReviewIds = new Set(reconciledState.scanItems.filter((item) => item.status === "Approved").map((item) => item.id));
        setCampaigns(reconciledState.campaigns ?? []);
        setAuthorities(reconciledState.authorities ?? initialAuthorities);
        setOrganization(reconciledState.organization ?? initialOrganization);
        setScanItems([
          ...approvedReviews.filter((item) => !reconciledReviewIds.has(item.id)),
          ...reconciledState.scanItems.map(stripInlinePaperEvidence)
        ]);
        setSigners(reconciledSigners);
        setAuditLogs((reconciledState.auditLogs ?? []).slice(0, 500));
        setLocationOverrides(reconciledState.locationOverrides ?? {});
        setLocationOverrideReferences(reconciledState.locationOverrideReferences ?? {});
        setLocationDeletions(reconciledState.locationDeletions ?? emptyLocationDeletions);
        if (reconciledState.integrations) setIntegrations(reconciledState.integrations);
        if (reconciledState.commercialPackages) setCommercialPackages(reconciledState.commercialPackages);
        authoritative.supporters
          .filter((signer) => completedSupporterIds.has(signer.id))
          .forEach((signer) => recordGrowthLifecycle("supporter_signed", signer, reconciledSigners));
      } else {
        const fallbackState = buildLiveClientState();
        setScanItems(fallbackState.scanItems.map(stripInlinePaperEvidence));
        setSigners((current) => mergeApprovedPaperSupporters(current, authoritative.supporters));
        setAuditLogs((fallbackState.auditLogs ?? []).slice(0, 500));
        authoritative.supporters
          .filter((signer) => completedSupporterIds.has(signer.id))
          .forEach((signer) => recordGrowthLifecycle("supporter_signed", signer, fallbackState.signers));
      }
      let serverOutboxItems: ConfirmationQueueItem[] = [];
      if (completedSupporterIds.size > 0 && isBackendConfigured) {
        try {
          serverOutboxItems = await listFieldCollectionCommunications(workspaceId, campaignId);
        } catch {
          serverOutboxItems = [];
        }
      }
      setConfirmationQueue((current) => {
        const byDedupeKey = new Map<string, ConfirmationQueueItem>();
        const keyOf = (entry: ConfirmationQueueItem) =>
          `${entry.workspaceId}:${entry.campaignId}:${entry.supporterId}:${entry.channel}:${entry.templateKey}`;
        for (const item of current) byDedupeKey.set(keyOf(item), item);
        for (const item of serverOutboxItems) byDedupeKey.set(keyOf(item), item);
        authoritative.supporters
          .filter((signer) => completedSupporterIds.has(signer.id))
          .forEach((signer) => {
            const meta = completedActivations.get(signer.id);
            const additions = createConfirmationQueueItems({
              workspaceId,
              campaign: activeCampaign,
              signer: {
                ...signer,
                existingAccountRecognized: signer.existingAccountRecognized ?? meta?.existingAccountRecognized
              },
              currentQueue: [...byDedupeKey.values()],
              createId,
              activationToken: meta?.activationToken,
              windowOrigin: publicOrigin,
              integrations
            });
            for (const item of additions) {
              if (!byDedupeKey.has(keyOf(item))) byDedupeKey.set(keyOf(item), item);
            }
          });
        return [...byDedupeKey.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      });
    } catch {
      setScanMessage("Approval was saved securely. Refresh Field Collection to reload the authoritative result.");
    }

    return counts;
    } finally {
      approvalSyncInFlightRef.current = false;
    }
    });
  }

  async function openPrivateScan(scan: ScanReviewItem): Promise<string> {
    if (!scan.filePath) throw new Error("This scan does not have private evidence attached.");
    if (!activeCampaign || scan.campaignId !== activeCampaign.id) {
      throw new Error("Private evidence does not belong to the active campaign.");
    }
    if (!secureFieldUploadAvailable) {
      const error = new Error(
        secureFieldUploadAccess.message || SECURE_FIELD_UPLOAD_UNPROVISIONED_MESSAGE
      );
      setScanMessage(error.message);
      throw error;
    }
    const workspaceId = secureFieldUploadAccess.workspaceId || getCurrentWorkspaceId();
    if (!workspaceId) throw new Error("Authenticated workspace access is required.");
    try {
      return await openAuthorizedPrivateScanEvidence(workspaceId, activeCampaign.id, scan, 300);
    } catch (error) {
      setScanMessage(error instanceof Error ? error.message : "Unable to open private evidence.");
      throw error;
    }
  }

  function updateSignerStatus(signerId: string, status: Signer["status"]) {
    const previousSigner = signers.find((signer) => signer.id === signerId);
    const nextSigner = previousSigner ? { ...previousSigner, status } : undefined;
    const nextSigners = signers.map((s) => (s.id === signerId ? { ...s, status } : s));
    setSigners(nextSigners);
    if (nextSigner && status === "verified" && previousSigner?.status !== "verified") {
      recordGrowthLifecycle(
        nextSigner.referredBy || nextSigner.referredByPhoneOrCode ? "referral_verified" : "supporter_verified",
        nextSigner,
        nextSigners
      );
    }
    addAuditLog("signer.status_updated", `Updated signer status to ${status}`, activeCampaign?.id);
  }

  function addAuthorityRule() {
    const target = campaignDraft ?? activeCampaign;
    if (!target) { setActiveTab("campaigns"); return; }
    const rule: AuthorityRule = {
      id: createId("auth"),
      name: "New Authority",
      department: "Department name",
      position: getAuthorityPositionLabel(target.authorityTargetLevel),
      level: target.authorityTargetLevel,
      state: target.state,
      district: target.district,
      address: "",
      phone: "",
      category: target.category,
      locationKeyword: (target.location ?? "").split(" ")[0] ?? "",
      postalPrefix: (target.postalCode ?? "").slice(0, 3),
      email: "authority@example.gov",
      submissionMethod: "Email",
      confidence: 70
      ,jurisdictionLocationReference: target.locationReference ?? createUnverifiedLocationReference(
        target,
        "authority_manual"
      )
    };
    setAuthorities((current) => current.some((item) =>
      item.name === "New Authority" && item.department === "Department name" &&
      item.email === "authority@example.gov"
    ) ? current : [rule, ...current]);
  }

  async function uploadLocationCsv(file: File) {
    try {
      const rows = parseCsv(await file.text());
      if (rows.length === 0) { setCsvUploadMessage("Location CSV failed: no rows found."); return; }
      let nextOverrides = locationOverrides;
      const nextReferences = { ...locationOverrideReferences };
      let addedCount = 0;
      rows.forEach((row) => {
        const values: LocationWithPin = {
          country: getCsvValue(row, "country"),
          state: getCsvValue(row, "state"),
          district: getCsvValue(row, "district"),
          block: getCsvValue(row, "block", "tehsil", "taluk"),
          panchayat: getCsvValue(row, "panchayat", "gramPanchayat", "ward", "village"),
          postalCode: getCsvValue(row, "pin", "pinCode", "postalCode", "postcode")
        };
        if (values.state && values.district) {
          nextOverrides = addLocationOverride(nextOverrides, values);
          const reference = createUnverifiedLocationReference(values, "legacy_location_csv", {
            sourceRecordId: file.name
          });
          if (reference) nextReferences[legacyLocationPathKey(values)] = reference;
          addedCount += 1;
        }
      });
      if (addedCount === 0) {
        setCsvUploadMessage(
          `Location CSV failed: include at least state and district values. Detected columns: ${
            getCsvColumns(rows).join(", ") || "none"
          }. First row: ${JSON.stringify(rows[0] ?? {})}.`
        );
        return;
      }
      setLocationOverrides(nextOverrides);
      setLocationOverrideReferences(nextReferences);
      setLocationCsvFile(null);
      setCsvUploadMessage(`Location CSV uploaded successfully. Added/updated ${addedCount} row(s).`);
      addAuditLog("location.added", `Uploaded ${addedCount} location rows from CSV`, activeCampaign?.id);
    } catch (error) {
      setCsvUploadMessage(`Location CSV failed: ${error instanceof Error ? error.message : "Unable to parse file"}`);
    }
  }

  async function uploadAuthorityCsv(file: File) {
    try {
      const rows = parseCsv(await file.text());
      if (rows.length === 0) { setCsvUploadMessage("Authority CSV failed: no rows found."); return; }
      const uploadedAuthorities = rows.reduce<AuthorityRule[]>((acc, row) => {
        const level = normalizeAuthorityLevel(getCsvValue(row, "level", "authorityLevel", "target"));
        const name = getCsvValue(row, "name", "authorityName");
        if (!name) return acc;
        acc.push({
          id: createId("auth"),
          name,
          department: getCsvValue(row, "department", "office") || getAuthorityDepartmentLabel(level),
          position: getCsvValue(row, "position") || getAuthorityPositionLabel(level),
          level,
          state: getCsvValue(row, "state"),
          district: getCsvValue(row, "district"),
          block: getCsvValue(row, "block", "tehsil", "taluk"),
          panchayat: getCsvValue(row, "panchayat", "gramPanchayat", "ward", "village"),
          address: getCsvValue(row, "address"),
          phone: getCsvValue(row, "phone", "mobile"),
          category: "Any" as const,
          locationKeyword: [getCsvValue(row, "district"), getCsvValue(row, "state")].filter(Boolean).join(" "),
          postalPrefix: getCsvValue(row, "pinPrefix", "postalPrefix"),
          email: getCsvValue(row, "email"),
          submissionMethod: "Email" as const,
          confidence: 100
          ,jurisdictionLocationReference: createUnverifiedLocationReference({
            country: "India",
            state: getCsvValue(row, "state"),
            district: getCsvValue(row, "district"),
            block: getCsvValue(row, "block", "tehsil", "taluk"),
            panchayat: getCsvValue(row, "panchayat", "gramPanchayat", "ward", "village")
          }, "authority_csv", { sourceRecordId: file.name })
        });
        return acc;
      }, []);
      if (uploadedAuthorities.length === 0) {
        setCsvUploadMessage(
          `Authority CSV failed: include at least a name or authority_name value. Detected columns: ${
            getCsvColumns(rows).join(", ") || "none"
          }. First row: ${JSON.stringify(rows[0] ?? {})}.`
        );
        return;
      }
      setAuthorities((current) => [...uploadedAuthorities, ...current]);
      setAuthorityCsvFile(null);
      setCsvUploadMessage(`Authority CSV uploaded successfully. Added ${uploadedAuthorities.length} authority row(s).`);
      addAuditLog("integration.updated", `Uploaded ${uploadedAuthorities.length} authority rows from CSV`, activeCampaign?.id);
    } catch (error) {
      setCsvUploadMessage(`Authority CSV failed: ${error instanceof Error ? error.message : "Unable to parse file"}`);
    }
  }

  function addAdminLocationOption(values: LocationWithPin): boolean {
    const level = getLocationLevel(values);
    const nextOverrides = addLocationOverride(locationOverrides, values);
    const nextDeletions = clearLocationDeletion(locationDeletions, values, level);
    const nextReferences = { ...locationOverrideReferences };
    const reference = createUnverifiedLocationReference(values, "workspace_inline_location");
    if (reference) nextReferences[legacyLocationPathKey(values)] = reference;
    setLocationOverrides(nextOverrides);
    setLocationOverrideReferences(nextReferences);
    setLocationDeletions(nextDeletions);
    addAuditLog("location.added", `Added ${level} dropdown value`, activeCampaign?.id);
    setBackendMessage(`Added ${level} location option. Saving to shared database...`);

    if (
      isBackendConfigured
      && startupMode === "saas-workspace"
      && remoteStateLoaded
      && workspaceEditingContext
    ) {
      void saveRemoteState(workspaceEditingContext, createRemoteState({
          campaigns,
          activeCampaignId,
          signers,
          authorities,
          organization,
          scanItems,
          locationOverrides: nextOverrides,
          locationOverrideReferences: nextReferences,
          locationDeletions: nextDeletions,
          auditLogs,
          integrations,
          commercialPackages
        }))
        .then(() => {
          setBackendMessage(`Added ${level} location option and saved to shared database.`);
          showToast("Location added", "The new location option was saved.");
        })
        .catch((error) => {
          setBackendMessage(`Location save error: ${error instanceof Error ? error.message : "Unable to save"}`);
          showToast("Location save failed", "The option was added locally but could not be saved remotely.");
        });
    } else {
      setBackendMessage(`Added ${level} location option locally.`);
      showToast("Location added", "The new location option was added locally.");
    }

    return true;
  }

  function removeAdminLocationOption(values: LocationWithPin, level: LocationDeletionLevel) {
    setLocationOverrides((currentOverrides) => {
      const result = removeLocationOption(currentOverrides, locationDeletions, values, level);
      setLocationDeletions(result.deletions);
      return result.overrides;
    });
    setLocationOverrideReferences((current) => {
      const next = { ...current };
      delete next[legacyLocationPathKey(values)];
      return next;
    });
    addAuditLog("location.deleted", `Deleted ${level} dropdown value`, activeCampaign?.id);
  }

  function selectSubscriptionPlan(planName: BillingPlan) {
    const plan = getSubscriptionPlan(planName);
    setOrganization((current) => ({
      ...current,
      plan: plan.name,
      monthlySignatureLimit: plan.monthlySignatureLimit,
      monthlyScanLimit: plan.monthlyScanLimit,
      monthlyMessageLimit: getDefaultMessageLimit(plan.name),
      subscriptionStatus:
        plan.name === "Free Trial"
          ? "Trial"
          : current.subscriptionStatus === "Cancelled"
            ? "Trial"
            : current.subscriptionStatus,
      customBranding:
        plan.name === "Pro Movement" || plan.name === "Enterprise"
          ? current.customBranding
          : false,
      billingCadence: current.billingCadence ?? "monthly",
      campaignDurationDays: current.campaignDurationDays ?? 30,
      supporterCountEstimate: current.supporterCountEstimate ?? plan.monthlySignatureLimit,
      signaturePriceInr: current.signaturePriceInr ?? plan.pricePerSignatureInr ?? 1
    }));
  }

  function startOneDayTrial() {
    const trialPlan = getSubscriptionPlan("Free Trial");
    setOrganization({
      ...organization,
      plan: trialPlan.name,
      subscriptionStatus: "Trial",
      trialEndsAt: getTomorrowDate(),
      monthlySignatureLimit: trialPlan.monthlySignatureLimit,
      monthlyScanLimit: trialPlan.monthlyScanLimit,
      monthlyMessageLimit: trialPlan.monthlyMessageLimit,
      customBranding: false
    });
    addAuditLog("integration.updated", "Started one-day free publishing trial");
  }

  function activateSubscriptionManually() {
    const plan = getSubscriptionPlan(organization.plan);
    setOrganization({
      ...organization,
      subscriptionStatus: "Active",
      monthlySignatureLimit: plan.monthlySignatureLimit,
      monthlyScanLimit: plan.monthlyScanLimit,
      monthlyMessageLimit: getDefaultMessageLimit(plan.name)
    });
    addAuditLog("integration.updated", `Manually activated ${organization.plan} subscription`);
  }

  function markSubscriptionPastDue() {
    setOrganization({ ...organization, subscriptionStatus: "Past due" });
    addAuditLog("integration.updated", "Marked subscription as past due");
  }

  function cancelSubscription() {
    setOrganization({ ...organization, subscriptionStatus: "Cancelled" });
    addAuditLog("integration.updated", "Cancelled subscription");
  }

  function applyCommercialPackage(pkg: CommercialPackage) {
    setOrganization({
      ...organization,
      bonusSignatureCredits: (organization.bonusSignatureCredits ?? 0) + pkg.signatureCredits,
      bonusScanCredits: (organization.bonusScanCredits ?? 0) + pkg.scanCredits,
      bonusMessageCredits: (organization.bonusMessageCredits ?? 0) + pkg.messageCredits
    });
    addAuditLog(
      "integration.updated",
      `Granted package "${pkg.name}" (INR ${pkg.priceInr}) with ${pkg.signatureCredits} signatures, ${pkg.scanCredits} scans, ${pkg.messageCredits} messages`
    );
  }

  // ─── Centralized entitlement lifecycle handlers ──────────────────────────
  // Each of these delegates the actual state transition to a pure function in
  // `./entitlements` and then merges the returned organization + audit entry
  // back into state, keeping the workspace audit trail in sync too.
  function upgradeSubscriptionPlan(planName: BillingPlan) {
    const { organization: next, auditEntry } = applyUpgradePlan(organization, planName, getCurrentActorEmail());
    setOrganization(next);
    addAuditLog("integration.updated", auditEntry.reason ?? `Upgraded to ${planName}`);
  }

  function downgradeSubscriptionPlan(planName: BillingPlan, effective: "immediately" | "period_end" = "period_end") {
    const { organization: next, auditEntry } = applyDowngradePlan(organization, planName, getCurrentActorEmail(), {
      effective
    });
    setOrganization(next);
    addAuditLog("integration.updated", auditEntry.reason ?? `Downgraded to ${planName}`);
  }

  function renewSubscriptionPeriod(periodDays: number) {
    const { organization: next, auditEntry } = applyRenewSubscription(organization, getCurrentActorEmail(), {
      periodDays
    });
    setOrganization(next);
    addAuditLog("integration.updated", auditEntry.reason ?? "Renewed subscription");
  }

  function extendSubscriptionPeriod(extraDays: number) {
    const { organization: next, auditEntry } = applyExtendSubscriptionDuration(
      organization,
      getCurrentActorEmail(),
      extraDays
    );
    setOrganization(next);
    addAuditLog("integration.updated", auditEntry.reason ?? `Extended subscription by ${extraDays} days`);
  }

  function suspendSubscriptionWithReason(reason: string) {
    const { organization: next, auditEntry } = applySuspendSubscription(organization, getCurrentActorEmail(), reason);
    setOrganization(next);
    addAuditLog("integration.updated", auditEntry.reason ?? "Suspended subscription");
  }

  function reactivateSuspendedSubscription() {
    const { organization: next, auditEntry } = applyReactivateSubscription(organization, getCurrentActorEmail());
    setOrganization(next);
    addAuditLog("integration.updated", auditEntry.reason ?? "Reactivated subscription");
  }

  function cancelSubscriptionLifecycle(atPeriodEnd: boolean) {
    const { organization: next, auditEntry } = applyCancelSubscription(organization, getCurrentActorEmail(), {
      atPeriodEnd
    });
    setOrganization(next);
    addAuditLog("integration.updated", auditEntry.reason ?? "Cancelled subscription");
  }

  function changeSubscriptionBillingCycle(cadence: BillingCadence) {
    const { organization: next, auditEntry } = applyChangeBillingCycle(organization, getCurrentActorEmail(), cadence);
    setOrganization(next);
    addAuditLog("integration.updated", auditEntry.reason ?? `Billing cycle changed to ${cadence}`);
  }

  function purchaseEntitlementAddOn(request: AddOnPurchaseRequest) {
    const { organization: next, auditEntry } = applyPurchaseAddOn(organization, getCurrentActorEmail(), request);
    setOrganization(next);
    addAuditLog("integration.updated", auditEntry.reason ?? "Purchased add-on");
  }


  async function updateCampaignMedia(file: File) {
    if (!campaignDraft) return;
    const imageUrl = await uploadCampaignAsset(file, "banner", true);
    if (imageUrl) setCampaignDraft(current => current?.id === campaignDraft.id &&
      current.heroImage === campaignDraft.heroImage ? { ...current, heroImage: imageUrl } : current);
  }

  async function updateCampaignDonationQr(file: File) {
    if (!campaignDraft) return;
    const imageUrl = await uploadCampaignAsset(file, "donation-qr", true);
    if (imageUrl) setCampaignDraft(current => current?.id === campaignDraft.id &&
      current.donationQrImage === campaignDraft.donationQrImage ? { ...current, donationQrImage: imageUrl } : current);
  }

  async function uploadCampaignAsset(file: File, assetType: string, isPublic: boolean) {
    if (!isBackendConfigured) return fileToDataUrl(file);
    if (!isSupabaseStorageAvailable || integrations.storageProvider !== "Supabase Storage") {
      setBackendMessage("Storage unavailable. The existing image was kept.");
      return null;
    }
    const bucket = isPublic ? integrations.storageBucket || "campaign-public" : "campaign-private";
    const campaignSlug = (campaignDraft ?? activeCampaign)?.slug ?? "workspace";
    const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
    const path = `${campaignSlug}/${assetType}/${Date.now()}-${safeFileName}`;
    try {
      const uploaded = await uploadFileToStorage(bucket, path, file);
      setBackendMessage(`Uploaded ${assetType} to Supabase Storage.`);
      return uploaded.publicUrl;
    } catch (error) {
      setBackendMessage(
        `Storage upload failed. The existing image was kept. ${error instanceof Error ? error.message : "Unable to upload file"}`
      );
      return null;
    }
  }

  function addAuditLog(
    action: AuditLogEntry["action"],
    description: string,
    campaignId?: string
  ) {
    setAuditLogs((current) =>
      [
        {
          id: createId("audit"),
          action,
          actor: getCurrentActorEmail(),
          campaignId,
          description,
          createdAt: new Date().toISOString()
        },
        ...current
      ].slice(0, 500)
    );
  }

  async function copyText(text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedMessage("Copied message to clipboard.");
    showToast("Copied", "Message copied to clipboard.");
    window.setTimeout(() => setCopiedMessage(""), 2500);
  }

  function showToast(title: string, description: string) {
    setToast({ open: false, title, description });
    window.setTimeout(() => setToast({ open: true, title, description }), 20);
  }

  function getGrowthBaseUrl() {
    return typeof window === "undefined" ? "https://voiceup.live" : window.location.origin;
  }

  function recordGrowthLifecycle(
    kind:
      | "supporter_signed"
      | "otp_verified"
      | "supporter_verified"
      | "share_completed"
      | "referral_signed"
      | "referral_verified"
      | "volunteer_joined"
      | "event_attended"
      | "points_earned"
      | "recognition_reached",
    signer: Signer,
    nextSigners: Signer[],
    share?: GrowthShareContext
  ) {
    const campaign = campaigns.find((item) => item.id === signer.campaignId) ?? activeCampaign;
    if (!campaign) return;
    const growthConfiguration = campaign.growthConfiguration;
    setGrowthRuntime((current) =>
      applyGrowthLifecycleEvent(current, {
        kind,
        signer,
        signers: nextSigners,
        campaignSlug: campaign.slug,
        baseUrl: getGrowthBaseUrl(),
        occurredAt: new Date().toISOString(),
        share,
        configuration: growthConfiguration?.operatingSystem,
        contribution: growthConfiguration?.contribution,
        achievements: growthConfiguration?.achievements,
        leaderboardFilters: growthConfiguration?.leaderboard.enabled ? growthConfiguration.leaderboard.filters : undefined,
        rewards: growthConfiguration?.rewards
      }).state
    );
  }

  function recordGrowthEventIntent(
    type: GrowthEventType,
    campaignId: string,
    metadata: Record<string, string | number | boolean | null | undefined>
  ) {
    setGrowthRuntime((current) =>
      appendGrowthLifecycleEventIntent(current, {
        type,
        priority: GrowthEventPriority.Normal,
        context: { campaignId },
        metadata
      })
    );
  }

  function recordPublicShareGrowth(share: GrowthShareContext) {
    if (!lastSignedSigner || !activeCampaign || lastSignedSigner.campaignId !== activeCampaign.id) return;
    const nextSigners = signers.some((signer) => signer.id === lastSignedSigner.id)
      ? signers
      : [lastSignedSigner, ...signers];
    recordGrowthLifecycle("share_completed", lastSignedSigner, nextSigners, share);
  }

  async function submitCampaignAdminLogin(event: FormEvent) {
    event.preventDefault();
    if (!activeCampaign) return;
    if (campaignAdminLoginInFlightRef.current) return;

    const submittedEmail = adminLogin.email.trim();
    const submittedPassword = adminLogin.passcode.trim();
    if (!submittedEmail || !submittedPassword) {
      setAdminLoginMessage("Enter your Campaign Admin email and password.");
      return;
    }
    if (!isSupabaseAuthAvailable) {
      setAdminLoginMessage("Campaign Admin login requires Supabase Auth to be configured.");
      return;
    }

    campaignAdminLoginInFlightRef.current = true;
    setAdminLoginMessage("");

    const workspaceId = campaignAdminWorkspaceId;
    if (!workspaceId || !adminCampaignPayload?.organization) {
      setAdminLoginMessage("Campaign authorization context is unavailable. Reload the campaign and try again.");
      campaignAdminLoginInFlightRef.current = false;
      return;
    }
    let authenticatedUserId = "";
    let sessionOwnership = readSupabaseSessionOwnership();
    try {
      const existingUser = await getCurrentAuthUser();
      // Always call signInWithPassword() to verify the SUBMITTED credentials -- an existing
      // ambient Supabase session (e.g. left over from a SaaS Admin or a different Campaign
      // Admin) is never reused or trusted as-is for this login attempt. Any Supabase Auth
      // error (wrong password, unknown user, rate limit, etc.) is normalized to the exact
      // safe user-facing message below -- the raw Supabase error text is never surfaced.
      let authenticatedUser: Awaited<ReturnType<typeof signInWithSupabase>>;
      try {
        authenticatedUser = await signInWithSupabase(submittedEmail, submittedPassword);
      } catch {
        throw new Error(CAMPAIGN_ADMIN_ACCESS_MESSAGES.authenticationFailure);
      }
      if (!authenticatedUser) {
        throw new Error(CAMPAIGN_ADMIN_ACCESS_MESSAGES.authenticationFailure);
      }
      authenticatedUserId = authenticatedUser.id;
      // The authenticated identity must match the submitted email -- never trust a session
      // whose Auth-verified email differs from what was submitted.
      if ((authenticatedUser.email ?? "").trim().toLowerCase() !== submittedEmail.toLowerCase()) {
        throw new Error(CAMPAIGN_ADMIN_ACCESS_MESSAGES.authenticationFailure);
      }

      sessionOwnership = resolveSupabaseSessionOwnership(
        existingUser?.id ?? "",
        authenticatedUser.id,
        "campaign_admin",
        sessionOwnership
      );
      if (sessionOwnership) writeSupabaseSessionOwnership(sessionOwnership);

      const [assignmentContext, entitlements] = await Promise.all([
        resolveCampaignAdminAssignmentContext(
          workspaceId,
          activeCampaign.id,
          activeCampaign.slug,
          authenticatedUser.id,
          "voiceup",
          "campaign_admin"
        ),
        Promise.resolve(getCampaignEntitlements(adminCampaignPayload.organization))
      ]);

      const loginAccess = evaluateCampaignAdminLoginAccess({
        authenticatedUserId: authenticatedUser.id,
        resourceId: activeCampaign.id,
        resourceSlug: activeCampaign.slug,
        assignment: assignmentContext.assignment,
        workspaceMembershipActive: assignmentContext.workspaceMembershipActive,
        hasValidWorkspaceMembershipRole: assignmentContext.hasValidWorkspaceMembershipRole,
        subscriptionActive: !entitlements.isSuspended && !entitlements.isCancelled && !entitlements.isExpired,
        hasCampaignAdminAccessFeature: entitlements.features.campaign_admin_access === true
      });

      if (!loginAccess.authorized) {
        if (isSupabaseSessionOwnedBy(sessionOwnership, "campaign_admin", authenticatedUser.id)) {
          await signOutSupabase();
          clearSupabaseSessionOwnership("campaign_admin", authenticatedUser.id);
        }
        clearCampaignAdminSupabaseSession(activeCampaign.slug);
        setAdminLoginMessage(loginAccess.message);
        return;
      }

      // Only after every real (DB/Auth-verified) check has passed do we write the session
      // marker and mark this slug as authenticated.
      writeCampaignAdminSupabaseSession({
        slug: activeCampaign.slug,
        userId: authenticatedUser.id,
        workspaceId,
        resourceId: activeCampaign.id,
        email: submittedEmail.toLowerCase(),
        schemaVersion: CAMPAIGN_ADMIN_SESSION_MARKER_SCHEMA_VERSION,
        applicationKey: "voiceup",
        role: "campaign_admin",
        resourceType: "campaign",
        issuedAt: new Date().toISOString()
      });
      const nextAuth = { ...authenticatedAdminSlugs, [activeCampaign.slug]: true };
      setAuthenticatedAdminSlugs(nextAuth);
      writeAuthenticatedAdminSlugs(nextAuth);
      setAdminLogin(blankAdminLogin);
      setAdminLoginMessage("");

      // Secure field-upload access is a separate, additional concern from login itself --
      // evaluated here for the storage/upload UI, but never used to gate the login above.
      const { access, applied } = await verifyAndApplySecureFieldUploadAccess(workspaceId, authenticatedUser, {
        slug: activeCampaign.slug,
        resourceId: activeCampaign.id,
        workspaceId,
        userId: authenticatedUser.id,
        applicationKey: "voiceup",
        role: "campaign_admin"
      });
      if (applied) setCampaignAdminSupabaseSessionOwned(true);
      setScanMessage(access.message);
      setBackendMessage(access.message);
    } catch (error) {
      if (
        authenticatedUserId
        && isSupabaseSessionOwnedBy(sessionOwnership, "campaign_admin", authenticatedUserId)
      ) {
        await signOutSupabase();
        clearSupabaseSessionOwnership("campaign_admin", authenticatedUserId);
      }
      clearCampaignAdminSupabaseSession(activeCampaign.slug);
      resetSecureFieldUploadAccess(
        evaluateSecureFieldUploadAccess({
          supabaseConfigured: true,
          storageProvider: integrations.storageProvider,
          currentWorkspaceId: workspaceId
        })
      );
      setAdminLoginMessage(
        error instanceof Error ? error.message : CAMPAIGN_ADMIN_ACCESS_MESSAGES.authenticationFailure
      );
    } finally {
      campaignAdminLoginInFlightRef.current = false;
    }
  }

  async function logoutCampaignAdmin() {
    setSigners([]);
    setScanItems([]);
    setAuditLogs([]);
    if (!activeCampaign) return;
    await clearAccountFieldCollectionRecovery();
    purgeGrowthExecutionStorage();
    const nextAuth = { ...authenticatedAdminSlugs, [activeCampaign.slug]: false };
    setAuthenticatedAdminSlugs(nextAuth);
    writeAuthenticatedAdminSlugs(nextAuth);
    clearCampaignAdminSupabaseSession(activeCampaign.slug);
    resetSecureFieldUploadAccess(
      evaluateSecureFieldUploadAccess({
        supabaseConfigured: isBackendConfigured,
        storageProvider: integrations.storageProvider,
        currentWorkspaceId: getCurrentWorkspaceId()
      })
    );
    if (campaignAdminSupabaseSessionOwned) {
      const currentUser = await getCurrentAuthUser();
      const ownership = readSupabaseSessionOwnership();
      if (isSupabaseSessionOwnedBy(ownership, "campaign_admin", currentUser?.id ?? "")) {
        await signOutSupabase();
        clearSupabaseSessionOwnership("campaign_admin", currentUser?.id ?? "");
      }
    }
    setCampaignAdminSupabaseSessionOwned(false);
  }

  async function submitAppLogin(event: FormEvent) {
    event.preventDefault();
    const email = appLogin.email.trim();
    const passcode = appLogin.passcode.trim();
    const hasFallbackCredentials = hasConfiguredPlatformAdminFallback();

    if (!isSupabaseAuthAvailable && !hasFallbackCredentials) {
      setAppLoginMessage(
        "Platform administration is not configured. Set Supabase env vars or VITE_VOICEUP_APP_ADMIN_EMAIL and VITE_VOICEUP_APP_ADMIN_PASSCODE."
      );
      return;
    }

    // The configured VITE_VOICEUP_APP_ADMIN_EMAIL/PASSCODE fallback remains available as
    // development configuration ONLY when Supabase Auth itself is not configured at all
    // (pure local-mvp mode, where there is no protected Edge Function to call). Whenever
    // Supabase Auth IS available, this fallback must never independently authenticate --
    // Campaign Admin provisioning calls a protected Edge Function that requires a real
    // Supabase user JWT, so only a real signInWithPassword() session plus a live
    // platform_owner authorization check may grant SaaS Admin access.
    const allowLocalFallback = !isSupabaseAuthAvailable;

    let supabaseUser = null;
    let platformSessionOwnership = readSupabaseSessionOwnership();
    let platformLoginOwnsSession = false;

    if (isSupabaseAuthAvailable) {
      try {
        const session = await getCurrentAuthSession();
        const user = await getCurrentAuthUser();
        if (!canStartAdministrativeLogin(session, user, email)) throw new Error("session_conflict");
      } catch {
        setAppLoginMessage(ADMIN_LOGIN_SESSION_CONFLICT_MESSAGE);
        return;
      }
    }

    if (isSupabaseAuthAvailable) {
      try {
        const existingUser = await getCurrentAuthUser();
        const signedInUser = await signInWithSupabase(email, passcode);
        // Require a real, locally-held session (session + user + access token) in addition
        // to the user object signInWithPassword() returns -- never trust authentication
        // without all three actually present.
        const session = signedInUser ? await getCurrentAuthSession() : null;
        if (!signedInUser || !session) {
          throw new Error(SAAS_ADMIN_AUTH_FAILURE_MESSAGE);
        }
        supabaseUser = signedInUser;

        platformSessionOwnership = resolveSupabaseSessionOwnership(
          existingUser?.id ?? "",
          supabaseUser.id,
          "platform_admin",
          platformSessionOwnership
        );
        if (platformSessionOwnership) writeSupabaseSessionOwnership(platformSessionOwnership);
        platformLoginOwnsSession = isSupabaseSessionOwnedBy(
          platformSessionOwnership,
          "platform_admin",
          supabaseUser.id
        );
      } catch {
        supabaseUser = null;
      }
    }

    if (supabaseUser) {
      try {
        const context = await getAuthContext();
        if (context.platformAdmin) {
          clearPlatformAdminSession();
          setPlatformAdminSupabaseSessionOwned(platformLoginOwnsSession);
          setIsPlatformAdminAuthenticated(true);
          setIsCustomerWorkspaceAuthenticated(Boolean(context.workspaceMember || context.customerWorkspace));
          setActiveTab(/^\/admin\/?$/.test(window.location.pathname) && new URLSearchParams(window.location.search).get("tab") === "saas" ? "saas" : "dashboard");
          setAppLogin(blankAppLogin);
          setAppLoginMessage("");
          addAuditLog("auth.login", `SaaS admin logged in with Supabase Auth: ${supabaseUser.email ?? email}`);
          return;
        }

        if (administrativePortal === "campaignos") {
          const admission = await administrativeAdmissionDependencies.discover("campaignos", supabaseUser.id);
          const verifiedUser = await getCurrentAuthUser();
          if (admission === "application_admin" && verifiedUser?.id === supabaseUser.id) {
            setPlatformAdminSupabaseSessionOwned(platformLoginOwnsSession);
            setAppLogin(blankAppLogin);
            setAppLoginMessage("");
            setAdministrativeAdmissionEpoch((current) => current + 1);
            addAuditLog("auth.login", `CampaignOS application administrator logged in: ${supabaseUser.email ?? email}`);
            return;
          }
        }

        if (platformLoginOwnsSession) {
          await signOutSupabase();
          clearSupabaseSessionOwnership("platform_admin", supabaseUser.id);
        }
        setPlatformAdminSupabaseSessionOwned(false);
        setIsPlatformAdminAuthenticated(false);
        setAppLoginMessage(
          administrativePortal === "campaignos"
            ? SAAS_ADMIN_AUTH_FAILURE_MESSAGE
            : context.role
              ? `Authenticated Supabase user has ${context.role} access, not platform_owner.`
              : "Authenticated Supabase user does not have a platform_owner membership row."
        );
        return;
      } catch (error) {
        if (platformLoginOwnsSession) {
          await signOutSupabase();
          clearSupabaseSessionOwnership("platform_admin", supabaseUser.id);
        }
        setPlatformAdminSupabaseSessionOwned(false);
        setIsPlatformAdminAuthenticated(false);
        const roleMessage = error instanceof Error ? error.message : "Unable to verify platform role";
        setAppLoginMessage(`Supabase Auth login succeeded, but role verification failed: ${roleMessage}.`);
        return;
      }
    }

    if (allowLocalFallback && matchesConfiguredPlatformAdminCredentials(email, passcode)) {
      writePlatformAdminSession(email);
      setPlatformAdminSupabaseSessionOwned(false);
      setIsPlatformAdminAuthenticated(true);
      setIsCustomerWorkspaceAuthenticated(false);
      setActiveTab(/^\/admin\/?$/.test(window.location.pathname) && new URLSearchParams(window.location.search).get("tab") === "saas" ? "saas" : "dashboard");
      setAppLogin(blankAppLogin);
      setAppLoginMessage("");
      addAuditLog("auth.login", `SaaS admin logged in with configured fallback credentials: ${email}`);
      return;
    }

    setIsPlatformAdminAuthenticated(false);
    setAppLoginMessage(SAAS_ADMIN_AUTH_FAILURE_MESSAGE);
  }

  async function logoutApplicationAdmin(): Promise<boolean> {
    await clearAccountFieldCollectionRecovery();
    purgeGrowthExecutionStorage();
    try {
      const currentUser = await getCurrentAuthUser();
      await signOutSupabase();
      if (await getCurrentAuthUser()) return false;
      if (currentUser?.id) clearSupabaseSessionOwnership("platform_admin", currentUser.id);
    } catch {
      return false;
    }
    clearPlatformAdminSession();
    clearCustomerSessionToken();
    setPlatformAdminSupabaseSessionOwned(false);
    setIsPlatformAdminAuthenticated(false);
    setAdministrativeAdmissionEpoch((current) => current + 1);
    window.location.assign("/");
    return true;
  }

  async function logoutAppAdmin() {
    await clearAccountFieldCollectionRecovery();
    purgeGrowthExecutionStorage();
    if (isSaasAdminRoute) {
      if (isSupabaseAuthAvailable && platformAdminSupabaseSessionOwned) {
        const currentUser = await getCurrentAuthUser();
        const ownership = readSupabaseSessionOwnership();
        if (isSupabaseSessionOwnedBy(ownership, "platform_admin", currentUser?.id ?? "")) {
          await signOutSupabase();
          clearSupabaseSessionOwnership("platform_admin", currentUser?.id ?? "");
        }
      }
      clearPlatformAdminSession();
      clearCustomerSessionToken();
      setPlatformAdminSupabaseSessionOwned(false);
      setIsPlatformAdminAuthenticated(false);
      window.location.assign("/");
      return;
    }
    if (isSupabaseAuthAvailable && platformAdminSupabaseSessionOwned) {
      const currentUser = await getCurrentAuthUser();
      const ownership = readSupabaseSessionOwnership();
      if (isSupabaseSessionOwnedBy(ownership, "platform_admin", currentUser?.id ?? "")) {
        await signOutSupabase();
        clearSupabaseSessionOwnership("platform_admin", currentUser?.id ?? "");
      }
    }
    clearPlatformAdminSession();
    clearCustomerSessionToken();
    setIsCustomerWorkspaceAuthenticated(false);
    setPlatformAdminSupabaseSessionOwned(false);
    setIsPlatformAdminAuthenticated(false);
    setCampaigns(initialCampaigns);
    setSigners(initialSigners);
    setAuthorities(initialAuthorities);
    setOrganization(initialOrganization);
    setScanItems([]);
    setAuditLogs([]);
    setIntegrations(initialIntegrationSettings);
    setCommercialPackages(initialCommercialPackages);
    setLocationOverrides({});
    setLocationOverrideReferences({});
    setLocationDeletions(emptyLocationDeletions);
    setActiveCampaignId(initialCampaigns[0]?.id ?? "");
    setCampaignDraft(initialCampaigns[0] ?? null);
    setCampaignFormMode("edit");
    setPublicForm(blankSigner);
    setPublicMessage("");
    setLastSignedSigner(null);
    setLastPublicOtpVerificationToken("");
    setBackendMessage("");
    setCommandOpen(false);
    setGlobalSearch("");
    const preservedRecoveryValues = new Map<string, string>();
    ["voiceup-onboarding-session-v1", "voiceup-device-id"].forEach((key) => {
      const value = window.localStorage.getItem(key);
      if (value) preservedRecoveryValues.set(key, value);
    });
    window.localStorage.clear();
    preservedRecoveryValues.forEach((value, key) => window.localStorage.setItem(key, value));
    window.sessionStorage.clear();
    window.location.assign("/");
  }

  async function managePlatformCampaign(entry: PlatformCampaignCatalogEntry) {
    if (!canAccessPlatformAdmin || !isBackendConfigured) {
      throw new Error("Verified platform authorization is required.");
    }
    pendingPlatformCampaignRef.current = {
      workspaceId: entry.workspaceId,
      campaignId: entry.campaignId
    };
    setBackendLoading(true);
    setBackendMessage("Verifying campaign workspace access...");
    try {
      await selectAuthorizedPlatformCampaign({
        workspaceId: entry.workspaceId,
        campaignId: entry.campaignId
      });
    } catch (error) {
      pendingPlatformCampaignRef.current = null;
      setBackendLoading(false);
      throw error;
    }
  }

  const marketingHome = (
    <MarketingHomePage
      theme={theme}
      setTheme={setTheme}
      onboardingOpen={onboardingOpen}
      onOpenOnboarding={() => setOnboardingOpen(true)}
      onCloseOnboarding={() => {
        if (getIsStartRoute()) {
          window.history.replaceState(null, "", "/#products");
          requestAnimationFrame(() => document.getElementById("products")?.scrollIntoView());
        }
        setOnboardingOpen(false);
      }}
      onCompleteOnboarding={completeOnboardingCampaign}
    />
  );
  const workspaceRestoreHome = (
    <MarketingHomePage
      theme={theme}
      setTheme={setTheme}
      onboardingOpen
      onOpenOnboarding={() => setOnboardingOpen(true)}
      onCloseOnboarding={() => window.location.assign("/")}
      onCompleteOnboarding={completeOnboardingCampaign}
    />
  );

  // ─── Route rendering ──────────────────────────────────────────────────────
  if (isSaasAdminPasswordResetRoute) {
    return <SaasAdminPasswordResetPage />;
  }

  if (isVoiceupLoginRoute) {
    return <VoiceupLoginPage theme={theme} onToggleTheme={() => setTheme((current) => current === "light" ? "dark" : "light")} />;
  }

  if (certificateVerificationRoute) {
    return <CertificateVerificationPage {...certificateVerificationRoute} />;
  }

  if (isVoiceupAccountRoute) {
    return <VoiceupAccountPage supporterAccountId={supporterAccountDashboardId || undefined} />;
  }

  if (isSupporterPortalRoute) {
    if (publicCampaignJourneyLoading) {
      return <SupporterGrowthPortalLoading />;
    }
    return publicCampaignJourney ? (
      <PublicCampaignJourneyPage journey={publicCampaignJourney} />
    ) : (
      <SupporterGrowthPortalNotFound
        unreachable={journeyUnreachable}
        onRetry={() => window.location.reload()}
      />
    );
  }

  if (isPublicCampaignRoute) {
    if (backendLoading || (isBackendConfigured && !remoteStateLoaded)) {
      return <PublicCampaignLoading message={backendMessage} />;
    }
    return activeCampaign ? (
      <div className="public-only-shell">
        <Suspense fallback={<PublicCampaignLoading message="Loading campaign..." />}>
        <PublicCampaignPage
          campaign={activeCampaign}
          customLocations={publicCampaignPayload?.customLocations ?? []}
          organization={organization}
          metrics={metrics}
          authority={authorityMatch?.authority}
          authorities={authorities}
          campaignSigners={campaignSigners}
          publicForm={publicForm}
          setPublicForm={setPublicForm}
          publicMessage={publicMessage}
          lastSignedSigner={lastSignedSigner}
          supporterAccountClaimGrant={supporterAccountClaimGrant}
          linkedSupporterAccount={linkedSupporterAccount}
          onSupporterAccountLinked={(link) => {
            if (
              lastSignedSigner
              && link.campaignId === lastSignedSigner.campaignId
              && link.supporterId === lastSignedSigner.id
            ) {
              setLinkedSupporterAccount(link);
              setSupporterAccountClaimGrant(null);
            }
          }}
          growthSnapshot={lastSignedGrowthSnapshot}
          growthPortal={lastSignedGrowthPortal}
          otpInput={otpInput}
          setOtpInput={setOtpInput}
          otpMessage={otpMessage}
          onStartNewJourney={startNewPublicSigningJourney}
          onSendOtp={sendOtp}
          onVerifyOtp={verifyOtp}
          onRetryVerifiedSupporterLookup={retryVerifiedPublicSupporterLookup}
          onGrowthShare={recordPublicShareGrowth}
          onUploadSupporterPhoto={isBackendConfigured ? uploadLastSupporterPhoto : undefined}
          onSaveDraft={isBackendConfigured ? saveVerifiedPublicDraft : undefined}
          onCommunicationConsentChange={isBackendConfigured ? updatePublicCommunicationConsent : undefined}
          onSubmitMovementRequest={isBackendConfigured ? submitPublicMovementRequest : undefined}
          movementRequests={publicMovementRequests}
          movementRequestsLoading={publicMovementRequestsLoading}
          movementRequestsError={publicMovementRequestsError}
          onRefreshMovementRequests={isBackendConfigured ? refreshPublicMovementRequests : undefined}
          onSubmitCoordinatorApplication={isBackendConfigured ? submitPublicCoordinatorApplication : undefined}
          locationOverrides={locationOverrides}
          locationDeletions={locationDeletions}
          onSubmit={submitPublicSignature}
        />
        </Suspense>
      </div>
    ) : (
      <PublicCampaignNotFound onRetry={() => window.location.reload()} />
    );
  }

  if (isCampaignAdminRoute) {
    if (backendLoading) return <PublicCampaignLoading message={backendMessage} />;
    if (!activeCampaign) return <CampaignAdminNotFound />;
    if (campaignAdminHandoffChecking) {
      return <PublicCampaignLoading message="Verifying authorized campaign access..." />;
    }
    if (!authenticatedAdminSlugs[activeCampaign.slug]) {
      return (
        <CampaignAdminLoginPage
          campaign={activeCampaign}
          adminLogin={adminLogin}
          setAdminLogin={setAdminLogin}
          message={adminLoginMessage}
          onSubmit={submitCampaignAdminLogin}
        />
      );
    }
  }

  if (isCampaignAdminRoute && campaignOperationsStatus !== "ready") {
    if (campaignOperationsStatus === "loading") {
      return <PublicCampaignLoading message="Loading authorized campaign data..." />;
    }

    return (
      <main className="app-loading-screen" role="alert">
        <div className="app-loading-card">
          <strong>{here("Campaign data unavailable")}</strong>
          <p>{here("Authorized operational data could not be loaded.")}</p>
          <button type="button" onClick={() => {
            setCampaignOperationsStatus("loading");
            setCampaignOperationsRetry(current => current + 1);
          }}>
            {here("Retry")}
          </button>
          <button type="button" onClick={() => void logoutCampaignAdmin()}>
            {here("Sign out")}
          </button>
        </div>
      </main>
    );
  }

  if (legalPage) return <LegalPage page={legalPage} />;
  if (isCampaignOsRoute) return <CampaignOsLandingPage theme={theme} onToggleTheme={() => setTheme((current) => current === "light" ? "dark" : "light")} />;
  if (isLandingPageRoute || isStartRoute) return marketingHome;
  if (!isAppRoute && !isSaasAdminRoute && !isCampaignAdminRoute && !isSupporterPortalRoute) {
    return marketingHome;
  }
  if ((isAppRoute || isSaasAdminRoute) && (backendLoading || authContextLoading || campaignOsAdmissionPending)) {
    return (
      <main className="app-loading-screen">
        <div className="app-loading-card">
          <div className="app-loading-spinner" aria-hidden="true" />
          <strong>{here("Connecting to campaign workspace")}</strong>
          <p>{tell(backendMessage)}</p>
        </div>
      </main>
    );
  }

  if (isCampaignOsApplicationAdmin) {
    return <CampaignOsApplicationAdmin onSignOut={logoutApplicationAdmin} />;
  }

  if (isSaasAdminRoute && !canAccessPlatformAdmin) {
    return (
      <SaasAppLoginPage
        mode="platform"
        appLogin={appLogin}
        setAppLogin={setAppLogin}
        message={appLoginMessage}
        onSubmit={submitAppLogin}
        onSwitchAccount={logoutApplicationAdmin}
      />
    );
  }

  // VoiceUp global administration: retain the existing platform authorization gate.
  if (
    isSaasAdminRoute &&
    canAccessPlatformAdmin &&
    /^\/admin\/?$/.test(window.location.pathname) &&
    new URLSearchParams(window.location.search).get("tab") !== "saas"
  ) {
    return <AdminPortalPage onSignOut={() => void logoutAppAdmin()} />;
  }

  if (isAppRoute && !canAccessCustomerWorkspace) {
    // Signed-out or unauthorized visitors get the unified sign-in, not campaign onboarding (that stays at /start).
    // It is rendered in place, not redirected, so an unauthorized session cannot loop between /app and /login.
    if (isBackendConfigured) {
      return <VoiceupLoginPage theme={theme} onToggleTheme={() => setTheme((current) => current === "light" ? "dark" : "light")} />;
    }
    return workspaceRestoreHome;
  }

  if (isBackendConfigured && (isAppRoute || isSaasAdminRoute) && !canRenderWorkspaceHydration({
    loaded: remoteStateLoaded,
    authPending: authContextLoading,
    context: workspaceEditingContext,
    contextIsCurrent: isWorkspaceEditingContextCurrent(workspaceEditingContext),
    selectedWorkspaceId: getSelectedWorkspaceId()
  })) {
    return <main className="app-loading-screen" role="status">
      <div className="app-loading-card">
        <strong>{cp2Translation.t("account.workspace.verifying")}</strong>
        <p>{cp2Translation.t("account.workspace.unavailable")}</p>
        <button type="button" onClick={() => invalidateWorkspaceEditingContext("manual")}>{cp2Translation.t("account.workspace.retry")}</button>
      </div>
    </main>;
  }

  return (
    <Toast.Provider swipeDirection="right">
      <Suspense fallback={<div role="status">{here("Loading workspace...")}</div>}>
<AppShell
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        theme={theme}
        setTheme={setTheme}
        commandOpen={commandOpen}
        setCommandOpen={setCommandOpen}
        globalSearch={globalSearch}
        setGlobalSearch={setGlobalSearch}
        toast={toast}
        setToast={setToast}
        campaigns={campaigns}
        activeCampaignId={activeCampaignId}
        fieldCollectionWorkspaceId={isCampaignAdminRoute ? (campaignAdminWorkspaceId || undefined) : (getSelectedWorkspaceId() ?? undefined)}
        setActiveCampaignId={setActiveCampaignId}
        activeCampaign={activeCampaign}
        campaignDraft={campaignDraft}
        setCampaignDraft={setCampaignDraft}
        campaignFormMode={campaignFormMode}
        setCampaignFormMode={setCampaignFormMode}
        isCampaignAdminRoute={isCampaignAdminRoute}
        campaignAdminSessionEmail={campaignAdminSessionEmail}
        campaignAdminCampaignId={isCampaignAdminRoute ? activeCampaign?.id ?? "" : ""}
        isAppRoute={isAppRoute || isSaasAdminRoute}
        canAccessPlatformAdmin={canAccessPlatformAdmin}
        showPlatformCampaignCatalog={isSaasAdminRoute && canAccessPlatformAdmin}
        platformCatalogClient={
          isBackendConfigured && canAccessPlatformAdmin
            ? getPlatformCampaignCatalogClient()
            : null
        }
        platformCatalogRefreshRevision={platformCatalogRefreshRevision}
        onManagePlatformCampaign={managePlatformCampaign}
        signers={signers}
        growthExecutionScope={!isCampaignAdminRoute && workspaceEditingContext
          && isWorkspaceEditingContextCurrent(workspaceEditingContext)
          ? {
              workspaceId: workspaceEditingContext.workspaceId,
              principalId: workspaceEditingContext.principalId,
              contextId: workspaceEditingContext.contextId
            }
          : undefined}
        growthRuntime={growthRuntime}
        setGrowthRuntime={setGrowthRuntime}
        authorities={authorities}
        setAuthorities={setAuthorities}
        organization={organization}
        setOrganization={setOrganization}
        scanItems={scanItems}
        setScanItems={setScanItems}
        confirmationQueue={confirmationQueue}
        auditLogs={auditLogs}
        integrations={integrations}
        setIntegrations={setIntegrations}
        commercialPackages={commercialPackages}
        setCommercialPackages={setCommercialPackages}
        locationOverrides={locationOverrides}
        locationDeletions={locationDeletions}
        metrics={metrics}
        authorityMatch={authorityMatch}
        dailyTotals={dailyTotals}
        weeklyTotals={weeklyTotals}
        stateTotals={stateTotals}
        districtTotals={districtTotals}
        blockTotals={blockTotals}
        panchayatTotals={panchayatTotals}
        campaignSigners={campaignSigners}
        saasSection={saasSection}
        setSaasSection={setSaasSection}
        publicForm={publicForm}
        setPublicForm={setPublicForm}
        publicMessage={publicMessage}
        lastSignedSigner={lastSignedSigner}
        growthSnapshot={lastSignedGrowthSnapshot}
        growthPortal={lastSignedGrowthPortal}
        otpInput={otpInput}
        setOtpInput={setOtpInput}
        otpMessage={otpMessage}
        scanText={scanText}
        setScanText={setScanText}
        isScanning={isScanning}
        scanMessage={scanMessage}
        secureFieldUploadAvailable={secureFieldUploadAvailable}
        secureFieldUploadMessage={secureFieldUploadAccess.message}
        secureFieldUploadReason={secureFieldUploadAccess.reason}
        broadcastMessage={broadcastMessage}
        setBroadcastMessage={setBroadcastMessage}
        copiedMessage={copiedMessage}
        locationCsvFile={locationCsvFile}
        setLocationCsvFile={setLocationCsvFile}
        authorityCsvFile={authorityCsvFile}
        setAuthorityCsvFile={setAuthorityCsvFile}
        csvUploadMessage={csvUploadMessage}
        setCsvUploadMessage={setCsvUploadMessage}
        backendMessage={backendMessage}
        onCreateCampaign={createCampaign}
        onCloneCampaign={cloneCampaign}
        onArchiveCampaign={archiveCampaign}
        onDeleteCampaign={deleteCampaign}
        onSaveCampaign={saveCampaign}
        onPublishCampaign={publishCampaign}
        onStudioCampaignPublished={refreshCampaignStudioPublication}
        onSubmitPublicSignature={submitPublicSignature}
        onStartPublicSigningJourney={startNewPublicSigningJourney}
        onSendOtp={sendOtp}
        onVerifyOtp={verifyOtp}
        onSavePublicDraft={isBackendConfigured ? saveVerifiedPublicDraft : undefined}
        onPublicCommunicationConsentChange={isBackendConfigured ? updatePublicCommunicationConsent : undefined}
        onSubmitPublicCoordinatorApplication={isBackendConfigured ? submitPublicCoordinatorApplication : undefined}
        onGrowthShare={recordPublicShareGrowth}
        onUploadScan={uploadScan}
        onOpenPrivateScan={openPrivateScan}
        onCreateManualScanItem={createManualScanItem}
        onUpdateScanParsedSigner={updateScanParsedSigner}
        onApproveScan={approveScan}
        onUpdateSignerStatus={updateSignerStatus}
        onAddAuthorityRule={addAuthorityRule}
        onAddAdminLocationOption={addAdminLocationOption}
        onRemoveAdminLocationOption={removeAdminLocationOption}
        onUploadLocationCsv={uploadLocationCsv}
        onUploadAuthorityCsv={uploadAuthorityCsv}
        onUpdateCampaignMedia={updateCampaignMedia}
        onUpdateCampaignDonationQr={updateCampaignDonationQr}
        onProvisionCampaignAdmin={provisionCampaignAdminAccount}
        campaignAdminProvisioningPending={campaignAdminProvisioningPending}
        campaignAdminProvisioningMessage={campaignAdminProvisioningMessage}
        onSelectSubscriptionPlan={selectSubscriptionPlan}
        onStartOneDayTrial={startOneDayTrial}
        onActivateSubscriptionManually={activateSubscriptionManually}
        onMarkSubscriptionPastDue={markSubscriptionPastDue}
        onCancelSubscription={cancelSubscription}
        onApplyCommercialPackage={applyCommercialPackage}
        onUpgradeSubscriptionPlan={upgradeSubscriptionPlan}
        onDowngradeSubscriptionPlan={downgradeSubscriptionPlan}
        onRenewSubscriptionPeriod={renewSubscriptionPeriod}
        onExtendSubscriptionPeriod={extendSubscriptionPeriod}
        onSuspendSubscriptionWithReason={suspendSubscriptionWithReason}
        onReactivateSuspendedSubscription={reactivateSuspendedSubscription}
        onCancelSubscriptionLifecycle={cancelSubscriptionLifecycle}
        onChangeSubscriptionBillingCycle={changeSubscriptionBillingCycle}
        onPurchaseEntitlementAddOn={purchaseEntitlementAddOn}
        onAuditIntegrationUpdate={() => addAuditLog("integration.updated", "Updated Razorpay key reference")}
        onCopyText={copyText}
        onLogoutCampaignAdmin={logoutCampaignAdmin}
        onLogoutAppAdmin={logoutAppAdmin}
      />
</Suspense>
    </Toast.Provider>
  );
}

// ─── Helpers local to App.tsx ─────────────────────────────────────────────────
function getLocationLevel(values: LocationWithPin): LocationDeletionLevel {
  if (values.panchayat.trim()) return "panchayat";
  if (values.block.trim()) return "block";
  return "district";
}

function VoiceUpRoot() {
  if (window.location.pathname.startsWith("/m/")) return <SharedMediaPage />;
  const fieldRoute = resolveFieldCollectionRoute(window.location.pathname, window.location.search);
  if (fieldRoute) return canPreviewDeferredCampaignOperations()
    ? <FieldCollectionRoute route={fieldRoute} />
    : <App />;
  // A customer's own web address: its homepage and list of campaigns. A campaign page only gets a way back to them.
  const portal = portalPlace(window.location);
  if (portal?.place === "campaign") return <><CampaignWayBack domain={portal.domain} /><App /></>;
  if (portal) return <Suspense fallback={null}><MovementPortal domain={portal.domain} place={portal.place} otherwise={<App />} /></Suspense>;
  return <App />;
}

export default VoiceUpRoot;
