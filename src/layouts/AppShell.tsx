import { daysAfter, indiaDay } from "../utils/indiaDay";
import { canPreviewDeferredCampaignOperations, isCampaignModuleAvailable } from "../entitlements/campaignModuleReadiness";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { motion } from "framer-motion";
import {
  Archive,
  BarChart3,
  AlertTriangle,
  Command,
  Copy,
  Crosshair,
  FileScan,
  FileText,
  Globe2,
  HandCoins,
  Landmark,
  Megaphone,
  Menu,
  MessageCircle,
  Moon,
  Network,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  TrendingUp,
  Trash2,
  UsersRound,
  WalletCards
} from "lucide-react";
import type { Campaign, Organization } from "../types";
import type { AuthorityRule, Signer, ScanReviewItem, AuditLogEntry, IntegrationSettings, CommercialPackage, ConfirmationQueueItem, ScanCaptureMetadata } from "../types";
import type { LocationDeletions, LocationDeletions as LD, LocationOverrides } from "../geography";
import { NavButton, type Tab } from "../components/NavButton";
import { LanguageSwitcher } from "../i18n";
import { CommandPalette } from "../components/CommandPalette";
import { AppToast } from "../components/AppToast";
import { DashboardTab } from "../pages/app/DashboardTab";
const CampaignsTab = lazy(() =>
  import("../pages/app/CampaignsTab").then((module) => ({ default: module.CampaignsTab }))
);
import { ActivityTab } from "../pages/app/ActivityTab";
import { SaasTab } from "../pages/app/SaasTab";
import { PublicPageTools } from "../publicPage/PublicPageTools";
import { IdeasTab } from "../pages/app/IdeasTab";
const PublicCampaignPage = lazy(async () => ({
  default: (await import("../pages/PublicCampaignPage")).PublicCampaignPage
}));
import type { getCampaignMetrics } from "../lib";
import type { BillingCadence, BillingPlan } from "../types";
import type { LocationDeletionLevel, LocationWithPin } from "../geography";
import type { ScanReviewItem as SRI } from "../types";
import type { ScanApprovalCounts } from "../scanApproval";
import type { FormEvent } from "react";
import { blankSigner } from "../constants";
import type { AiCampaignCopilotResult } from "../ai/types";
import { createId } from "../lib";
import { getCampaignAdminUrl, getCampaignPublicUrl } from "../utils/campaign";
import { formatAuthorityDisplay, getAppealAuthority } from "../utils/authority";
import { getCreateCampaignBlockReason, getSubscriptionBlockReason } from "../utils/subscription";
import { getCampaignEntitlements, type AddOnPurchaseRequest, type CampaignEntitlements, type FeatureKey } from "../entitlements";
import { GROWTH_FEATURE_FLAGS } from "../growth/constants";
import type { GrowthRuntimeState, GrowthShareContext, GrowthSupporterSnapshot } from "../growth/lifecycle";
import type { SupporterGrowthPortalModel } from "../growth/tree";
import { useTranslation } from "../i18n";
import { ProductMark, StatusText } from "../design/kit";
import { phrase, here, tell } from "../i18n/phrases";
import { shellWord } from "./shellCopy";
import { isGoudhanProductionCampaign } from "../config/goudhanProduction";
import {
  PlatformCampaignCatalogPanel,
  type PlatformCampaignCatalogPanelProps
} from "../components/PlatformCampaignCatalogPanel";

const MovementCrmTab = lazy(() =>
  import("../pages/app/MovementCrmTab").then((module) => ({ default: module.MovementCrmTab }))
);
const PlanHubTab = lazy(() => import("../pages/app/PlanHubTab").then((module) => ({ default: module.PlanHubTab })));
const ActHubTab = lazy(() => import("../pages/app/ActHubTab").then((module) => ({ default: module.ActHubTab })));
const FundModuleTab = lazy(() => import("../pages/app/FundModuleTab").then((module) => ({ default: module.FundModuleTab })));
const ProveModuleTab = lazy(() => import("../pages/app/ProveModuleTab").then((module) => ({ default: module.ProveModuleTab })));
const CoordinatorNetworkTab = lazy(() =>
  import("../pages/app/CoordinatorNetworkTab").then((module) => ({ default: module.CoordinatorNetworkTab }))
);
const GrowthDashboardTab = lazy(() =>
  import("../pages/app/GrowthDashboardTab").then((module) => ({ default: module.GrowthDashboardTab }))
);
const GauPointsDashboardPreview = lazy(() =>
  import("../growth/gauPoints/GauPointsDashboardPreview").then((module) => ({ default: module.GauPointsDashboardPreview }))
);
const CommandCenterTab = lazy(() =>
  import("../pages/app/CommandCenterTab").then((module) => ({ default: module.CommandCenterTab }))
);
const ScansTab = lazy(() =>
  import("../pages/app/ScansTab").then((module) => ({ default: module.ScansTab }))
);
const ReportsTab = lazy(() =>
  import("../pages/app/ReportsTab").then((module) => ({ default: module.ReportsTab }))
);
const EngagementTab = lazy(() =>
  import("../pages/app/EngagementTab").then((module) => ({ default: module.EngagementTab }))
);
const AiCampaignCopilot = lazy(() => import("../pages/app/AiCampaignCopilot"));

type AiReviewState = Record<string, "accepted" | "rejected" | "editing">;

function addDays(dateValue: string, days: number) {
  return daysAfter(dateValue || indiaDay(), days);
}

function slugifyCampaignTitle(value: string) {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || `ai-campaign-${Date.now()}`;
}

function campaignSnapshot(campaign: Campaign | null | undefined) {
  return campaign ? JSON.stringify(campaign) : "";
}

function readStoredIdList(storageKey: string) {
  try {
    const storedValue = window.localStorage.getItem(storageKey);
    const parsedValue = storedValue ? JSON.parse(storedValue) : [];
    return Array.isArray(parsedValue)
      ? parsedValue.filter((value): value is string => typeof value === "string")
      : [];
  } catch {
    return [];
  }
}

function writeStoredIdList(storageKey: string, ids: string[]) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(ids));
  } catch {
    // Campaign switching should keep working even when localStorage is unavailable.
  }
}

function getCampaignSelectorStatus(campaign: Campaign) {
  if (campaign.archivedAt) return "Archived";
  return campaign.status === "Closed" ? "Completed" : campaign.status;
}

function getCampaignSelectorStatusData(campaign: Campaign) {
  return campaign.archivedAt || campaign.status === "Closed" ? "Closed" : campaign.status;
}

function getCampaignAuthorityText(campaign: Campaign, authorities: AuthorityRule[]) {
  const authority = getAppealAuthority(campaign, authorities);
  return formatAuthorityDisplay(authority);
}

function getErrorDescription(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  return phrase(document.documentElement.lang, "Look through the campaign’s fields and your connection, then try again.");
}

function ModuleSkeleton() {
  const { language } = useTranslation();
  return (
    <div className="module-skeleton" role="status" aria-live="polite">
      <span className="skeleton-line short" />
      <span className="skeleton-line" />
      <span className="skeleton-line" />
      <span className="skeleton-card" />
      <strong>{phrase(language, "Opening…")}</strong>
    </div>
  );
}

interface ToastState {
  open: boolean;
  title: string;
  description: string;
}

interface AppShellProps {
  // Navigation
  activeTab: Tab;
  setActiveTab: React.Dispatch<React.SetStateAction<Tab>>;
  theme: "light" | "dark";
  setTheme: React.Dispatch<React.SetStateAction<"light" | "dark">>;
  commandOpen: boolean;
  setCommandOpen: React.Dispatch<React.SetStateAction<boolean>>;
  globalSearch: string;
  setGlobalSearch: React.Dispatch<React.SetStateAction<string>>;
  toast: ToastState;
  setToast: React.Dispatch<React.SetStateAction<ToastState>>;

  // Campaign selection
  campaigns: Campaign[];
  activeCampaignId: string;
  fieldCollectionWorkspaceId?: string;
  setActiveCampaignId: React.Dispatch<React.SetStateAction<string>>;
  activeCampaign: Campaign | undefined;
  campaignDraft: Campaign | null;
  setCampaignDraft: React.Dispatch<React.SetStateAction<Campaign | null>>;
  campaignFormMode: "create" | "edit";
  setCampaignFormMode: React.Dispatch<React.SetStateAction<"create" | "edit">>;
  isCampaignAdminRoute: boolean;
  campaignAdminSessionEmail: string;
  campaignAdminCampaignId: string;
  isAppRoute: boolean;
  canAccessPlatformAdmin: boolean;
  showPlatformCampaignCatalog: boolean;
  platformCatalogClient: PlatformCampaignCatalogPanelProps["client"] | null;
  platformCatalogRefreshRevision: number;
  onManagePlatformCampaign: PlatformCampaignCatalogPanelProps["onManageCampaign"];

  // Core state
  signers: Signer[];
  growthExecutionScope?: { workspaceId: string; principalId: string; contextId: string };
  growthRuntime: GrowthRuntimeState;
  setGrowthRuntime: React.Dispatch<React.SetStateAction<GrowthRuntimeState>>;
  authorities: AuthorityRule[];
  setAuthorities: React.Dispatch<React.SetStateAction<AuthorityRule[]>>;
  organization: Organization;
  setOrganization: React.Dispatch<React.SetStateAction<Organization>>;
  scanItems: ScanReviewItem[];
  setScanItems: React.Dispatch<React.SetStateAction<ScanReviewItem[]>>;
  confirmationQueue: ConfirmationQueueItem[];
  auditLogs: AuditLogEntry[];
  integrations: IntegrationSettings;
  setIntegrations: React.Dispatch<React.SetStateAction<IntegrationSettings>>;
  commercialPackages: CommercialPackage[];
  setCommercialPackages: React.Dispatch<React.SetStateAction<CommercialPackage[]>>;
  locationOverrides: LocationOverrides;
  locationDeletions: LocationDeletions;

  // Metrics / computed
  metrics: ReturnType<typeof getCampaignMetrics>;
  authorityMatch: { authority: AuthorityRule; score: number } | undefined;
  dailyTotals: Record<string, number>;
  weeklyTotals: Record<string, number>;
  stateTotals: Record<string, number>;
  districtTotals: Record<string, number>;
  blockTotals: Record<string, number>;
  panchayatTotals: Record<string, number>;
  campaignSigners: Signer[];

  // SaaS section
  saasSection: "organization" | "usage" | "packages" | "integrations" | "otp" | "governance" | "plans" | "entitlements";
  setSaasSection: React.Dispatch<
    React.SetStateAction<"organization" | "usage" | "packages" | "integrations" | "otp" | "governance" | "plans" | "entitlements">
  >;

  // Public signing (preview tab)
  publicForm: typeof blankSigner;
  setPublicForm: React.Dispatch<React.SetStateAction<typeof blankSigner>>;
  publicMessage: string;
  lastSignedSigner: Signer | null;
  growthSnapshot?: GrowthSupporterSnapshot;
  growthPortal?: SupporterGrowthPortalModel;
  otpInput: string;
  setOtpInput: React.Dispatch<React.SetStateAction<string>>;
  otpMessage: string;

