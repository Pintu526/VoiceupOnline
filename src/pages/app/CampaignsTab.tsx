import { CampaignAIContext } from "../../components/CampaignAIUpload";
import { GoalNumberWords } from "../../components/GoalNumberWords";
import {CampaignMedia} from "../../campaignStudio/CampaignMedia";
import { matchingTemplates, templateBrief } from "../../campaignStudio/templateBrief";
import { printPoster } from "../../publicPage/poster";
import { daysAfter, indiaDay } from "../../utils/indiaDay";
import { getSupporterAuthClient } from "../../supporterAuth";
import { phrase, here, tell } from "../../i18n/phrases";
import { authorityResearchWritesSupported, isBackendConfigured } from "../../backend";
import { CampaignStudioRevisionEditor } from "./CampaignStudioRevisionEditor";
import { newStops, publishChecks, type StudioStep } from "../../campaignStudio/publishChecks";
import { useKeptDraft } from "../../campaignStudio/useKeptDraft";
import { KeptNotice, PlacesUnavailable, PublishList } from "../../campaignStudio/StudioNotices";
import { AuthorityIntelligenceEditor } from "../../components/AuthorityIntelligenceEditor";
import { AuthorityManager } from "../../components/AuthorityManager";
import { OdishaAuthorityDiscoveryPanel } from "../../components/OdishaAuthorityDiscoveryPanel";
import { CampaignNotificationSettingsPanel } from "../../components/CampaignNotificationSettingsPanel";
import { paperReviewCopy, resolveCampaignPaperConsentPolicy } from "../../paperScanCapture";
import { resolveCampaignCommunicationPolicy } from "../../confirmationQueue";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Archive,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  GitBranch,
  History,
  Image as ImageIcon,
  Landmark,
  Plus,
  Printer,
  Rocket,
  Save,
  Search,
  Settings,
  Sparkles,
  Star
} from "lucide-react";
import type {
  AuthorityRule,
  AuthoritySelectionMode,
  AuthorityTargetLevel,
  AuditLogEntry,
  Campaign,
  CampaignCategory,
  CampaignGeographyMode,
  CampaignScope,
  LocationGovernanceLevel,
  Organization,
  SignerRequiredField
} from "../../types";
import type { CampaignTemplate } from "../../campaignTemplates";
import type { AuthorityDirectoryEntry } from "../../authorityDirectory";
import { MoreAuthorities } from "./MoreAuthorities";
import { LetterDrafts } from "../../authority/LetterDrafts";
import { SelectionReview } from "../../authority/SelectedOffices";
import { readSelection } from "../../authority/selection";
import { authorityWords } from "../../authority/copy";
import { PortalSettings } from "../../movement/PortalSettings";
import {
  getCurrentWorkspaceId,
  invokeWorkspaceLocationCatalog
} from "../../backend";
import type {
  LocationDeletionLevel,
  LocationDeletions,
  LocationOverrides,
  LocationWithPin
} from "../../geography";
import { Panel } from "../../ui/Panel";
import { Field } from "../../ui/Field";
import { CampaignPreview } from "./CampaignPreview";
import { NoCampaignPanel } from "../../ui/NoCampaignPanel";
import { IndiaLocationFields } from "../../components/IndiaLocationFields";
import { GlobalLocationFields } from "../../components/GlobalLocationFields";
import { getIndiaLocationOptions } from "../../components/indiaLocationOptions";
import { useCampaignLocationCatalog } from "../../components/useCampaignLocationCatalog";
import { ResourceLocationManager } from "../../businessOs/masterData/ResourceLocationManager";
import { WorkspaceCanonicalLocationPicker } from "../../businessOs/location/ui";
import {
  createObservedLocationReference,
  createUnverifiedLocationReference
} from "../../businessOs/location/persistence/LocationReferenceGovernance.ts";

import { ReferralQrPreview } from "../../components/ReferralQrPreview";
import { QrCodeGraphic } from "../../components/QrCodeGraphic";
import { GrowthConfigurationStudio } from "../../growth/components/GrowthConfigurationStudio";
import { CampaignCertificateSettingsPanel } from "../../certificates/CampaignCertificateSettingsPanel";
import { categories } from "../../constants";
import { createId } from "../../lib";
import {
  formatAuthorityDisplay,
  getAppealAuthority,
  addressesOwnMla,
  getAuthorityOptionsForCampaign
} from "../../utils/authority";
import {
  constituencyToAuthorityRule,
  findVerifiedOdishaConstituencyByAuthorityId,
  getElectoralDatasetForState,
  resolveElectoralDistrictName
} from "../../businessOs/electoral/electoralAuthorityResolver";
import {
  getCampaignAdminUrl,
  getCampaignGeographyMode,
  getCampaignGoalValue,
  getCampaignLocationLabels,
  getCampaignPublicUrl,
  getCampaignScope,
  getCampaignScopeLabel,
  getConfiguredLocationLockLevel,
  formatLocationForCampaign,
  getLocationGovernance,
  getLocationLevelLabel,
  getLockedLocationValues,
  getSignerLocationRestrictionLevel,
  getSaasAdminPageUrl,
  hasSaasLocks,
  isGlobalCampaign,
  signerFieldLabel
} from "../../utils/campaign";
import { downloadQrPosterSvg, getCampaignReferralUrl } from "../../utils/referrals";
import {
  shouldWarnBeforeReplacingCampaignAdmin,
  describeCampaignAdminProvisioningStatus,
  CAMPAIGN_ADMIN_PROVISIONING_MESSAGES
} from "../../utils/campaignAdminProvisioning";
import type { CampaignEntitlements } from "../../entitlements";
import { useTranslation } from "../../i18n";
import { SupporterMediaModerationPanel } from "../../components/SupporterMediaModerationPanel";

interface CampaignsTabProps {
  campaignDraft: Campaign | null;
  activeCampaign: Campaign | undefined;
  setCampaignDraft: React.Dispatch<React.SetStateAction<Campaign | null>>;
  campaignFormMode: "create" | "edit";
  setCampaignFormMode: React.Dispatch<React.SetStateAction<"create" | "edit">>;
  authorities: AuthorityRule[];
  setAuthorities: React.Dispatch<React.SetStateAction<AuthorityRule[]>>;
  auditLogs: AuditLogEntry[];
  organization: Organization;
  isCampaignAdminRoute: boolean;
  locationOverrides: LocationOverrides;
  locationDeletions: LocationDeletions;
  locationCsvFile: File | null;
  setLocationCsvFile: React.Dispatch<React.SetStateAction<File | null>>;
  authorityCsvFile: File | null;
  setAuthorityCsvFile: React.Dispatch<React.SetStateAction<File | null>>;
  csvUploadMessage: string;
  setCsvUploadMessage: React.Dispatch<React.SetStateAction<string>>;
  onSaveCampaign: (event: FormEvent) => void;
  onPublishCampaign: () => void;
  onStudioCampaignPublished: (campaignId: string) => void;
  onCloneCampaign: () => void;
  onArchiveCampaign: () => void;
  onOpenAiCopilot: () => void;
  aiDraftAppliedFocusKey: number;
  /** Grows each time somebody asks for the authority step from elsewhere. */
  authorityFocusKey?: number;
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
  campaignEntitlements: CampaignEntitlements;
  onNavigateToUpgrade: () => void;
}

const wizardSteps = [
  "organisation", "details", "authorities", "location", "supporterForm", "media", "growth", "publish"
];

function addDays(dateValue: string, days: number) {
  return daysAfter(dateValue || indiaDay(), days);
}

function slugifyCampaignTitle(value: string) {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || `template-campaign-${Date.now()}`;
}

function campaignSnapshot(campaign: Campaign | null | undefined) {
  if (!campaign) return "";
  return JSON.stringify(campaign);
}

const campaignScopeOptions: CampaignScope[] = [
  "local",
  "city",
  "state_province",
  "national",
  "global"
];

function isCampaignLocationReady(campaign: Campaign) {
  if (!isGlobalCampaign(campaign)) return Boolean(campaign.state && campaign.district);
  const scope = getCampaignScope(campaign);
  if (scope === "global") return true;
  if (scope === "national") return Boolean(campaign.country);
  if (scope === "state_province") return Boolean(campaign.country && campaign.state);
  if (scope === "city") return Boolean(campaign.country && campaign.state && campaign.district);
  return Boolean(campaign.country && campaign.state && campaign.district && campaign.panchayat);
}

function getCampaignLocationReadinessSuggestion(campaign: Campaign) {
  if (!isGlobalCampaign(campaign)) return "Select at least state and district.";
  const labels = getCampaignLocationLabels(campaign);
  const scope = getCampaignScope(campaign);
  if (scope === "global") return "Global campaigns do not require a fixed location.";
  if (scope === "national") return `Add ${labels.country.toLowerCase()}.`;
  if (scope === "state_province") return `Add ${labels.country.toLowerCase()} and ${labels.state.toLowerCase()}.`;
  if (scope === "city") return `Add ${labels.country.toLowerCase()}, ${labels.state.toLowerCase()}, and ${labels.district.toLowerCase()}.`;
  return `Add ${labels.country.toLowerCase()}, ${labels.state.toLowerCase()}, ${labels.district.toLowerCase()}, and ${labels.panchayat.toLowerCase()}.`;
}