  // Scan
  scanText: string;
  setScanText: React.Dispatch<React.SetStateAction<string>>;
  isScanning: boolean;
  scanMessage: string;

  // Engagement
  broadcastMessage: string;
  setBroadcastMessage: React.Dispatch<React.SetStateAction<string>>;
  copiedMessage: string;

  // CSV
  locationCsvFile: File | null;
  setLocationCsvFile: React.Dispatch<React.SetStateAction<File | null>>;
  authorityCsvFile: File | null;
  setAuthorityCsvFile: React.Dispatch<React.SetStateAction<File | null>>;
  csvUploadMessage: string;
  setCsvUploadMessage: React.Dispatch<React.SetStateAction<string>>;

  // Backend status
  backendMessage: string;

  // Command palette items

  // Handlers
  onCreateCampaign: () => void;
  onCloneCampaign: () => void;
  onArchiveCampaign: () => void;
  onDeleteCampaign: () => void;
  onSaveCampaign: (event: FormEvent) => void;
  onPublishCampaign: () => void;
  onStudioCampaignPublished: (campaignId: string) => void;
  onSubmitPublicSignature: (event: FormEvent) => Signer | boolean | void | Promise<Signer | boolean | void>;
  onStartPublicSigningJourney: () => void;
  onSendOtp: (method?: "screen_otp" | "phone_otp") => void;
  onVerifyOtp: () => import("../publicSigningJourney").PublicSigningVerificationOutcome | Promise<import("../publicSigningJourney").PublicSigningVerificationOutcome>;
  onSavePublicDraft?: () => void | Promise<void>;
  onPublicCommunicationConsentChange?: (granted: boolean) => void | Promise<void>;
  onSubmitPublicCoordinatorApplication?: () => void | Promise<void>;
  onGrowthShare: (share: GrowthShareContext) => void;
  secureFieldUploadAvailable: boolean;
  secureFieldUploadMessage: string;
  secureFieldUploadReason?: string;
  onUploadScan: (file: File, metadata?: ScanCaptureMetadata) => Promise<boolean>;
  onOpenPrivateScan: (scan: SRI) => Promise<string>;
  onCreateManualScanItem: () => void;
  onUpdateScanParsedSigner: (
    scanId: string,
    field: keyof SRI["parsedSigner"],
    value: string
  ) => void;
  onApproveScan: (scan: SRI | SRI[]) => Promise<ScanApprovalCounts>;
  onUpdateSignerStatus: (signerId: string, status: Signer["status"]) => void;
  onAddAuthorityRule: () => void;
  onAddAdminLocationOption: (values: LocationWithPin) => boolean | Promise<boolean>;
  onRemoveAdminLocationOption: (values: LocationWithPin, level: LocationDeletionLevel) => void;
  onUploadLocationCsv: (file: File) => void;
  onUploadAuthorityCsv: (file: File) => void;
  onUpdateCampaignMedia: (file: File) => void;
  onUpdateCampaignDonationQr: (file: File) => void;
  onProvisionCampaignAdmin: (email: string) => void | Promise<void>;
  campaignAdminProvisioningPending: boolean;
  campaignAdminProvisioningMessage: string;
  onSelectSubscriptionPlan: (planName: BillingPlan) => void;
  onStartOneDayTrial: () => void;
  onActivateSubscriptionManually: () => void;
  onMarkSubscriptionPastDue: () => void;
  onCancelSubscription: () => void;
  onApplyCommercialPackage: (pkg: CommercialPackage) => void;
  onUpgradeSubscriptionPlan: (planName: BillingPlan) => void;
  onDowngradeSubscriptionPlan: (planName: BillingPlan, effective?: "immediately" | "period_end") => void;
  onRenewSubscriptionPeriod: (periodDays: number) => void;
  onExtendSubscriptionPeriod: (extraDays: number) => void;
  onSuspendSubscriptionWithReason: (reason: string) => void;
  onReactivateSuspendedSubscription: () => void;
  onCancelSubscriptionLifecycle: (atPeriodEnd: boolean) => void;
  onChangeSubscriptionBillingCycle: (cadence: BillingCadence) => void;
  onPurchaseEntitlementAddOn: (request: AddOnPurchaseRequest) => void;
  onAuditIntegrationUpdate: () => void;
  onCopyText: (text: string) => void;
  onLogoutCampaignAdmin: () => void;
  onLogoutAppAdmin: () => void;
}