export function CampaignsTab({
  campaignDraft,
  activeCampaign,
  setCampaignDraft,
  campaignFormMode,
  setCampaignFormMode,
  authorities,
  setAuthorities,
  auditLogs,
  organization,
  isCampaignAdminRoute,
  locationOverrides,
  locationDeletions,
  locationCsvFile,
  setLocationCsvFile,
  authorityCsvFile,
  setAuthorityCsvFile,
  csvUploadMessage,
  setCsvUploadMessage,
  onSaveCampaign,
  onPublishCampaign,
  onStudioCampaignPublished,
  onCloneCampaign,
  onArchiveCampaign,
  onOpenAiCopilot,
  aiDraftAppliedFocusKey,
  authorityFocusKey = 0,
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
  campaignEntitlements,
  onNavigateToUpgrade
}: CampaignsTabProps) {
  const { t, language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const [activeStep, setActiveStep] = useState(0);
  const [mediaBusy,setMediaBusy]=useState(false);
  const mediaWorkspaceId = getCurrentWorkspaceId();
  const mediaCampaignId = campaignDraft?.id ?? "";
  const mediaCampaignSlug = campaignDraft?.slug ?? "";
  const mediaScopeKey = JSON.stringify([
    mediaWorkspaceId, mediaCampaignId, mediaCampaignSlug
  ]);
  const [authorizedMediaScope, setAuthorizedMediaScope] =
    useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setAuthorizedMediaScope(null);
    if (
      activeStep !== 5 ||
      campaignFormMode !== "edit" ||
      !mediaWorkspaceId ||
      !mediaCampaignId ||
      !mediaCampaignSlug
    ) return;

    void (async () => {
      try {
        const client = getSupporterAuthClient();
        const { data, error } = await client.rpc(
          "voiceup_can_manage_campaign_media",
          {
            target_workspace_id: mediaWorkspaceId,
            target_campaign_id: mediaCampaignId,
            target_campaign_slug: mediaCampaignSlug
          }
        );
        if (active && !error && data === true) {
          setAuthorizedMediaScope(mediaScopeKey);
        }
      } catch (error) {
        // Fail closed when authorization cannot be established.
      }
    })();

    return () => { active = false; };
  }, [
    activeStep, campaignFormMode, mediaWorkspaceId,
    mediaCampaignId, mediaCampaignSlug, mediaScopeKey
  ]);

  const canManageCampaignMedia =
    authorizedMediaScope === mediaScopeKey;

  const [revisionCampaignId, setRevisionCampaignId] = useState<string | null>(null);
  useEffect(() => {
    if (campaignFormMode === "create") setRevisionCampaignId(null);
  }, [campaignFormMode]);
  const revisionEditorOpen = Boolean(activeCampaign && (revisionCampaignId === activeCampaign.id
    || (revisionCampaignId === null && activeCampaign.status === "Draft")));
  const [openAuthorityJurisdiction, setOpenAuthorityJurisdiction] = useState<string | null>(null);
  const [authorityJurisdictionDraft, setAuthorityJurisdictionDraft] = useState<{
    key: string;
    apply: () => void;
  } | null>(null);
  const authorityWorkspaceId = getCurrentWorkspaceId();
  const hasAuthorityPlaceholder = authorities.some((item) =>
    item.name === "New Authority" && item.department === "Department name" &&
    item.email === "authority@example.gov"
  );
  // Ephemeral, local-only input for provisioning/re-provisioning a Campaign Admin password.
  // Deliberately NOT bound to campaignDraft -- never persisted into the workspace JSON blob.

  const [templates, setTemplates] = useState<CampaignTemplate[]>([]);
  const [templateCategories, setTemplateCategories] = useState<string[]>(["All"]);
  const [templateSearch, setTemplateSearch] = useState("");
  const [templateCategory, setTemplateCategory] = useState("All");
  const [favoriteTemplateIds, setFavoriteTemplateIds] = useState<string[]>([]);
  const [recentTemplateIds, setRecentTemplateIds] = useState<string[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [authorityDirectory, setAuthorityDirectory] = useState<AuthorityDirectoryEntry[]>([]);
  const [authorityDirectoryCategories, setAuthorityDirectoryCategories] = useState<string[]>(["All"]);
  const [authorityRecommendations, setAuthorityRecommendations] = useState<AuthorityDirectoryEntry[]>([]);
  const [authoritySearch, setAuthoritySearch] = useState("");
  const [authorityCategoryFilter, setAuthorityCategoryFilter] = useState("All");
  const [authorityKindFilter, setAuthorityKindFilter] = useState("All");
  const [authorityDepartmentFilter, setAuthorityDepartmentFilter] = useState("All");
  const [authorityStateFilter, setAuthorityStateFilter] = useState("");
  const [authorityDistrictFilter, setAuthorityDistrictFilter] = useState("");
  const [favoriteAuthorityIds, setFavoriteAuthorityIds] = useState<string[]>([]);
  const [recentAuthorityIds, setRecentAuthorityIds] = useState<string[]>([]);
  const [copiedCampaignLink, setCopiedCampaignLink] = useState("");
  const canUseCampaignCreationTools = campaignFormMode === "create" && !isCampaignAdminRoute;
  const [campaignLinkMessage, setCampaignLinkMessage] = useState("");
  const [campaignLocationCatalogRevision, setCampaignLocationCatalogRevision] = useState(0);
  const [creationMode, setCreationMode] = useState<"manual" | "template" | "ai">("manual");
  const savedSnapshot = campaignFormMode === "edit" ? campaignSnapshot(activeCampaign) : "";
  const draftSnapshot = campaignSnapshot(campaignDraft);
  const hasUnsavedChanges = Boolean(campaignDraft) && (
    campaignFormMode === "create" || draftSnapshot !== savedSnapshot
  );

  const [publishBlocked, setPublishBlocked] = useState(false);
  const [officialPlaces, setOfficialPlaces] = useState("idle");
  const [placesTry, setPlacesTry] = useState(0);
  const onDevice = useKeptDraft({ workspace: getCurrentWorkspaceId(), creating: campaignFormMode === "create", draft: campaignDraft, saved: savedSnapshot, changed: hasUnsavedChanges, onUse: setCampaignDraft });

  useEffect(() => {
    if (campaignFormMode === "create") {
      setCreationMode("manual");
      setActiveStep(0);
    }
  }, [campaignFormMode]);

  useEffect(() => {
    if (aiDraftAppliedFocusKey > 0) {
      setActiveStep(1);
    }
  }, [aiDraftAppliedFocusKey]);

  useEffect(() => { if (authorityFocusKey > 0) setActiveStep(wizardSteps.indexOf("authorities")); }, [authorityFocusKey]);

  useEffect(() => {
    if (!copiedCampaignLink) return undefined;
    const timeoutId = window.setTimeout(() => {
      setCopiedCampaignLink("");
      setCampaignLinkMessage("");
    }, 2200);
    return () => window.clearTimeout(timeoutId);
  }, [copiedCampaignLink]);

  useEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    let isMounted = true;
    import("../../campaignTemplates").then((module) => {
      if (!isMounted) return;
      setTemplates(module.campaignTemplates);
      setTemplateCategories(module.campaignTemplateCategories);
    });
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    import("../../authorityDirectory").then((module) => {
      if (!isMounted) return;
      setAuthorityDirectory(module.authorityDirectory);
      setAuthorityDirectoryCategories(module.authorityDirectoryCategories);
    });
    return () => {
      isMounted = false;
    };
  }, []);

  const locationGovernance = getLocationGovernance(organization);
  const configuredGovernanceLockLevel = getConfiguredLocationLockLevel(
    locationGovernance,
    locationGovernance.lockLevel
  );
  const orgSetupIncomplete = !organization.name || !organization.ownerEmail;
  const governedLocationValues = getLockedLocationValues(
    locationGovernance,
    configuredGovernanceLockLevel
  );
  const effectiveCampaignDraft = campaignDraft
    ? { ...campaignDraft, ...governedLocationValues }
    : null;
  const loadedCampaignLocations = useCampaignLocationCatalog(
    campaignFormMode === "edit" ? effectiveCampaignDraft ?? activeCampaign ?? null : null,
    effectiveCampaignDraft ?? activeCampaign ?? {},
    campaignLocationCatalogRevision
  );
  const campaignLocationCatalog = loadedCampaignLocations.locations;
  const campaignLocationCatalogStatus = loadedCampaignLocations.status;
  const placesDown = officialPlaces === "error" || campaignLocationCatalogStatus === "error";
  const chosenPlace = effectiveCampaignDraft ? [effectiveCampaignDraft.panchayat, effectiveCampaignDraft.block, effectiveCampaignDraft.district, effectiveCampaignDraft.state].filter(Boolean).join(", ") : "";
  const readPlacesAgain = () => { setOfficialPlaces("loading"); setPlacesTry((count) => count + 1); setCampaignLocationCatalogRevision((revision) => revision + 1); };
  useEffect(() => {
    if (!placesDown) return undefined;
    // The line is back: read the lists again without waiting for a press.
    window.addEventListener("online", readPlacesAgain);
    return () => window.removeEventListener("online", readPlacesAgain);
  }, [placesDown]);
  const campaignGeographyMode = getCampaignGeographyMode(effectiveCampaignDraft ?? campaignDraft ?? activeCampaign);
  const isGlobalMode = campaignGeographyMode === "global";
  const locationLabels = getCampaignLocationLabels(effectiveCampaignDraft ?? campaignDraft ?? activeCampaign);
  const authorityLocationOptions = getIndiaLocationOptions({
    values: {
      country: "India",
      state: authorityStateFilter,
      district: authorityDistrictFilter,
      block: "",
      panchayat: "",
      postalCode: ""
    },
    locationOverrides,
    locationDeletions,
    verifiedSuggestionsOnly: false,
    customLocations: campaignLocationCatalog,
    catalogStatus: campaignLocationCatalogStatus,
    allowedState: "",
    allowedDistrict: "",
    allowedBlock: "",
    allowedPanchayat: "",
    fixedCountry: "India"
  });
  const campaignScope = getCampaignScope(effectiveCampaignDraft ?? campaignDraft ?? activeCampaign);
  const signerRestrictionOptions: [LocationGovernanceLevel, string][] = isGlobalMode
    ? [
        ["none", say("Anyone may sign, wherever they live")],
        ["state", `${say("Only people from the campaign area:")} ${say(locationLabels.state)}`],
        ["district", `${say("Only people from the campaign area:")} ${say(locationLabels.district)}`],
        ["panchayat", `${say("Only people from the campaign area:")} ${say(locationLabels.panchayat)}`]
      ]
    : [
        ["none", say("Anyone may sign, wherever they live")],
        ["state", `${say("Only people from the campaign area:")} ${say(locationLabels.state)}`],
        ["district", `${say("Only people from the campaign area:")} ${say(locationLabels.district)}`],
        ["block", `${say("Only people from the campaign area:")} ${say(locationLabels.block)}`],
        ["panchayat", `${say("Only people from the campaign area:")} ${say(locationLabels.panchayat)}`]
      ];
  const selectedAuthority = effectiveCampaignDraft
    ? formatAuthorityDisplay(getAppealAuthority(effectiveCampaignDraft, authorities))
    : "";
  const eligibleAuthorities = effectiveCampaignDraft ? getAuthorityOptionsForCampaign(effectiveCampaignDraft, authorities) : [];
  const savedAuthorityId = campaignDraft?.selectedAuthorityId;
  const showSavedAuthority = Boolean(savedAuthorityId && !eligibleAuthorities.some(authority => authority.id === savedAuthorityId));
  const savedAuthorityName = authorities.find(authority => authority.id === savedAuthorityId)?.name;
  const progress = ((activeStep + 1) / wizardSteps.length) * 100;
  const selectedTemplate = templates.find((template) => template.id === selectedTemplateId);
  useEffect(() => {
    let isMounted = true;
    if (!selectedTemplate) {
      setAuthorityRecommendations([]);
      return;
    }
    import("../../authorityDirectory").then((module) => {
      if (!isMounted) return;
      setAuthorityRecommendations(
        module.getAuthorityRecommendations(selectedTemplate.name, selectedTemplate.categoryGroup)
      );
    });
    return () => {
      isMounted = false;
    };
  }, [selectedTemplate]);
  const filteredTemplates = useMemo(() => {
    return matchingTemplates(templates, templateCategory, templateSearch);
  }, [templateCategory, templateSearch, templates]);
  const favoriteTemplates = templates.filter((template) => favoriteTemplateIds.includes(template.id));
  const recentTemplates = recentTemplateIds
    .map((id) => templates.find((template) => template.id === id))
    .filter((template): template is CampaignTemplate => Boolean(template));
  const authorityDepartments = useMemo(
    () => ["All", ...Array.from(new Set(authorityDirectory.map((entry) => entry.department))).sort()],
    [authorityDirectory]
  );
  const filteredAuthorityDirectory = useMemo(() => {
    const search = authoritySearch.trim().toLowerCase();
    return authorityDirectory.filter((entry) => {
      const matchesSearch =
        !search ||
        [
          entry.name,
          entry.designation,
          entry.department,
          entry.category,
          entry.level,
          entry.state,
          entry.district,
          entry.politicalParty,
          entry.notes
        ]
          .join(" ")
          .toLowerCase()
          .includes(search);
      const matchesCategory =
        authorityCategoryFilter === "All" || entry.category === authorityCategoryFilter;
      const matchesKind = authorityKindFilter === "All" || entry.kind === authorityKindFilter;
      const matchesDepartment =
        authorityDepartmentFilter === "All" || entry.department === authorityDepartmentFilter;
      const matchesState =
        !authorityStateFilter.trim() ||
        entry.state.toLowerCase().includes(authorityStateFilter.trim().toLowerCase());
      const matchesDistrict = (() => {
        const filter = authorityDistrictFilter.trim();
        if (!filter) return true;
        if (entry.district.toLowerCase().includes(filter.toLowerCase())) return true;
        const dataset = getElectoralDatasetForState(entry.state || authorityStateFilter);
        if (!dataset) return false;
        const canonicalFilter = resolveElectoralDistrictName(dataset, filter);
        const canonicalEntry = resolveElectoralDistrictName(dataset, entry.district);
        return Boolean(canonicalFilter && canonicalEntry && canonicalFilter === canonicalEntry);
      })();
      return matchesSearch && matchesCategory && matchesKind && matchesDepartment && matchesState && matchesDistrict;
    });
  }, [
    authorityCategoryFilter,
    authorityDepartmentFilter,
    authorityDirectory,
    authorityDistrictFilter,
    authorityKindFilter,
    authoritySearch,
    authorityStateFilter
  ]);
  const recentAuthorities = recentAuthorityIds
    .map((id) => authorityDirectory.find((entry) => entry.id === id))
    .filter((entry): entry is AuthorityDirectoryEntry => Boolean(entry));
  const checksOf = (campaign: Campaign) => publishChecks(campaign, { authorityChosen: Boolean(selectedAuthority || campaign.selectedAuthorityId), placeReady: isCampaignLocationReady(campaign) });
  const publishing = effectiveCampaignDraft ? checksOf(effectiveCampaignDraft) : [];
  const stopsPublishing = newStops(publishing, campaignFormMode === "edit" && activeCampaign?.status === "Published" ? checksOf(activeCampaign) : undefined);
  const goToStep = (step: StudioStep) => { setActiveStep(Math.max(0, wizardSteps.findIndex((name) => name === step))); window.requestAnimationFrame(() => document.querySelector(".campaign-wizard-header")?.scrollIntoView({ block: "start" })); };
  /** Drafts can always be saved. Going public waits until everything needed is there. */
  const stoppedFromPublishing = () => {
    if (!stopsPublishing.length) return false;
    setPublishBlocked(true); setActiveStep(wizardSteps.length - 1);
    window.requestAnimationFrame(() => document.querySelector(".v-publish")?.scrollIntoView({ block: "center" }));
    return true;
  };
  const submitCampaign = (event: FormEvent) => {
    if(mediaBusy){event.preventDefault();return;}
    if (!isBackendConfigured && campaignDraft?.status === "Published" && stoppedFromPublishing()) { event.preventDefault(); return; }
    onDevice.saving(); setPublishBlocked(false); onSaveCampaign(event);
  };
  const campaignVersionHistory = campaignDraft
    ? auditLogs
        .filter((log) => log.campaignId === campaignDraft.id)
        .slice(0, 8)
    : [];
  const draftSlug = campaignDraft?.slug.trim() ?? "";
  const hasDraftSlug = Boolean(draftSlug);
  const publicCampaignUrl = hasDraftSlug
    ? getCampaignPublicUrl(organization, { slug: draftSlug })
    : "";
  const campaignAdminUrl = hasDraftSlug
    ? getCampaignAdminUrl(organization, { slug: draftSlug })
    : "";
  const saasAdminUrl = getSaasAdminPageUrl();
  const starterReferralCode = hasDraftSlug ? `ADMIN-${draftSlug.toUpperCase().slice(0, 8)}` : "";
  const starterReferralUrl = hasDraftSlug
    ? getCampaignReferralUrl(organization, { slug: draftSlug }, starterReferralCode)
    : "";
  const requiredSignerFieldOptions: SignerRequiredField[] = isGlobalMode
    ? ["name", "email", "phone", "country", "state", "district", "panchayat", "address", "postalCode"]
    : ["name", "email", "phone", "state", "district", "block", "panchayat", "address", "postalCode"];

  async function copyCampaignLink(kind: string, value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedCampaignLink(kind);
      setCampaignLinkMessage(`${kind} copied.`);
    } catch {
      setCopiedCampaignLink("");
      setCampaignLinkMessage("Copy failed. Select and copy the link manually.");
    }
  }

  function confirmArchiveCampaign() {
    if (isCampaignAdminRoute) return;
    if (!campaignDraft) return;
    const campaignName = campaignDraft.title || t("campaignAdmin.common.thisCampaign");
    const confirmed = window.confirm(
      `${t("campaignAdmin.confirm.archive")} "${campaignName}"? ${t("campaignAdmin.confirm.archiveKept")}`
    );
    if (!confirmed) return;
    const typedConfirmation = window.prompt(
      `${t("campaignAdmin.confirm.typeArchive")} "${campaignName}".`
    );
    if (typedConfirmation === "ARCHIVE") {
      onArchiveCampaign();
    }
  }

  function applyTemplate(template: CampaignTemplate) {
    if (isCampaignAdminRoute) return;
    if (!campaignDraft) return;
    const shouldCreateNewDraft = campaignFormMode === "edit";
    const productionBlueprint = template.productionBlueprint;
    const templateSlug = productionBlueprint?.campaign.slug || slugifyCampaignTitle(template.campaignTitle);
    const nextSlug = shouldCreateNewDraft
      ? `${templateSlug}-${Date.now()}`
      : productionBlueprint?.campaign.slug || campaignDraft.slug;
    const requiredFields = campaignDraft.requiredFieldsLockedBySaas
      ? campaignDraft.requiredFields
      : Array.from(new Set(template.suggestedSupporterFields)) as SignerRequiredField[];
    setSelectedTemplateId(template.id);
    setRecentTemplateIds((current) => [template.id, ...current.filter((id) => id !== template.id)].slice(0, 4));
    setCampaignDraft({
      ...campaignDraft,
      id: shouldCreateNewDraft ? createId("cmp") : campaignDraft.id,
      slug: nextSlug,
      status: shouldCreateNewDraft ? "Draft" : campaignDraft.status,
      ...templateBrief(template),
      appealContent: template.detailedDescription,
      geographyMode: productionBlueprint ? "global" : campaignDraft.geographyMode,
      campaignScope: productionBlueprint?.geography.scope ?? campaignDraft.campaignScope,
      country: productionBlueprint?.geography.country ?? campaignDraft.country,
      location: productionBlueprint?.geography.country ?? campaignDraft.location,
      goal: campaignDraft.goalLockedBySaas ? campaignDraft.goal : template.suggestedTarget,
      endDate: campaignDraft.datesLockedBySaas
        ? campaignDraft.endDate
        : addDays(campaignDraft.startDate, template.suggestedDurationDays),
      consentText:
        campaignDraft.consentText ||
        "I consent to add my signature to this public petition and allow the campaign team to submit it to the relevant authority.",
      requiredFields,
      socialShareText: template.socialShareText,
      thankYouMessage: productionBlueprint?.campaign.thankYouMessage ?? template.whatsappMessage,
      participantUpdateMessage: productionBlueprint?.campaign.participantUpdateMessage ?? template.whatsappMessage,
      qrLabel: productionBlueprint?.campaign.qrLabel ?? (shouldCreateNewDraft ? template.name : campaignDraft.qrLabel || template.name),
      heroImage: productionBlueprint?.branding.heroBannerUrl ?? campaignDraft.heroImage,
      heroImagePosition: productionBlueprint ? "center center" : campaignDraft.heroImagePosition,
      heroImageZoom: productionBlueprint ? 100 : campaignDraft.heroImageZoom,
      shareUrl: getCampaignPublicUrl(organization, { slug: nextSlug }),
      adminUrl: getCampaignAdminUrl(organization, { slug: nextSlug })
    });
    if (shouldCreateNewDraft) {
      setCampaignFormMode("create");
    }
  }

  function getAuthorityTargetLevel(entry: AuthorityDirectoryEntry): AuthorityTargetLevel {
    if (["National", "State"].includes(entry.level)) return "state";
    return "district";
  }

  function findUploadedAuthorityMatch(entry: AuthorityDirectoryEntry) {
    return authorities.find((authority) => {
      const haystack = [authority.name, authority.position, authority.department]
        .join(" ")
        .toLowerCase();
      return (
        haystack.includes(entry.designation.toLowerCase()) ||
        haystack.includes(entry.department.toLowerCase())
      );
    });
  }

  function ensureElectoralAuthorityRule(entry: AuthorityDirectoryEntry): AuthorityRule | undefined {
    const existing = authorities.find((item) => item.id === entry.id);
    if (existing) return existing;
    const record = findVerifiedOdishaConstituencyByAuthorityId(entry.id);
    if (!record || !campaignDraft) return undefined;
    const created = constituencyToAuthorityRule(record, campaignDraft.category);
    setAuthorities((current) =>
      current.some((item) => item.id === created.id) ? current : [...current, created]
    );
    return created;
  }

  function addFilteredElectoralAuthorities() {
    if (!campaignDraft) return;
    const toAdd = filteredAuthorityDirectory
      .map((entry) => findVerifiedOdishaConstituencyByAuthorityId(entry.id))
      .filter((record): record is NonNullable<typeof record> => Boolean(record))
      .map((record) => constituencyToAuthorityRule(record, campaignDraft.category));
    if (toAdd.length === 0) return;
    setAuthorities((current) => {
      const existingIds = new Set(current.map((item) => item.id));
      const fresh = toAdd.filter((item) => !existingIds.has(item.id));
      return fresh.length > 0 ? [...current, ...fresh] : current;
    });
    // Every signer then writes to their own MLA. An office that was the main one stays on the petition as a further recipient.
    const earlier = campaignDraft.selectedAuthorityId;
    setCampaignDraft({
      ...campaignDraft,
      authorityTargetLevel: "district",
      authoritySelectionMode: "public_choice",
      selectedAuthorityId: "",
      secondaryAuthorityIds: earlier && !earlier.startsWith("electoral-") ? [...new Set([...secondaryAuthorityIds, earlier])] : secondaryAuthorityIds
    });
  }

  function useAuthorityEntry(entry: AuthorityDirectoryEntry) {
    if (!campaignDraft) return;
    const electoralRule = ensureElectoralAuthorityRule(entry);
    const uploadedMatch = electoralRule ?? findUploadedAuthorityMatch(entry);
    setRecentAuthorityIds((current) => [entry.id, ...current.filter((id) => id !== entry.id)].slice(0, 5));
    setCampaignDraft({
      ...campaignDraft,
      authorityTargetLevel: electoralRule ? "district" : getAuthorityTargetLevel(entry),
      selectedAuthorityId: uploadedMatch?.id ?? campaignDraft.selectedAuthorityId
    });
  }

  function updateCampaignGeographyMode(mode: CampaignGeographyMode) {
    if (!campaignDraft) return;
    const nextCountry =
      mode === "india_detailed"
        ? "India"
        : campaignDraft.country?.trim().toLowerCase() === "india"
          ? ""
          : campaignDraft.country ?? "";
    setCampaignDraft({
      ...campaignDraft,
      geographyMode: mode,
      country: nextCountry,
      block: mode === "global" ? "" : campaignDraft.block,
      campaignScope: campaignDraft.campaignScope ?? (mode === "global" ? "city" : "local"),
      signerLocationRestrictionLevel:
        mode === "global" && campaignDraft.signerLocationRestrictionLevel === "block"
          ? "district"
          : campaignDraft.signerLocationRestrictionLevel
    });
  }

  function updateCampaignScope(scope: CampaignScope) {
    if (!campaignDraft) return;
    setCampaignDraft({
      ...campaignDraft,
      campaignScope: scope,
      authorityTargetLevel:
        scope === "national" || scope === "global"
          ? "country"
          : scope === "state_province"
            ? "state"
            : campaignDraft.authorityTargetLevel
    });
  }

  const secondaryAuthorityIds = campaignDraft?.secondaryAuthorityIds ?? [], ccAuthorityIds = campaignDraft?.ccAuthorityIds ?? [];
  const ownMlas = Boolean(campaignDraft && !campaignDraft.selectedAuthorityId && addressesOwnMla(campaignDraft, authorities));
  const authorityLocked = Boolean(isCampaignAdminRoute && campaignDraft?.authorityLockedBySaas);
  /** The office of a directory entry in the campaign's own list. A general profile without a real office behind it has none. */
  const ruleOf = (entry: AuthorityDirectoryEntry) => authorities.find((item) => item.id === entry.id) ?? (entry.id.startsWith("electoral-") ? undefined : findUploadedAuthorityMatch(entry));
  const canRoute = (entry: AuthorityDirectoryEntry) => !authorityLocked && Boolean(ruleOf(entry) || entry.id.startsWith("electoral-"));
  const isListed = (entry: AuthorityDirectoryEntry, ids: string[]) => { const rule = ruleOf(entry); return Boolean(rule && ids.includes(rule.id)); };
  function toggleRecipient(entry: AuthorityDirectoryEntry, kind: "secondaryAuthorityIds" | "ccAuthorityIds") {
    const rule = ensureElectoralAuthorityRule(entry) ?? ruleOf(entry);
    if (!rule || !campaignDraft || authorityLocked) return;
    const other = kind === "ccAuthorityIds" ? "secondaryAuthorityIds" : "ccAuthorityIds", ids = campaignDraft[kind] ?? [];
    setCampaignDraft({ ...campaignDraft, [kind]: ids.includes(rule.id) ? ids.filter((id) => id !== rule.id) : [...ids, rule.id], [other]: (campaignDraft[other] ?? []).filter((id) => id !== rule.id) });
  }

  return <CampaignAIContext.Provider value={{title:String(campaignDraft?.title??""),goal:String(campaignDraft?.description??""),category:String(campaignDraft?.category??""),jurisdiction:String(campaignDraft?.country??""),language}}>{(
    <section className="page-stack">
      <Panel
        title={t(campaignFormMode === "create" ? "campaignAdmin.studio.createNew" : "campaignAdmin.studio.configuration")}
        icon={<Settings />}
      >
        {orgSetupIncomplete && campaignFormMode === "create" && (
          <div className="info-message wide">
            <strong>{t("campaignAdmin.studio.organizationIncomplete")}</strong>
            <span>
              {say("You can still create a campaign draft here. Complete your workspace details later in SaaS admin.")}
            </span>
          </div>
        )}
        {campaignFormMode === "edit" && activeCampaign?.id && isBackendConfigured && (
          <button type="button" className="button secondary"
            aria-expanded={revisionEditorOpen}
            onClick={() => setRevisionCampaignId(revisionEditorOpen ? "" : activeCampaign.id)}>
            {t(revisionEditorOpen ? "cp2Studio.close" : "cp2Studio.heading")}
          </button>
        )}
        {campaignFormMode === "edit" && activeCampaign && isBackendConfigured && revisionEditorOpen ? (
          <CampaignStudioRevisionEditor key={activeCampaign.id} campaignId={activeCampaign.id}
            onPublished={onStudioCampaignPublished} />
        ) : campaignDraft ? (
          <form className="campaign-wizard" data-step={wizardSteps[activeStep]} onSubmit={submitCampaign}>
            <div className="campaign-wizard-progress" aria-label={t("campaignAdmin.studio.progressAria")}>
              {wizardSteps.map((step, index) => (
                <button
                  key={step}
                  type="button"
                  className={index === activeStep ? "active" : ""}
                  data-done={index < activeStep || undefined}
                  aria-current={index === activeStep ? "step" : undefined}
                  onClick={() => setActiveStep(index)}
                >
                  <span>{index + 1}</span>
                  <strong>{t(`campaignAdmin.studio.steps.${step}.title`)}</strong>
                </button>
              ))}
            </div>

            <div className="campaign-wizard-header">
              <div className="campaign-wizard-title-row">
                <div>
                  <span className="eyebrow">{t("campaignAdmin.studio.step")} {activeStep + 1} {t("campaignAdmin.selector.of")} {wizardSteps.length}</span>
                  <h3>{t(`campaignAdmin.studio.steps.${wizardSteps[activeStep]}.title`)}</h3>
                  <p>{t(`campaignAdmin.studio.steps.${wizardSteps[activeStep]}.helper`)}</p>
                </div>
                {canUseCampaignCreationTools && (
                  <button className="secondary-button" type="button" onClick={onOpenAiCopilot}>
                    <Sparkles size={18} /> {t("campaignAdmin.studio.createWithAi")}
                  </button>
                )}
              </div>
              <div className="progress">
                <div style={{ width: `${progress}%` }} />
              </div>
            </div>

            {onDevice.kept && <KeptNotice kept={onDevice.kept} changedSince={onDevice.changedSince} onUse={onDevice.use} onDrop={onDevice.drop} />}
            {hasUnsavedChanges && (
              <div className="unsaved-changes-banner" role="status">
                <AlertTriangle size={18} />
                <div>
                  <strong>{t("campaignAdmin.studio.unsaved")}</strong>
                  <span>
                    {campaignFormMode === "create"
                      ? t("campaignAdmin.studio.newDraftHelp")
                      : t("campaignAdmin.studio.updateBeforeLeaving")}
                    {onDevice.onDevice && <> {say("A copy is kept on this device.")}</>}
                  </span>
                </div>
              </div>
            )}

            {activeStep === 0 && (
              <div className="campaign-wizard-step template-library">
                {canUseCampaignCreationTools && (
                  <div className="creation-mode-toolbar">
                    <button
                      className={creationMode === "manual" ? "selected" : "secondary-button"}
                      type="button"
                      onClick={() => setCreationMode("manual")}
                    >
                      {t("campaignAdmin.studio.manual")}
                    </button>
                    <button
                      className={creationMode === "template" ? "selected" : "secondary-button"}
                      type="button"
                      onClick={() => setCreationMode("template")}
                    >
                      {t("campaignAdmin.studio.fromTemplate")}
                    </button>
                    <button
                      className={creationMode === "ai" ? "selected" : "secondary-button"}
                      type="button"
                      onClick={() => setCreationMode("ai")}
                    >
                      {t("campaignAdmin.studio.createWithAi")}
                    </button>
                  </div>
                )}

                {!canUseCampaignCreationTools || creationMode === "manual" ? (
                  <div className="manual-campaign-entry">
                    <div className="form-grid">
                      <Field label={t("campaignAdmin.fields.locationGovernance")}>
                        <select
                          value={campaignGeographyMode}
                          onChange={(e) => updateCampaignGeographyMode(e.target.value as CampaignGeographyMode)}
                        >
                          <option value="global">{t("campaignAdmin.options.globalMode")}</option>
                          <option value="india_detailed">{t("campaignAdmin.options.indiaMode")}</option>
                        </select>
                      </Field>
                      <Field label={t("campaignAdmin.fields.campaignReach")}>
                        <select
                          value={campaignScope}
                          onChange={(e) => updateCampaignScope(e.target.value as CampaignScope)}
                        >
                          {campaignScopeOptions.map((scope) => (
                            <option key={scope} value={scope}>
                              {say(getCampaignScopeLabel(scope))}
                            </option>
                          ))}
                        </select>
                      </Field>
                      {isGlobalMode && (
                        <Field label={locationLabels.country}>
                          <input
                            value={campaignDraft?.country ?? ""}
                            onChange={(e) => setCampaignDraft({ ...campaignDraft!, country: e.target.value })}
                            placeholder={locationLabels.country}
                          />
                        </Field>
                      )}
                    </div>
                      <Field label={t("campaignAdmin.fields.campaignTitle")}>
                      <input
                        value={campaignDraft?.title ?? ""}
                        onChange={(e) => setCampaignDraft({ ...campaignDraft!, title: e.target.value })}
                            placeholder={t("campaignAdmin.placeholders.title")}
                      />
                    </Field>
                      <Field label={t("campaignAdmin.fields.campaignSlug")}>
                      <input
                        value={campaignDraft?.slug ?? ""}
                        onChange={(e) => setCampaignDraft({ ...campaignDraft!, slug: e.target.value })}
                            placeholder={t("campaignAdmin.placeholders.slug")}
                      />
                    </Field>
                      <Field label={t("campaignAdmin.fields.summary")}>
                      <textarea
                        value={campaignDraft?.description ?? ""}
                        onChange={(e) => setCampaignDraft({ ...campaignDraft!, description: e.target.value })}
                            placeholder={t("campaignAdmin.placeholders.summary")}
                      />
                    </Field>
                      <Field label={t("campaignAdmin.fields.description")}>
                      <textarea
                        value={campaignDraft?.appealContent ?? ""}
                        onChange={(e) => setCampaignDraft({ ...campaignDraft!, appealContent: e.target.value })}
                            placeholder={t("campaignAdmin.placeholders.description")}
                      />
                    </Field>
                    <div className="form-grid">
                      {isGlobalMode ? (
                        <>
                          <Field label={locationLabels.state}>
                            <input
                              value={campaignDraft?.state ?? ""}
                              onChange={(e) => setCampaignDraft({ ...campaignDraft!, state: e.target.value })}
                              placeholder={locationLabels.state}
                            />
                          </Field>
                          <Field label={locationLabels.district}>
                            <input
                              value={campaignDraft?.district ?? ""}
                              onChange={(e) => setCampaignDraft({ ...campaignDraft!, district: e.target.value })}
                              placeholder={locationLabels.district}
                            />
                          </Field>
                          <Field label={locationLabels.panchayat}>
                            <input
                              value={campaignDraft?.panchayat ?? ""}
                              onChange={(e) => setCampaignDraft({ ...campaignDraft!, panchayat: e.target.value })}
                              placeholder={locationLabels.panchayat}
                            />
                          </Field>
                        </>
                      ) : (
                        <IndiaLocationFields
                          idPrefix="campaign-create-location"
                          values={{
                            country: "India",
                            state: campaignDraft?.state ?? "",
                            district: campaignDraft?.district ?? "",
                            block: campaignDraft?.block ?? "",
                            panchayat: campaignDraft?.panchayat ?? "",
                            postalCode: campaignDraft?.postalCode ?? "",
                            address: campaignDraft?.location ?? ""
                          }}
                          onChange={(values) =>
                            setCampaignDraft({
                              ...campaignDraft!,
                              country: "India",
                              state: values.state,
                              district: values.district,
                              block: values.block,
                              panchayat: values.panchayat,
                              postalCode: values.postalCode,
                              location: values.address ?? campaignDraft?.location ?? ""
                            })
                          }
                          locationOverrides={locationOverrides}
                          locationDeletions={locationDeletions}
                          customLocations={campaignLocationCatalog}
                          catalogStatus={campaignLocationCatalogStatus}
                          fixedCountry="India"
                        />
                      )}
                    </div>
                      <Field label={t("campaignAdmin.fields.authority")}>
                        <select
                          value={campaignDraft?.selectedAuthorityId ?? ""}
                          onChange={(e) => setCampaignDraft({ ...campaignDraft!, selectedAuthorityId: e.target.value })}
                        >
                          <option value="">{t("campaignAdmin.options.selectAuthority")}</option>
                          {showSavedAuthority && <option value={savedAuthorityId} disabled>{savedAuthorityName || t("cp2Studio.savedAuthority")}</option>}
                          {eligibleAuthorities.map((authority) => (
                            <option key={authority.id} value={authority.id}>
                              {authority.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                  </div>
                ) : creationMode === "template" ? (
                  <>
                    <div className="template-toolbar">
                      <Field label={t("campaignAdmin.fields.searchTemplates")}>
                        <div className="input-with-icon">
                          <Search size={18} />
                          <input
                            value={templateSearch}
                            onChange={(e) => setTemplateSearch(e.target.value)}
                          placeholder={t("campaignAdmin.placeholders.searchTemplates")}
                          />
                        </div>
                      </Field>
                      <Field label={t("campaignAdmin.fields.categoryFilter")}>
                        <select value={templateCategory} onChange={(e) => setTemplateCategory(e.target.value)}>
                          {templateCategories.map((category) => (
                            <option key={category}>{category}</option>
                          ))}
                        </select>
                      </Field>
                    </div>

                    {(favoriteTemplates.length > 0 || recentTemplates.length > 0) && (
                      <div className="template-quick-lanes">
                        {favoriteTemplates.length > 0 && (
                          <div>
                            <span className="eyebrow">{t("campaignAdmin.selector.favourites")}</span>
                            <div className="template-chip-row">
                              {favoriteTemplates.map((template) => (
                                <button key={template.id} type="button" onClick={() => applyTemplate(template)}>
                                  {template.name}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        {recentTemplates.length > 0 && (
                          <div>
                            <span className="eyebrow">{t("campaignAdmin.selector.recent")}</span>
                            <div className="template-chip-row">
                              {recentTemplates.map((template) => (
                                <button key={template.id} type="button" onClick={() => applyTemplate(template)}>
                                  {template.name}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="template-grid">
                      {templates.length === 0 &&
                        Array.from({ length: 6 }).map((_, index) => (
                          <div className="template-card loading-card" key={`template-loading-${index}`} aria-hidden="true">
                            <span className="skeleton-line short" />
                            <span className="skeleton-line" />
                            <span className="skeleton-line" />
                          </div>
                        ))}
                      {filteredTemplates.map((template) => {
                        const isFavorite = favoriteTemplateIds.includes(template.id);
                        const isSelected = selectedTemplateId === template.id;
                        return (
                          <article className={isSelected ? "template-card selected" : "template-card"} key={template.id}>
                            <div className="template-card-header">
                              <span className="template-icon" aria-hidden="true">{template.icon}</span>
                              <button
                                className={isFavorite ? "icon-button active" : "icon-button"}
                                type="button"
                                aria-label={isFavorite ? say("Remove from favorites") : say("Add to favorites")}
                                onClick={() =>
                                  setFavoriteTemplateIds((current) =>
                                    isFavorite
                                      ? current.filter((id) => id !== template.id)
                                      : [...current, template.id]
                                  )
                                }
                              >
                                <Star size={17} />
                              </button>
                            </div>
                            <span className="eyebrow">{template.categoryGroup}</span>
                            <h4>{template.name}</h4>
                            <p>{template.preview}</p>
                            <div className="template-meta">
                              <span>{template.suggestedTarget.toLocaleString(`${language}-IN`)}{" "}{here("supporters")}</span>
                              <span>{template.suggestedDurationDays}{" "}{here("days")}</span>
                              <span>{template.suggestedCategory}</span>
                            </div>
                            <details>
                              <summary>{t("campaignAdmin.studio.previewDetails")}</summary>
                              <p>{template.summary}</p>
                              <small>{template.suggestedBannerStyle}</small>
                            </details>
                            <button className="primary-button" type="button" onClick={() => applyTemplate(template)}>
                              {t("campaignAdmin.studio.useTemplate")}
                            </button>
                          </article>
                        );
                      })}
                    </div>
                    {templates.length === 0 && <p className="helper-text">{t("campaignAdmin.studio.loadingTemplates")}</p>}
                    {templates.length > 0 && filteredTemplates.length === 0 && (
                      <p className="helper-text">{t("campaignAdmin.studio.noTemplates")}</p>
                    )}
                  </>
                ) : (
                  <div className="campaign-ai-callout">
                    <p>{t("campaignAdmin.studio.aiHelp")}</p>
                    <button className="primary-button" type="button" onClick={onOpenAiCopilot}>
                      <Sparkles size={18} /> {t("campaignAdmin.studio.openAiBuilder")}
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeStep === 1 && (
              <div className="form-grid campaign-wizard-step">
                {isCampaignAdminRoute && hasSaasLocks(campaignDraft) && (
                  <div className="info-message wide campaign-admin-control-summary">
                    <strong>{t("campaignAdmin.studio.saasControlsActive")}</strong>
                    <span>{t("campaignAdmin.fields.targetSignatures")}: {getCampaignGoalValue(campaignDraft).toLocaleString(`${language}-IN`)}</span>
                    <span>
                      {t("campaignAdmin.fields.signerLimit")}: {" "}
                      {campaignDraft.maxSignersAllowed > 0
                        ? campaignDraft.maxSignersAllowed.toLocaleString(`${language}-IN`)
                        : t("campaignAdmin.common.noSpecificLimit")}
                    </span>
                    <span>
                      {t("campaignAdmin.fields.scanLimit")}: {" "}
                      {campaignDraft.maxScansAllowed > 0
                        ? campaignDraft.maxScansAllowed.toLocaleString(`${language}-IN`)
                        : t("campaignAdmin.common.noSpecificLimit")}
                    </span>
                    <span>{t("campaignAdmin.fields.startDate")}: {campaignDraft.startDate || t("campaignAdmin.common.notSet")}</span>
                    <span>{t("campaignAdmin.fields.endDate")}: {campaignDraft.endDate || t("campaignAdmin.common.notSet")}</span>
                  </div>
                )}

                <Field label={t("campaignAdmin.fields.campaignName")}>
                  <input
                    value={campaignDraft.title}
                    onChange={(e) => setCampaignDraft({ ...campaignDraft, title: e.target.value })}
                  />
                </Field>
                <Field label={t("campaignAdmin.fields.publicSlug")}>
                  <input
                    value={campaignDraft.slug}
                    onChange={(e) => {
                      const slug = e.target.value;
                      setCampaignDraft({
                        ...campaignDraft,
                        slug,
                        shareUrl: getCampaignPublicUrl(organization, { slug }),
                        adminUrl: getCampaignAdminUrl(organization, { slug })
                      });
                    }}
                  />
                </Field>
                <Field label={t("campaignAdmin.fields.category")}>
                  <select
                    value={campaignDraft.category}
                    onChange={(e) =>
                      setCampaignDraft({ ...campaignDraft, category: e.target.value as CampaignCategory })
                    }
                  >
                    {categories.map((category) => (
                      <option key={category}>{category}</option>
                    ))}
                  </select>
                </Field>
                <Field label={t("campaignAdmin.fields.status")}>
                  <select
                    value={campaignDraft.status}
                    onChange={(e) =>
                      setCampaignDraft({ ...campaignDraft, status: e.target.value as Campaign["status"] })
                    }
                  >
                    <option value="Draft">{t("campaignAdmin.status.draft")}</option>
                    <option value="Published">{t("campaignAdmin.status.published")}</option>
                    <option value="Paused">{t("campaignAdmin.status.paused")}</option>
                    <option value="Closed">{t("campaignAdmin.status.closed")}</option>
                  </select>
                </Field>
                <Field label={t("campaignAdmin.fields.targetSignatures")}>
                  <input
                    type="number"
                    min="1"
                    value={getCampaignGoalValue(campaignDraft)}
                    disabled={
                      isCampaignAdminRoute &&
                      (campaignDraft.goalLockedBySaas || campaignDraft.maxSignersAllowed > 0)
                    }
                    onChange={(e) =>
                      setCampaignDraft({ ...campaignDraft, goal: Number(e.target.value) })
                    }
                  />
<GoalNumberWords value={getCampaignGoalValue(campaignDraft)} />
                  {isCampaignAdminRoute && campaignDraft.maxSignersAllowed > 0 && (
                    <small>{t("campaignAdmin.studio.saasLimit")}: {campaignDraft.maxSignersAllowed.toLocaleString(`${language}-IN`)} {t("campaignAdmin.fields.signers")}</small>
                  )}
                </Field>
                <Field label={t("campaignAdmin.fields.locationLabel")}>
                  <input
                    value={campaignDraft.location}
                    onChange={(e) => setCampaignDraft({ ...campaignDraft, location: e.target.value })}
                  />
                </Field>
                <Field label={t("campaignAdmin.fields.startDate")}>
                  <input
                    type="date"
                    value={campaignDraft.startDate}
                    disabled={isCampaignAdminRoute && campaignDraft.datesLockedBySaas}
                    onChange={(e) => setCampaignDraft({ ...campaignDraft, startDate: e.target.value })}
                  />
                </Field>
                <Field label={t("campaignAdmin.fields.endDate")}>
                  <input
                    type="date"
                    value={campaignDraft.endDate}
                    disabled={isCampaignAdminRoute && campaignDraft.datesLockedBySaas}
                    onChange={(e) => setCampaignDraft({ ...campaignDraft, endDate: e.target.value })}
                  />
                </Field>
                <Field label={t("campaignAdmin.fields.publicShareUrl")}>
                  <input
                    value={hasDraftSlug ? publicCampaignUrl : ""}
                    placeholder={t("campaignAdmin.placeholders.addSlugUrl")}
                    readOnly
                  />
                  <small>{t("campaignAdmin.studio.generatedFromSlug")}</small>
                </Field>
                <Field label={t("campaignAdmin.fields.adminUrl")}>
                  <input
                    value={hasDraftSlug ? campaignAdminUrl : ""}
                    placeholder={t("campaignAdmin.placeholders.addSlugUrl")}
                    readOnly
                  />
                  <small>{t("campaignAdmin.studio.generatedFromSlug")}</small>
                </Field>
                <div className="campaign-links-card wide" aria-live="polite">
                  <div className="campaign-links-header">
                    <div>
                      <span className="eyebrow">{t("campaignAdmin.links.title")}</span>
                      <h4>{t("campaignAdmin.links.slugRoutes")}</h4>
                    </div>
                    {!hasDraftSlug && (
                      <span className="route-warning">{t("campaignAdmin.links.addSlug")}</span>
                    )}
                  </div>
                  <div className="campaign-link-list">
                    <div className="campaign-link-row public-route">
                      <span>{t("campaignAdmin.links.publicUrl")}</span>
                      <code>{hasDraftSlug ? publicCampaignUrl : t("campaignAdmin.links.slugRequired")}</code>
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={!hasDraftSlug}
                        onClick={() => copyCampaignLink("Public campaign URL", publicCampaignUrl)}
                      >
                        <Copy size={16} /> {copiedCampaignLink === "Public campaign URL" ? t("campaignAdmin.actions.copied") : t("campaignAdmin.actions.copy")}
                      </button>
                    </div>
                    <div className="campaign-link-row campaign-admin-route">
                      <span>{t("campaignAdmin.links.adminUrl")}</span>
                      <code>{hasDraftSlug ? campaignAdminUrl : t("campaignAdmin.links.slugRequired")}</code>
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={!hasDraftSlug}
                        onClick={() => copyCampaignLink("Campaign admin URL", campaignAdminUrl)}
                      >
                        <Copy size={16} /> {copiedCampaignLink === "Campaign admin URL" ? t("campaignAdmin.actions.copied") : t("campaignAdmin.actions.copy")}
                      </button>
                    </div>
                    <div className="campaign-link-row saas-admin-route">
                      <span>{t("campaignAdmin.links.saasUrl")}</span>
                      <code>{saasAdminUrl}</code>
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => copyCampaignLink("SaaS admin URL", saasAdminUrl)}
                      >
                        <Copy size={16} /> {copiedCampaignLink === "SaaS admin URL" ? t("campaignAdmin.actions.copied") : t("campaignAdmin.actions.copy")}
                      </button>
                    </div>
                  </div>
                  {campaignLinkMessage && <p className="success-message">{campaignLinkMessage}</p>}
                </div>
                <div className="qr-sharing-center wide">
                  <div className="campaign-links-header">
                    <div>
                      <span className="eyebrow">{t("campaignAdmin.links.qrCenter")}</span>
                      <h4>{t("campaignAdmin.links.posterReferral")}</h4>
                    </div>
                    <span className="status-pill">{t("campaignAdmin.links.qrReady")}</span>
                  </div>
                  <div className="qr-sharing-grid">
                    <ReferralQrPreview
                      value={publicCampaignUrl || say("Slug required")}
                      label={t("campaignAdmin.links.publicQr")}
                      caption={hasDraftSlug ? t("campaignAdmin.links.publicSignerUrl") : t("campaignAdmin.links.addSlug")}
                    />
                    <ReferralQrPreview
                      value={campaignAdminUrl || say("Slug required")}
                      label={t("campaignAdmin.links.adminQr")}
                      caption={hasDraftSlug ? t("campaignAdmin.links.adminLoginUrl") : t("campaignAdmin.links.addSlug")}
                      compact
                    />
                    <div className="qr-poster-preview">
                      <span className="eyebrow">{t("campaignAdmin.links.printablePoster")}</span>
                      <strong>{campaignDraft.title || t("campaignAdmin.fields.campaignTitle")}</strong>
                      <p>{campaignDraft.description || t("campaignAdmin.links.posterSummary")}</p>
                      <code>{hasDraftSlug ? publicCampaignUrl : t("campaignAdmin.links.slugRequired")}</code>
                      <small>{here("Scan to sign ·")}{" "}{organization.name || "VoiceUp"} · {campaignDraft.category}</small>
                    </div>
                  </div>
                  <div className="campaign-link-row referral-route">
                    <span>{t("campaignAdmin.links.referralUrl")}</span>
                    <code>{hasDraftSlug ? starterReferralUrl : t("campaignAdmin.links.slugRequired")}</code>
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={!hasDraftSlug}
                      onClick={() => copyCampaignLink("Starter referral URL", starterReferralUrl)}
                    >
                      <Copy size={16} /> {copiedCampaignLink === "Starter referral URL" ? t("campaignAdmin.actions.copied") : t("campaignAdmin.actions.copy")}
                    </button>
                  </div>
                  <div className="button-row">
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={!hasDraftSlug}
                      onClick={() =>
                        downloadQrPosterSvg({
                          campaign: campaignDraft,
                          organizationName: organization.name,
                          url: publicCampaignUrl,
                          referralCode: starterReferralCode
                        })
                      }
                    >
                      <Download size={16} /> {t("campaignAdmin.actions.downloadPoster")}
                    </button>
                    <button className="secondary-button" type="button" disabled={!hasDraftSlug} onClick={() => void printPoster({ title: campaignDraft.title, line: campaignDraft.description, by: organization.name, url: publicCampaignUrl, language })}>
                      <Printer size={16} /> {t("campaignAdmin.actions.printPoster")}
                    </button>
                  </div>
                  <p className="info-message">
                    {t("campaignAdmin.links.readyMessage")}
                  </p>
                </div>
                {!isCampaignAdminRoute && <>
                <Field label={t("campaignAdmin.fields.adminEmail")}>
                  <input
                    type="email"
                    value={campaignDraft.adminEmail ?? ""}
                    onChange={(e) => setCampaignDraft({ ...campaignDraft, adminEmail: e.target.value })}
                  />
                </Field>
                <div className="field campaign-admin-provisioning">
                  <span className="label">{say("Campaign Admin access")}</span>
                  {campaignEntitlements.features.campaign_admin_access !== true ? (
                    <>
                      <p className="info-message">{CAMPAIGN_ADMIN_PROVISIONING_MESSAGES.planRestricted}</p>
                      <button className="secondary-button" type="button" onClick={onNavigateToUpgrade}>
                        {CAMPAIGN_ADMIN_PROVISIONING_MESSAGES.upgradeAction}
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="info-message">
                        {say("Assign an existing account or invite a new administrator. Existing credentials remain unchanged. New administrators must complete secure account verification before signing in.")}
                      </p>
                      {describeCampaignAdminProvisioningStatus(campaignDraft.adminProvisioningStatus) && (
                        <p className="info-message">
                          {describeCampaignAdminProvisioningStatus(campaignDraft.adminProvisioningStatus)}
                        </p>
                      )}
                      {shouldWarnBeforeReplacingCampaignAdmin(campaignDraft.adminProvisioningStatus) && (
                        <p className="info-message warning">
                          {CAMPAIGN_ADMIN_PROVISIONING_MESSAGES.replacementWarning}
                        </p>
                      )}

                      <button
                        className="secondary-button"
                        type="button"
                        disabled={campaignAdminProvisioningPending || !campaignDraft.adminEmail}
                        onClick={async () => {
                          await onProvisionCampaignAdmin(campaignDraft.adminEmail ?? "");
                        }}
                      >
                        {campaignAdminProvisioningPending
                          ? say("Assigning...")
                          : say("Assign / Invite Campaign Admin")}
                      </button>
                      {campaignAdminProvisioningMessage && (
                        <p className="info-message">{campaignAdminProvisioningMessage}</p>
                      )}
                    </>
                  )}
                </div>
                </>}

                <Field label={t("campaignAdmin.fields.qrLabel")}>
                  <input
                    value={campaignDraft.qrLabel}
                    onChange={(e) => setCampaignDraft({ ...campaignDraft, qrLabel: e.target.value })}
                  />
                </Field>
              </div>
            )}

            {activeStep === 3 && effectiveCampaignDraft && (
              <div className="form-grid campaign-wizard-step">
                <div className="wide location-mode-panel">
                  <span className="eyebrow">{t("campaignAdmin.fields.locationGovernance")}</span>
                  <div className="form-grid">
                    <Field label={t("campaignAdmin.fields.geographyMode")}>
                      <select
                        value={campaignGeographyMode}
                        onChange={(e) => updateCampaignGeographyMode(e.target.value as CampaignGeographyMode)}
                      >
                        <option value="global">{t("campaignAdmin.options.globalMode")}</option>
                        <option value="india_detailed">{t("campaignAdmin.options.indiaMode")}</option>
                      </select>
                    </Field>
                    <Field label={t("campaignAdmin.fields.campaignReach")}>
                      <select
                        value={campaignScope}
                        onChange={(e) => updateCampaignScope(e.target.value as CampaignScope)}
                      >
                        {campaignScopeOptions.map((scope) => (
                          <option key={scope} value={scope}>
                            {say(getCampaignScopeLabel(scope))}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                </div>
                {!isGlobalMode && locationGovernance.lockLevel !== "none" && (
                  <div className="info-message wide geography-lock-summary">
                    <strong>
                      {say("Your organisation has set the place:")} {say(getLocationLevelLabel(locationGovernance.lockLevel))}
                    </strong>
                    <span>{[locationGovernance.panchayat, locationGovernance.block, locationGovernance.district, locationGovernance.state].filter(Boolean).join(", ")}</span>
                  </div>
                )}
                {isGlobalMode ? (
                  <GlobalLocationFields
                    idPrefix="campaign-global-location"
                    values={effectiveCampaignDraft}
                    onChange={(values) => setCampaignDraft({
                      ...campaignDraft,
                      ...values,
                      block: "",
                      locationReference: createUnverifiedLocationReference(
                        { ...campaignDraft, ...values, block: "" },
                        "campaign_global_manual"
                      )
                    })}
                    lockedLevel="none"
                  />
                ) : (
                  <>
                    {placesDown && <PlacesUnavailable chosen={chosenPlace} typed={campaignLocationCatalogStatus !== "error"} busy={officialPlaces === "loading" || campaignLocationCatalogStatus === "loading"} onRetry={readPlacesAgain} />}
                    <div className="wide" hidden={officialPlaces === "error"}>
                      <WorkspaceCanonicalLocationPicker
                        key={placesTry}
                        onStatus={setOfficialPlaces}
                        workspaceId={getCurrentWorkspaceId()}
                        transport={invokeWorkspaceLocationCatalog}
                        id="campaign-canonical-location"
                        label={say("Official canonical campaign location")}
                        onChange={(labels, locationReference) => setCampaignDraft({
                          ...campaignDraft,
                          country: "India",
                          ...labels,
                          location: locationReference.labelSnapshot,
                          postalCode: "",
                          locationReference
                        })}
                        onClear={() => setCampaignDraft({ ...campaignDraft, locationReference: null })}
                      />
                    </div>
                    {campaignLocationCatalogStatus !== "error" && <details className="wide v-how" open={officialPlaces === "error" || !effectiveCampaignDraft.locationReference || undefined}>
                    <summary>{say("Type the place yourself")}</summary>
                    <p className="helper-text">{say("A place typed here is not checked. You may have to choose it from the official list before publishing.")}</p>
                    <div className="form-grid">
                    <IndiaLocationFields
                      smart={{ scope: campaignDraft.id, lang: language, purpose: "jurisdiction" }}
                      idPrefix="campaign-location"
                      values={effectiveCampaignDraft}
                      onChange={(values) => setCampaignDraft({
                        ...campaignDraft,
                        ...values,
                        location: values.panchayat || values.block || values.district || values.state,
                        locationReference: createUnverifiedLocationReference(values, "campaign_manual")
                      })}
                      locationOverrides={locationOverrides}
                      locationDeletions={locationDeletions}
                      allowedLocation={configuredGovernanceLockLevel === "none" ? undefined : governedLocationValues}
                      lockedLevel={isCampaignAdminRoute ? configuredGovernanceLockLevel : "none"}
                      allowInlineAdd
                      onAddLocation={onAddAdminLocationOption}
                      onRemoveLocation={onRemoveAdminLocationOption}
                      customLocations={campaignLocationCatalog}
                      catalogStatus={campaignLocationCatalogStatus}
                      onPinObservation={(values, postalCode) => setCampaignDraft({
                        ...campaignDraft,
                        ...values,
                        location: values.panchayat || values.block || values.district || values.state,
                        locationReference: createObservedLocationReference(
                          values,
                          "campaign_pin",
                          [{ kind: "pin", valueSnapshot: postalCode }]
                        )
                      })}
                    />
                    </div></details>}
                  </>
                )}
                {campaignFormMode === "edit" && (
                  <ResourceLocationManager
                    unavailable={placesDown}
                    campaign={effectiveCampaignDraft}
                    onLocationsChanged={() => setCampaignLocationCatalogRevision((revision) => revision + 1)}
                  />
                )}

                <div className="wide signer-restriction-panel">
                  <span className="eyebrow">{say("Who may sign")}</span>
                  <p className="helper-text">
                    {say("For a local matter you can accept signatures only from people who live there.")}
                  </p>
                  {signerRestrictionOptions.map(([level, label]) => (
                    <label className="check-row" key={level}>
                      <input
                        type="radio"
                        name="signerLocationRestrictionLevel"
                        checked={getSignerLocationRestrictionLevel(campaignDraft) === level}
                        onChange={() =>
                          setCampaignDraft({
                            ...campaignDraft,
                            signerLocationRestrictionLevel: level
                          })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>

              </div>
            )}

            {activeStep === 2 && effectiveCampaignDraft && (
              <div className="form-grid campaign-wizard-step">
                <AuthorityManager campaign={effectiveCampaignDraft} authorities={authorities} locked={authorityLocked} saved={campaignFormMode === "edit" ? activeCampaign ?? null : null}
                  canSave={async () => !isBackendConfigured || authorityResearchWritesSupported()}
                  onAuthorities={setAuthorities} onCampaign={(values) => setCampaignDraft({ ...campaignDraft, ...values })}
                  onPlace={configuredGovernanceLockLevel !== "none" ? undefined : ({ state, district = "", block = "" }) => {
                    const values = { country: "India", state, district, block, panchayat: "", postalCode: "" };
                    setCampaignDraft({ ...campaignDraft, ...values, geographyMode: "india_detailed", location: block || district || state, locationReference: createUnverifiedLocationReference(values, "campaign_manual") });
                  }} />
                <details className="wide authority-more-ways"><summary>{authorityWords(language)("moreWays")}</summary>
                <div className="wide authority-intelligence-panel">
                  <div className="authority-intelligence-header">
                    <div>
                      <span className="eyebrow">{t("campaignAdmin.authority.intelligence")}</span>
                      <h4>{t("campaignAdmin.authority.recommendedRouting")}</h4>
                      <p className="helper-text">
                        {say("Recommendations are generated from the selected template and Location Governance. Select an uploaded authority when available, or use a recommendation as a routing hint.")}
                      </p>
                    </div>
                    <button className="secondary-button" type="button" disabled={hasAuthorityPlaceholder} onClick={onAddAuthorityRule}>
                      <Plus size={18} /> {say("Add manually")}
                    </button>
                  </div>

                  <div className="authority-recommendation-grid">
                    {(authorityRecommendations.length > 0 ? authorityRecommendations : []).map((entry, index) => {
                      const uploadedMatch = findUploadedAuthorityMatch(entry);
                      return (
                        <article className="authority-recommendation-card" key={entry.id}>
                          <span className="priority-pill">{say("Priority")} {index + 1}</span>
                          <strong>{entry.designation}</strong>
                          <small>{entry.department} - {entry.level} - {entry.kind}</small>
                          <p>{entry.notes}</p>
                          <div className="template-chip-row">
                            <span>{uploadedMatch ? say("Uploaded match found") : say("Directory profile")}</span>
                            <span>{entry.status}</span>
                            <span>{t("campaignAdmin.authority.visibilityReady")}</span>
                          </div>
                          <div className="button-row">
                            <button className="primary-button" type="button" onClick={() => useAuthorityEntry(entry)}>
                              {say("Accept")}
                            </button>
                            <button
                              className="secondary-button"
                              type="button"
                              disabled={!canRoute(entry)}
                              onClick={() => toggleRecipient(entry, "secondaryAuthorityIds")}
                            >
                              {isListed(entry, secondaryAuthorityIds) ? say("Remove secondary") : say("Secondary")}
                            </button>
                            <button
                              className="secondary-button"
                              type="button"
                              disabled={!canRoute(entry)}
                              onClick={() => toggleRecipient(entry, "ccAuthorityIds")}
                            >
                              {isListed(entry, ccAuthorityIds) ? say("Remove CC") : say("CC")}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                    {selectedTemplate && authorityRecommendations.length === 0 && (
                      <p className="helper-text">
                        {say("No exact directory routing rule is defined yet. Use search below or add an authority manually.")}
                      </p>
                    )}
                    {!selectedTemplate && (
                      <p className="helper-text">
                        {say("Choose a campaign template first to get automatic authority recommendations.")}
                      </p>
                    )}
                  </div>
                </div>

                <div className="wide authority-picker-panel">
                  <div className="authority-picker-toolbar">
                <Field label={t("campaignAdmin.fields.searchAuthority")}>
                      <div className="input-with-icon">
                        <Search size={18} />
                        <input
                          value={authoritySearch}
                          onChange={(e) => setAuthoritySearch(e.target.value)}
                    placeholder={t("campaignAdmin.placeholders.searchAuthority")}
                        />
                      </div>
                    </Field>
                <Field label={t("campaignAdmin.fields.category")}>
                      <select
                        value={authorityCategoryFilter}
                        onChange={(e) => setAuthorityCategoryFilter(e.target.value)}
                      >
                        {authorityDirectoryCategories.map((category) => (
                          <option key={category}>{category}</option>
                        ))}
                      </select>
                    </Field>
                <Field label={t("campaignAdmin.fields.type")}>
                      <select value={authorityKindFilter} onChange={(e) => setAuthorityKindFilter(e.target.value)}>
                    <option value="All">{t("campaignAdmin.options.all")}</option>
                    <option value="Government">{t("campaignAdmin.options.government")}</option>
                    <option value="Political">{t("campaignAdmin.options.political")}</option>
                    <option value="NGO">NGO</option>
                      </select>
                    </Field>
                <Field label={t("campaignAdmin.fields.department")}>
                      <select
                        value={authorityDepartmentFilter}
                        onChange={(e) => setAuthorityDepartmentFilter(e.target.value)}
                      >
                        {authorityDepartments.map((department) => (
                          <option key={department}>{department}</option>
                        ))}
                      </select>
                    </Field>
                    <Field label={locationLabels.state}>
                      <input
                        list="authority-filter-states"
                        autoComplete="off"
                        value={authorityStateFilter}
                        onChange={(e) => setAuthorityStateFilter(e.target.value)}
                        placeholder={effectiveCampaignDraft.state || `Any ${locationLabels.state.toLowerCase()}`}
                      />
                      <datalist id="authority-filter-states">
                        {authorityLocationOptions.stateOptions.map((state) => (
                          <option key={state} value={state} />
                        ))}
                      </datalist>
                    </Field>
                    <Field label={locationLabels.district}>
                      <input
                        list="authority-filter-districts"
                        autoComplete="off"
                        value={authorityDistrictFilter}
                        onChange={(e) => setAuthorityDistrictFilter(e.target.value)}
                        placeholder={effectiveCampaignDraft.district || `Any ${locationLabels.district.toLowerCase()}`}
                      />
                      <datalist id="authority-filter-districts">
                        {authorityLocationOptions.districtOptions.map((district) => (
                          <option key={district} value={district} />
                        ))}
                      </datalist>
                    </Field>
                  </div>

                  {(recentAuthorities.length > 0 || favoriteAuthorityIds.length > 0) && (
                    <div className="template-quick-lanes">
                      {recentAuthorities.length > 0 && (
                        <div>
                          <span className="eyebrow">{t("campaignAdmin.authority.recentlyUsed")}</span>
                          <div className="template-chip-row">
                            {recentAuthorities.map((entry) => (
                              <button key={entry.id} type="button" onClick={() => useAuthorityEntry(entry)}>
                                {entry.designation}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {favoriteAuthorityIds.length > 0 && (
                        <div>
                          <span className="eyebrow">{t("campaignAdmin.selector.favourites")}</span>
                          <div className="template-chip-row">
                            {authorityDirectory
                              .filter((entry) => favoriteAuthorityIds.includes(entry.id))
                              .map((entry) => (
                                <button key={entry.id} type="button" onClick={() => useAuthorityEntry(entry)}>
                                  {entry.designation}
                                </button>
                              ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {(() => {
                    const found = filteredAuthorityDirectory.filter((entry) => entry.id.startsWith("electoral-"));
                    if (!found.length) return null;
                    const missing = found.filter((entry) => !authorities.some((item) => item.id === entry.id)).length;
                    return <div className="v-mla-add">
                      <p>{missing ? say("Each signer can write to the MLA of their own constituency. The names come from the Odisha Legislative Assembly.") : say("The MLAs shown are in your list. Each signer writes to the MLA of their own constituency.")}</p>
                      <button className="secondary-button" type="button" disabled={authorityLocked} onClick={addFilteredElectoralAuthorities}>{tell(found.length === 1 ? "Send each appeal to the signer’s own MLA (1 constituency)" : `Send each appeal to the signer’s own MLA (${found.length} constituencies)`)}</button>
                    </div>;
                  })()}

                  <div className="authority-directory-grid">
                    {authorityDirectory.length === 0 &&
                      Array.from({ length: 6 }).map((_, index) => (
                        <div className="authority-directory-card loading-card" key={`authority-loading-${index}`} aria-hidden="true">
                          <span className="skeleton-line short" />
                          <span className="skeleton-line" />
                          <span className="skeleton-line" />
                        </div>
                      ))}
                    {filteredAuthorityDirectory.slice(0, 12).map((entry) => {
                      const isFavorite = favoriteAuthorityIds.includes(entry.id);
                      return (
                        <article className="authority-directory-card" key={entry.id}>
                          <div className="template-card-header">
                            <span className="status-pill">{entry.kind}</span>
                            <button
                              className={isFavorite ? "icon-button active" : "icon-button"}
                              type="button"
                              aria-label={isFavorite ? say("Remove authority favorite") : say("Favorite authority")}
                              onClick={() =>
                                setFavoriteAuthorityIds((current) =>
                                  isFavorite
                                    ? current.filter((id) => id !== entry.id)
                                    : [...current, entry.id]
                                )
                              }
                            >
                              <Star size={17} />
                            </button>
                          </div>
                          <strong>{entry.designation}</strong>
                          <small>{entry.department} - {entry.level}</small>
                          <div className="authority-edit-grid" aria-label={`${entry.designation} editable directory fields`}>
                            <input aria-label={here("Name")} value={entry.name} readOnly />
                            <input aria-label={say("Email")} value={entry.email} readOnly placeholder={say("Email")} />
                            <input aria-label={say("Phone")} value={entry.phone} readOnly placeholder={say("Phone")} />
                            <input aria-label={say("Office address")} value={entry.officeAddress} readOnly placeholder={say("Office address")} />
                          </div>
                          <div className="button-row">
                            <button className="primary-button" type="button" onClick={() => useAuthorityEntry(entry)}>
                              {say("Replace primary")}
                            </button>
                            <button
                              className="secondary-button"
                              type="button"
                              disabled={!canRoute(entry)}
                              onClick={() => toggleRecipient(entry, "secondaryAuthorityIds")}
                            >
                              {isListed(entry, secondaryAuthorityIds) ? say("Remove secondary") : say("Secondary")}
                            </button>
                            <button
                              className="secondary-button"
                              type="button"
                              disabled={!canRoute(entry)}
                              onClick={() => toggleRecipient(entry, "ccAuthorityIds")}
                            >
                              {isListed(entry, ccAuthorityIds) ? say("Remove CC") : say("CC")}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  <p className="helper-text">
                    {authorityDirectory.length === 0
                      ? say("Loading authority directory...")
                      : tell(`Showing ${Math.min(filteredAuthorityDirectory.length, 12)} of ${filteredAuthorityDirectory.length} profiles. Local office details remain editable in uploaded authority rules.`)}
                  </p>
                </div>
                </details>

                <Field label={t("campaignAdmin.fields.appealAuthority")}>
                  <select
                    value={campaignDraft.authorityTargetLevel ?? "district"}
                    disabled={isCampaignAdminRoute && campaignDraft.authorityLockedBySaas}
                    onChange={(e) =>
                      setCampaignDraft({
                        ...campaignDraft,
                        authorityTargetLevel: e.target.value as AuthorityTargetLevel
                      })
                    }
                  >
                    <option value="district">{locationLabels.district}{" "}{here("level authority")}</option>
                    <option value="state">{locationLabels.state}{" "}{here("level authority")}</option>
                    <option value="country">{t("campaignAdmin.options.nationalAuthority")}</option>
                  </select>
                </Field>
                <Field label={t("campaignAdmin.fields.authoritySelectionMode")}>
                  <select
                    value={campaignDraft.authoritySelectionMode ?? "admin_enforced"}
                    disabled={isCampaignAdminRoute && campaignDraft.authorityLockedBySaas}
                    onChange={(e) =>
                      setCampaignDraft({
                        ...campaignDraft,
                        authoritySelectionMode: e.target.value as AuthoritySelectionMode
                      })
                    }
                  >
                    <option value="admin_enforced">{t("campaignAdmin.options.adminEnforced")}</option>
                    <option value="public_choice">{t("campaignAdmin.options.publicChoice")}</option>
                  </select>
                </Field>
                <Field label={t("campaignAdmin.fields.chooseAuthority")}>
                  <select
                    value={campaignDraft.selectedAuthorityId ?? ""}
                    disabled={isCampaignAdminRoute && campaignDraft.authorityLockedBySaas}
                    onChange={(e) =>
                      setCampaignDraft({ ...campaignDraft, selectedAuthorityId: e.target.value })
                    }
                  >
                    <option value="">{t("campaignAdmin.options.defaultAuthority")}</option>
                    {showSavedAuthority && <option value={savedAuthorityId} disabled>{savedAuthorityName || t("cp2Studio.savedAuthority")}</option>}
                    {eligibleAuthorities.map((authority) => (
                      <option key={authority.id} value={authority.id}>
                        {authority.position ? `${authority.position} - ` : ""}
                        {authority.name}
                        {authority.district
                          ? ` (${authority.district})`
                          : authority.state
                            ? ` (${authority.state})`
                            : ""}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t("campaignAdmin.fields.selectedAuthority")}>
                  <input value={ownMlas ? say("The MLA of each signer’s constituency") : selectedAuthority} readOnly />
                </Field>

                <MoreAuthorities campaign={campaignDraft} authorities={authorities} locked={authorityLocked}
                  primary={ownMlas ? say("The MLA of each signer’s constituency") : selectedAuthority || say("Default authority routing")} onChange={(next) => setCampaignDraft({ ...campaignDraft, ...next })} />
                <LetterDrafts key={campaignDraft.id} campaign={activeCampaign?.id === campaignDraft.id ? activeCampaign : campaignDraft} organization={organization} authorities={authorities}
                  saved={activeCampaign?.id === campaignDraft.id && activeCampaign.selectedAuthorityId === campaignDraft.selectedAuthorityId}
                  canCommunicate={campaignEntitlements.features.communication_hub === true}
                  onOpenCommunication={() => { const next = new URL(window.location.href); next.searchParams.set("tab", "engagement"); window.location.assign(next); }} />

                <div className="wide upload-tools">
                  <div className="csv-upload-card">
                    <span className="label">{t("campaignAdmin.authority.locationCsv")}</span>
                    <label className="secondary-button">
                      {say("Choose location CSV")}
                      <input
                        type="file"
                        accept=".csv,text/csv"
                        onChange={(e) => {
                          setLocationCsvFile(e.target.files?.[0] ?? null);
                          setCsvUploadMessage("");
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>
                    <small>{locationCsvFile ? locationCsvFile.name : say("No file selected")}</small>
                    <button
                      className="primary-button"
                      type="button"
                      disabled={!locationCsvFile}
                      onClick={() => {
                        if (locationCsvFile) onUploadLocationCsv(locationCsvFile);
                      }}
                    >
                      {say("Upload location CSV")}
                    </button>
                  </div>
                  <div className="csv-upload-card">
                    <span className="label">{t("campaignAdmin.authority.authorityCsv")}</span>
                    <label className="secondary-button">
                      {say("Choose authority CSV")}
                      <input
                        type="file"
                        accept=".csv,text/csv"
                        onChange={(e) => {
                          setAuthorityCsvFile(e.target.files?.[0] ?? null);
                          setCsvUploadMessage("");
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>
                    <small>{authorityCsvFile ? authorityCsvFile.name : say("No file selected")}</small>
                    <button
                      className="primary-button"
                      type="button"
                      disabled={!authorityCsvFile}
                      onClick={() => {
                        if (authorityCsvFile) onUploadAuthorityCsv(authorityCsvFile);
                      }}
                    >
                      {say("Upload authority CSV")}
                    </button>
                  </div>
                  <span className="helper-text">
                    {say("Location CSV: country,state,district,block,panchayat,pin/postalCode. Authority CSV: level,state,district,position,name,address,email,phone.")}
                  </span>
                  {authorityCsvFile && (
                    <div className="csv-review-panel wide">
                      <span className="eyebrow">{t("campaignAdmin.authority.csvPreview")}</span>
                      <div className="campaign-review-summary">
                        <div>
                          <span className="label">{t("campaignAdmin.authority.file")}</span>
                          <strong>{authorityCsvFile.name}</strong>
                          <small>{Math.round(authorityCsvFile.size / 1024)}{" "}{here("KB selected")}</small>
                        </div>
                        <div>
                          <span className="label">{t("campaignAdmin.authority.validation")}</span>
                          <strong>{t("campaignAdmin.authority.readyValidate")}</strong>
                          <small>{t("campaignAdmin.authority.validationHelp")}</small>
                        </div>
                        <div>
                          <span className="label">{t("campaignAdmin.authority.duplicates")}</span>
                          <strong>{t("campaignAdmin.authority.readyDetect")}</strong>
                          <small>{t("campaignAdmin.authority.duplicateHelp")}</small>
                        </div>
                        <div>
                          <span className="label">{t("campaignAdmin.authority.importSummary")}</span>
                          <strong>{t("campaignAdmin.authority.generatedUpload")}</strong>
                          <small>{t("campaignAdmin.authority.uploadMessageHelp")}</small>
                        </div>
                      </div>
                    </div>
                  )}
                  {csvUploadMessage && (
                    <p
                      className={
                        csvUploadMessage.toLowerCase().includes("failed")
                          ? "error-message wide"
                          : "success-message wide"
                      }
                    >
                      {csvUploadMessage}
                    </p>
                  )}
                </div>
              </div>
            )}

            {activeStep === 4 && (
              <div className="form-grid campaign-wizard-step">
                <Field label={t("campaignAdmin.fields.campaignDescription")} wide>
                  <textarea
                    rows={5}
                    value={campaignDraft.description}
                    onChange={(e) =>
                      setCampaignDraft({ ...campaignDraft, description: e.target.value })
                    }
                  />
                </Field>
                <Field label={t("campaignAdmin.fields.appealText")} wide>
                  <textarea
                    rows={5}
                    value={campaignDraft.appealContent ?? ""}
                    onChange={(e) =>
                      setCampaignDraft({ ...campaignDraft, appealContent: e.target.value })
                    }
                  />
                </Field>
                <Field label={t("campaignAdmin.fields.consentText")} wide>
                  <textarea
                    rows={3}
                    value={campaignDraft.consentText}
                    onChange={(e) =>
                      setCampaignDraft({ ...campaignDraft, consentText: e.target.value })
                    }
                  />
                </Field>

                {(() => {
                  const policy = resolveCampaignPaperConsentPolicy(campaignDraft);
                  const copy = paperReviewCopy[language];
                  const updatePolicy = (patch: Partial<typeof policy>) =>
                    setCampaignDraft({
                      ...campaignDraft,
                      fieldCollectionConsentConfig: {
                        requireExplicitPaperConsent: policy.requireExplicitPaperConsent,
                        requireConsentPurpose: policy.requireConsentPurpose,
                        requireCollectorAttribution: policy.requireCollectorAttribution,
                        requireVerifiedCollector: policy.requireVerifiedCollector,
                        allowSmsOptIn: policy.allowSmsOptIn,
                        allowWhatsappOptIn: policy.allowWhatsappOptIn,
                        requireConsentVersionMatch: policy.requireConsentVersionMatch,
                        ...patch
                      }
                    });
                  return (
                    <div className="wide scan-consent-card">
                      <strong>{copy.consentPolicyHeading}</strong>
                      <small className="helper-text">
                        {copy.consentVersionLabel}: <code>{policy.consentVersion}</code>
                      </small>
                      <label><input type="checkbox" checked={policy.requireExplicitPaperConsent} onChange={(e) => updatePolicy({ requireExplicitPaperConsent: e.target.checked })} /> {copy.requireConsentLabel}</label>
                      <label><input type="checkbox" checked={policy.requireConsentPurpose} onChange={(e) => updatePolicy({ requireConsentPurpose: e.target.checked })} /> {copy.requirePurposeLabel}</label>
                      <label><input type="checkbox" checked={policy.requireCollectorAttribution} onChange={(e) => updatePolicy({ requireCollectorAttribution: e.target.checked })} /> {copy.requireCollectorLabel}</label>
                      <label><input type="checkbox" checked={policy.requireVerifiedCollector === true} onChange={(e) => updatePolicy({ requireVerifiedCollector: e.target.checked })} /> {copy.requireVerifiedCollectorLabel}</label>
                      <label><input type="checkbox" checked={policy.allowSmsOptIn} onChange={(e) => updatePolicy({ allowSmsOptIn: e.target.checked })} /> {copy.allowSmsOptInLabel}</label>
                      <label><input type="checkbox" checked={policy.allowWhatsappOptIn} onChange={(e) => updatePolicy({ allowWhatsappOptIn: e.target.checked })} /> {copy.allowWhatsappOptInLabel}</label>
                    </div>
                  );
                })()}

                {(() => {
                  const commPolicy = resolveCampaignCommunicationPolicy(campaignDraft);
                  const copy = paperReviewCopy[language];
                  const tplLang = language;
                  const currentTpls = campaignDraft.fieldCollectionCommunicationConfig?.templates ?? {};
                  const activeTpl = currentTpls[tplLang] ?? {};
                  const updateComm = (patch: Partial<NonNullable<typeof campaignDraft.fieldCollectionCommunicationConfig>>) =>
                    setCampaignDraft({
                      ...campaignDraft,
                      fieldCollectionCommunicationConfig: {
                        ...campaignDraft.fieldCollectionCommunicationConfig,
                        ...patch
                      }
                    });
                  const updateTemplateField = (field: "sms" | "whatsapp" | "emailSubject" | "emailBody", value: string) =>
                    updateComm({
                      templates: {
                        ...currentTpls,
                        [tplLang]: {
                          ...activeTpl,
                          [field]: value
                        }
                      }
                    });
                  return (
                    <div className="wide scan-consent-card">
                      <strong>{copy.commPolicyHeading}</strong>
                      <small className="helper-text">{copy.commDisabledDefaultNotice}</small>
                      <label><input type="checkbox" checked={commPolicy.emailEnabled} onChange={(e) => updateComm({ emailEnabled: e.target.checked })} /> {copy.enableEmailConfirmLabel}</label>
                      <label><input type="checkbox" checked={commPolicy.smsEnabled} disabled={campaignDraft.fieldCollectionConsentConfig?.allowSmsOptIn === false} onChange={(e) => updateComm({ smsEnabled: e.target.checked })} /> {copy.enableSmsConfirmLabel}</label>
                      <label><input type="checkbox" checked={commPolicy.whatsappEnabled} disabled={campaignDraft.fieldCollectionConsentConfig?.allowWhatsappOptIn === false} onChange={(e) => updateComm({ whatsappEnabled: e.target.checked })} /> {copy.enableWhatsappConfirmLabel}</label>
                      <div className="form-grid compact">
                        <Field label={`${copy.emailSubjectTemplateLabel} (${tplLang.toUpperCase()})`}>
                          <input value={activeTpl.emailSubject ?? ""} placeholder="{campaignName}" onChange={(e) => updateTemplateField("emailSubject", e.target.value)} />
                        </Field>
                        <Field label={`${copy.smsTemplateLabel} (${tplLang.toUpperCase()})`}>
                          <input value={activeTpl.sms ?? ""} placeholder="{campaignName} — {confirmationUrl}" onChange={(e) => updateTemplateField("sms", e.target.value)} />
                        </Field>
                        <Field label={`${copy.whatsappTemplateLabel} (${tplLang.toUpperCase()})`}>
                          <input value={activeTpl.whatsapp ?? ""} placeholder="{campaignName} — {confirmationUrl}" onChange={(e) => updateTemplateField("whatsapp", e.target.value)} />
                        </Field>
                        <Field label={`${copy.emailBodyTemplateLabel} (${tplLang.toUpperCase()})`}>
                          <input value={activeTpl.emailBody ?? ""} placeholder="{campaignName} — {confirmationUrl}" onChange={(e) => updateTemplateField("emailBody", e.target.value)} />
                        </Field>
                      </div>
                    </div>
                  );
                })()}

                <div className="wide media-editor">
                  <div>
                    <span className="label">{t("campaignAdmin.fields.bannerImage")}</span>
                    <p className="helper-text">
                      {say("Recommended size: 1600 x 900 px. Use a clear landscape image with important content near the selected focus point.")}
                    </p>
                    {isBackendConfigured ? <CampaignMedia key={mediaWorkspaceId+":"+campaignDraft.id} language={language} scope={{workspaceId:mediaWorkspaceId,campaignId:campaignDraft.id}} files={campaignDraft.campaignMedia} pending={setMediaBusy}
                      change={files=>setCampaignDraft(prev=>prev && prev.id===campaignDraft.id ? {...prev,campaignMedia:files,...(files.some(f=>f.mime==="image/jpeg")?{heroImage:""}:{})}:prev)} /> : <label className="drop-zone compact-drop">
                      <ImageIcon size={28} />
                      <strong>{t("campaignAdmin.media.uploadBanner")}</strong>
                      <span>{t("campaignAdmin.media.bannerHelp")}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) onUpdateCampaignMedia(file);
                        }}
                      />
                    </label>}
                  </div>
                  <div
                    className="media-preview"
                    style={{
                      backgroundImage: campaignDraft.heroImage
                        ? `url(${campaignDraft.heroImage})`
                        : undefined,
                      backgroundPosition: campaignDraft.heroImagePosition,
                      backgroundSize: `${campaignDraft.heroImageZoom}%`
                    }}
                  >
                    {campaignDraft.heroImage ? (
                      <div className="media-preview-overlay">
                        <span>{here("Focus:")}{" "}{campaignDraft.heroImagePosition}</span>
                        <span>{here("Zoom:")}{" "}{campaignDraft.heroImageZoom}%</span>
                      </div>
                    ) : (
                      <span>{t("campaignAdmin.media.bannerPreview")}</span>
                    )}
                  </div>
                <Field label={t("campaignAdmin.fields.cropZoom")}>
                    <input
                      type="range"
                      min="100"
                      max="220"
                      value={campaignDraft.heroImageZoom}
                      onChange={(e) =>
                        setCampaignDraft({ ...campaignDraft, heroImageZoom: Number(e.target.value) })
                      }
                    />
                  </Field>
                <Field label={t("campaignAdmin.fields.imageFocus")}>
                    <select
                      value={campaignDraft.heroImagePosition}
                      onChange={(e) =>
                        setCampaignDraft({ ...campaignDraft, heroImagePosition: e.target.value })
                      }
                    >
                      <option value="center center">{t("campaignAdmin.options.center")}</option>
                      <option value="center top">{t("campaignAdmin.options.top")}</option>
                      <option value="center bottom">{t("campaignAdmin.options.bottom")}</option>
                      <option value="left center">{t("campaignAdmin.options.left")}</option>
                      <option value="right center">{t("campaignAdmin.options.right")}</option>
                    </select>
                  </Field>
                <Field label={t("campaignAdmin.fields.videoUrl")}>
                    <input
                    placeholder={t("campaignAdmin.placeholders.videoUrl")}
                      value={campaignDraft.campaignVideoUrl}
                      onChange={(e) =>
                        setCampaignDraft({ ...campaignDraft, campaignVideoUrl: e.target.value })
                      }
                    />
                  </Field>
                </div>

                <Field label={t("campaignAdmin.fields.socialShareText")} wide>
                  <textarea
                    rows={3}
                    value={campaignDraft.socialShareText}
                    onChange={(e) =>
                      setCampaignDraft({ ...campaignDraft, socialShareText: e.target.value })
                    }
                  />
                </Field>
                {campaignFormMode === "edit" &&
                  activeCampaign &&
                  campaignDraft.id === activeCampaign.id && (
                    <CampaignNotificationSettingsPanel
                      key={`${getCurrentWorkspaceId()}:${activeCampaign.id}`}
                      workspaceId={getCurrentWorkspaceId()}
                      campaignId={activeCampaign.id}
                      campaignTitle={activeCampaign.title}
                    />
                  )}

                <Field label={t("campaignAdmin.fields.thankYouMessage")} wide>
                  <textarea
                    rows={3}
                    value={campaignDraft.thankYouMessage}
                    onChange={(e) =>
                      setCampaignDraft({ ...campaignDraft, thankYouMessage: e.target.value })
                    }
                  />
                </Field>
                <Field label={t("campaignAdmin.fields.updateMessage")} wide>
                  <textarea
                    rows={3}
                    value={campaignDraft.participantUpdateMessage}
                    onChange={(e) =>
                      setCampaignDraft({ ...campaignDraft, participantUpdateMessage: e.target.value })
                    }
                  />
                </Field>

                <div className="wide required-fields">
                  <span className="label">{t("campaignAdmin.fields.requiredSignerDetails")}</span>
                  <span className="helper-text">
                    {say("Select the signer details that must be required. Unselected fields remain optional on the public form.")}
                  </span>
                  {requiredSignerFieldOptions.map((field) => (
                    <label key={field} className="check-row">
                      <input
                        type="checkbox"
                        checked={(campaignDraft.requiredFields ?? []).includes(field)}
                        disabled={isCampaignAdminRoute && campaignDraft.requiredFieldsLockedBySaas}
                        onChange={(e) => {
                          const currentRequiredFields = campaignDraft.requiredFields ?? [];
                          const requiredFields = e.target.checked
                            ? [...currentRequiredFields, field]
                            : currentRequiredFields.filter((f) => f !== field);
                          setCampaignDraft({
                            ...campaignDraft,
                            requiredFields: Array.from(new Set(requiredFields))
                          });
                        }}
                      />
                      {signerFieldLabel(field, campaignDraft)}
                    </label>
                  ))}
                </div>

                <div className="wide">
                  <Field label={say("Screen verification")}>
                    <select
                      value={campaignDraft.screenOtpEnabled === true ? "enabled" : "disabled"}
                      onChange={(e) => setCampaignDraft({
                        ...campaignDraft,
                        screenOtpEnabled: e.target.value === "enabled"
                      })}
                    >

                      <option value="enabled">{here("ON")}</option>
                      <option value="disabled">{here("OFF")}</option>
                    </select>
                  </Field>
                  <small>{say("Screen verification does not verify mobile number ownership. Default: OFF. SMS verification is configured separately.")}</small>
                </div>

                <div className="wide">
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={campaignDraft.smsOtpEnabled === true}
                      onChange={(e) => setCampaignDraft({
                        ...campaignDraft,
                        smsOtpEnabled: e.target.checked
                      })}
                    />
                    {here("Enable SMS OTP for this campaign (disabled by default)")}
                  </label>
                  <small>{say("Requires a configured SMS provider. The existing on-screen verification remains unchanged while its development flag is enabled.")}</small>
                </div>

                <div className="wide donation-editor">
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={campaignDraft.donationEnabled ?? false}
                      disabled={isCampaignAdminRoute && campaignDraft.donationLockedBySaas}
                      onChange={(e) =>
                        setCampaignDraft({ ...campaignDraft, donationEnabled: e.target.checked })
                      }
                    />
                    {say("Enable donation/support contribution option on public campaign page")}
                  </label>
                  <Field label={say("Donation caption")}>
                    <input
                      value={campaignDraft.donationCaption ?? ""}
                      disabled={isCampaignAdminRoute && campaignDraft.donationLockedBySaas}
                      onChange={(e) =>
                        setCampaignDraft({ ...campaignDraft, donationCaption: e.target.value })
                      }
                    />
                  </Field>
                  <Field label="UPI ID">
                    <input
                      placeholder="name@upi"
                      value={campaignDraft.donationUpiId ?? ""}
                      disabled={isCampaignAdminRoute && campaignDraft.donationLockedBySaas}
                      onChange={(e) =>
                        setCampaignDraft({ ...campaignDraft, donationUpiId: e.target.value })
                      }
                    />
                  </Field>
                  <Field label={say("Payment details")}>
                    <textarea
                      rows={3}
                      placeholder={say("Bank account, Razorpay link, instructions, etc.")}
                      value={campaignDraft.donationPaymentDetails ?? ""}
                      disabled={isCampaignAdminRoute && campaignDraft.donationLockedBySaas}
                      onChange={(e) =>
                        setCampaignDraft({ ...campaignDraft, donationPaymentDetails: e.target.value })
                      }
                    />
                  </Field>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={campaignDraft.donationAllowOneTime ?? true}
                      disabled={isCampaignAdminRoute && campaignDraft.donationLockedBySaas}
                      onChange={(e) =>
                        setCampaignDraft({ ...campaignDraft, donationAllowOneTime: e.target.checked })
                      }
                    />
                    {say("Allow one-time donation")}
                  </label>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={campaignDraft.donationAllowRecurring ?? false}
                      disabled={isCampaignAdminRoute && campaignDraft.donationLockedBySaas}
                      onChange={(e) =>
                        setCampaignDraft({
                          ...campaignDraft,
                          donationAllowRecurring: e.target.checked
                        })
                      }
                    />
                    {say("Allow recurring donation pledge")}
                  </label>
                  <label className="secondary-button">
                    {say("Upload UPI QR image")}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onUpdateCampaignDonationQr(file);
                      }}
                    />
                  </label>
                  {campaignDraft.donationQrImage && (
                    <img
                      className="donation-qr-preview"
                      alt={here("Donation QR preview")}
                      src={campaignDraft.donationQrImage}
                    />
                  )}
                </div>
              </div>
            )}

            {activeStep === 5 && (
              <div className="form-grid campaign-wizard-step">
                <div className="wide media-studio">
                  <div>
                    <span className="eyebrow">{t("campaignAdmin.media.manager")}</span>
                    <h4>{t("campaignAdmin.media.managerSubtitle")}</h4>
                    <p className="helper-text">
                      {say("Recommended banner size is 1600 x 900 px. Keep faces, roads, signs, or petition text near the selected focus point so mobile crops stay useful.")}
                    </p>
                    {isBackendConfigured ? <CampaignMedia key={mediaWorkspaceId+":"+campaignDraft.id} language={language} scope={{workspaceId:mediaWorkspaceId,campaignId:campaignDraft.id}} files={campaignDraft.campaignMedia} pending={setMediaBusy}
                      change={files=>setCampaignDraft(prev=>prev && prev.id===campaignDraft.id ? {...prev,campaignMedia:files,...(files.some(f=>f.mime==="image/jpeg")?{heroImage:""}:{})}:prev)} /> : <label className="drop-zone compact-drop">
                      <ImageIcon size={28} />
                      <strong>{t("campaignAdmin.media.uploadBannerImage")}</strong>
                      <span>{t("campaignAdmin.media.storageHelp")}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) onUpdateCampaignMedia(file);
                        }}
                      />
                    </label>}
                  </div>
                  <div className="device-preview-grid">
                    <div
                      className="desktop-preview"
                      style={{
                        backgroundImage: campaignDraft.heroImage
                          ? `url(${campaignDraft.heroImage})`
                          : undefined,
                        backgroundPosition: campaignDraft.heroImagePosition,
                        backgroundSize: `${campaignDraft.heroImageZoom}%`
                      }}
                    >
                      <span>{t("campaignAdmin.media.desktopPreview")}</span>
                    </div>
                    <div
                      className="mobile-preview"
                      style={{
                        backgroundImage: campaignDraft.heroImage
                          ? `url(${campaignDraft.heroImage})`
                          : undefined,
                        backgroundPosition: campaignDraft.heroImagePosition,
                        backgroundSize: `${campaignDraft.heroImageZoom}%`
                      }}
                    >
                      <span>{t("campaignAdmin.media.mobilePreview")}</span>
                    </div>
                  </div>
                <Field label={t("campaignAdmin.fields.cropZoom")}>
                    <input
                      type="range"
                      min="100"
                      max="220"
                      value={campaignDraft.heroImageZoom}
                      onChange={(e) =>
                        setCampaignDraft({ ...campaignDraft, heroImageZoom: Number(e.target.value) })
                      }
                    />
                  </Field>
                <Field label={t("campaignAdmin.fields.focusPoint")}>
                    <select
                      value={campaignDraft.heroImagePosition}
                      onChange={(e) =>
                        setCampaignDraft({ ...campaignDraft, heroImagePosition: e.target.value })
                      }
                    >
                      <option value="center center">{t("campaignAdmin.options.center")}</option>
                      <option value="center top">{t("campaignAdmin.options.top")}</option>
                      <option value="center bottom">{t("campaignAdmin.options.bottom")}</option>
                      <option value="left center">{t("campaignAdmin.options.left")}</option>
                      <option value="right center">{t("campaignAdmin.options.right")}</option>
                    </select>
                  </Field>
                <Field label={t("campaignAdmin.fields.videoUrl")}>
                    <input
                    placeholder={t("campaignAdmin.placeholders.videoUrl")}
                      value={campaignDraft.campaignVideoUrl}
                      onChange={(e) =>
                        setCampaignDraft({ ...campaignDraft, campaignVideoUrl: e.target.value })
                      }
                    />
                  </Field>
                </div>
                {canManageCampaignMedia && campaignFormMode === "edit" && campaignDraft && (
                  <>
                    <CampaignCertificateSettingsPanel
                    campaign={campaignDraft}
                    workspaceId={getCurrentWorkspaceId()}
                  />
                    <SupporterMediaModerationPanel
                      workspaceId={getCurrentWorkspaceId()}
                      campaignId={campaignDraft.id}
                      campaignSlug={campaignDraft.slug}
                    />
                  </>
                )}
              </div>
            )}

            {activeStep === 6 && campaignDraft && (
              <div className="campaign-wizard-step">
                <GrowthConfigurationStudio campaign={campaignDraft} onChange={setCampaignDraft} />
              </div>
            )}

            {activeStep === 7 && (
              <div className="form-grid campaign-wizard-step">
                <PublishList checks={publishing} blocked={publishBlocked && stopsPublishing.length > 0} onStep={goToStep} />
                <div className="wide"><SelectionReview language={language} selection={readSelection(campaignDraft, authorities)} authorities={authorities} campaign={campaignDraft} onOpen={() => goToStep("authorities")} /></div>
                <div className="wide v-page-ahead">
                  <div><h4>{say("The page as people will find it")}</h4>
                    <dl className="v-pairs">
                      <div><dt>{t("campaignAdmin.publish.campaign")}</dt><dd>{campaignDraft.title || t("campaignAdmin.selector.untitled")}</dd></div>
                      <div><dt>{t("campaignAdmin.fields.status")}</dt><dd>{t(`campaignAdmin.status.${campaignDraft.status.toLowerCase()}`)}</dd></div>
                      <div><dt>{t("campaignAdmin.fields.targetSignatures")}</dt><dd>{getCampaignGoalValue(campaignDraft).toLocaleString(`${language}-IN`)}</dd></div>
                      <div><dt>{t("campaignAdmin.fields.authority")}</dt><dd>{selectedAuthority || say("Not chosen yet")}</dd></div>
                      <div><dt>{t("campaignAdmin.fields.startDate")}</dt><dd>{campaignDraft.startDate || t("campaignAdmin.quality.noStartDate")}</dd></div>
                      <div><dt>{t("campaignAdmin.fields.endDate")}</dt><dd>{campaignDraft.endDate || t("campaignAdmin.quality.noEndDate")}</dd></div>
                      <div><dt>{t("campaignAdmin.links.publicUrl")}</dt><dd>{hasDraftSlug ? publicCampaignUrl : say("Not chosen yet")}</dd></div>
                    </dl></div>
                  {hasDraftSlug && <QrCodeGraphic value={publicCampaignUrl} label={t("campaignAdmin.links.publicQr")} />}
                </div>

                <div className="wide">
                  <PortalSettings campaign={campaignDraft} onChange={(settings) => setCampaignDraft({ ...campaignDraft, ...settings })} />
                </div>

                <div className="wide campaign-version-history">
                  <div className="version-history-header">
                    <History size={20} />
                    <div>
                      <span className="eyebrow">{t("campaignAdmin.publish.versionHistory")}</span>
                      <h4>{t("campaignAdmin.publish.recentChanges")}</h4>
                    </div>
                  </div>
                  {campaignVersionHistory.length > 0 ? (
                    <div className="version-history-list">
                      {campaignVersionHistory.map((entry) => (
                        <div key={entry.id}>
                          <strong>{entry.description}</strong>
                          <span>{new Date(entry.createdAt).toLocaleString(`${language}-IN`, { dateStyle: "medium", timeStyle: "short" })}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="helper-text">
                      {t("campaignAdmin.publish.historyHelp")}
                    </p>
                  )}
                  {campaignDraft.archivedAt && (
                    <p className="info-message">{t("campaignAdmin.status.archivedOn")} {new Date(campaignDraft.archivedAt).toLocaleString(`${language}-IN`, { dateStyle: "medium", timeStyle: "short" })}.</p>
                  )}
                </div>

                {!isCampaignAdminRoute && (
                  <details className="wide v-how"><summary>{say("Who may change what")}</summary><div className="saas-control-panel">
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={campaignDraft.publishingLockedBySaas ?? false}
                        onChange={(e) =>
                          setCampaignDraft({
                            ...campaignDraft,
                            publishingLockedBySaas: e.target.checked
                          })
                        }
                      />
                      {say("Lock publishing for campaign admin")}
                    </label>

                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={campaignDraft.goalLockedBySaas ?? false}
                        onChange={(e) =>
                          setCampaignDraft({ ...campaignDraft, goalLockedBySaas: e.target.checked })
                        }
                      />
                      {say("Lock target signatures for campaign admin")}
                    </label>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={campaignDraft.datesLockedBySaas ?? false}
                        onChange={(e) =>
                          setCampaignDraft({ ...campaignDraft, datesLockedBySaas: e.target.checked })
                        }
                      />
                      {say("Lock campaign start/end dates for campaign admin")}
                    </label>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={campaignDraft.authorityLockedBySaas ?? false}
                        onChange={(e) =>
                          setCampaignDraft({
                            ...campaignDraft,
                            authorityLockedBySaas: e.target.checked
                          })
                        }
                      />
                      {say("Lock authority settings for campaign admin")}
                    </label>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={campaignDraft.donationLockedBySaas ?? false}
                        onChange={(e) =>
                          setCampaignDraft({
                            ...campaignDraft,
                            donationLockedBySaas: e.target.checked
                          })
                        }
                      />
                      {say("Lock donation settings for campaign admin")}
                    </label>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={campaignDraft.requiredFieldsLockedBySaas ?? false}
                        onChange={(e) =>
                          setCampaignDraft({
                            ...campaignDraft,
                            requiredFieldsLockedBySaas: e.target.checked
                          })
                        }
                      />
                      {say("Lock required signer fields for campaign admin")}
                    </label>
                    <Field label={say("Campaign signer limit")}>
                      <input
                        type="number"
                        min="0"
                        value={campaignDraft.maxSignersAllowed ?? 0}
                        onChange={(e) =>
                          setCampaignDraft({
                            ...campaignDraft,
                            maxSignersAllowed: Number(e.target.value),
                            goal:
                              Number(e.target.value) > 0
                                ? Number(e.target.value)
                                : campaignDraft.goal
                          })
                        }
                      />
                    </Field>
                    <Field label={say("Campaign scan limit")}>
                      <input
                        type="number"
                        min="0"
                        value={campaignDraft.maxScansAllowed ?? 0}
                        onChange={(e) =>
                          setCampaignDraft({
                            ...campaignDraft,
                            maxScansAllowed: Number(e.target.value)
                          })
                        }
                      />
                    </Field>
                    <p className="helper-text">{say("Set 0 for no limit of its own. A signer limit also becomes the goal that campaign administrators see but cannot change.")}</p>
                  </div></details>
                )}
              </div>
            )}

            {["organisation", "details", "supporterForm", "media"].includes(wizardSteps[activeStep]) && <CampaignPreview draft={campaignDraft} authorities={authorities} />}
            <div className="campaign-wizard-actions">
              <button
                className="secondary-button"
                type="button"
                disabled={activeStep === 0}
                onClick={() => setActiveStep((step) => Math.max(0, step - 1))}
              >
                <ChevronLeft size={18} /> {t("campaignAdmin.actions.previous")}
              </button>
              <button
                className="secondary-button"
                type="button"
                disabled={activeStep === wizardSteps.length - 1}
                onClick={() => setActiveStep((step) => Math.min(wizardSteps.length - 1, step + 1))}
              >
                {t("campaignAdmin.actions.next")} <ChevronRight size={18} />
              </button>
              <button className="primary-button" type="submit" disabled={mediaBusy}>
                <Save size={18} /> {t(campaignFormMode === "create"
                  ? isBackendConfigured ? "cp2Studio.save" : "campaignAdmin.studio.createNew"
                  : "campaignAdmin.actions.update")}
              </button>
              {campaignFormMode === "create" && !isBackendConfigured && (
                <button className="secondary-button" type="button" onClick={() => { if (stoppedFromPublishing()) return; onDevice.saving(); setPublishBlocked(false); onPublishCampaign(); }}>
                  <Rocket size={18} /> {t("campaignAdmin.actions.publishCurrent")}
                </button>
              )}
            </div>
          </form>
        ) : (
          <NoCampaignPanel
            title={t("campaignAdmin.empty.title")}
            description={t("campaignAdmin.empty.description")}
          />
        )}
      </Panel>

      {/* The rules belong to the Authorities step. Below every step they looked like part of the title or the dates. */}
      {(!campaignDraft || wizardSteps[activeStep] === "authorities") && <Panel title={t("campaignAdmin.authority.rules")} icon={<Landmark />}>
        {isBackendConfigured && activeCampaign && authorityWorkspaceId && (
          <OdishaAuthorityDiscoveryPanel key={JSON.stringify([authorityWorkspaceId, activeCampaign.id, activeCampaign.title,
            activeCampaign.objectives, activeCampaign.description, activeCampaign.appealContent, activeCampaign.locationReference])}
            campaign={activeCampaign} workspaceId={authorityWorkspaceId} authorities={authorities} setAuthorities={setAuthorities} />
        )}
        <button className="secondary-button" type="button" disabled={hasAuthorityPlaceholder} onClick={onAddAuthorityRule}>
          <Plus size={18} /> {t("campaignAdmin.authority.addRule")}
        </button>
        {hasAuthorityPlaceholder && <p className="helper-text">{say("Complete or remove the existing New Authority entry before adding another.")}</p>}
        <div className="authority-list">
          {authorities.map((authority) => (
            <div className="authority-editor" key={authority.id}>
              <input
                aria-label={say("Authority name")}
                value={authority.name}
                onChange={(e) =>
                  setAuthorities((current) =>
                    current.map((a) =>
                      a.id === authority.id ? { ...a, name: e.target.value } : a
                    )
                  )
                }
              />
              <input
                aria-label={say("Department")}
                value={authority.department}
                onChange={(e) =>
                  setAuthorities((current) =>
                    current.map((a) =>
                      a.id === authority.id ? { ...a, department: e.target.value } : a
                    )
                  )
                }
              />
              <input
                aria-label={say("Email")}
                value={authority.email}
                onChange={(e) =>
                  setAuthorities((current) =>
                    current.map((a) =>
                      a.id === authority.id ? { ...a, email: e.target.value } : a
                    )
                  )
                }
              />
              <AuthorityIntelligenceEditor
                key={JSON.stringify([authorityWorkspaceId, authority.intelligence, authority.position, authority.department, authority.email, authority.phone, authority.address])}
                authority={authority}
                onApply={(next, expected) => {
                  if (getCurrentWorkspaceId() !== authorityWorkspaceId) return;
                  setAuthorities(current => current.map(item => item === expected ? next : item));
                }}
              />
              <div className="wide">
                <p className="helper-text">{[authority.state, authority.district, authority.block, authority.panchayat].filter(Boolean).join(" / ") || say("No jurisdiction selected")}</p>
                <button type="button" className="secondary-button"
                  aria-expanded={openAuthorityJurisdiction === `${authorityWorkspaceId}:${authority.id}`}
                  onClick={() => {
                    setAuthorityJurisdictionDraft(null);
                    setOpenAuthorityJurisdiction((current) => current === `${authorityWorkspaceId}:${authority.id}` ? null : `${authorityWorkspaceId}:${authority.id}`);
                  }}>
                  {openAuthorityJurisdiction === `${authorityWorkspaceId}:${authority.id}` ? say("Close jurisdiction picker") : say("Select official jurisdiction")}
                </button>
                <button type="button" className="secondary-button" onClick={() => {
                  if (!window.confirm(`Remove authority '${authority.name}' from the workspace authority list? This may affect routing for campaigns using this authority.`)) return;
                  setAuthorities((current) => current.filter((item) => item.id !== authority.id));
                  setOpenAuthorityJurisdiction(null);
                }}>{say("Remove authority")}</button>
              </div>
              {openAuthorityJurisdiction === `${authorityWorkspaceId}:${authority.id}` && (
                <div key={`${authorityWorkspaceId}:${authority.id}`}>
                  <WorkspaceCanonicalLocationPicker
                    workspaceId={authorityWorkspaceId}
                    transport={invokeWorkspaceLocationCatalog}
                    id={`authority-jurisdiction-${authority.id}`}
                    label={say("Official authority jurisdiction")}
                    onChange={(labels, jurisdictionLocationReference) =>
                      setAuthorityJurisdictionDraft({
                        key: `${authorityWorkspaceId}:${authority.id}`,
                        apply: () => setAuthorities((current) => current.map((item) => item.id === authority.id
                          ? {
                              ...item,
                              state: labels.state,
                              district: labels.district,
                              block: labels.block,
                              panchayat: labels.panchayat,
                              jurisdictionLocationReference
                            }
                          : item))
                      })
                    }
                    onClear={() => setAuthorityJurisdictionDraft({
                      key: `${authorityWorkspaceId}:${authority.id}`,
                      apply: () => setAuthorities((current) => current.map((item) => item.id === authority.id
                        ? { ...item, state: "", district: "", block: "", panchayat: "", jurisdictionLocationReference: null }
                        : item))
                    })}
                  />
                  <p className="helper-text">
                    {say("Changes are not applied until you select Apply jurisdiction.")}
                  </p>
                  <div className="button-row">
                    <button
                      type="button"
                      className="primary-button"
                      disabled={authorityJurisdictionDraft?.key !== `${authorityWorkspaceId}:${authority.id}`}
                      onClick={() => {
                        if (getCurrentWorkspaceId() !== authorityWorkspaceId) return;
                        if (authorityJurisdictionDraft?.key !== `${authorityWorkspaceId}:${authority.id}`) return;
                        authorityJurisdictionDraft.apply();
                        setAuthorityJurisdictionDraft(null);
                        setOpenAuthorityJurisdiction(null);
                      }}
                    >
                      {say("Apply jurisdiction")}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => {
                        setAuthorityJurisdictionDraft(null);
                        setOpenAuthorityJurisdiction(null);
                      }}
                    >
                      {say("Cancel")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </Panel>}
    </section>
  )}</CampaignAIContext.Provider>;
}