export function AppShell({
  activeTab,
  setActiveTab,
  theme,
  setTheme,
  commandOpen,
  setCommandOpen,
  globalSearch,
  setGlobalSearch,
  toast,
  setToast,
  campaigns,
  activeCampaignId,
  fieldCollectionWorkspaceId,
  setActiveCampaignId,
  activeCampaign,
  campaignDraft,
  setCampaignDraft,
  campaignFormMode,
  setCampaignFormMode,
  isCampaignAdminRoute,
  campaignAdminSessionEmail,
  campaignAdminCampaignId,
  isAppRoute,
  canAccessPlatformAdmin,
  showPlatformCampaignCatalog,
  platformCatalogClient,
  platformCatalogRefreshRevision,
  onManagePlatformCampaign,
  signers,
  growthExecutionScope,
  growthRuntime,
  setGrowthRuntime,
  authorities,
  setAuthorities,
  organization,
  setOrganization,
  scanItems,
  setScanItems,
  confirmationQueue,
  auditLogs,
  integrations,
  setIntegrations,
  commercialPackages,
  setCommercialPackages,
  locationOverrides,
  locationDeletions,
  metrics,
  authorityMatch,
  dailyTotals,
  weeklyTotals,
  stateTotals,
  districtTotals,
  blockTotals,
  panchayatTotals,
  campaignSigners,
  saasSection,
  setSaasSection,
  publicForm,
  setPublicForm,
  publicMessage,
  lastSignedSigner,
  growthSnapshot,
  growthPortal,
  otpInput,
  setOtpInput,
  otpMessage,
  scanText,
  setScanText,
  isScanning,
  scanMessage,
  broadcastMessage,
  setBroadcastMessage,
  copiedMessage,
  locationCsvFile,
  setLocationCsvFile,
  authorityCsvFile,
  setAuthorityCsvFile,
  csvUploadMessage,
  setCsvUploadMessage,
  backendMessage,
  onCreateCampaign,
  onCloneCampaign,
  onArchiveCampaign,
  onDeleteCampaign,
  onSaveCampaign,
  onPublishCampaign,
  onStudioCampaignPublished,
  onSubmitPublicSignature,
  onStartPublicSigningJourney,
  onSendOtp,
  onVerifyOtp,
  onSavePublicDraft,
  onPublicCommunicationConsentChange,
  onSubmitPublicCoordinatorApplication,
  onGrowthShare,
  secureFieldUploadAvailable,
  secureFieldUploadMessage,
  secureFieldUploadReason,
  onUploadScan,
  onOpenPrivateScan,
  onCreateManualScanItem,
  onUpdateScanParsedSigner,
  onApproveScan,
  onUpdateSignerStatus,
  onAddAuthorityRule,
  onAddAdminLocationOption,
  onRemoveAdminLocationOption,
  onUploadLocationCsv,
  onUploadAuthorityCsv,
  onUpdateCampaignMedia,
  onUpdateCampaignDonationQr,
  onProvisionCampaignAdmin,
  campaignAdminProvisioningPending,
  campaignAdminProvisioningMessage,
  onSelectSubscriptionPlan,
  onStartOneDayTrial,
  onActivateSubscriptionManually,
  onMarkSubscriptionPastDue,
  onCancelSubscription,
  onApplyCommercialPackage,
  onUpgradeSubscriptionPlan,
  onDowngradeSubscriptionPlan,
  onRenewSubscriptionPeriod,
  onExtendSubscriptionPeriod,
  onSuspendSubscriptionWithReason,
  onReactivateSuspendedSubscription,
  onCancelSubscriptionLifecycle,
  onChangeSubscriptionBillingCycle,
  onPurchaseEntitlementAddOn,
  onAuditIntegrationUpdate,
  onCopyText,
  onLogoutCampaignAdmin,
  onLogoutAppAdmin
}: AppShellProps) {
  const { t, language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const [aiCopilotOpen, setAiCopilotOpen] = useState(false);
  const [aiDraftAppliedFocusKey, setAiDraftAppliedFocusKey] = useState(0);
  const [authorityFocusKey, setAuthorityFocusKey] = useState(0);
  const [aiUndoDraft, setAiUndoDraft] = useState<Campaign | null>(null);
  const [operationNotice, setOperationNotice] = useState<{
    title: string;
    description: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const pinnedCampaignStorageKey = `voiceup-campaign-selector-pinned-${organization.id}`;
  const recentCampaignStorageKey = `voiceup-campaign-selector-recent-${organization.id}`;
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  useEffect(() => {
    if (!mobileNavOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileNavOpen(false);
        document.getElementById("campaign-mobile-menu")?.focus();
      }
    };
    document.querySelector<HTMLButtonElement>(".mobile-nav-close")?.focus();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [mobileNavOpen]);
  const [campaignSelectorOpen, setCampaignSelectorOpen] = useState(false);
  const [campaignSelectorQuery, setCampaignSelectorQuery] = useState("");
  const [campaignSelectorStatus, setCampaignSelectorStatus] = useState("");
  const [pinnedCampaignIds, setPinnedCampaignIds] = useState<string[]>(() =>
    readStoredIdList(pinnedCampaignStorageKey)
  );
  const [recentCampaignIds, setRecentCampaignIds] = useState<string[]>(() =>
    readStoredIdList(recentCampaignStorageKey)
  );
  const campaignAuthorityTextById = useMemo(
    () => new Map(campaigns.map((campaign) => [campaign.id, getCampaignAuthorityText(campaign, authorities)])),
    [authorities, campaigns]
  );
  const savedCampaignSnapshot = campaignFormMode === "edit" ? campaignSnapshot(activeCampaign) : "";
  const draftCampaignSnapshot = campaignSnapshot(campaignDraft);
  const hasUnsavedCampaignChanges = Boolean(campaignDraft) && (
    campaignFormMode === "create" || draftCampaignSnapshot !== savedCampaignSnapshot
  );
  const campaignCreationBlockReason = getCreateCampaignBlockReason(organization, campaigns);
  const campaignCreationLocked = Boolean(campaignCreationBlockReason);
  const canShowWorkspaceCreateActions = !isCampaignAdminRoute && activeTab === "dashboard";
  // Single source of truth for feature availability: every gate below reads
  // from the centralized entitlement engine (`Base Plan + Add-ons = Effective
  // Entitlements`) instead of comparing `organization.plan` directly.
  const campaignEntitlements = useMemo(() => getCampaignEntitlements(organization), [organization]);
  const enabledFeatureKeys = new Set(organization.enabledFeatureKeys ?? []);
  const hasWorkspaceFeature = (featureKey: string) =>
    canAccessPlatformAdmin || campaignEntitlements.features[featureKey as FeatureKey] === true;
  const canUseGrowthEngine =
    hasWorkspaceFeature(GROWTH_FEATURE_FLAGS.growthEngine) ||
    enabledFeatureKeys.has(GROWTH_FEATURE_FLAGS.legacyMovementCrm);
  const isGoudhanExperience = isGoudhanProductionCampaign(activeCampaign, organization);
  const showUnfinishedModules = !isGoudhanExperience;
  const canUseReports = hasWorkspaceFeature("basic_reports") || hasWorkspaceFeature("advanced_reports");
  const canUseAiCopilot = isCampaignModuleAvailable(
    "aiCopilot", campaignEntitlements.features.ai_copilot === true
  );
  const canUseFieldCollection = isCampaignModuleAvailable(
    "fieldCollection", campaignEntitlements.features.field_collection === true
  );
  const canOpenGrowthModule = isCampaignModuleAvailable(
    "growth",
    campaignEntitlements.features[GROWTH_FEATURE_FLAGS.growthEngine as FeatureKey] === true
  );
  const gauPointsReadOnlyEnabled =
    import.meta.env.DEV && import.meta.env.VITE_GAUPOINTS_READ_ONLY === "true";

  useEffect(() => {
    if (!canUseAiCopilot) {
      setAiCopilotOpen(false);
    }

    const restrictedTab =
      (activeTab === "growth" && !canOpenGrowthModule) ||
      (activeTab === "scans" && !canUseFieldCollection) ||
      (activeTab === "ideas" &&
        (!canAccessPlatformAdmin || isCampaignAdminRoute));

    if (restrictedTab) {
      setActiveTab("dashboard");
    }
  }, [
    activeTab,
    setActiveTab,
    canUseAiCopilot,
    canOpenGrowthModule,
    canUseFieldCollection,
    canAccessPlatformAdmin,
    isCampaignAdminRoute
  ]);

  useEffect(() => {
    if (activeTab === "gaupoints" && (!gauPointsReadOnlyEnabled || !activeCampaign?.id)) {
      setActiveTab("dashboard");
    }
  }, [activeCampaign?.id, activeTab, gauPointsReadOnlyEnabled, setActiveTab]);

  useEffect(() => {
    setPinnedCampaignIds(readStoredIdList(pinnedCampaignStorageKey));
    setRecentCampaignIds(readStoredIdList(recentCampaignStorageKey));
  }, [pinnedCampaignStorageKey, recentCampaignStorageKey]);

  useEffect(() => {
    const validCampaignIds = new Set(campaigns.map((campaign) => campaign.id));
    writeStoredIdList(
      pinnedCampaignStorageKey,
      pinnedCampaignIds.filter((campaignId) => validCampaignIds.has(campaignId))
    );
  }, [campaigns, pinnedCampaignIds, pinnedCampaignStorageKey]);

  useEffect(() => {
    const validCampaignIds = new Set(campaigns.map((campaign) => campaign.id));
    writeStoredIdList(
      recentCampaignStorageKey,
      recentCampaignIds.filter((campaignId) => validCampaignIds.has(campaignId)).slice(0, 6)
    );
  }, [campaigns, recentCampaignIds, recentCampaignStorageKey]);

  const platformSelectorEnabled = Boolean(
    showPlatformCampaignCatalog &&
    canAccessPlatformAdmin &&
    platformCatalogClient &&
    !isCampaignAdminRoute
  );

  const [platformSelectorEntries, setPlatformSelectorEntries] =
    useState<Parameters<PlatformCampaignCatalogPanelProps["onManageCampaign"]>[0][]>([]);
  const [platformSelectorLoading, setPlatformSelectorLoading] = useState(true);
  const [platformSelectorError, setPlatformSelectorError] = useState("");
  const [platformSelectorBusy, setPlatformSelectorBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setPlatformSelectorEntries([]);
    setPlatformSelectorError("");
    setPlatformSelectorLoading(true);

    if (platformSelectorEnabled && campaignSelectorOpen && platformCatalogClient) {
      const client = platformCatalogClient;

      import("../platformCampaignCatalog")
        .then(({ loadPlatformCampaignCatalog }) =>
          loadPlatformCampaignCatalog(client)
        )
        .then((catalog) => {
          if (active) setPlatformSelectorEntries(catalog.campaigns);
        })
        .catch(() => {
          if (active) setPlatformSelectorError(say("The campaigns could not be read. Close this list and open it again."));
        })
        .finally(() => {
          if (active) setPlatformSelectorLoading(false);
        });
    }

    return () => { active = false; };
  }, [
    platformSelectorEnabled,
    campaignSelectorOpen,
    platformCatalogClient,
    platformCatalogRefreshRevision
  ]);

  const campaignSelectorSearchTerm = campaignSelectorQuery.trim().toLowerCase();

  const visiblePlatformCampaigns = platformSelectorEntries.filter((entry) =>
    [
      entry.campaignTitle,
      entry.workspaceName,
      entry.campaignSlug,
      entry.campaignStatus
    ].join(" ").toLowerCase().includes(campaignSelectorSearchTerm) && (!campaignSelectorStatus ||
      (entry.campaignStatus.toLowerCase() === "closed" ? "completed" : entry.campaignStatus.toLowerCase()) === campaignSelectorStatus)
  );
  const visibleCampaigns = useMemo(() => {
    if (!campaignSelectorSearchTerm && !campaignSelectorStatus) return campaigns;
    return campaigns.filter((campaign) =>
      [
        campaign.title,
        campaign.slug,
        campaign.category,
        campaign.status,
        getCampaignSelectorStatus(campaign),
        campaignAuthorityTextById.get(campaign.id),
        campaign.location,
        campaign.state,
        campaign.district,
        campaign.country
      ]
        .join(" ")
        .toLowerCase()
        .includes(campaignSelectorSearchTerm) && (!campaignSelectorStatus ||
          getCampaignSelectorStatus(campaign).toLowerCase() === campaignSelectorStatus)
    );
  }, [campaignAuthorityTextById, campaignSelectorSearchTerm, campaignSelectorStatus, campaigns]);
  const shouldWindowCampaignList = visibleCampaigns.length > 100;
  const campaignGroupRenderLimit = shouldWindowCampaignList ? 80 : Number.POSITIVE_INFINITY;
  const pinnedCampaignIdSet = useMemo(() => new Set(pinnedCampaignIds), [pinnedCampaignIds]);
  const pinnedCampaigns = pinnedCampaignIds
    .map((campaignId) => visibleCampaigns.find((campaign) => campaign.id === campaignId))
    .filter((campaign): campaign is Campaign => Boolean(campaign));
  const recentCampaigns = recentCampaignIds
    .map((campaignId) => visibleCampaigns.find((campaign) => campaign.id === campaignId))
    .filter((campaign): campaign is Campaign => Boolean(campaign));
  const draftCampaigns = visibleCampaigns.filter(
    (campaign) => campaign.status === "Draft" && getCampaignSelectorStatus(campaign) !== "Archived"
  );
  const publishedCampaigns = visibleCampaigns.filter(
    (campaign) => campaign.status === "Published" && getCampaignSelectorStatus(campaign) !== "Archived"
  );
  const pausedCampaigns = visibleCampaigns.filter(
    (campaign) => campaign.status === "Paused" && getCampaignSelectorStatus(campaign) !== "Archived"
  );
  const completedCampaigns = visibleCampaigns.filter(
    (campaign) => campaign.status === "Closed" && !campaign.archivedAt
  );
  const archivedCampaigns = visibleCampaigns.filter(
    (campaign) => Boolean(campaign.archivedAt)
  );

  function isBlockedByDeploymentReadiness(tab: Tab): boolean {
    if (tab === "scans") return campaignEntitlements.features.field_collection === true && !canUseFieldCollection;
    if (tab === "growth") {
      return campaignEntitlements.features[GROWTH_FEATURE_FLAGS.growthEngine as FeatureKey] === true && !canOpenGrowthModule;
    }
    if (tab === "act") return !canPreviewDeferredCampaignOperations();
    return false;
  }

  function getLockedTabNotice(tab: Tab): { title: string; description: string } {
    if (isBlockedByDeploymentReadiness(tab)) {
      return {
        title: say("This part is switched off here"),
        description: say("Your plan includes it, but VoiceUp has not switched it on at this address yet. The rest of your campaign works as usual.")
      };
    }
    return {
      title: say("Not in your plan yet"),
      description: `${getLockedTabMessage(tab)} ${say("VoiceUp adds it when you ask. Your campaigns and records stay as they are.")}`
    };
  }

  function getLockedTabMessage(tab: Tab): string {
    const messages: Partial<Record<Tab, string>> = {
      command: t("settings.shell.locks.command"),
      public: t("settings.shell.locks.public"),
      movement: t("settings.shell.locks.movement"),
      coordinators: t("settings.shell.locks.movement"),
      fund: t("framework.placeholder.locked"),
      prove: t("framework.placeholder.locked"),
      growth: t("settings.shell.locks.growth"),
      gaupoints: "GauPoints is available only in Development read-only mode.",
      scans: t("settings.shell.locks.scans"),
      reports: t("settings.shell.locks.reports"),
      engagement: t("settings.shell.locks.engagement"),
      activity: t("settings.shell.locks.activity"),
      saas: t("settings.shell.locks.saas"),
      ideas: t("settings.shell.locks.ideas")
    };
    return messages[tab] ?? t("settings.shell.locks.default");
  }

  function canAccessWorkspaceTab(tab: Tab): boolean {
    if (tab === "ideas") return canAccessPlatformAdmin && !isCampaignAdminRoute;
    if (tab === "act") return canPreviewDeferredCampaignOperations();
    if (tab === "growth") return canOpenGrowthModule;
    if (tab === "scans") return canUseFieldCollection;
    if (tab === "gaupoints") return gauPointsReadOnlyEnabled && Boolean(activeCampaign?.id);
    if (canAccessPlatformAdmin) return true;
    if (tab === "dashboard" || tab === "command" || tab === "plan" || tab === "fund" || tab === "prove" || tab === "campaigns") return true;
    if (tab === "public") return hasWorkspaceFeature("public_signing");
    if (tab === "reports") return canUseReports;
    if (tab === "movement") return hasWorkspaceFeature("movement_crm");
    if (tab === "coordinators") return hasWorkspaceFeature("movement_crm");
    if (tab === "engagement") return hasWorkspaceFeature("communication_hub");
    if (tab === "activity") return hasWorkspaceFeature("roles");
    if (tab === "saas") return false;
    return false;
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("ai") === "1") {
      if (!canUseAiCopilot) {
        setOperationNotice({
          title: t("settings.shell.upgradeRequired"),
          description: `${say("Writing help comes with the Growth, Pro Movement and Enterprise plans.")} ${say("VoiceUp adds it when you ask. Your campaigns and records stay as they are.")}`
        });
      } else if (campaignCreationBlockReason) {
        setOperationNotice({
          title: t("settings.shell.upgradeRequired"),
          description: campaignCreationBlockReason
        });
      } else {
        setAiCopilotOpen(true);
      }
      params.delete("ai");
      const nextQuery = params.toString();
      const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", nextUrl);
    }
  }, [campaignCreationBlockReason, canUseAiCopilot]);

  function openFieldCollectionPortal() {
    if (!canUseFieldCollection || !canPreviewDeferredCampaignOperations()) {
      requestTabChange("scans");
      return;
    }

    if (!fieldCollectionWorkspaceId || !activeCampaignId) {
      window.location.assign("/field-collection");
      return;
    }

    const params = new URLSearchParams({
      workspaceId: fieldCollectionWorkspaceId,
      campaignId: activeCampaignId,
      ...(activeCampaign?.slug ? {campaignSlug: activeCampaign.slug} : {})
    });

    window.location.assign(`/field-collection?${params.toString()}`);
  }
  function requestTabChange(tab: Tab) {
    if (isCampaignAdminRoute && (tab === "saas" || tab === "ideas")) {
      setOperationNotice({
        title: t("settings.shell.platformAccessRequired"),
        description: t("settings.shell.platformAccessHelp")
      });
      return;
    }
    if ((tab === "saas" || tab === "ideas") && !canAccessPlatformAdmin) {
      setOperationNotice({
          title: t("settings.shell.platformAccessRequired"),
          description: t("settings.shell.platformAccessHelp")
      });
      return;
    }
    if (!canAccessWorkspaceTab(tab)) {
      setOperationNotice(getLockedTabNotice(tab));
      setActiveTab("dashboard");
      return;
    }
    if (
      tab !== activeTab &&
      activeTab === "campaigns" &&
      hasUnsavedCampaignChanges &&
      !window.confirm(t("campaignAdmin.confirm.leaveUnsaved"))
    ) {
      return;
    }
    setOperationNotice(null);
    setActiveTab(tab);
    setMobileNavOpen(false);
  }

  useEffect(() => {
    if (!canAccessWorkspaceTab(activeTab)) {
      setOperationNotice(getLockedTabNotice(activeTab));
      setActiveTab("dashboard");
    }
  }, [activeTab, canAccessPlatformAdmin, organization.enabledFeatureKeys, organization.plan, setActiveTab]);

  /** The authority step of the campaign form, from the menu, the dashboard, the command centre or the communication screens. */
  function openAuthorities() {
    setAuthorityFocusKey((current) => current + 1);
    requestTabChange("campaigns");
  }

  function requestUpgradePlan() {
    if (isCampaignAdminRoute) {
      setOperationNotice({
        title: t("settings.shell.platformAccessRequired"),
        description: t("settings.shell.platformAccessHelp")
      });
      return;
    }
    if (canAccessPlatformAdmin) {
      requestTabChange("saas");
      return;
    }
    setOperationNotice({
      title: say("Not in your plan yet"),
      description: `${campaignCreationBlockReason || say("Your plan has no room for another campaign.")} ${say("VoiceUp adds it when you ask. Your campaigns and records stay as they are.")}`
    });
  }

  function requestAiCampaignCreation() {
    if (isCampaignAdminRoute) {
      setOperationNotice({
        title: t("settings.shell.platformAccessRequired"),
        description: t("settings.shell.platformAccessHelp")
      });
      return;
    }
    if (!canUseAiCopilot) {
      setOperationNotice({
        title: say("Not in your plan yet"),
        description: `${say("Writing help comes with the Growth, Pro Movement and Enterprise plans.")} ${say("VoiceUp adds it when you ask. Your campaigns and records stay as they are.")}`
      });
      return;
    }
    if (campaignCreationLocked) {
      requestUpgradePlan();
      return;
    }
    setOperationNotice(null);
    setAiCopilotOpen(true);
  }

  function requestCreateCampaign() {
    if (isCampaignAdminRoute) return;
    if (
      activeTab === "campaigns" &&
      hasUnsavedCampaignChanges &&
      !window.confirm(t("campaignAdmin.confirm.startNewUnsaved"))
    ) {
      return;
    }
    setOperationNotice(null);
    setCampaignSelectorOpen(false);
    setCampaignSelectorQuery("");
    setCommandOpen(false);
    setGlobalSearch("");
    setAiCopilotOpen(false);
    onCreateCampaign();
    if (campaignCreationBlockReason) {
      setOperationNotice({
        title: say("A new campaign cannot be started"),
        description: campaignCreationBlockReason
      });
    }
  }

  function selectCampaign(campaignId: string): boolean {
    if (isCampaignAdminRoute) return false;
    const selectedCampaign = campaigns.find((campaign) => campaign.id === campaignId);
    if (!selectedCampaign) return false;
    if (
      hasUnsavedCampaignChanges &&
      !window.confirm(t("campaignAdmin.confirm.switchUnsaved"))
    ) {
      return false;
    }
    setCampaignFormMode("edit");
    setActiveCampaignId(selectedCampaign.id);
    setRecentCampaignIds((current) => [
      selectedCampaign.id,
      ...current.filter((currentCampaignId) => currentCampaignId !== selectedCampaign.id)
    ].slice(0, 6));
    setCampaignSelectorOpen(false);
    setCampaignSelectorQuery("");
    return true;
  }

  async function requestManagePlatformCampaign(
    entry: Parameters<PlatformCampaignCatalogPanelProps["onManageCampaign"]>[0]
  ) {
    if (!canAccessPlatformAdmin || !platformCatalogClient) return;
    if (
      hasUnsavedCampaignChanges
      && !window.confirm(t("campaignAdmin.confirm.switchUnsaved"))
    ) return;
    setCampaignSelectorOpen(false);
    setOperationNotice(null);
    await onManagePlatformCampaign(entry);
  }

  function requestOpenCampaignDashboard() {
    if (hasUnsavedCampaignChanges && !window.confirm(t("campaignAdmin.confirm.dashboardUnsaved"))) {
      return;
    }
    setCampaignSelectorOpen(false);
    setOperationNotice(null);
    setActiveTab("dashboard");
  }

  function requestDuplicateCampaign() {
    if (isCampaignAdminRoute) return;
    if (!campaignDraft) return;
    if (hasUnsavedCampaignChanges && !window.confirm(t("campaignAdmin.confirm.duplicateUnsaved"))) {
      return;
    }
    onCloneCampaign();
    setCampaignSelectorOpen(false);
  }

  function requestArchiveCampaign() {
    if (isCampaignAdminRoute) return;
    if (campaignFormMode === "create" || !activeCampaign) return;
    if (hasUnsavedCampaignChanges && !window.confirm(t("campaignAdmin.confirm.archiveUnsaved"))) {
      return;
    }
    if (!window.confirm(`${t("campaignAdmin.confirm.archive")} "${activeCampaign.title || t("campaignAdmin.common.thisCampaign")}"?`)) return;
    onArchiveCampaign();
    setCampaignSelectorOpen(false);
  }

  function requestDeleteCampaign() {
    if (isCampaignAdminRoute) return;
    if (campaignFormMode === "create" || !activeCampaign) return;
    if (hasUnsavedCampaignChanges && !window.confirm(t("campaignAdmin.confirm.deleteUnsaved"))) {
      return;
    }
    const campaignName = activeCampaign.title || t("campaignAdmin.common.thisCampaign");
    if (!window.confirm(`${t("campaignAdmin.confirm.deletePrefix")} "${campaignName}" ${t("campaignAdmin.confirm.deleteSuffix")}`)) return;
    onDeleteCampaign();
    setCampaignSelectorOpen(false);
  }

  function togglePinnedCampaign(campaignId: string) {
    setPinnedCampaignIds((current) =>
      current.includes(campaignId)
        ? current.filter((currentCampaignId) => currentCampaignId !== campaignId)
        : [campaignId, ...current]
    );
  }

  function renderCampaignSelectorItem(campaign: Campaign, groupName: string) {
    const isSelected = campaignFormMode === "edit" && activeCampaignId === campaign.id;
    const isPinned = pinnedCampaignIdSet.has(campaign.id);
    const authorityText = campaignAuthorityTextById.get(campaign.id) || t("campaignAdmin.selector.authorityNotConfigured");
    return (
      <div className="campaign-switcher-item" key={`${groupName}-${campaign.id}`}>
        <button
          className={isSelected ? "selected" : ""}
          type="button"
          onClick={() => selectCampaign(campaign.id)}
        >
          <span>
            <strong>{campaign.title || t("campaignAdmin.selector.untitled")}</strong>
            <small>
              {campaign.slug ? `/${campaign.slug}` : t("campaignAdmin.selector.noSlug")} Â· {authorityText}
            </small>
          </span>
          <span className="status-pill" data-status={getCampaignSelectorStatusData(campaign)}>
            {t(`campaignAdmin.status.${getCampaignSelectorStatus(campaign).toLowerCase()}`)}
          </span>
        </button>
        <button
          className={isPinned ? "campaign-pin-button active" : "campaign-pin-button"}
          type="button"
          aria-label={t(isPinned ? "campaignAdmin.selector.removeFavourite" : "campaignAdmin.selector.favourite")}
          onClick={() => togglePinnedCampaign(campaign.id)}
        >
          <Star size={15} />
        </button>
      </div>
    );
  }

  function renderCampaignSelectorGroup(title: string, groupCampaigns: Campaign[]) {
    if (groupCampaigns.length === 0) return null;
    const renderedCampaigns = groupCampaigns.slice(0, campaignGroupRenderLimit);
    return (
      <section className="campaign-switcher-group" aria-label={title}>
        <div className="campaign-switcher-group-header">
          <span>{title}</span>
          <small>{groupCampaigns.length}</small>
        </div>
        {renderedCampaigns.map((campaign) => renderCampaignSelectorItem(campaign, title))}
        {renderedCampaigns.length < groupCampaigns.length && (
          <p className="campaign-switcher-window-note">
            {t("campaignAdmin.selector.showingFirst")} {renderedCampaigns.length} {t("campaignAdmin.selector.of")} {groupCampaigns.length}. {t("campaignAdmin.selector.narrowResults")}
          </p>
        )}
      </section>
    );
  }

  function handleSafeSaveCampaign(event: FormEvent) {
    setOperationNotice(null);
    try {
      onSaveCampaign(event);
    } catch (error) {
      event.preventDefault();
      setOperationNotice({
        title: say("The campaign was not saved"),
        description: getErrorDescription(error),
        actionLabel: say("Look at the campaign"),
        onAction: () => requestTabChange("campaigns")
      });
    }
  }

  function handleSafePublishCampaign() {
    setOperationNotice(null);
    try {
      onPublishCampaign();
    } catch (error) {
      setOperationNotice({
        title: say("The campaign was not published"),
        description: getErrorDescription(error),
        actionLabel: say("Publish again"),
        onAction: handleSafePublishCampaign
      });
    }
  }

  function applyAiDraftToCampaign(
    aiResult: AiCampaignCopilotResult,
    reviewState: AiReviewState
  ) {
    if (!campaignDraft) return;
    setAiUndoDraft(campaignDraft);
    const isRejected = (section: string) => reviewState[section] === "rejected";
    // The appeal is addressed to an authority, so working notes stay out of it. Goals and dates
    // are the organiser's decision: a model never supplies them.
    const written = aiResult.source === "ai";
    const objectiveText = aiResult.draft.objectives.map((item) => `- ${item}`).join("\n");
    const volunteerText = aiResult.draft.volunteerPlan.map((item) => `- ${item}`).join("\n");
    const appealSections = [
      !isRejected("Campaign Title") ? `Subtitle:\n${aiResult.draft.subtitle}` : "",
      !isRejected("Full Description") ? aiResult.draft.fullDescription : campaignDraft.appealContent,
      !isRejected("Full Description") ? `Problem statement:\n${aiResult.draft.problemStatement}` : "",
      !isRejected("Objectives") ? `Objectives:\n${objectiveText}` : "",
      !isRejected("Full Description") ? `Expected outcome:\n${aiResult.draft.expectedOutcome}` : "",
      ...(written ? [] : [
        !isRejected("Authority") ? `Suggested authority:\n${aiResult.draft.suggestedAuthority}` : "",
        !isRejected("Summary") ? `Suggested tags:\n${aiResult.draft.suggestedTags.join(", ")}` : "",
        !isRejected("Summary") ? `Suggested banner style:\n${aiResult.draft.suggestedBannerStyle}` : "",
        !isRejected("Summary") ? `Suggested hero image prompt:\n${aiResult.draft.suggestedHeroImagePrompt}` : "",
        !isRejected("Volunteer Plan") ? `Volunteer plan:\n${volunteerText}` : "",
        !isRejected("Press Release") ? `Press release:\n${aiResult.draft.pressRelease}` : ""
      ])
    ].filter(Boolean).join("\n\n");

    const newCampaignId = createId("cmp");
    const newSlug = `${slugifyCampaignTitle(aiResult.draft.title)}-${Date.now()}`;
    const nextDraft: Campaign = {
      ...campaignDraft,
      id: newCampaignId,
      slug: newSlug,
      status: "Draft",
      title: isRejected("Campaign Title") ? campaignDraft.title : aiResult.draft.title,
      description: isRejected("Summary") ? campaignDraft.description : aiResult.draft.summary,
      appealContent: appealSections || campaignDraft.appealContent,
      category: aiResult.draft.suggestedCategory,
      goal: written || campaignDraft.goalLockedBySaas ? campaignDraft.goal : aiResult.draft.suggestedTarget,
      endDate: written || campaignDraft.datesLockedBySaas
        ? campaignDraft.endDate
        : addDays(campaignDraft.startDate, aiResult.draft.suggestedDurationDays),
      requiredFields: campaignDraft.requiredFieldsLockedBySaas
        ? campaignDraft.requiredFields
        : Array.from(new Set(aiResult.draft.suggestedSupporterFields)),
      socialShareText: isRejected("Social Posts") ? campaignDraft.socialShareText : aiResult.draft.whatsappMessage,
      thankYouMessage: isRejected("Social Posts") ? campaignDraft.thankYouMessage : aiResult.draft.whatsappMessage,
      participantUpdateMessage: isRejected("Social Posts")
        ? campaignDraft.participantUpdateMessage
        : aiResult.draft.linkedInPost,
      qrLabel: isRejected("Press Release") ? campaignDraft.qrLabel : aiResult.draft.qrPosterHeadline,
      shareUrl: getCampaignPublicUrl(organization, { slug: newSlug }),
      adminUrl: getCampaignAdminUrl(organization, { slug: newSlug })
    };

    setCampaignDraft(nextDraft);
    setCampaignFormMode("create");
    setAiDraftAppliedFocusKey((current) => current + 1);
    setActiveTab("campaigns");
    setAiCopilotOpen(false);
    setToast({
      open: true,
      title: say("Draft filled in"),
      description: say("Read it through, then save the campaign.")
    });
  }

  function applyAiSectionToCampaign(aiResult: AiCampaignCopilotResult, section: string) {
    if (!campaignDraft) return;
    setAiUndoDraft(campaignDraft);
    const nextDraft: Campaign = { ...campaignDraft };
    if (section === "Campaign Title") {
      nextDraft.title = aiResult.draft.title;
      nextDraft.appealContent = [`Subtitle:\n${aiResult.draft.subtitle}`, nextDraft.appealContent].filter(Boolean).join("\n\n");
    } else if (section === "Summary") {
      nextDraft.description = aiResult.draft.summary;
    } else if (section === "Full Description") {
      nextDraft.appealContent = [
        aiResult.draft.fullDescription,
        `Problem statement:\n${aiResult.draft.problemStatement}`,
        `Expected outcome:\n${aiResult.draft.expectedOutcome}`
      ].join("\n\n");
    } else if (section === "Objectives") {
      nextDraft.appealContent = [
        nextDraft.appealContent,
        `Objectives:\n${aiResult.draft.objectives.map((item) => `- ${item}`).join("\n")}`
      ].filter(Boolean).join("\n\n");
    } else if (section === "Authority") {
      nextDraft.category = aiResult.draft.suggestedCategory;
      nextDraft.goal = aiResult.source === "ai" || nextDraft.goalLockedBySaas ? nextDraft.goal : aiResult.draft.suggestedTarget;
    } else if (section === "Social Posts") {
      nextDraft.socialShareText = aiResult.draft.whatsappMessage;
      nextDraft.thankYouMessage = aiResult.draft.whatsappMessage;
      nextDraft.participantUpdateMessage = aiResult.draft.linkedInPost;
    } else if (section === "Volunteer Plan") {
      nextDraft.appealContent = [
        nextDraft.appealContent,
        `Volunteer plan:\n${aiResult.draft.volunteerPlan.map((item) => `- ${item}`).join("\n")}`
      ].filter(Boolean).join("\n\n");
    } else if (section === "Press Release") {
      nextDraft.qrLabel = aiResult.draft.qrPosterHeadline;
      nextDraft.appealContent = [nextDraft.appealContent, `Press release:\n${aiResult.draft.pressRelease}`].filter(Boolean).join("\n\n");
    }
    setCampaignDraft(nextDraft);
    setAiDraftAppliedFocusKey((current) => current + 1);
    setActiveTab("campaigns");
    setToast({
      open: true,
      title: say("Draft filled in"),
      description: `${section}. ${say("Read it through, then save the campaign.")}`
    });
  }

  function undoLastAiApply() {
    if (!aiUndoDraft) return;
    setCampaignDraft(aiUndoDraft);
    setCampaignFormMode("create");
    setActiveTab("campaigns");
    setAiUndoDraft(null);
    setToast({
      open: true,
      title: say("The draft was put back"),
      description: say("Your earlier draft is here again.")
    });
  }

  const commandDestinations: Array<[Tab, string]> = [
    ["dashboard", "campaignAdmin.nav.dashboard"],
    ["command", "framework.nav.commandCenter"],
    ["coordinators", "framework.nav.organize"],
    ["plan", "framework.nav.plan"],
    ["act", "framework.nav.act"],
    ["campaigns", "campaignAdmin.nav.campaigns"],
    ["public", "public.movement.publicCampaign"],
    ["movement", "campaignAdmin.nav.movementCrm"],
    ["growth", "framework.nav.grow"],
    ["scans", "campaignAdmin.nav.fieldCollection"],
    ["reports", "campaignAdmin.nav.reports"],
    ["engagement", "campaignAdmin.nav.engagement"],
    ["activity", "campaignAdmin.nav.activity"],
    ["fund", "framework.nav.fund"],
    ["prove", "framework.nav.prove"],
    ["saas", "framework.nav.settings"]
  ];
  const commandItems = commandDestinations
    .filter(([tab]) => canAccessWorkspaceTab(tab) && !(isCampaignAdminRoute && tab === "saas"))
    .map(([tab, label]) => ({ label: t(label), detail: "", action: () => requestTabChange(tab) }));
  if (!isCampaignAdminRoute) {
    commandItems.push({
      label: t(campaignCreationBlockReason ? "settings.shell.upgradeRequired" : "campaignAdmin.actions.newCampaign"),
      detail: campaignCreationBlockReason ?? "",
      action: campaignCreationBlockReason ? requestUpgradePlan : requestCreateCampaign
    });
    for (const campaign of campaigns) {
      commandItems.push({
        label: campaign.title,
        detail: t("campaignAdmin.status." + getCampaignSelectorStatus(campaign).toLowerCase()),
        action: () => {
          if (selectCampaign(campaign.id)) setActiveTab("dashboard");
        }
      });
    }
  }
  const filteredCommandItems = commandItems.filter(({ label, detail }) =>
    (label + " " + detail).toLowerCase().includes(globalSearch.trim().toLowerCase())
  );

  return (
    <>
      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        query={globalSearch}
        setQuery={setGlobalSearch}
        items={filteredCommandItems}
      />
      <Dialog.Root open={campaignSelectorOpen} onOpenChange={setCampaignSelectorOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="command-overlay" />
          <Dialog.Content className="campaign-switcher-dialog" aria-label={t("campaignAdmin.selector.aria")}>
            <div className="command-search campaign-switcher-search">
              <Search size={18} />
              <input
                autoFocus
                aria-label={t("campaignAdmin.selector.searchAria")}
                placeholder={t("campaignAdmin.selector.searchPlaceholder")}
                value={campaignSelectorQuery}
                onChange={(event) => setCampaignSelectorQuery(event.target.value)}
              />
              <kbd>Esc</kbd>
            </div>
            <label className="campaign-switcher-status">
              {t("cp2Studio.catalogueStatus")}
              <select value={campaignSelectorStatus} onChange={event => setCampaignSelectorStatus(event.target.value)}>
                <option value="">{t("campaignAdmin.options.all")}</option>
                {(["draft", "published", "paused", "completed", "archived"] as const).map(status => (
                  <option key={status} value={status}>{t("campaignAdmin.status." + status)}</option>
                ))}
              </select>
            </label>
            {!isCampaignAdminRoute && <div className="campaign-switcher-actions">
              {campaignFormMode === "create" && campaignDraft && (
                <button
                  className="campaign-switcher-draft-card"
                  type="button"
                  onClick={() => setCampaignSelectorOpen(false)}
                >
                  <span className="eyebrow">{t("campaignAdmin.selector.currentDraft")}</span>
                  <strong>{campaignDraft.title || t("campaignAdmin.selector.newUnsaved")}</strong>
                  <small>{t("campaignAdmin.selector.separateId")}</small>
                </button>
              )}
              <button className="secondary-button" type="button" onClick={requestCreateCampaign}>
                <Plus size={18} /> {t("campaignAdmin.actions.newCampaign")}
              </button>
              <div className="campaign-manager-button-row" aria-label={t("campaignAdmin.actions.aria")}>
                <button className="secondary-button" type="button" onClick={requestDuplicateCampaign} disabled={!campaignDraft}>
                  <Copy size={16} /> {t("campaignAdmin.actions.duplicate")}
                </button>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={requestArchiveCampaign}
                  disabled={campaignFormMode === "create" || !activeCampaign}
                >
                  <Archive size={16} /> {t("campaignAdmin.actions.archive")}
                </button>
                <button
                  className="secondary-button danger-action"
                  type="button"
                  onClick={requestDeleteCampaign}
                  disabled={campaignFormMode === "create" || !activeCampaign}
                >
                  <Trash2 size={16} /> {t("campaignAdmin.actions.delete")}
                </button>
                <button className="secondary-button" type="button" onClick={requestOpenCampaignDashboard}>
                  <BarChart3 size={16} /> {t("campaignAdmin.actions.openDashboard")}
                </button>
              </div>
            </div>}
            {shouldWindowCampaignList && (
              <div className="campaign-switcher-performance-note" role="status">
                {t("campaignAdmin.selector.largeWorkspace")}
              </div>
            )}
            <div className="campaign-switcher-list">
              {platformSelectorEnabled ? (
                <section className="campaign-switcher-group" aria-label={say("All campaigns")}>
                  <div className="campaign-switcher-group-header">
                    <span>{say("All campaigns")}</span>
                    <small>{visiblePlatformCampaigns.length}</small>
                  </div>

                  {platformSelectorLoading ? (
                    <div className="command-empty" role="status">{say("Opening…")}</div>
                  ) : platformSelectorError ? (
                    <div className="command-empty" role="alert">{platformSelectorError}</div>
                  ) : visiblePlatformCampaigns.length === 0 ? (
                    <div className="command-empty">{t("campaignAdmin.selector.noMatch")}</div>
                  ) : (
                    visiblePlatformCampaigns.map((entry) => (
                      <div
                        className="campaign-switcher-item"
                        key={JSON.stringify([entry.workspaceId, entry.campaignId])}
                      >
                        <button
                          type="button"
                          disabled={platformSelectorBusy}
                          style={{ width: "100%", minWidth: 0 }}
                          onClick={async () => {
                            setPlatformSelectorBusy(true);
                            try {
                              await requestManagePlatformCampaign(entry);
                              setCampaignSelectorQuery("");
                            } catch (error) {
                              setOperationNotice({
                                title: say("This campaign could not be opened"),
                                description: getErrorDescription(error)
                              });
                            } finally {
                              setPlatformSelectorBusy(false);
                            }
                          }}
                        >
                          <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                            <strong>{entry.campaignTitle}</strong>
                            <small>{entry.workspaceName}</small>
                            <small>/{entry.campaignSlug}</small>
                          </span>
                          <span className="status-pill" data-status={entry.campaignStatus}>
                            {entry.campaignStatus}
                          </span>
                        </button>
                      </div>
                    ))
                  )}
                </section>
              ) : campaigns.length === 0 ? (
                <div className="command-empty">{t("campaignAdmin.selector.empty")}</div>
              ) : visibleCampaigns.length === 0 ? (
                <div className="command-empty">{t("campaignAdmin.selector.noMatch")}</div>
              ) : (
                <>
                  {!campaignSelectorSearchTerm && !campaignSelectorStatus && renderCampaignSelectorGroup(t("campaignAdmin.selector.favourites"), pinnedCampaigns)}
                  {!campaignSelectorSearchTerm && !campaignSelectorStatus && renderCampaignSelectorGroup(t("campaignAdmin.selector.recent"), recentCampaigns)}
                  {renderCampaignSelectorGroup(t("campaignAdmin.selector.drafts"), draftCampaigns)}
                  {renderCampaignSelectorGroup(t("campaignAdmin.selector.published"), publishedCampaigns)}
                  {renderCampaignSelectorGroup(t("campaignAdmin.selector.paused"), pausedCampaigns)}
                  {renderCampaignSelectorGroup(t("campaignAdmin.selector.completed"), completedCampaigns)}
                  {renderCampaignSelectorGroup(t("campaignAdmin.selector.archived"), archivedCampaigns)}
                </>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div className="app-shell v-shell" data-product="campaign">
        {mobileNavOpen && <button type="button" className="campaign-mobile-backdrop" tabIndex={-1} aria-label={say("Close menu")} onClick={() => { setMobileNavOpen(false); document.getElementById("campaign-mobile-menu")?.focus(); }} />}
        <aside id="campaign-shell-navigation" className={`sidebar${mobileNavOpen ? " mobile-nav-open" : ""}`}>
          <button type="button" className="mobile-nav-close" onClick={() => { setMobileNavOpen(false); document.getElementById("campaign-mobile-menu")?.focus(); }} aria-label={say("Close menu")}>×</button>
          <div className="brand">
  <ProductMark product="campaign" size={32} />
  <div>
    <strong>CampaignOS</strong>
    <span>{organization.name || t("campaignAdmin.shell.tagline")}</span>
  </div>
</div>
          <nav className="nav">
            <NavButton icon={<Crosshair />} label={t("framework.nav.commandCenter")} tab="command" activeTab={activeTab} onClick={requestTabChange} />
            <NavButton icon={<Megaphone />} label={t("campaignAdmin.nav.campaigns")} tab="campaigns" activeTab={activeTab} onClick={requestTabChange} />
            {activeCampaign && <button type="button" onClick={openAuthorities}><Landmark />{shellWord(language, "authorities")}</button>}
            <span className="nav-section-label">{shellWord(language, "run")}</span>
            <NavButton icon={<Network />} label={t("framework.nav.organize")} tab="coordinators" activeTab={activeTab} onClick={requestTabChange} />
            <NavButton icon={<Megaphone />} label={t("framework.nav.plan")} tab="plan" activeTab={activeTab} onClick={requestTabChange} />
            {canPreviewDeferredCampaignOperations() && <NavButton icon={<Globe2 />} label={t("framework.nav.act")} tab="act" activeTab={activeTab} onClick={requestTabChange} />}
            {canUseFieldCollection && (
              <NavButton
                icon={<FileScan />}
                label={t("campaignAdmin.nav.fieldCollection")}
                tab="scans"
                activeTab={activeTab}
                onClick={requestTabChange}
              />
            )}
            <NavButton icon={<HandCoins />} label={t("framework.nav.fund")} tab="fund" activeTab={activeTab} onClick={requestTabChange} />
            <NavButton icon={<Landmark />} label={t("framework.nav.prove")} tab="prove" activeTab={activeTab} onClick={requestTabChange} />
            {canOpenGrowthModule && (
              <NavButton icon={<TrendingUp />} label={t("framework.nav.grow")} tab="growth" activeTab={activeTab} onClick={requestTabChange} />
            )}
            <span className="nav-section-label">{shellWord(language, "people")}</span>
            {hasWorkspaceFeature("public_signing") && <NavButton icon={<Globe2 />} label={shellWord(language, "publicPage")} tab="public" activeTab={activeTab} onClick={requestTabChange} />}
            {hasWorkspaceFeature("movement_crm") && (
              <NavButton
                icon={<UsersRound />}
                label={t("campaignAdmin.nav.movementCrm")}
                tab="movement"
                activeTab={activeTab}
                onClick={requestTabChange}
              />
            )}
            {hasWorkspaceFeature("communication_hub") && (
              <NavButton
                icon={<MessageCircle />}
                label={t("campaignAdmin.nav.engagement")}
                tab="engagement"
                activeTab={activeTab}
                onClick={requestTabChange}
              />
            )}
            {gauPointsReadOnlyEnabled && activeCampaign?.id && (
              <NavButton
                icon={<Star />}
                label={here("GauPoints")}
                tab="gaupoints"
                activeTab={activeTab}
                onClick={requestTabChange}
              />
            )}
            <span className="nav-section-label">{shellWord(language, "account")}</span>
            <NavButton
              icon={<BarChart3 />}
              label={t("campaignAdmin.nav.dashboard")}
              tab="dashboard"
              activeTab={activeTab}
              onClick={requestTabChange}
            />
            {canUseReports && (
              <NavButton
                icon={<FileText />}
                label={t("campaignAdmin.nav.reports")}
                tab="reports"
                activeTab={activeTab}
                onClick={requestTabChange}
              />
            )}
            {hasWorkspaceFeature("roles") && (
              <NavButton
                icon={<ShieldCheck />}
                label={t("campaignAdmin.nav.activity")}
                tab="activity"
                activeTab={activeTab}
                onClick={requestTabChange}
              />
            )}
            {!isCampaignAdminRoute && canAccessPlatformAdmin && (
              <NavButton icon={<WalletCards />} label={t("framework.nav.settings")} tab="saas" activeTab={activeTab} onClick={requestTabChange} />
            )}
            {import.meta.env.DEV && !isCampaignAdminRoute && canAccessPlatformAdmin && (
              <>
                <NavButton
                  icon={<Sparkles />}
                  label={t("settings.shell.featureIdeas")}
                  tab="ideas"
                  activeTab={activeTab}
                  onClick={requestTabChange}
                />
              </>
            )}
          </nav>
          <div className="shell-tools">
            <LanguageSwitcher />
            {!isCampaignAdminRoute && <button className="secondary-button icon-button" type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label={t("settings.shell.toggleColorTheme")}>
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>}
            {isAppRoute && !isCampaignAdminRoute && <button className="secondary-button" type="button" onClick={onLogoutAppAdmin}>{t("settings.shell.logout")}</button>}
          </div>
          <div className="sidebar-card">
            <span className="eyebrow">{t("campaignAdmin.shell.currentPlan")}</span>
            <strong>{organization.plan}</strong>
            <small>{(Number.isFinite(organization.monthlySignatureLimit) ? organization.monthlySignatureLimit : 0).toLocaleString()} {t("campaignAdmin.shell.signaturesPerMonth")}</small>
            <small>{tell(backendMessage)}</small>
          </div>
        </aside>

        <motion.main
          className="main"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >


          <header className="topbar">
            <button id="campaign-mobile-menu" type="button" className="mobile-nav-toggle" aria-label={say("Menu")} aria-controls="campaign-shell-navigation" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(!mobileNavOpen)}><Menu size={22} aria-hidden="true" /></button>
            <div className="topbar-context">
              <span className="eyebrow">
                {isCampaignAdminRoute
                  ? t("campaignAdmin.shell.administration")
                  : activeTab === "saas"
                    ? t("settings.shell.saasAdministration")
                    : t("campaignAdmin.shell.selectedCampaign")}
              </span>
              {isCampaignAdminRoute ? (
                <strong>
                  {activeCampaign?.title}
                  {activeCampaign?.slug ? <small>/{activeCampaign.slug}</small> : null}
                </strong>
              ) : (
                <button
                  className="campaign-switcher-trigger"
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={campaignSelectorOpen}
                  onClick={() => setCampaignSelectorOpen(true)}
                >
                  <StatusText tone={campaignFormMode !== "create" && activeCampaign && getCampaignSelectorStatus(activeCampaign) === "Published" ? "ok" : "wait"}>{campaignFormMode === "create" ? say("Draft") : activeCampaign ? getCampaignSelectorStatus(activeCampaign) : here("Campaign Manager")}</StatusText>
                  <strong>
                    {campaignFormMode === "create"
                      ? campaignDraft?.title || say("New campaign, not saved yet")
                      : activeCampaign?.title || here("No campaign yet")}
                  </strong>
                  <small>
                    {campaignFormMode === "create"
                      ? say("Will be saved as a campaign of its own")
                      : activeCampaign?.slug
                        ? `/${activeCampaign.slug}`
                        : say("Find or create a campaign")}
                  </small>
                </button>
              )}
            </div>
            {isCampaignAdminRoute ? (
              <div className="campaign-admin-header-actions">
                <dl className="campaign-admin-session-context" aria-label={say("Who is signed in")}>
                  <div>
                    <dt>{say("Runs this campaign")}</dt>
                    <dd>{campaignAdminSessionEmail}</dd>
                  </div>
                  <div>
                    <dt>{say("Campaign number")}</dt>
                    <dd>{campaignAdminCampaignId}</dd>
                  </div>
                </dl>
                <div className="button-row">
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={onLogoutCampaignAdmin}
                  >
                    {t("campaignAdmin.actions.logout")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="button-row">
                {canShowWorkspaceCreateActions &&
                  (campaignCreationLocked ? (
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={requestUpgradePlan}
                    >
                      <WalletCards size={18} /> {t("settings.shell.upgradePlan")}
                    </button>
                  ) : (
                    <>
                      {canUseAiCopilot && (
                        <button
                          className="secondary-button shell-create"
                          type="button"
                          onClick={requestAiCampaignCreation}
                        >
                          <Sparkles size={18} /> {t("campaignAdmin.studio.createWithAi")}
                        </button>
                      )}
                      <button
                        className="secondary-button shell-create"
                        type="button"
                        onClick={requestCreateCampaign}
                      >
                        <Plus size={18} /> {t("campaignAdmin.actions.newCampaign")}
                      </button>
                    </>
                  ))}
                <button
                  className="secondary-button icon-button"
                  type="button"
                  onClick={() => setCommandOpen(true)}
                  title={t("settings.shell.commandPaletteTitle")}
                  aria-label={t("settings.shell.commandPalette")}
                >
                  <Command size={18} />
                </button>
                {/* Language selector for quick access */}
                <div className="shell-wide">
                  <LanguageSwitcher />
                </div>
                <button
                  className="secondary-button icon-button shell-wide"
                  type="button"
                  onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                  title={t("settings.shell.toggleTheme")}
                  aria-label={t("settings.shell.toggleColorTheme")}
                >
                  {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
                </button>
                {isAppRoute && (
                  <button
                    className="secondary-button shell-wide"
                    type="button"
                    onClick={onLogoutAppAdmin}
                  >
                    {t("settings.shell.logout")}
                  </button>
                )}
              </div>
            )}
          </header>
          {getSubscriptionBlockReason(organization) && (
            <section
              className="operation-safety-banner"
              role="alert"
              aria-label={say("Plan")}
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "12px 16px",
                marginBottom: "12px"
              }}
            >
              <div style={{ flex: "1 1 280px", minWidth: 0 }}>
                <strong>
                  {organization.name} - {organization.plan}
                </strong>
                <div>
                  {getSubscriptionBlockReason(organization)}
                </div>
                {organization.subscriptionStatus === "Trial" &&
                  organization.trialEndsAt && (
                    <small>
                      {here("Trial end date:")}{" "}{organization.trialEndsAt}
                    </small>
                  )}
              </div>
              {canAccessPlatformAdmin && !isCampaignAdminRoute && (
                <button
                  className="secondary-button"
                  type="button"
                  onClick={requestUpgradePlan}
                >
                  <WalletCards size={18} />
                  {t("settings.shell.upgradePlan")}
                </button>
              )}
            </section>
          )}


          {activeTab === "dashboard" && (
            <>
              <DashboardTab
                activeCampaign={activeCampaign}
                signers={signers}
                campaigns={campaigns}
                metrics={metrics}
                authorityMatch={authorityMatch}
                authorities={authorities}
                onOpenAuthorities={openAuthorities}
                dailyTotals={dailyTotals}
                organization={organization}
                onCreateCampaign={requestCreateCampaign}
                onOpenSubscription={requestUpgradePlan}
                onOpenAiCopilot={requestAiCampaignCreation}
                onOpenCampaignAdmin={() => requestTabChange("campaigns")}
                onOpenPublicCampaign={() => requestTabChange("public")}
                onOpenReports={() => requestTabChange("reports")}
                onOpenOrganise={canAccessWorkspaceTab("coordinators") ? () => requestTabChange("coordinators") : undefined}
                onOpenPlan={() => requestTabChange("plan")}
                onOpenAct={canPreviewDeferredCampaignOperations() ? () => requestTabChange("act") : undefined}
                createCampaignBlockReason={campaignCreationBlockReason}
                canUseAiCopilot={canUseAiCopilot}
                onUpgradePlan={requestUpgradePlan}
                isCampaignAdminRoute={isCampaignAdminRoute}
              />
            </>
          )}

          {activeTab === "gaupoints" && gauPointsReadOnlyEnabled && activeCampaign?.id && (
            <Suspense fallback={<ModuleSkeleton />}>
              <GauPointsDashboardPreview campaignId={activeCampaign.id} />
            </Suspense>
          )}

          {activeTab === "command" && (
            <Suspense fallback={<ModuleSkeleton />}>
              <CommandCenterTab
                activeCampaign={activeCampaign}
                campaigns={campaigns}
                campaignSigners={campaignSigners}
                signers={signers}
                authorities={authorities}
                scanItems={scanItems}
                organization={organization}
                integrations={integrations}
                metrics={metrics}
                authorityMatch={authorityMatch}
                stateTotals={stateTotals}
                districtTotals={districtTotals}
                blockTotals={blockTotals}
                panchayatTotals={panchayatTotals}
                onOpenCampaigns={() => requestTabChange("campaigns")}
                onOpenPlan={() => requestTabChange("plan")}
                onOpenAct={canPreviewDeferredCampaignOperations() ? () => requestTabChange("act") : undefined}
                onOpenOrganise={canAccessWorkspaceTab("coordinators") ? () => requestTabChange("coordinators") : undefined}
                onOpenFieldCollection={openFieldCollectionPortal}
                onOpenEngagement={() => requestTabChange("engagement")}
                onOpenGrow={canAccessWorkspaceTab("growth") ? () => requestTabChange("growth") : undefined}
                onOpenAuthorities={openAuthorities}
                onOpenSaas={() => requestTabChange("saas")}
                onOpenMovement={() => requestTabChange("movement")}
                onOpenActivity={() => requestTabChange("activity")}
                onOpenFund={() => requestTabChange("fund")}
                onOpenProve={() => requestTabChange("prove")}
                canOpenModule={(module) =>
                  module.action === "aiCopilot"
                    ? canUseAiCopilot && !campaignCreationBlockReason
                    : Boolean(
                        module.tab &&
                        !(isCampaignAdminRoute && (module.tab === "saas" || module.tab === "ideas")) &&
                        canAccessWorkspaceTab(module.tab)
                      )
                }
                onNavigateModule={(module) => {
                  if (module.action === "aiCopilot") {
                    requestAiCampaignCreation();
                  } else if (module.tab) {
                    requestTabChange(module.tab);
                  }
                }}
                canAccessPlatformAdmin={canAccessPlatformAdmin}
                showUnfinishedModules={showUnfinishedModules}
              />
            </Suspense>
          )}

          {operationNotice && (
            <div className="operation-safety-banner" role="alert">
              <AlertTriangle size={20} />
              <div>
                <strong>{operationNotice.title}</strong>
                <p>{operationNotice.description}</p>
              </div>
              {operationNotice.actionLabel && operationNotice.onAction && (
                <button className="secondary-button" type="button" onClick={operationNotice.onAction}>
                  {operationNotice.actionLabel}
                </button>
              )}
            </div>
          )}

          {activeTab === "plan" && (
            <Suspense fallback={<ModuleSkeleton />}>
              <PlanHubTab
                organization={organization}
                publicSigningAvailable={hasWorkspaceFeature("public_signing")}
                campaigns={campaigns}
                activeCampaign={activeCampaign}
                signers={signers}
                authorities={authorities}
                onOpenConfigurationWizard={() => requestTabChange("campaigns")}
                onOpenOrganise={() => requestTabChange("coordinators")}
                onOpenAct={canPreviewDeferredCampaignOperations() ? () => requestTabChange("act") : undefined}
              />
            </Suspense>
          )}

          {activeTab === "act" && canPreviewDeferredCampaignOperations() && (
            <Suspense fallback={<ModuleSkeleton />}>
              <ActHubTab
                activeCampaign={activeCampaign}
                signers={signers}
                scanItems={scanItems}
                canUseFieldCollection={canUseFieldCollection}
                canUsePublicSigning={hasWorkspaceFeature("public_signing")}
                canUseCommunicationHub={hasWorkspaceFeature("communication_hub")}
                canUseGrowth={canOpenGrowthModule}
                onOpenFieldCollection={openFieldCollectionPortal}
                onOpenPublicSigning={() => requestTabChange("public")}
                onOpenEngagement={() => requestTabChange("engagement")}
                onOpenGrowthActionCenter={() => requestTabChange("growth")}
              />
            </Suspense>
          )}

          {activeTab === "campaigns" && (
            <Suspense fallback={<ModuleSkeleton />}>
              <CampaignsTab
              campaignDraft={campaignDraft}
              activeCampaign={activeCampaign}
              setCampaignDraft={setCampaignDraft}
              campaignFormMode={campaignFormMode}
              setCampaignFormMode={setCampaignFormMode}
              authorities={authorities}
              setAuthorities={setAuthorities}
              auditLogs={auditLogs}
              organization={organization}
              isCampaignAdminRoute={isCampaignAdminRoute}
              locationOverrides={locationOverrides}
              locationDeletions={locationDeletions}
              locationCsvFile={locationCsvFile}
              setLocationCsvFile={setLocationCsvFile}
              authorityCsvFile={authorityCsvFile}
              setAuthorityCsvFile={setAuthorityCsvFile}
              csvUploadMessage={csvUploadMessage}
              setCsvUploadMessage={setCsvUploadMessage}
              onSaveCampaign={handleSafeSaveCampaign}
              onPublishCampaign={handleSafePublishCampaign}
              onStudioCampaignPublished={onStudioCampaignPublished}
              onCloneCampaign={onCloneCampaign}
              onArchiveCampaign={onArchiveCampaign}
              onOpenAiCopilot={requestAiCampaignCreation}
              aiDraftAppliedFocusKey={aiDraftAppliedFocusKey}
              authorityFocusKey={authorityFocusKey}
              onAddAuthorityRule={onAddAuthorityRule}
              onAddAdminLocationOption={onAddAdminLocationOption}
              onRemoveAdminLocationOption={onRemoveAdminLocationOption}
              onUploadLocationCsv={onUploadLocationCsv}
              onUploadAuthorityCsv={onUploadAuthorityCsv}
              onUpdateCampaignMedia={onUpdateCampaignMedia}
              onUpdateCampaignDonationQr={onUpdateCampaignDonationQr}
              onProvisionCampaignAdmin={onProvisionCampaignAdmin}
              campaignAdminProvisioningPending={campaignAdminProvisioningPending}
              campaignAdminProvisioningMessage={campaignAdminProvisioningMessage}
              campaignEntitlements={campaignEntitlements}
              onNavigateToUpgrade={() => setActiveTab("saas")}
            />
            </Suspense>
          )}

          {activeTab === "public" &&
            hasWorkspaceFeature("public_signing") &&
            (activeCampaign ? (<>
              <PublicPageTools campaign={activeCampaign} organization={organization} />
              <div className="public-only-shell">
                <Suspense fallback={<ModuleSkeleton />}>
<PublicCampaignPage
                  campaign={activeCampaign}
                  organization={organization}
                  metrics={metrics}
                  authority={authorityMatch?.authority}
                  authorities={authorities}
                  campaignSigners={campaignSigners}
                  publicForm={publicForm}
                  setPublicForm={setPublicForm}
                  publicMessage={publicMessage}
                  lastSignedSigner={lastSignedSigner}
                  growthSnapshot={growthSnapshot}
                  growthPortal={growthPortal}
                  otpInput={otpInput}
                  setOtpInput={setOtpInput}
                  otpMessage={otpMessage}
                  onStartNewJourney={onStartPublicSigningJourney}
                  onSendOtp={onSendOtp}
                  onVerifyOtp={onVerifyOtp}
                  onSaveDraft={onSavePublicDraft}
                  onCommunicationConsentChange={onPublicCommunicationConsentChange}
                  onSubmitCoordinatorApplication={onSubmitPublicCoordinatorApplication}
                  onGrowthShare={onGrowthShare}
                  locationOverrides={locationOverrides}
                  locationDeletions={locationDeletions}
                  onSubmit={onSubmitPublicSignature}
                />
</Suspense>
              </div>
            </>) : (
              <div className="empty-state compact-empty">
                <span className="eyebrow">{t("campaignAdmin.empty.noData")}</span>
                <h2>{t("campaignAdmin.empty.noPublicCampaign")}</h2>
                <p>
                  {say("Create and publish a campaign first. People can then sign on its page.")}
                </p>
              </div>
            ))}

          {activeTab === "movement" && hasWorkspaceFeature("movement_crm") && (
            <Suspense fallback={<ModuleSkeleton />}>
              <MovementCrmTab
                campaigns={campaigns}
                activeCampaign={activeCampaign}
                signers={signers}
                campaignSigners={campaignSigners}
                scanItems={scanItems}
                authorities={authorities}
                onOpenOrganise={() => requestTabChange("coordinators")}
              />
            </Suspense>
          )}

          {activeTab === "coordinators" && hasWorkspaceFeature("movement_crm") && (
              <Suspense fallback={<ModuleSkeleton />}>
                <CoordinatorNetworkTab campaigns={campaigns} activeCampaign={activeCampaign} signers={signers} locationOverrides={locationOverrides} locationDeletions={locationDeletions} />
              </Suspense>
          )}

          {activeTab === "fund" && (
            <Suspense fallback={<ModuleSkeleton />}>
              <FundModuleTab organization={organization} activeCampaign={activeCampaign} />
            </Suspense>
          )}

          {activeTab === "prove" && (
            <Suspense fallback={<ModuleSkeleton />}>
              <ProveModuleTab
                activeCampaign={activeCampaign}
                signers={signers}
                scanItems={scanItems}
                auditLogs={auditLogs}
              />
            </Suspense>
          )}

          {activeTab === "growth" && canOpenGrowthModule && (
            <Suspense fallback={<ModuleSkeleton />}>
              <GrowthDashboardTab
                key={JSON.stringify([growthExecutionScope?.contextId, growthExecutionScope?.principalId, activeCampaign?.id])}
                executionScope={growthExecutionScope}
                campaigns={campaigns}
                activeCampaign={activeCampaign}
                organization={organization}
                signers={signers}
                campaignSigners={campaignSigners}
                growthRuntime={growthRuntime}
                onGrowthRuntimeChange={setGrowthRuntime}
              />
            </Suspense>
          )}

          {activeTab === "scans" && canUseFieldCollection && (
            <Suspense fallback={<ModuleSkeleton />}>
              <ScansTab
                organizationLock={organization.locationGovernance?.lockLevel}
                key={activeCampaign?.id ?? "no-campaign"}
                activeCampaign={activeCampaign}
                scanItems={scanItems}
                campaignSigners={campaignSigners}
                setScanItems={setScanItems}
                confirmationQueue={confirmationQueue}
                auditLogs={auditLogs}
                scanText={scanText}
                setScanText={setScanText}
                isScanning={isScanning}
                scanMessage={scanMessage}
                secureFieldUploadAvailable={secureFieldUploadAvailable}
                secureFieldUploadMessage={secureFieldUploadMessage}
                secureFieldUploadReason={secureFieldUploadReason}
                onUploadScan={onUploadScan}
                onOpenPrivateScan={onOpenPrivateScan}
                onCreateManualScanItem={onCreateManualScanItem}
                onUpdateScanParsedSigner={onUpdateScanParsedSigner}
                onApproveScan={onApproveScan}
              />
            </Suspense>
          )}

          {activeTab === "reports" && canUseReports && (
            <Suspense fallback={<ModuleSkeleton />}>
              <ReportsTab
                authorities={authorities}
                activeCampaign={activeCampaign}
                campaigns={campaigns}
                organization={organization}
                signers={signers}
                scanItems={scanItems}
                integrations={integrations}
                campaignSigners={campaignSigners}
                metrics={metrics}
                authorityMatch={authorityMatch}
                dailyTotals={dailyTotals}
                weeklyTotals={weeklyTotals}
                stateTotals={stateTotals}
                districtTotals={districtTotals}
                blockTotals={blockTotals}
                panchayatTotals={panchayatTotals}
                onUpdateSignerStatus={onUpdateSignerStatus}
              />
            </Suspense>
          )}

          {activeTab === "engagement" && hasWorkspaceFeature("communication_hub") && (
            <Suspense fallback={<ModuleSkeleton />}>
              <EngagementTab
                authorities={authorities}
                onOpenAuthorities={openAuthorities}
                activeCampaign={activeCampaign}
                organization={organization}
                integrations={integrations}
                campaignSigners={campaignSigners}
                metrics={metrics}
                broadcastMessage={broadcastMessage}
                setBroadcastMessage={setBroadcastMessage}
                copiedMessage={copiedMessage}
                onCopyText={onCopyText}
              />
            </Suspense>
          )}

          {activeTab === "activity" && hasWorkspaceFeature("roles") && <ActivityTab auditLogs={auditLogs} campaigns={campaigns} />}

          {activeTab === "saas" && canAccessPlatformAdmin && (
            <SaasTab
              saasSection={saasSection}
              setSaasSection={setSaasSection}
              organization={organization}
              setOrganization={setOrganization}
              campaigns={campaigns}
              activeCampaign={activeCampaign}
              signers={signers}
              scanItems={scanItems}
              commercialPackages={commercialPackages}
              setCommercialPackages={setCommercialPackages}
              integrations={integrations}
              setIntegrations={setIntegrations}
              locationOverrides={locationOverrides}
              locationDeletions={locationDeletions}
              onSelectSubscriptionPlan={onSelectSubscriptionPlan}
              onStartOneDayTrial={onStartOneDayTrial}
              onActivateSubscriptionManually={onActivateSubscriptionManually}
              onMarkSubscriptionPastDue={onMarkSubscriptionPastDue}
              onCancelSubscription={onCancelSubscription}
              onApplyCommercialPackage={onApplyCommercialPackage}
              onUpgradeSubscriptionPlan={onUpgradeSubscriptionPlan}
              onDowngradeSubscriptionPlan={onDowngradeSubscriptionPlan}
              onRenewSubscriptionPeriod={onRenewSubscriptionPeriod}
              onExtendSubscriptionPeriod={onExtendSubscriptionPeriod}
              onSuspendSubscriptionWithReason={onSuspendSubscriptionWithReason}
              onReactivateSuspendedSubscription={onReactivateSuspendedSubscription}
              onCancelSubscriptionLifecycle={onCancelSubscriptionLifecycle}
              onChangeSubscriptionBillingCycle={onChangeSubscriptionBillingCycle}
              onPurchaseEntitlementAddOn={onPurchaseEntitlementAddOn}
              onAuditIntegrationUpdate={onAuditIntegrationUpdate}
            />
          )}

          {activeTab === "ideas" && canAccessPlatformAdmin && !isCampaignAdminRoute && <IdeasTab />}
        </motion.main>
        <nav className="campaign-mobile-primary" aria-label={t("framework.nav.section")}>
          <NavButton icon={<Crosshair />} label={t("framework.nav.commandCenter")} tab="command" activeTab={activeTab} onClick={requestTabChange} />
          <NavButton icon={<Network />} label={t("framework.nav.organize")} tab="coordinators" activeTab={activeTab} onClick={requestTabChange} />
          <NavButton icon={<Megaphone />} label={t("framework.nav.plan")} tab="plan" activeTab={activeTab} onClick={requestTabChange} />
            {canPreviewDeferredCampaignOperations() && <NavButton icon={<Globe2 />} label={t("framework.nav.act")} tab="act" activeTab={activeTab} onClick={requestTabChange} />}
          {hasWorkspaceFeature("public_signing") && null}
          <button type="button" aria-controls="campaign-shell-navigation" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(!mobileNavOpen)}><span aria-hidden="true">•••</span><span>{shellWord(language, "more")}</span></button>
        </nav>
      </div>
      {canUseAiCopilot && aiCopilotOpen && (
        <Suspense fallback={<div className="empty-state compact-empty">{t("campaignAdmin.common.loadingAi")}</div>}>
          <AiCampaignCopilot
            campaignDraft={campaignDraft}
            onApplyAiDraft={applyAiDraftToCampaign}
            onApplyAiSection={applyAiSectionToCampaign}
            onUndoAiApply={undoLastAiApply}
            canUndoAiApply={Boolean(aiUndoDraft)}
            onClose={() => setAiCopilotOpen(false)}
          />
        </Suspense>
      )}
      <AppToast toast={toast} setToast={setToast} />
    </>
  );
}
