import { InvitePeople } from "../../organise/InvitePeople";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  Camera,
  ChevronRight,
  CircleUserRound,
  GitBranch,
  MapPin,
  Network,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UsersRound
} from "lucide-react";
import type { Campaign, Signer } from "../../types";
import { OrganiseMapView } from "../../businessOs/geography/OrganiseMapView";
import type { LocationDeletions, LocationOverrides, LocationWithPin } from "../../geography";
import { getCurrentWorkspaceId } from "../../backend";
import { getVoiceupSupabaseClient } from "../../voiceupSupabaseClient";
import { createSupabaseRoleManagementService, type RoleEligibilitySnapshotResult, type RoleManagementSnapshot } from "../../businessOs/roles/supabaseRoleService";
import { RoleApplicantStatus, RoleReviewerDecision } from "../../businessOs/roles/RoleApplicationComponents";
import type { RoleApplication, RoleApplicationStatus } from "../../businessOs/roles/types";
import {
  changeCoordinatorStatus,
  invokeWorkspaceLocationCatalog,
  loadCoordinatorNetwork,
  openCoordinatorPhoto,
  removeCoordinator,
  requestCoordinatorMobileOtp,
  saveCoordinator,
  uploadCoordinatorPhoto,
  verifyCoordinatorMobileOtp
} from "../../backend";
import { WorkspaceCanonicalLocationPicker } from "../../businessOs/location/ui";
import {
  createObservedLocationReference,
  createUnverifiedLocationReference
} from "../../businessOs/location/persistence/LocationReferenceGovernance.ts";
import {
  buildCoordinatorTree,
  coordinatorGeographyLabel,
  coordinatorMatchesSearch,
  coordinatorRoles,
  coordinatorStatuses,
  getCoordinatorCommandCenter,
  getCoordinatorLifecycle,
  getCoordinatorProfileWorkspace,
  getCoordinatorRoleLevel,
  validateCoordinatorDraft,
  type Coordinator,
  type CoordinatorActivity,
  type CoordinatorDraft,
  type CoordinatorGeography,
  type CoordinatorLifecycleAction,
  type CoordinatorNetworkSnapshot,
  type CoordinatorRole,
  type CoordinatorStatus,
  type CoordinatorTreeNode
} from "../../coordinators";
import { useTranslation } from "../../i18n";
import { IndiaLocationFields } from "../../components/IndiaLocationFields";
import { normalizeIndianPhone } from "../../shared/deduplication/supporterIdentity";
import { Field } from "../../ui/Field";
import { MetricCard } from "../../ui/MetricCard";
import { Panel } from "../../ui/Panel";
import { phrase, here } from "../../i18n/phrases";
import { Problem, problemOf, problemSentence, type ProblemKind } from "../../design/problem";

interface CoordinatorNetworkTabProps {
  campaigns: Campaign[];
  activeCampaign?: Campaign;
  signers: Signer[];
  locationOverrides: LocationOverrides;
  locationDeletions: LocationDeletions;
}

type CoordinatorView = "dashboard" | "directory" | "profile" | "tree" | "activity" | "roles" | "map";

interface LifecycleWizardState {
  action: CoordinatorLifecycleAction;
  step: number;
  reason: string;
  managerId: string;
  geographyId: string;
  campaignIds: string[];
  processing: boolean;
  complete: boolean;
  error: string;
}

const coordinatorViews: Exclude<CoordinatorView, "profile">[] = ["dashboard", "map", "directory", "roles", "tree", "activity"];

const levelNames: Record<string, string> = { country: "Country", state: "State", district: "District", block: "Block", panchayat: "Panchayat", ward: "Ward", any: "the smallest area chosen" };

const roleRank: Record<CoordinatorRole, number> = {
  national_coordinator: 7,
  state_coordinator: 6,
  district_coordinator: 5,
  block_coordinator: 4,
  panchayat_coordinator: 3,
  ward_coordinator: 2,
  field_coordinator: 1
};

function createCoordinatorDraft(): CoordinatorDraft {
  return {
    id: crypto.randomUUID(),
    fullName: "",
    phone: "",
    email: "",
    photoPath: "",
    role: "field_coordinator",
    status: "invited",
    reportsToCoordinatorId: "",
    referredByCode: "",
    notes: "",
    version: 0,
    geography: {
      country: "India",
      state: "",
      district: "",
      block: "",
      panchayat: "",
      ward: "",
      postalCode: ""
    },
    campaignIds: []
  };
}

function geographyInputFor(
  geographyId: string,
  geographies: CoordinatorGeography[],
  postalCode = ""
): CoordinatorDraft["geography"] {
  const values = createCoordinatorDraft().geography;
  values.postalCode = postalCode;
  const byId = new Map(geographies.map((item) => [item.id, item]));
  let current = byId.get(geographyId);
  if (current?.locationReference) values.locationReference = current.locationReference;
  const visited = new Set<string>();
  while (current) {
    if (visited.has(current.id)) {
      throw new Error("Invalid circular geography hierarchy.");
    }
    visited.add(current.id);
    values[current.level] = current.name;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  if (!values.country) values.country = "India";
  return values;
}

function draftForCoordinator(
  coordinator: Coordinator,
  snapshot: CoordinatorNetworkSnapshot
): CoordinatorDraft {
  const inviter = coordinator.referredByCoordinatorId
    ? snapshot.coordinators.find((item) => item.id === coordinator.referredByCoordinatorId)
    : undefined;
  return {
    id: coordinator.id,
    fullName: coordinator.fullName,
    phone: coordinator.phone,
    email: coordinator.email ?? "",
    photoPath: coordinator.photoPath ?? "",
    role: coordinator.role,
    status: coordinator.status,
    reportsToCoordinatorId: coordinator.reportsToCoordinatorId ?? "",
    referredByCode: inviter?.referralCode ?? "",
    notes: coordinator.notes,
    version: coordinator.version,
    geography: geographyInputFor(coordinator.geographyId, snapshot.geographies, coordinator.postalCode),
    campaignIds: snapshot.campaignLinks
      .filter((link) => link.coordinatorId === coordinator.id)
      .map((link) => link.campaignId)
  };
}

function formatWhen(language: string, value: string) {
  return new Date(value).toLocaleString(`${language}-IN`, { dateStyle: "medium", timeStyle: "short" });
}

function formatProfileDate(value: string, language: "en" | "hi" | "or") {
  const locale = language === "hi" ? "hi-IN" : language === "or" ? "or-IN" : "en-IN";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function formatStatusChange(activity: CoordinatorActivity, name: (status: string) => string) {
  const { from, to } = activity.metadata;
  return [from, to].filter((status): status is string => typeof status === "string").map(name).join(" → ");
}

function CoordinatorTreeBranch({
  node,
  onOpenProfile,
  depth = 0
}: {
  node: CoordinatorTreeNode;
  onOpenProfile: (coordinator: Coordinator) => void;
  depth?: number;
}) {
  const { t } = useTranslation();
  return (
    <li className="coordinator-tree-node" role="treeitem" aria-expanded={node.children.length > 0 ? true : undefined}>
      <button className="coordinator-tree-card" type="button" onClick={() => onOpenProfile(node.coordinator)} style={{ "--coordinator-tree-depth": depth } as CSSProperties}>
        <CircleUserRound size={20} />
        <span>
          <strong>{node.coordinator.fullName}</strong>
          <small>{t(`coordinatorProfile.roles.${node.coordinator.role}`)} · {t(`coordinatorProfile.statuses.${node.coordinator.status}`)}</small>
        </span>
      </button>
      {node.children.length > 0 && (
        <ul role="group">
          {node.children.map((child) => (
            <CoordinatorTreeBranch key={child.coordinator.id} node={child} onOpenProfile={onOpenProfile} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function CoordinatorNetworkTab({
  campaigns,
  activeCampaign,
  signers,
  locationOverrides,
  locationDeletions
}: CoordinatorNetworkTabProps) {
  const { language, t } = useTranslation();
  const [snapshot, setSnapshot] = useState<CoordinatorNetworkSnapshot | null>(null);
  const [view, setView] = useState<CoordinatorView>("dashboard");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [problem, setProblem] = useState<ProblemKind | null>(null);
  const say = (english: string) => phrase(language, english);
  /** What went wrong, in words with a next step; a sentence the server wrote for people is kept. */
  const told = (failure: unknown, otherwise: string) => { const kind = problemOf(failure); return `${say(otherwise)} ${kind === "unknown" && failure instanceof Error && /\s/.test(failure.message) ? failure.message : problemSentence(kind, language)}`; };
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | CoordinatorRole>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | CoordinatorStatus>("all");
  const [campaignFilter, setCampaignFilter] = useState("all");
  const [geographyFilter, setGeographyFilter] = useState("all");
  const [draft, setDraft] = useState<CoordinatorDraft | null>(null);
  const [originalPhone, setOriginalPhone] = useState("");
  const [formErrors, setFormErrors] = useState<ReturnType<typeof validateCoordinatorDraft>["errors"]>({});
  const [otpChallengeId, setOtpChallengeId] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [verificationToken, setVerificationToken] = useState("");
  const [verifiedPhone, setVerifiedPhone] = useState("");
  const [otpMessage, setOtpMessage] = useState("");
  const [otpFailed, setOtpFailed] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [selectedCoordinatorId, setSelectedCoordinatorId] = useState("");
  const [profilePhotoUrl, setProfilePhotoUrl] = useState("");
  const [lifecycleWizard, setLifecycleWizard] = useState<LifecycleWizardState | null>(null);

  async function refreshNetwork() {
    setLoading(true);
    setError("");
    try {
      const nextSnapshot = await loadCoordinatorNetwork();
      setSnapshot(nextSnapshot);
      setSelectedCoordinatorId((current) =>
        current && nextSnapshot.coordinators.some((item) => item.id === current)
          ? current
          : nextSnapshot.coordinators[0]?.id ?? ""
      );
    } catch (loadError) {
      setProblem(problemOf(loadError));
      setError(told(loadError, "The latest could not be read."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshNetwork();
  }, []);

  const coordinatorById = useMemo(
    () => new Map((snapshot?.coordinators ?? []).map((coordinator) => [coordinator.id, coordinator])),
    [snapshot?.coordinators]
  );
  const campaignIdsByCoordinator = useMemo(() => {
    const links = new Map<string, string[]>();
    for (const link of snapshot?.campaignLinks ?? []) {
      links.set(link.coordinatorId, [...(links.get(link.coordinatorId) ?? []), link.campaignId]);
    }
    return links;
  }, [snapshot?.campaignLinks]);
  const campaignById = useMemo(
    () => new Map(campaigns.map((campaign) => [campaign.id, campaign])),
    [campaigns]
  );
  const selectedProfile = useMemo(
    () => snapshot ? getCoordinatorProfileWorkspace(snapshot, selectedCoordinatorId) : null,
    [selectedCoordinatorId, snapshot]
  );
  const selectedLifecycle = useMemo(
    () => snapshot ? getCoordinatorLifecycle(snapshot, selectedCoordinatorId) : null,
    [selectedCoordinatorId, snapshot]
  );
  const commandCenter = useMemo(
    () => snapshot ? getCoordinatorCommandCenter(snapshot) : null,
    [snapshot]
  );
  const reportingTree = useMemo(
    () => buildCoordinatorTree(snapshot?.coordinators ?? []),
    [snapshot?.coordinators]
  );
  const filteredCoordinators = useMemo(() => {
    if (!snapshot) return [];

    const geographyById = new Map(
      snapshot.geographies.map((item) => [item.id, item])
    );

    function matchesGeography(geographyId: string): boolean {
      if (geographyFilter === "all") return true;

      const visited = new Set<string>();
      let currentId: string | undefined = geographyId;

      while (currentId && !visited.has(currentId)) {
        if (currentId === geographyFilter) return true;
        visited.add(currentId);
        currentId = geographyById.get(currentId)?.parentId ?? undefined;
      }

      return false;
    }

    return snapshot.coordinators.filter((coordinator) => {
      const geography = coordinatorGeographyLabel(coordinator, snapshot.geographies);
      const linkedCampaigns = campaignIdsByCoordinator.get(coordinator.id) ?? [];
      return coordinatorMatchesSearch(coordinator, geography, search)
        && (roleFilter === "all" || coordinator.role === roleFilter)
        && (statusFilter === "all" || coordinator.status === statusFilter)
        && (campaignFilter === "all" || linkedCampaigns.includes(campaignFilter))
        && matchesGeography(coordinator.geographyId);
    });
  }, [campaignFilter, campaignIdsByCoordinator, geographyFilter, roleFilter, search, snapshot, statusFilter]);

  function openCreateForm() {
    setDraft(createCoordinatorDraft());
    setOriginalPhone("");
    setFormErrors({});
    setOtpChallengeId("");
    setOtpCode("");
    setVerificationToken("");
    setVerifiedPhone("");
    setOtpFailed(false);
    setOtpMessage("");
    setPhotoFile(null);
    setError("");
    setMessage("");
  }

  function handleViewKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentView: Exclude<CoordinatorView, "profile">) {
    const currentIndex = coordinatorViews.indexOf(currentView);
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? coordinatorViews.length - 1
        : event.key === "ArrowRight"
          ? (currentIndex + 1) % coordinatorViews.length
          : event.key === "ArrowLeft"
            ? (currentIndex - 1 + coordinatorViews.length) % coordinatorViews.length
            : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const nextView = coordinatorViews[nextIndex];
    setView(nextView);
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-coordinator-view="${nextView}"]`)
      ?.focus();
  }

  function openDirectoryControl(controlId: string) {
    setView("directory");
    requestAnimationFrame(() => document.getElementById(controlId)?.focus());
  }

  function showStatusDirectory(status: CoordinatorStatus) {
    setSearch("");
    setRoleFilter("all");
    setStatusFilter(status);
    setCampaignFilter("all");
    setGeographyFilter("all");
    setView("directory");
  }

  function showRoleDirectory(role: CoordinatorRole) {
    setSearch("");
    setRoleFilter(role);
    setStatusFilter("all");
    setCampaignFilter("all");
    setGeographyFilter("all");
    setView("directory");
  }

  function showGeographyDirectory(geographyId: string) {
    setSearch("");
    setRoleFilter("all");
    setStatusFilter("all");
    setCampaignFilter("all");
    setGeographyFilter(geographyId);
    setView("directory");
  }

  function showCoordinatorDirectory(coordinator: Coordinator) {
    void showProfilePhoto(coordinator);
  }

  function openLifecycleWizard(action: CoordinatorLifecycleAction, coordinator: Coordinator) {
    if (!snapshot?.canManage) return;
    if (action === "verify_mobile") {
      openEditForm(coordinator);
      return;
    }
    setLifecycleWizard({
      action,
      step: 0,
      reason: "",
      managerId: coordinator.reportsToCoordinatorId ?? "",
      geographyId: coordinator.geographyId,
      campaignIds: [...(campaignIdsByCoordinator.get(coordinator.id) ?? [])],
      processing: false,
      complete: false,
      error: ""
    });
  }

  function lifecycleWizardSteps(action: CoordinatorLifecycleAction) {
    const keys: Record<CoordinatorLifecycleAction, string[]> = {
      verify_mobile: ["verification"],
      activate: ["validation", "review", "complete"],
      transfer: ["manager", "geography", "campaign", "confirmation", "complete"],
      suspend: ["reason", "confirmation", "complete"],
      reactivate: ["review", "confirmation", "complete"],
      archive: ["warning", "confirmation", "complete"]
    };
    return keys[action];
  }

  function canAdvanceLifecycleWizard() {
    if (!lifecycleWizard || !selectedProfile) return false;
    if ((lifecycleWizard.action === "suspend" || lifecycleWizard.action === "archive")
      && lifecycleWizard.step === 0
      && lifecycleWizard.reason.trim().length < 3) return false;
    if (lifecycleWizard.action === "archive" && selectedProfile.directReports.length > 0) return false;
    if (lifecycleWizard.action === "activate" && !selectedProfile.coordinator.mobileVerifiedAt) return false;
    if (lifecycleWizard.action === "transfer" && lifecycleWizard.step === 1 && !lifecycleWizard.geographyId) return false;
    return true;
  }

  async function completeLifecycleAction() {
    if (!lifecycleWizard || !selectedProfile || !snapshot?.canManage) return;
    const coordinator = selectedProfile.coordinator;
    setLifecycleWizard((current) => current ? { ...current, processing: true, error: "" } : current);
    try {
      if (lifecycleWizard.action === "transfer") {
        const geography = snapshot.geographies.find((item) => item.id === lifecycleWizard.geographyId);
        if (!geography) throw new Error(t("coordinatorLifecycle.errors.geographyRequired"));
        await saveCoordinator(snapshot.workspaceId, {
          ...draftForCoordinator(coordinator, snapshot),
          reportsToCoordinatorId: lifecycleWizard.managerId,
          geography: geographyInputFor(geography.id, snapshot.geographies, coordinator.postalCode),
          campaignIds: lifecycleWizard.campaignIds
        });
      } else if (lifecycleWizard.action === "archive") {
        await removeCoordinator({
          workspaceId: snapshot.workspaceId,
          coordinatorId: coordinator.id,
          expectedVersion: coordinator.version
        });
        await refreshNetwork();
        setLifecycleWizard(null);
        setView("directory");
        setMessage(t("coordinatorLifecycle.success.archive"));
        return;
      } else {
        const status: CoordinatorStatus = lifecycleWizard.action === "suspend" ? "suspended" : "active";
        await changeCoordinatorStatus({
          workspaceId: snapshot.workspaceId,
          coordinatorId: coordinator.id,
          status,
          expectedVersion: coordinator.version
        });
      }
      await refreshNetwork();
      setLifecycleWizard((current) => current ? { ...current, processing: false, complete: true, step: lifecycleWizardSteps(current.action).length - 1 } : current);
    } catch (lifecycleError) {
      setLifecycleWizard((current) => current ? {
        ...current,
        processing: false,
        error: lifecycleError instanceof Error ? lifecycleError.message : t("coordinatorLifecycle.errors.actionFailed")
      } : current);
    }
  }

  async function advanceLifecycleWizard() {
    if (!lifecycleWizard || !canAdvanceLifecycleWizard()) return;
    const confirmationStep = lifecycleWizardSteps(lifecycleWizard.action).length - 2;
    if (lifecycleWizard.step >= confirmationStep) {
      await completeLifecycleAction();
      return;
    }
    setLifecycleWizard({ ...lifecycleWizard, step: lifecycleWizard.step + 1, error: "" });
  }

  function scrollProfileSection(section: "hierarchy" | "activity") {
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    document.getElementById(`coordinator-profile-${section}`)?.scrollIntoView({ behavior, block: "start" });
  }

  function openEditForm(coordinator: Coordinator) {
    if (!snapshot) return;
    setDraft(draftForCoordinator(coordinator, snapshot));
    setOriginalPhone(normalizeIndianPhone(coordinator.phone).normalized);
    setFormErrors({});
    setOtpChallengeId("");
    setOtpCode("");
    setVerificationToken("");
    setVerifiedPhone(normalizeIndianPhone(coordinator.phone).normalized);
    setOtpFailed(false);
    setOtpMessage("");
    setPhotoFile(null);
    setError("");
    setMessage("");
  }

  async function sendMobileOtp() {
    if (!draft || !snapshot) return;
    setOtpFailed(false);
    setOtpMessage("");
    try {
      const result = await requestCoordinatorMobileOtp(snapshot.workspaceId, draft.phone);
      setOtpChallengeId(result.challengeId);
      setOtpMessage(import.meta.env.DEV && result.developmentOtp
        ? `${result.message} Development code: ${result.developmentOtp}`
        : result.message);
    } catch (otpError) {
      setOtpFailed(true);
      setOtpMessage(told(otpError, "The code could not be sent."));
    }
  }

  async function verifyMobileOtp() {
    if (!draft || !snapshot || !otpChallengeId) return;
    setOtpFailed(false);
    setOtpMessage("");
    try {
      const result = await verifyCoordinatorMobileOtp({
        workspaceId: snapshot.workspaceId,
        phone: draft.phone,
        challengeId: otpChallengeId,
        code: otpCode
      });
      setVerificationToken(result.verificationToken);
      setVerifiedPhone(normalizeIndianPhone(draft.phone).normalized);
      setOtpMessage(result.message);
    } catch (otpError) {
      setOtpFailed(true);
      setOtpMessage(told(otpError, "The code was not accepted."));
    }
  }

  async function submitCoordinator() {
    if (!draft || !snapshot) return;
    const validation = validateCoordinatorDraft(draft);
    setFormErrors(validation.errors);
    if (!validation.valid) return;
    const currentPhone = normalizeIndianPhone(draft.phone).normalized;
    const phoneChanged = !originalPhone || currentPhone !== originalPhone;
    if (phoneChanged && verifiedPhone !== currentPhone) {
      setFormErrors((current) => ({ ...current, phone: "Verify this mobile number before saving." }));
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    let coordinatorWasSaved = false;
    try {
      let result = await saveCoordinator(snapshot.workspaceId, draft, phoneChanged ? verificationToken : "");
      coordinatorWasSaved = true;
      if (photoFile) {
        const photoPath = await uploadCoordinatorPhoto(result.id, photoFile);
        result = await saveCoordinator(snapshot.workspaceId, {
          ...draft,
          id: result.id,
          version: result.version,
          photoPath
        });
      }
      setMessage(`${say("Saved. Their own code for bringing in others:")} ${result.referralCode}`);
      setDraft(null);
      await refreshNetwork();
      setSelectedCoordinatorId(result.id);
    } catch (saveError) {
      if (coordinatorWasSaved) await refreshNetwork();
      setError(told(saveError, "Not saved."));
    } finally {
      setSaving(false);
    }
  }

  async function showProfilePhoto(coordinator: Coordinator) {
    setSelectedCoordinatorId(coordinator.id);
    setView("profile");
    setProfilePhotoUrl("");
    if (!coordinator.photoPath) return;
    try {
      setProfilePhotoUrl(await openCoordinatorPhoto(coordinator.photoPath));
    } catch (photoError) {
      setError(told(photoError, "The photo could not be opened."));
    }
  }

  if (loading && !snapshot) {
    return (
      <section className="coordinator-loading-shell" role="status" aria-label={say("Opening your team…")}>
        <div className="coordinator-loading-heading">
          <span className="coordinator-skeleton coordinator-skeleton-icon" />
          <div>
            <span className="coordinator-skeleton coordinator-skeleton-title" />
            <span className="coordinator-skeleton coordinator-skeleton-copy" />
          </div>
        </div>
        <div className="coordinator-loading-cards" aria-hidden="true">
          {Array.from({ length: 6 }, (_, index) => <span className="coordinator-skeleton" key={index} />)}
        </div>
        <strong>{say("Opening your team…")}</strong>
      </section>
    );
  }

  if (!snapshot) {
    return (
      <section className="v-run">
        <header className="v-run-head"><h1>{say("Your team")}</h1><p>{say("Who looks after which area, who they report to, and which campaign they work on.")}</p></header>
        <Problem kind={problem ?? "unknown"} title={say("Your team could not be opened")} onRetry={refreshNetwork} />
      </section>
    );
  }

  return (
    <section
      data-view={view}
      className={`page-stack coordinator-network${snapshot.canManage && !draft ? " coordinator-network-has-fab" : ""}`}
      aria-busy={loading}
    >
      <header className="v-run-head v-run-top">
        <div><h1>{say("Your team")}</h1><p>{say("Who looks after which area, who they report to, and which campaign they work on.")}</p></div>
        <div className="v-run-ways">
          {snapshot.canManage && <button className="primary-button" type="button" onClick={openCreateForm}><Plus size={18} aria-hidden="true" /> {say("Add coordinator")}</button>}
          <button className="secondary-button" type="button" disabled={loading} onClick={() => void refreshNetwork()}>{say("Refresh")}</button>
        </div>
      </header>
        <nav className="coordinator-view-tabs" aria-label={say("Parts of Organise")} role="tablist">
          {coordinatorViews.map((item) => (
            <button
              aria-controls={view === item ? `coordinator-${item}-panel` : view === "profile" && item === "directory" ? "coordinator-profile-panel" : undefined}
              aria-selected={view === item || (view === "profile" && item === "directory")}
              className={view === item || (view === "profile" && item === "directory") ? "active" : ""}
              data-coordinator-view={item}
              role="tab"
              tabIndex={view === item || (view === "profile" && item === "directory") ? 0 : -1}
              type="button"
              key={item}
              onClick={() => setView(item)}
              onKeyDown={(event) => handleViewKeyDown(event, item)}
            >
              {say(item === "map" ? "Map" : item === "dashboard" ? "Overview" : item === "directory" ? "People" : item === "roles" ? "Roles and requests" : item === "tree" ? "Who reports to whom" : "History")}
            </button>
          ))}
        </nav>

      {(error || message) && (
        <p
          aria-live="polite"
          className={`coordinator-feedback ${error ? "error-message" : "success-message"}`}
          role={error ? "alert" : "status"}
        >
          {error || message}
        </p>
      )}

      {draft && snapshot.canManage && (
        <Panel title={say(draft.version ? "Change coordinator" : "Add coordinator")} icon={<UserCheck />}>
          <div className="coordinator-form-grid">
            <Field label={say("Full name *")}>
              <input
                aria-invalid={Boolean(formErrors.fullName)}
                autoFocus={!draft.version}
                value={draft.fullName}
                onChange={(event) => setDraft({ ...draft, fullName: event.target.value })}
              />
              {formErrors.fullName && <span className="field-error">{say(formErrors.fullName)}</span>}
            </Field>
            <Field label={say("Phone number *")}>
              <input aria-invalid={Boolean(formErrors.phone)} inputMode="tel" value={draft.phone} onChange={(event) => {
                setDraft({ ...draft, phone: event.target.value });
                setVerificationToken("");
                setVerifiedPhone("");
              }} />
              {formErrors.phone && <span className="field-error">{say(formErrors.phone)}</span>}
            </Field>
            <Field label={say("Email")}>
              <input aria-invalid={Boolean(formErrors.email)} type="email" value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
              {formErrors.email && <span className="field-error">{say(formErrors.email)}</span>}
            </Field>
            <Field label={say("Role *")}>
              <select value={draft.role} onChange={(event) => setDraft({ ...draft, role: event.target.value as CoordinatorRole })}>
                {coordinatorRoles.map((role) => <option key={role} value={role}>{t(`coordinatorProfile.roles.${role}`)}</option>)}
              </select>
              <small>{say("Looks after")}: {say(levelNames[getCoordinatorRoleLevel(draft.role) ?? "any"])}</small>
            </Field>
            <Field label={t("coordinatorLifecycle.card.currentStatus")}>
              <div className="coordinator-lifecycle-form-status">
                <span className="status-pill" data-status={draft.status}>{t(`coordinatorProfile.statuses.${draft.status}`)}</span>
                <small>{draft.version ? t("coordinatorLifecycle.form.statusManaged") : t("coordinatorLifecycle.form.inviteReadyOnSave")}</small>
              </div>
            </Field>
            <Field label={say("Reports to")}>
              <select value={draft.reportsToCoordinatorId} onChange={(event) => setDraft({ ...draft, reportsToCoordinatorId: event.target.value })}>
                <option value="">{say("Nobody")}</option>
                {snapshot.coordinators
                  .filter((item) => item.id !== draft.id && roleRank[item.role] > roleRank[draft.role])
                  .map((item) => <option key={item.id} value={item.id}>{item.fullName} · {t(`coordinatorProfile.roles.${item.role}`)}</option>)}
              </select>
            </Field>
            <Field label={say("Referred by code")}>
              <input value={draft.referredByCode} onChange={(event) => setDraft({ ...draft, referredByCode: event.target.value.toUpperCase() })} />
            </Field>
            <Field label={say("Profile photo")}>
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => setPhotoFile(event.target.files?.[0] ?? null)} />
              <small>{say("Seen only by your team. Up to 5 MB.")}</small>
            </Field>
          </div>

          <div className="coordinator-mobile-verification">
            <Phone size={20} />
            <div>
              <strong>{say("Prove the phone number")}</strong>
              <p>{say("A new or changed number must be proved with a code before you save.")}</p>
            </div>
            <button className="secondary-button" type="button" onClick={() => void sendMobileOtp()}>{say("Send code")}</button>
            {otpChallengeId && verifiedPhone !== normalizeIndianPhone(draft.phone).normalized && (
              <>
                <input inputMode="numeric" maxLength={6} placeholder={say("6-digit code")} value={otpCode} onChange={(event) => setOtpCode(event.target.value)} />
                <button className="primary-button" type="button" onClick={() => void verifyMobileOtp()}>{say("Check code")}</button>
              </>
            )}
            {verifiedPhone === normalizeIndianPhone(draft.phone).normalized && verifiedPhone && (
              <span className="coordinator-verified-badge"><BadgeCheck size={17} /> {say("Verified")}</span>
            )}
            {otpMessage && (() => {
              const isOtpError = /not available|failed|could not|invalid|expired|required|error|denied|unavailable|not accepted/i.test(otpMessage) || otpFailed;
              return (
                <small className={isOtpError ? "error-message" : undefined} role={isOtpError ? "alert" : "status"} aria-live={isOtpError ? "assertive" : "polite"}>
                  {otpMessage}
                </small>
              );
            })()}
          </div>

          <div className="coordinator-geography-form">
            <div>
              <strong>{say("Area")}</strong>
              <p>{say("The area this person looks after.")}</p>
            </div>
            <WorkspaceCanonicalLocationPicker
              workspaceId={snapshot.workspaceId}
              transport={invokeWorkspaceLocationCatalog}
              id={`coordinator-canonical-${draft.id}`}
              label={say("Official area")}
              onChange={(labels, locationReference) => setDraft({
                ...draft,
                geography: {
                  ...draft.geography,
                  country: "India",
                  ...labels,
                  ward: "",
                  postalCode: "",
                  locationReference
                }
              })}
              onClear={() => setDraft({
                ...draft,
                geography: { ...draft.geography, locationReference: null }
              })}
            />
            <IndiaLocationFields
              idPrefix={`coordinator-${draft.id}`}
              values={draft.geography as LocationWithPin}
              onChange={(values) => setDraft({
                ...draft,
                geography: {
                  ...draft.geography,
                  ...values,
                  locationReference: createUnverifiedLocationReference(values, "coordinator_manual")
                }
              })}
              locationOverrides={locationOverrides}
              locationDeletions={locationDeletions}
              showOptionalLabels
              campaign={activeCampaign ?? campaigns[0] ?? null}
              onPinObservation={(values, postalCode) => setDraft({
                ...draft,
                geography: {
                  ...draft.geography,
                  ...values,
                  locationReference: createObservedLocationReference(
                    values,
                    "coordinator_pin",
                    [{ kind: "pin", valueSnapshot: postalCode }]
                  )
                }
              })}
            />
            {(draft.role === "ward_coordinator" || draft.role === "field_coordinator") && (
              <Field label={say("Ward *")}>
                <input
                  value={draft.geography.ward}
                  onChange={(event) => setDraft({
                    ...draft,
                    geography: {
                      ...draft.geography,
                      ward: event.target.value,
                      locationReference: createUnverifiedLocationReference(
                        { ...draft.geography, ward: event.target.value },
                        "coordinator_manual"
                      )
                    }
                  })}
                />
              </Field>
            )}
            {formErrors.geography && <span className="field-error">{say(formErrors.geography)}</span>}
          </div>

          <div className="coordinator-campaign-links">
            <strong>{say("Linked campaigns")}</strong>
            {campaigns.length === 0 ? (
              <p className="helper-text">{say("There is no campaign yet.")}</p>
            ) : campaigns.map((campaign) => (
              <label key={campaign.id}>
                <input
                  type="checkbox"
                  checked={draft.campaignIds.includes(campaign.id)}
                  onChange={(event) => setDraft({
                    ...draft,
                    campaignIds: event.target.checked
                      ? [...draft.campaignIds, campaign.id]
                      : draft.campaignIds.filter((id) => id !== campaign.id)
                  })}
                />
                <span>{campaign.title}</span>
                <small>{say(campaign.status)}</small>
              </label>
            ))}
          </div>

          <Field label={say("Notes for your team")}>
            <textarea rows={4} maxLength={2000} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} />
          </Field>
          <div className="button-row coordinator-form-actions" aria-label={say("Save or cancel")}>
            <button className="primary-button" type="button" disabled={saving} onClick={() => void submitCoordinator()}>
              <ShieldCheck size={18} /> {say(saving ? "Saving…" : "Save")}
            </button>
            <button className="secondary-button" type="button" disabled={saving} onClick={() => setDraft(null)}>{say("Cancel")}</button>
          </div>
        </Panel>
      )}

      {view === "map" && <OrganiseMapView campaign={activeCampaign} signers={signers} snapshot={snapshot} language={language} />}
      {view === "dashboard" && commandCenter && (
        <div className="coordinator-view-panel coordinator-dashboard" id="coordinator-dashboard-panel" role="tabpanel" aria-label={say("Operational command center")}>
          <div className="metric-grid coordinator-metric-grid">
            <MetricCard icon={<UsersRound />} label={say("Coordinators")} value={commandCenter.metrics.total} detail={say("people in the team")} />
            <MetricCard icon={<BadgeCheck />} label={say("Active")} value={commandCenter.metrics.active} detail={say("working now")} />
            <MetricCard icon={<Phone />} label={say("Phone proved")} value={commandCenter.metrics.mobileVerified} detail={say("phone number proved")} />
            <MetricCard icon={<MapPin />} label={say("Areas")} value={commandCenter.metrics.geographyCoverage} detail={say("with someone in charge")} />
            <MetricCard icon={<GitBranch />} label={say("Campaign linked")} value={commandCenter.metrics.linkedToCampaign} detail={say("have a campaign")} />
            <MetricCard icon={<Network />} label={say("Referrals")} value={commandCenter.metrics.referralLinks} detail={say("brought in by a coordinator")} />
          </div>

          <Panel title={t("coordinatorLifecycle.commandCenter.title")} icon={<BadgeCheck />}>
            <div className="coordinator-lifecycle-metrics">
              {(["active", "suspended", "verified", "pending", "archived"] as const).map((metric) => (
                <div key={metric}>
                  <strong>{commandCenter.lifecycle[metric]}</strong>
                  <span>{t(`coordinatorLifecycle.commandCenter.${metric}`)}</span>
                </div>
              ))}
            </div>
            <p className="coordinator-lifecycle-source-note">{t("coordinatorLifecycle.commandCenter.auditWindow")}</p>
          </Panel>

          <Panel title={say("Quick actions")} icon={<ShieldCheck />}>
            <div className="coordinator-quick-actions" aria-label={say("Coordinator quick actions")}>
              {snapshot.canManage && (
                <button className="coordinator-quick-action primary" type="button" onClick={openCreateForm}>
                  <Plus size={20} /><span><strong>{say("Create coordinator")}</strong><small>{say("Add someone to the team")}</small></span>
                </button>
              )}
              <button className="coordinator-quick-action" type="button" onClick={() => openDirectoryControl("coordinator-directory-search")}>
                <Search size={20} /><span><strong>{say("Search directory")}</strong><small>{say("By name, phone or area")}</small></span>
              </button>
              <button className="coordinator-quick-action" type="button" onClick={() => openDirectoryControl("coordinator-directory-role-filter")}>
                <SlidersHorizontal size={20} /><span><strong>{say("Filter network")}</strong><small>{say("By role, status or campaign")}</small></span>
              </button>
              <button className="coordinator-quick-action" type="button" disabled={loading} onClick={() => void refreshNetwork()}>
                <RefreshCw size={20} /><span><strong>{say(loading ? "Opening…" : "Refresh data")}</strong><small>{say("Read the latest again")}</small></span>
              </button>
            </div>
          </Panel>

          <div className="two-column coordinator-dashboard-overview">
            <Panel title={say("Status distribution")} icon={<BadgeCheck />}>
              <div className="coordinator-distribution-list">
                {commandCenter.statusDistribution.map((item) => (
                  <button type="button" key={item.status} onClick={() => showStatusDirectory(item.status)}>
                    <span className="coordinator-distribution-heading"><strong>{t(`coordinatorProfile.statuses.${item.status}`)}</strong><span>{item.count} · {item.percentage}%</span></span>
                    <span className="coordinator-distribution-track" aria-hidden="true"><span style={{ width: `${item.percentage}%` }} /></span>
                  </button>
                ))}
              </div>
            </Panel>
            <Panel title={say("Role distribution")} icon={<UsersRound />}>
              <div className="coordinator-distribution-list">
                {commandCenter.roleDistribution.map((item) => (
                  <button type="button" key={item.role} onClick={() => showRoleDirectory(item.role)}>
                    <span className="coordinator-distribution-heading"><strong>{t(`coordinatorProfile.roles.${item.role}`)}</strong><span>{item.count} · {item.percentage}%</span></span>
                    <span className="coordinator-distribution-track" aria-hidden="true"><span style={{ width: `${item.percentage}%` }} /></span>
                  </button>
                ))}
              </div>
            </Panel>
          </div>

          <Panel title={say("Geographic coverage")} icon={<MapPin />}>
            {commandCenter.coverage.known === 0 ? (
              <div className="empty-state compact-empty"><span className="coordinator-state-icon" aria-hidden="true"><MapPin size={26} /></span><h3>{say("No area has anyone in charge yet")}</h3><p>{say("Add a coordinator and choose their area. It appears here.")}</p></div>
            ) : (
              <div className="coordinator-coverage-layout">
                <div className="coordinator-coverage-summary">
                  <strong>{commandCenter.coverage.covered}<span> / {commandCenter.coverage.known}</span></strong>
                  <p>{say("areas have at least one coordinator")}</p>
                </div>
                <div className="coordinator-coverage-levels">
                  {commandCenter.coverage.byLevel.map((item) => {
                    const coveragePercentage = Math.round((item.covered / item.known) * 100);
                    return (
                      <div key={item.level}>
                        <span className="coordinator-distribution-heading"><strong>{say(levelNames[item.level] ?? item.level)}</strong><span>{item.covered} / {item.known}</span></span>
                        <span className="coordinator-distribution-track" aria-hidden="true"><span style={{ width: `${coveragePercentage}%` }} /></span>
                      </div>
                    );
                  })}
                </div>
                <div className={`coordinator-coverage-gaps${commandCenter.coverage.gaps.length > 0 ? " has-gaps" : ""}`}>
                  <strong>{say(commandCenter.coverage.gaps.length > 0 ? "Areas without a coordinator" : "Every area has a coordinator")}</strong>
                  {commandCenter.coverage.gaps.length > 0 ? (
                    <div>
                      {commandCenter.coverage.gaps.slice(0, 8).map((geography) => (
                        <button type="button" key={geography.id} onClick={() => showGeographyDirectory(geography.id)}>{geography.path.join(" › ")}</button>
                      ))}
                      {commandCenter.coverage.gaps.length > 8 && <small>+{commandCenter.coverage.gaps.length - 8}</small>}
                    </div>
                  ) : <p>{say("Every area you have used has a coordinator.")}</p>}
                </div>
              </div>
            )}
          </Panel>

          <div className="coordinator-command-activity-grid">
            <Panel title={say("Recent activity")} icon={<Activity />}>
              {commandCenter.recentActivity.length === 0 ? (
                <p className="coordinator-command-empty">{say("Nothing has happened yet.")}</p>
              ) : (
                <div className="coordinator-command-list">
                  {commandCenter.recentActivity.map((entry) => {
                    const coordinator = entry.coordinatorId ? coordinatorById.get(entry.coordinatorId) : undefined;
                    return <article key={entry.id}><span className="coordinator-state-icon" aria-hidden="true"><Activity size={17} /></span><div><strong>{t(`coordinatorProfile.activity.actions.${entry.action.replace("coordinator.", "")}`)}</strong><span>{coordinator?.fullName ?? say("Your team")}</span><time dateTime={entry.createdAt}>{formatWhen(language, entry.createdAt)}</time></div></article>;
                  })}
                </div>
              )}
            </Panel>
            <Panel title={say("Recently added")} icon={<UserCheck />}>
              {commandCenter.recentlyAdded.length === 0 ? (
                <p className="coordinator-command-empty">{say("Nobody has been added yet.")}</p>
              ) : (
                <div className="coordinator-command-list">
                  {commandCenter.recentlyAdded.map((coordinator) => (
                    <button type="button" key={coordinator.id} onClick={() => showCoordinatorDirectory(coordinator)}><span className="coordinator-state-icon" aria-hidden="true"><CircleUserRound size={17} /></span><span><strong>{coordinator.fullName}</strong><small>{t(`coordinatorProfile.roles.${coordinator.role}`)}</small><time dateTime={coordinator.createdAt}>{formatWhen(language, coordinator.createdAt)}</time></span><ChevronRight size={17} aria-hidden="true" /></button>
                  ))}
                </div>
              )}
            </Panel>
            <Panel title={say("Recent status changes")} icon={<BadgeCheck />}>
              {commandCenter.recentStatusChanges.length === 0 ? (
                <p className="coordinator-command-empty">{say("No status has changed yet.")}</p>
              ) : (
                <div className="coordinator-command-list">
                  {commandCenter.recentStatusChanges.map((entry) => {
                    const coordinator = entry.coordinatorId ? coordinatorById.get(entry.coordinatorId) : undefined;
                    return <article key={entry.id}><span className="coordinator-state-icon" aria-hidden="true"><BadgeCheck size={17} /></span><div><strong>{coordinator?.fullName ?? say("Coordinator")}</strong><span>{formatStatusChange(entry, (status) => t(`coordinatorProfile.statuses.${status}`))}</span><time dateTime={entry.createdAt}>{formatWhen(language, entry.createdAt)}</time></div></article>;
                  })}
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}

      {view === "directory" && (
        <div className="coordinator-view-panel coordinator-directory-view" id="coordinator-directory-panel" role="tabpanel">
          <Panel title={say("Search and filters")} icon={<Search />}>
            <div className="coordinator-filter-grid">
              <div className="coordinator-search-field">
                <Field label={say("Search coordinators")}>
                  <div className="coordinator-search-control">
                    <Search size={18} aria-hidden="true" />
                    <input id="coordinator-directory-search" placeholder={say("Name, phone, email, code or area")} value={search} onChange={(event) => setSearch(event.target.value)} />
                  </div>
                </Field>
              </div>
              <Field label={say("Role")}>
                <select id="coordinator-directory-role-filter" value={roleFilter} onChange={(event) => setRoleFilter(event.target.value as "all" | CoordinatorRole)}>
                  <option value="all">{say("All roles")}</option>
                  {coordinatorRoles.map((role) => <option value={role} key={role}>{t(`coordinatorProfile.roles.${role}`)}</option>)}
                </select>
              </Field>
              <Field label={say("Status")}>
                <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as "all" | CoordinatorStatus)}>
                  <option value="all">{say("All statuses")}</option>
                  {coordinatorStatuses.map((status) => <option value={status} key={status}>{t(`coordinatorProfile.statuses.${status}`)}</option>)}
                </select>
              </Field>
              <Field label={say("Campaign")}>
                <select value={campaignFilter} onChange={(event) => setCampaignFilter(event.target.value)}>
                  <option value="all">{say("All campaigns")}</option>
                  {campaigns.map((campaign) => <option value={campaign.id} key={campaign.id}>{campaign.title}</option>)}
                </select>
              </Field>
              <Field label={say("Area")}>
                <select value={geographyFilter} onChange={(event) => setGeographyFilter(event.target.value)}>
                  <option value="all">{say("All areas")}</option>
                  {snapshot.geographies.map((geography) => <option value={geography.id} key={geography.id}>{geography.path.join(" › ")}</option>)}
                </select>
              </Field>
            </div>
            <p className="coordinator-filter-summary" aria-live="polite">{filteredCoordinators.length.toLocaleString(`${language}-IN`)} / {snapshot.coordinators.length.toLocaleString(`${language}-IN`)} {say("people")}</p>
          </Panel>
          <Panel title={say("People")} icon={<UsersRound />}>
            {filteredCoordinators.length === 0 ? (
              <div className="empty-state compact-empty">
                <span className="coordinator-state-icon" aria-hidden="true"><UsersRound size={26} /></span>
                <h3>{say("Nobody matches")}</h3>
                <p>{say(snapshot.coordinators.length === 0 ? "Add the first coordinator. They look after an area and bring in others." : "Change the search or the filters.")}</p>
                {snapshot.coordinators.length === 0 && snapshot.canManage && (
                  <button className="primary-button" type="button" onClick={openCreateForm}><Plus size={18} /> {say("Add coordinator")}</button>
                )}
              </div>
            ) : (
              <div className="coordinator-directory-grid">
                {filteredCoordinators.map((coordinator) => (
                  <article key={coordinator.id} className="coordinator-directory-card">
                    <button
                      className="coordinator-profile-trigger"
                      type="button"
                      onClick={() => void showProfilePhoto(coordinator)}
                    >
                      <CircleUserRound size={30} />
                      <span><strong>{coordinator.fullName}</strong>{" "}<small>{t(`coordinatorProfile.roles.${coordinator.role}`)}</small></span>
                      <ChevronRight size={18} />
                    </button>
                    <div className="coordinator-directory-meta"><span className="status-pill" data-status={coordinator.status}>{t(`coordinatorProfile.statuses.${coordinator.status}`)}</span>{coordinator.mobileVerifiedAt && <span className="coordinator-verified-badge"><BadgeCheck size={15} /> {say("Verified")}</span>}</div>
                    <p>{coordinatorGeographyLabel(coordinator, snapshot.geographies)}</p>
                    <small>{coordinator.referralCode}</small>
                    {snapshot.canManage && (
                      <div className="button-row coordinator-card-actions">
                        <button className="secondary-button" type="button" onClick={() => openEditForm(coordinator)}>{say("Edit")}</button>
                        <button className="secondary-button" type="button" onClick={() => void showProfilePhoto(coordinator)}>{t("coordinatorLifecycle.actions.manage")}</button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      {view === "profile" && selectedProfile && (
        <div className="coordinator-view-panel coordinator-profile-workspace" id="coordinator-profile-panel" role="tabpanel">
          <div className="coordinator-profile-sticky">
            <button className="secondary-button" type="button" onClick={() => setView("directory")}>
              <ArrowLeft size={18} /> {t("coordinatorProfile.actions.back")}
            </button>
            <div className="coordinator-profile-sticky-identity">
              <CircleUserRound size={22} />
              <span>
                <strong>{selectedProfile.coordinator.fullName}</strong>
                <small>{t(`coordinatorProfile.roles.${selectedProfile.coordinator.role}`)}</small>
              </span>
            </div>
            <div className="coordinator-profile-sticky-actions">
              <button className="secondary-button" type="button" onClick={() => openDirectoryControl("coordinator-directory-search")}>
                <Search size={18} /> {t("coordinatorProfile.actions.search")}
              </button>
              {snapshot.canManage && (
                <button className="primary-button" type="button" onClick={() => openEditForm(selectedProfile.coordinator)}>
                  {t("coordinatorProfile.actions.edit")}
                </button>
              )}
            </div>
          </div>

          <section className="coordinator-profile-hero" aria-labelledby="coordinator-profile-name">
            <div className="coordinator-profile-hero-photo">
              {profilePhotoUrl ? (
                <img src={profilePhotoUrl} alt={`${selectedProfile.coordinator.fullName} ${t("coordinatorProfile.photoAlt")}`} />
              ) : (
                <CircleUserRound size={92} aria-hidden="true" />
              )}
              {selectedProfile.coordinator.photoPath && (
                <button className="secondary-button" type="button" onClick={() => void showProfilePhoto(selectedProfile.coordinator)}>
                  <Camera size={17} /> {t("coordinatorProfile.actions.openPhoto")}
                </button>
              )}
            </div>
            <div className="coordinator-profile-hero-main">
              <span className="eyebrow">{t("coordinatorProfile.workspace")}</span>
              <h2 id="coordinator-profile-name">{selectedProfile.coordinator.fullName}</h2>
              <div className="coordinator-profile-badges">
                <span>{t(`coordinatorProfile.roles.${selectedProfile.coordinator.role}`)}</span>
                <span className="status-pill" data-status={selectedProfile.coordinator.status}>
                  {t(`coordinatorProfile.statuses.${selectedProfile.coordinator.status}`)}
                </span>
                {selectedProfile.coordinator.mobileVerifiedAt && (
                  <span className="coordinator-verified-badge"><BadgeCheck size={15} /> {t("coordinatorProfile.summary.verified")}</span>
                )}
              </div>
              <div className="coordinator-profile-hero-facts">
                <div><span>{t("coordinatorProfile.hero.reportingManager")}</span><strong>{selectedProfile.manager?.fullName ?? t("coordinatorProfile.hero.noManager")}</strong></div>
                <div><span>{t("coordinatorProfile.hero.assignedGeography")}</span><strong>{selectedProfile.geography?.path.join(" › ") ?? t("coordinatorProfile.notRecorded")}</strong></div>
                <div><span>{t("coordinatorProfile.hero.campaigns")}</span><strong>{selectedProfile.campaignLinks.length}</strong></div>
                <div><span>{t("coordinatorProfile.hero.lastActivity")}</span><strong>{selectedProfile.lastActivityAt ? formatProfileDate(selectedProfile.lastActivityAt, language) : t("coordinatorProfile.hero.noActivity")}</strong></div>
              </div>
              <div className="button-row coordinator-profile-quick-actions" aria-label={t("coordinatorProfile.quickActions")}>
                {snapshot.canManage && <button className="primary-button" type="button" onClick={() => openEditForm(selectedProfile.coordinator)}>{t("coordinatorProfile.actions.edit")}</button>}
                <button className="secondary-button" type="button" onClick={() => scrollProfileSection("hierarchy")}><GitBranch size={18} /> {t("coordinatorProfile.actions.viewHierarchy")}</button>
                <button className="secondary-button" type="button" onClick={() => scrollProfileSection("activity")}><Activity size={18} /> {t("coordinatorProfile.actions.viewActivity")}</button>
              </div>
            </div>
          </section>

          {selectedLifecycle && (
            <>
              <div className="coordinator-profile-section-grid coordinator-lifecycle-overview">
                <Panel title={t("coordinatorLifecycle.timeline.title")} icon={<GitBranch />}>
                  <div className="coordinator-lifecycle-context">
                    <div><span>{t("coordinatorLifecycle.timeline.previous")}</span><strong>{selectedLifecycle.previousStage ? t(`coordinatorLifecycle.stages.${selectedLifecycle.previousStage}`) : t("coordinatorLifecycle.notRecorded")}</strong></div>
                    <div><span>{t("coordinatorLifecycle.timeline.current")}</span><strong>{t(`coordinatorLifecycle.stages.${selectedLifecycle.currentStage}`)}</strong></div>
                    <div><span>{t("coordinatorLifecycle.timeline.next")}</span><strong>{selectedLifecycle.actions.length ? selectedLifecycle.actions.map((action) => t(`coordinatorLifecycle.actions.${action}`)).join(" · ") : t("coordinatorLifecycle.timeline.none")}</strong></div>
                  </div>
                  <ol className="coordinator-lifecycle-timeline" aria-label={t("coordinatorLifecycle.timeline.ariaLabel")}>
                    {selectedLifecycle.milestones.map((milestone) => (
                      <li className={milestone.current ? "current" : milestone.completed ? "completed" : ""} key={milestone.stage}>
                        <span aria-hidden="true">{milestone.completed ? "✓" : ""}</span>
                        <strong>{t(`coordinatorLifecycle.stages.${milestone.stage}`)}</strong>
                      </li>
                    ))}
                  </ol>
                  <p className="coordinator-lifecycle-source-note">{t("coordinatorLifecycle.timeline.sourceNote")}</p>
                </Panel>

                <Panel title={t("coordinatorLifecycle.card.title")} icon={<BadgeCheck />}>
                  <div className="coordinator-lifecycle-card-grid">
                    <div><span>{t("coordinatorLifecycle.card.currentStatus")}</span><strong>{t(`coordinatorLifecycle.stages.${selectedLifecycle.currentStage}`)}</strong></div>
                    <div><span>{t("coordinatorLifecycle.card.created")}</span><strong>{formatProfileDate(selectedLifecycle.dates.created, language)}</strong></div>
                    <div><span>{t("coordinatorLifecycle.card.verified")}</span><strong>{selectedLifecycle.dates.verified ? formatProfileDate(selectedLifecycle.dates.verified, language) : t("coordinatorLifecycle.notRecorded")}</strong></div>
                    <div><span>{t("coordinatorLifecycle.card.activated")}</span><strong>{selectedLifecycle.dates.activated ? formatProfileDate(selectedLifecycle.dates.activated, language) : t("coordinatorLifecycle.notRecorded")}</strong></div>
                    <div><span>{t("coordinatorLifecycle.card.lastUpdated")}</span><strong>{formatProfileDate(selectedLifecycle.dates.updated, language)}</strong></div>
                    <div><span>{t("coordinatorLifecycle.card.manager")}</span><strong>{selectedProfile.manager?.fullName ?? t("coordinatorLifecycle.notRecorded")}</strong></div>
                    <div className="coordinator-lifecycle-card-wide"><span>{t("coordinatorLifecycle.card.geography")}</span><strong>{selectedProfile.geography?.path.join(" › ") ?? t("coordinatorLifecycle.notRecorded")}</strong></div>
                  </div>
                </Panel>
              </div>

              <Panel title={t("coordinatorLifecycle.transitions.title")} icon={<ShieldCheck />}>
                <p className="coordinator-lifecycle-source-note">{t("coordinatorLifecycle.transitions.help")}</p>
                {snapshot.canManage ? (
                  <div className="coordinator-lifecycle-actions">
                    {selectedLifecycle.actions.map((action) => (
                      <button className={action === "archive" ? "danger-button" : action === "activate" || action === "reactivate" ? "primary-button" : "secondary-button"} type="button" key={action} onClick={() => openLifecycleWizard(action, selectedProfile.coordinator)}>
                        {action === "archive" ? <Trash2 size={18} /> : action === "transfer" ? <GitBranch size={18} /> : <BadgeCheck size={18} />}
                        <span><strong>{t(`coordinatorLifecycle.actions.${action}`)}</strong><small>{t(`coordinatorLifecycle.actionHelp.${action}`)}</small></span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="coordinator-lifecycle-readonly"><ShieldCheck size={18} /> {t("coordinatorLifecycle.transitions.readOnly")}</p>
                )}
              </Panel>
            </>
          )}

          <div className="coordinator-profile-section-grid">
            <Panel title={t("coordinatorProfile.sections.summary")} icon={<CircleUserRound />}>
              <div className="coordinator-profile-fact-grid">
                <div className="coordinator-profile-fact"><span>{t("coordinatorProfile.summary.fullName")}</span><strong>{selectedProfile.coordinator.fullName}</strong></div>
                <div className="coordinator-profile-fact"><span>{t("coordinatorProfile.summary.mobile")}</span><strong>{selectedProfile.coordinator.phone}</strong></div>
                <div className="coordinator-profile-fact"><span>{t("coordinatorProfile.summary.email")}</span><strong>{selectedProfile.coordinator.email || t("coordinatorProfile.summary.notProvided")}</strong></div>
                <div className="coordinator-profile-fact"><span>{t("coordinatorProfile.summary.verification")}</span><strong>{selectedProfile.coordinator.mobileVerifiedAt ? t("coordinatorProfile.summary.verified") : t("coordinatorProfile.summary.notVerified")}</strong></div>
                <div className="coordinator-profile-fact"><span>{t("coordinatorProfile.summary.referralCode")}</span><strong>{selectedProfile.coordinator.referralCode}</strong></div>
                <div className="coordinator-profile-fact"><span>{t("coordinatorProfile.summary.accountStatus")}</span><strong>{t(`coordinatorProfile.statuses.${selectedProfile.coordinator.status}`)}</strong></div>
                <div className="coordinator-profile-fact coordinator-profile-fact-wide"><span>{t("coordinatorProfile.summary.reportingChain")}</span><strong>{selectedProfile.reportingChain.length ? [...selectedProfile.reportingChain.map((item) => item.fullName), selectedProfile.coordinator.fullName].join(" › ") : t("coordinatorProfile.summary.noReportingChain")}</strong></div>
              </div>
            </Panel>

            <Panel title={t("coordinatorProfile.sections.geography")} icon={<MapPin />}>
              <div className="coordinator-profile-fact-grid">
                {(["country", "state", "district", "block", "panchayat", "ward"] as const).map((level) => (
                  <div className="coordinator-profile-fact" key={level}>
                    <span>{t(`coordinatorProfile.geography.${level}`)}</span>
                    <strong>{selectedProfile.geographyChain.find((item) => item.level === level)?.name ?? t("coordinatorProfile.notRecorded")}</strong>
                  </div>
                ))}
                <div className="coordinator-profile-fact"><span>{t("coordinatorProfile.geography.village")}</span><strong>{t("coordinatorProfile.notRecorded")}</strong></div>
                <div className="coordinator-profile-fact coordinator-profile-fact-wide"><span>{t("coordinatorProfile.geography.coverageHierarchy")}</span><strong>{selectedProfile.geographyChain.length ? selectedProfile.geographyChain.map((item) => item.name).join(" › ") : t("coordinatorProfile.notRecorded")}</strong></div>
              </div>
            </Panel>
          </div>

          <Panel title={t("coordinatorProfile.sections.campaigns")} icon={<ShieldCheck />}>
            {selectedProfile.campaignLinks.length === 0 ? (
              <div className="empty-state compact-empty"><GitBranch size={25} aria-hidden="true" /><h3>{t("coordinatorProfile.campaigns.noCampaigns")}</h3></div>
            ) : (
              <div className="coordinator-profile-campaigns">
                {selectedProfile.campaignLinks.map((link) => {
                  const campaign = campaignById.get(link.campaignId);
                  return (
                    <article key={`${link.campaignId}-${link.assignedAt}`}>
                      <div><strong>{campaign?.title ?? link.campaignId}</strong><span>{campaign ? t(`coordinatorProfile.campaignStatuses.${String(campaign.status).toLowerCase()}`) : t("coordinatorProfile.notAvailable")}</span></div>
                      <time dateTime={link.assignedAt}>{t("coordinatorProfile.campaigns.assignedOn")} {formatProfileDate(link.assignedAt, language)}</time>
                    </article>
                  );
                })}
              </div>
            )}
          </Panel>

          <Panel title={t("coordinatorProfile.sections.hierarchy")} icon={<GitBranch />}>
            <div className="coordinator-profile-hierarchy" id="coordinator-profile-hierarchy">
              <div><span>{t("coordinatorProfile.hierarchy.manager")}</span>{selectedProfile.manager ? <button type="button" onClick={() => void showProfilePhoto(selectedProfile.manager!)}>{selectedProfile.manager.fullName}<small>{t(`coordinatorProfile.roles.${selectedProfile.manager.role}`)}</small></button> : <strong>{t("coordinatorProfile.hierarchy.noManager")}</strong>}</div>
              <div className="coordinator-profile-hierarchy-current"><span>{t("coordinatorProfile.hierarchy.currentCoordinator")}</span><strong>{selectedProfile.coordinator.fullName}</strong></div>
              <div><span>{t("coordinatorProfile.hierarchy.directReports")}</span>{selectedProfile.directReports.length ? selectedProfile.directReports.map((report) => <button type="button" key={report.id} onClick={() => void showProfilePhoto(report)}>{report.fullName}<small>{t(`coordinatorProfile.roles.${report.role}`)}</small></button>) : <strong>{t("coordinatorProfile.hierarchy.noDirectReports")}</strong>}</div>
            </div>
          </Panel>

          <div className="coordinator-profile-section-grid">
            <Panel title={t("coordinatorProfile.sections.activity")} icon={<Activity />}>
              <div id="coordinator-profile-activity">
                {selectedProfile.timeline.length === 0 ? (
                  <div className="empty-state compact-empty"><Activity size={25} aria-hidden="true" /><h3>{t("coordinatorProfile.activity.noActivity")}</h3></div>
                ) : (
                  <div className="coordinator-profile-timeline">
                    {selectedProfile.timeline.map((item) => {
                      const campaign = item.kind === "assignment" ? campaignById.get(item.campaignLink.campaignId) : undefined;
                      const activityKey = item.kind === "audit" ? item.activity.action.replace("coordinator.", "") : "assignment";
                      return (
                        <article key={item.id}>
                          <span aria-hidden="true" />
                          <div><strong>{t(`coordinatorProfile.activity.actions.${activityKey}`)}</strong>{item.kind === "assignment" && <small>{campaign?.title ?? item.campaignLink.campaignId}</small>}<time dateTime={item.createdAt}>{formatProfileDate(item.createdAt, language)}</time></div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </Panel>

            <Panel title={t("coordinatorProfile.sections.performance")} icon={<BadgeCheck />}>
              <p className="coordinator-profile-performance-note">{t("coordinatorProfile.performance.factualHelp")}</p>
              <div className="coordinator-profile-scorecard">
                <div><strong>{selectedProfile.scorecard.assignments}</strong><span>{t("coordinatorProfile.performance.assignments")}</span></div>
                <div><strong>{selectedProfile.scorecard.activityEvents}</strong><span>{t("coordinatorProfile.performance.events")}</span></div>
                <div><strong>{selectedProfile.scorecard.coverageLevels}</strong><span>{t("coordinatorProfile.performance.levels")}</span></div>
                <div><strong>{selectedProfile.scorecard.directReports}</strong><span>{t("coordinatorProfile.performance.reports")}</span></div>
              </div>
            </Panel>
          </div>

          {lifecycleWizard && selectedLifecycle && (
            <div className="coordinator-lifecycle-dialog-backdrop" role="presentation">
              <section className="coordinator-lifecycle-dialog" role="dialog" aria-modal="true" aria-labelledby="coordinator-lifecycle-dialog-title">
                <header>
                  <div>
                    <span className="eyebrow">{t("coordinatorLifecycle.wizard.eyebrow")}</span>
                    <h2 id="coordinator-lifecycle-dialog-title">{t(`coordinatorLifecycle.wizard.titles.${lifecycleWizard.action}`)}</h2>
                  </div>
                  <button className="secondary-button icon-button" type="button" aria-label={t("coordinatorLifecycle.wizard.close")} disabled={lifecycleWizard.processing} onClick={() => setLifecycleWizard(null)}>×</button>
                </header>

                <ol className="coordinator-lifecycle-progress" aria-label={t("coordinatorLifecycle.wizard.progress")}>
                  {lifecycleWizardSteps(lifecycleWizard.action).map((step, index) => (
                    <li className={index === lifecycleWizard.step ? "current" : index < lifecycleWizard.step ? "complete" : ""} key={step}>
                      <span>{index < lifecycleWizard.step ? "✓" : index + 1}</span>
                      <strong>{t(`coordinatorLifecycle.wizard.steps.${step}`)}</strong>
                    </li>
                  ))}
                </ol>

                <div className="coordinator-lifecycle-dialog-body">
                  {lifecycleWizard.complete ? (
                    <div className="coordinator-lifecycle-success" role="status">
                      <BadgeCheck size={38} />
                      <h3>{t(`coordinatorLifecycle.success.${lifecycleWizard.action}`)}</h3>
                      <p>{t("coordinatorLifecycle.success.auditRecorded")}</p>
                    </div>
                  ) : lifecycleWizard.action === "activate" && lifecycleWizard.step === 0 ? (
                    <div className="coordinator-lifecycle-checklist">
                      <div data-ready={Boolean(selectedProfile.coordinator.mobileVerifiedAt)}><BadgeCheck size={19} /><span><strong>{t("coordinatorLifecycle.validation.mobile")}</strong><small>{selectedProfile.coordinator.mobileVerifiedAt ? t("coordinatorLifecycle.validation.ready") : t("coordinatorLifecycle.validation.missing")}</small></span></div>
                      <div data-ready={Boolean(selectedProfile.geography)}><MapPin size={19} /><span><strong>{t("coordinatorLifecycle.validation.geography")}</strong><small>{selectedProfile.geography?.path.join(" › ") ?? t("coordinatorLifecycle.validation.missing")}</small></span></div>
                      <div data-ready><GitBranch size={19} /><span><strong>{t("coordinatorLifecycle.validation.manager")}</strong><small>{selectedProfile.manager?.fullName ?? t("coordinatorLifecycle.validation.noManager")}</small></span></div>
                    </div>
                  ) : lifecycleWizard.action === "transfer" && lifecycleWizard.step === 0 ? (
                    <Field label={t("coordinatorLifecycle.transfer.manager")}>
                      <select value={lifecycleWizard.managerId} onChange={(event) => setLifecycleWizard({ ...lifecycleWizard, managerId: event.target.value })}>
                        <option value="">{t("coordinatorLifecycle.transfer.noManager")}</option>
                        {snapshot.coordinators
                          .filter((item) => item.id !== selectedProfile.coordinator.id && roleRank[item.role] > roleRank[selectedProfile.coordinator.role])
                          .map((item) => <option key={item.id} value={item.id}>{item.fullName} · {t(`coordinatorProfile.roles.${item.role}`)}</option>)}
                      </select>
                    </Field>
                  ) : lifecycleWizard.action === "transfer" && lifecycleWizard.step === 1 ? (
                    <Field label={t("coordinatorLifecycle.transfer.geography")}>
                      <select value={lifecycleWizard.geographyId} onChange={(event) => setLifecycleWizard({ ...lifecycleWizard, geographyId: event.target.value })}>
                        {snapshot.geographies
                          .filter((geography) => geography.level === getCoordinatorRoleLevel(selectedProfile.coordinator.role))
                          .map((geography) => <option key={geography.id} value={geography.id}>{geography.path.join(" › ")}</option>)}
                      </select>
                    </Field>
                  ) : lifecycleWizard.action === "transfer" && lifecycleWizard.step === 2 ? (
                    <fieldset className="coordinator-lifecycle-campaign-options">
                      <legend>{t("coordinatorLifecycle.transfer.campaigns")}</legend>
                      {campaigns.length ? campaigns.map((campaign) => (
                        <label key={campaign.id}>
                          <input type="checkbox" checked={lifecycleWizard.campaignIds.includes(campaign.id)} onChange={(event) => setLifecycleWizard({
                            ...lifecycleWizard,
                            campaignIds: event.target.checked
                              ? [...lifecycleWizard.campaignIds, campaign.id]
                              : lifecycleWizard.campaignIds.filter((id) => id !== campaign.id)
                          })} />
                          <span><strong>{campaign.title}</strong><small>{t(`coordinatorProfile.campaignStatuses.${campaign.status.toLowerCase()}`)}</small></span>
                        </label>
                      )) : <p>{t("coordinatorLifecycle.transfer.noCampaigns")}</p>}
                    </fieldset>
                  ) : (lifecycleWizard.action === "suspend" || lifecycleWizard.action === "archive") && lifecycleWizard.step === 0 ? (
                    <Field label={t(`coordinatorLifecycle.${lifecycleWizard.action}.reason`)}>
                      <textarea autoFocus rows={4} maxLength={500} value={lifecycleWizard.reason} onChange={(event) => setLifecycleWizard({ ...lifecycleWizard, reason: event.target.value })} />
                      <small>{t("coordinatorLifecycle.wizard.reasonAuditNote")}</small>
                      {lifecycleWizard.action === "archive" && selectedProfile.directReports.length > 0 && <span className="field-error">{t("coordinatorLifecycle.archive.directReportsBlock")}</span>}
                    </Field>
                  ) : lifecycleWizard.step === lifecycleWizardSteps(lifecycleWizard.action).length - 2 ? (
                    <div className="coordinator-lifecycle-confirmation">
                      <AlertCircle size={30} />
                      <h3>{t(`coordinatorLifecycle.confirmation.${lifecycleWizard.action}`)}</h3>
                      <dl>
                        <div><dt>{t("coordinatorLifecycle.confirmation.coordinator")}</dt><dd>{selectedProfile.coordinator.fullName}</dd></div>
                        <div><dt>{t("coordinatorLifecycle.card.currentStatus")}</dt><dd>{t(`coordinatorLifecycle.stages.${selectedLifecycle.currentStage}`)}</dd></div>
                        {lifecycleWizard.action === "transfer" && <div><dt>{t("coordinatorLifecycle.transfer.geography")}</dt><dd>{snapshot.geographies.find((item) => item.id === lifecycleWizard.geographyId)?.path.join(" › ") ?? t("coordinatorLifecycle.notRecorded")}</dd></div>}
                      </dl>
                    </div>
                  ) : (
                    <div className="coordinator-lifecycle-review">
                      <BadgeCheck size={30} />
                      <h3>{t(`coordinatorLifecycle.review.${lifecycleWizard.action}`)}</h3>
                      <p>{t("coordinatorLifecycle.review.serverValidation")}</p>
                    </div>
                  )}
                  {lifecycleWizard.error && <p className="error-message" role="alert">{lifecycleWizard.error}</p>}
                </div>

                <footer className="coordinator-lifecycle-dialog-actions">
                  {lifecycleWizard.complete ? (
                    <>
                      {lifecycleWizard.action === "suspend" && (
                        <button className="secondary-button" type="button" onClick={() => openLifecycleWizard("reactivate", selectedProfile.coordinator)}>{t("coordinatorLifecycle.wizard.undo")}</button>
                      )}
                      <button className="primary-button" type="button" onClick={() => setLifecycleWizard(null)}>{t("coordinatorLifecycle.wizard.done")}</button>
                    </>
                  ) : (
                    <>
                      <button className="secondary-button" type="button" disabled={lifecycleWizard.processing} onClick={() => lifecycleWizard.step > 0 ? setLifecycleWizard({ ...lifecycleWizard, step: lifecycleWizard.step - 1, error: "" }) : setLifecycleWizard(null)}>
                        {lifecycleWizard.step > 0 ? t("coordinatorLifecycle.wizard.back") : t("coordinatorLifecycle.wizard.cancel")}
                      </button>
                      <button className={lifecycleWizard.action === "archive" ? "danger-button" : "primary-button"} type="button" disabled={lifecycleWizard.processing || !canAdvanceLifecycleWizard()} onClick={() => void advanceLifecycleWizard()}>
                        {lifecycleWizard.processing ? t("coordinatorLifecycle.wizard.processing") : lifecycleWizard.step === lifecycleWizardSteps(lifecycleWizard.action).length - 2 ? t("coordinatorLifecycle.wizard.confirm") : t("coordinatorLifecycle.wizard.continue")}
                      </button>
                    </>
                  )}
                </footer>
              </section>
            </div>
          )}
        </div>
      )}

      {view === "roles" && (
        <OrganiseRoleGovernancePanel
          key={JSON.stringify([getCurrentWorkspaceId(), activeCampaign?.id ?? null])}
          activeCampaign={activeCampaign}
          language={(language === "hi" || language === "or" ? language : "en")}
        />
      )}

      {view === "tree" && (
        <div className="coordinator-view-panel" id="coordinator-tree-panel" role="tabpanel">
          <Panel title={say("Reporting hierarchy")} icon={<GitBranch />}>
            <p className="coordinator-section-intro">{say("Who reports to whom, from the top down.")}</p>
            {reportingTree.length === 0 ? (
              <div className="empty-state compact-empty"><span className="coordinator-state-icon" aria-hidden="true"><GitBranch size={26} /></span><h3>{say("Nobody reports to anyone yet")}</h3><p>{say("Open a coordinator and choose who they report to.")}</p></div>
            ) : (
              <ul className="coordinator-tree" role="tree" aria-label={here("Coordinator reporting hierarchy")} {...(language === "en" ? {} : { "aria-label": say("Who reports to whom") })}>
                {reportingTree.map((node) => <CoordinatorTreeBranch key={node.coordinator.id} node={node} onOpenProfile={(coordinator) => void showProfilePhoto(coordinator)} />)}
              </ul>
            )}
          </Panel>
        </div>
      )}

      {view === "activity" && (
        <div className="coordinator-view-panel" id="coordinator-activity-panel" role="tabpanel">
          <Panel title={say("Coordinator activity log")} icon={<Activity />}>
            {snapshot.activity.length === 0 ? (
              <div className="empty-state compact-empty"><span className="coordinator-state-icon" aria-hidden="true"><Activity size={26} /></span><h3>{say("Nothing has happened yet")}</h3><p>{say("Every change to the team is listed here.")}</p></div>
            ) : (
              <div className="activity-list coordinator-activity-list">
                {snapshot.activity.map((entry) => {
                  const coordinator = entry.coordinatorId ? snapshot.coordinators.find((item) => item.id === entry.coordinatorId) : undefined;
                  return (
                    <article className="activity-card" key={entry.id}>
                      <div><strong>{t(`coordinatorProfile.activity.actions.${entry.action.replace("coordinator.", "")}`)}</strong><span>{coordinator?.fullName ?? say("Your team")}</span></div>
                      <time>{formatWhen(language, entry.createdAt)}</time>
                    </article>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      )}

      {snapshot.canManage && !draft && (
        <button className="coordinator-fab" type="button" onClick={openCreateForm} aria-label={say("Create coordinator")}>
          <Plus size={22} /> <span>{say("Create coordinator")}</span>
        </button>
      )}
    </section>
  );
}

function OrganiseRoleGovernancePanel({
  activeCampaign,
  language
}: {
  activeCampaign?: Campaign;
  language: "en" | "hi" | "or";
}) {
  const { t } = useTranslation();
  const at = language === "hi" ? 1 : language === "or" ? 2 : 0;
  const say = (...words: [en: string, hi: string, or: string]) => words[at];
  const roleName = (role: string) => role === "coordinator" ? say("Coordinator", "समन्वयक", "ସଂଯୋଜକ") : say("Volunteer", "स्वयंसेवक", "ସ୍ୱେଚ୍ଛାସେବୀ");
  /** The server's own sentence where it wrote one for people; otherwise what to do next. */
  const told = (failure: unknown, en: string, hi: string, or: string) => failure instanceof Error && /\s/.test(failure.message) && !/function|schema|column|fetch/i.test(failure.message) ? failure.message : say(en, hi, or);
  const [roleSnapshot, setRoleSnapshot] = useState<RoleManagementSnapshot | null>(null);
  const [eligibility, setEligibility] = useState<(RoleEligibilitySnapshotResult & { invitationId?: string }) | null>(null);
  const [targetRole, setTargetRole] = useState<"volunteer" | "coordinator">("volunteer");
  const [invitationId, setInvitationId] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const roleService = useMemo(() => {
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
    if (!url || !key) return null;
    return createSupabaseRoleManagementService(getVoiceupSupabaseClient(url, key));
  }, []);

  const campaignId = activeCampaign?.id ?? "";
  const workspaceId = getCurrentWorkspaceId() || "default";
  const scope = JSON.stringify([workspaceId, campaignId, targetRole]);
  const currentView = useRef({ scope });
  const snapshotRequest = useRef(0);
  const qualificationRequest = useRef(0);
  const applicationSubmission = useRef<object | null>(null);
  const availableInvitations = (roleSnapshot?.invitations ?? []).filter(item =>
    item.workspace_id === workspaceId && item.campaign_id === campaignId && item.role_id === targetRole
    && item.status === "accepted" && !item.revoked_at && !item.consumed_by_application_id
    && typeof item.invitation_id === "string" && typeof item.jurisdiction_id === "string"
    && Array.isArray(item.jurisdiction_path) && item.jurisdiction_path.length > 0
    && item.jurisdiction_path.every(part => typeof part === "string" && part.trim())
    && typeof item.expires_at === "string" && Date.parse(item.expires_at) > Date.now()
  );
  if (currentView.current.scope !== scope) currentView.current = { scope };
  useEffect(() => () => { currentView.current = { scope }; }, []);

  async function refreshRoles() {
    if (!roleService || !campaignId) return;
    const origin = currentView.current;
    const request = ++snapshotRequest.current;
    setBusy(true);
    setErrorMessage("");
    try {
      const next = await roleService.loadSnapshot(workspaceId, campaignId);
      if (currentView.current !== origin || snapshotRequest.current !== request) return;
      setRoleSnapshot(next);
    } catch (err) {
      if (currentView.current !== origin || snapshotRequest.current !== request) return;
      setErrorMessage(told(err, "The requests could not be read. Check your connection and try again.", "अनुरोध पढ़े नहीं जा सके। अपना इंटरनेट देखकर फिर कोशिश करें।", "ଅନୁରୋଧ ପଢ଼ିହେଲା ନାହିଁ। ଆପଣଙ୍କ ଇଣ୍ଟରନେଟ୍ ଦେଖି ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"));
    } finally {
      if (currentView.current === origin && snapshotRequest.current === request) setBusy(false);
    }
  }

  useEffect(() => {
    setRoleSnapshot(null);
    setEligibility(null);
    setInvitationId("");
    setStatusMessage("");
    setErrorMessage("");
    void refreshRoles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId, workspaceId, targetRole]);

  async function evaluateQualification() {
    if (!roleService || !activeCampaign) return;
    const origin = currentView.current;
    const request = ++qualificationRequest.current;
    setBusy(true);
    setEligibility(null);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const selectedInvitation = availableInvitations.find(item => item.invitation_id === invitationId);
      if (invitationId && !selectedInvitation) {
        setEligibility(null);
        setErrorMessage(t("organiseAccess.invitationUnavailable"));
        return;
      }
      const jurId = selectedInvitation ? String(selectedInvitation.jurisdiction_id) : activeCampaign.country?.trim();
      if (!jurId) {
        setEligibility(null);
        setErrorMessage(t("organiseAccess.campaignCountryRequired"));
        return;
      }
      const jurPath = selectedInvitation
        ? (selectedInvitation.jurisdiction_path as string[])
        : [jurId, activeCampaign.state, activeCampaign.district].filter((label): label is string => Boolean(label));
      const result = await roleService.computeEligibilitySnapshot({
        workspaceId,
        campaignId: activeCampaign.id,
        roleId: targetRole,
        jurisdictionId: jurId,
        jurisdictionPath: jurPath,
        ...(selectedInvitation ? { invitationId } : {})
      });
      if (currentView.current !== origin || qualificationRequest.current !== request) return;
      setEligibility({ ...result, invitationId: selectedInvitation ? invitationId : undefined });
      setStatusMessage(
        result.eligible
          ? `${say("You can ask for this role.", "आप यह भूमिका माँग सकते हैं।", "ଆପଣ ଏହି ଭୂମିକା ମାଗିପାରିବେ।")} (${result.qualificationCount}/${result.qualificationRequired})`
          : `${say("Not yet. More people have to sign through you first.", "अभी नहीं। पहले आपके ज़रिए और लोगों को हस्ताक्षर करना होगा।", "ଏପର୍ଯ୍ୟନ୍ତ ନୁହେଁ। ପ୍ରଥମେ ଆପଣଙ୍କ ମାଧ୍ୟମରେ ଆଉ ଲୋକ ଦସ୍ତଖତ କରିବା ଦରକାର।")} (${result.qualificationCount}/${result.qualificationRequired})`
      );
    } catch (err) {
      if (currentView.current !== origin || qualificationRequest.current !== request) return;
      setErrorMessage(told(err, "This could not be checked. Try again.", "यह जाँचा नहीं जा सका। फिर कोशिश करें।", "ଏହା ଯାଞ୍ଚ ହୋଇପାରିଲା ନାହିଁ। ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"));
    } finally {
      if (currentView.current === origin && qualificationRequest.current === request) setBusy(false);
    }
  }

  async function submitApplication() {
    if (!roleService || !eligibility?.eligibilitySnapshotId || !eligibility.eligible) return;
    if (invitationId !== (eligibility.invitationId ?? "") ||
      (invitationId && !availableInvitations.some(item => item.invitation_id === invitationId))) {
      setEligibility(null);
      setErrorMessage(t("organiseAccess.invitationUnavailable"));
      return;
    }
    if (!Number.isFinite(Date.parse(eligibility.validUntil)) || Date.parse(eligibility.validUntil) <= Date.now()) {
      setEligibility(null);
      setErrorMessage(t("organiseAccess.qualificationExpired"));
      return;
    }
    const origin = currentView.current;
    if (applicationSubmission.current === origin) return;
    applicationSubmission.current = origin;
    setBusy(true);
    setErrorMessage("");
    try {
      await roleService.submitApplication({
        eligibilitySnapshotId: eligibility.eligibilitySnapshotId,
        ...(eligibility.invitationId ? { invitationId: eligibility.invitationId } : {}),
        operationId: crypto.randomUUID()
      });
      if (currentView.current !== origin) return;
      setEligibility(null);
      setStatusMessage(say("Sent. Someone else in the team decides on it.", "भेजा गया। टीम का कोई और सदस्य इस पर फ़ैसला करेगा।", "ପଠାଗଲା। ଦଳର ଅନ୍ୟ ଜଣେ ଏହା ଉପରେ ନିଷ୍ପତ୍ତି ନେବେ।"));
      await refreshRoles();
    } catch (err) {
      if (currentView.current !== origin) return;
      setErrorMessage(told(err, "The request was not sent. Try again.", "अनुरोध नहीं भेजा गया। फिर कोशिश करें।", "ଅନୁରୋଧ ପଠାଗଲା ନାହିଁ। ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"));
    } finally {
      if (applicationSubmission.current === origin) applicationSubmission.current = null;
      if (currentView.current === origin) setBusy(false);
    }
  }

  function toRoleApplication(raw: Record<string, unknown>): RoleApplication {
    const jPath = Array.isArray(raw.jurisdiction_path)
      ? raw.jurisdiction_path.map((v) => String(v))
      : [String(raw.jurisdiction_id ?? "IN")];
    return {
      id: String(raw.application_id ?? ""),
      roleId: String(raw.role_id ?? "volunteer"),
      applicantAccountId: String(raw.applicant_account_id ?? ""),
      scope: {
        tenantId: String(raw.tenant_id ?? workspaceId),
        workspaceId: String(raw.workspace_id ?? workspaceId),
        campaignId: String(raw.campaign_id ?? campaignId),
        jurisdictionId: String(raw.jurisdiction_id ?? "IN"),
        jurisdictionPath: jPath
      },
      status: String(raw.status ?? "submitted") as RoleApplicationStatus,
      policyId: String(raw.policy_id ?? "campaignos-organise"),
      policyVersion: Number(raw.policy_version ?? 1),
      eligibilityEvidenceIds: [],
      submittedAt: String(raw.submitted_at ?? ""),
      reviewDueAt: String(raw.review_due_at ?? ""),
      expiresAt: String(raw.expires_at ?? ""),
      version: Number(raw.version ?? 1),
      decisionReason: typeof raw.decision_reason === "string" ? raw.decision_reason : undefined
    };
  }

  return (
    <div className="coordinator-view-panel" id="coordinator-roles-panel" role="tabpanel">
      <Panel title={say("Roles and requests", "भूमिकाएँ और अनुरोध", "ଭୂମିକା ଓ ଅନୁରୋଧ")} icon={<ShieldCheck />}>
        {!activeCampaign ? (
          <p>{say("Choose a campaign at the top to see who asked for a role and who has one.", "किसने भूमिका माँगी और किसके पास है, यह देखने के लिए ऊपर अभियान चुनें।", "କିଏ ଭୂମିକା ମାଗିଲେ ଓ କାହା ପାଖରେ ଅଛି ଦେଖିବାକୁ ଉପରେ ଅଭିଯାନ ବାଛନ୍ତୁ।")}</p>
        ) : (
          <div className="page-stack">
            <div className="action-row">
              <label>
                {say("Role", "भूमिका", "ଭୂମିକା")}
                <select value={targetRole} onChange={(e) => {
                  currentView.current = { scope: "invalidated" };
                  setEligibility(null);
                  setStatusMessage("");
                  setErrorMessage("");
                  setTargetRole(e.target.value as "volunteer" | "coordinator");
                }}>
                  <option value="volunteer">{roleName("volunteer")}</option>
                  <option value="coordinator">{roleName("coordinator")}</option>
                </select>
              </label>
              {(availableInvitations.length > 0 || invitationId) && <label>
                {t("organiseAccess.useInvitation")}
                <select value={invitationId} disabled={busy} onChange={event => {
                  qualificationRequest.current += 1;
                  setInvitationId(event.target.value);
                  setEligibility(null);
                  setStatusMessage("");
                  setErrorMessage("");
                }}>
                  <option value="">{t("organiseAccess.withoutInvitation")}</option>
                  {availableInvitations.map(item => <option key={String(item.invitation_id)} value={String(item.invitation_id)}>
                    {(item.jurisdiction_path as string[]).join(" / ")}
                  </option>)}
                </select>
              </label>}
              <button type="button" className="secondary-button" disabled={busy || !roleService} onClick={() => void evaluateQualification()}>
                {say("Check qualification", "योग्यता जाँचें", "ଯୋଗ୍ୟତା ଯାଞ୍ଚ କରନ୍ତୁ")}
              </button>
              <button type="button" className="primary-button" disabled={busy || !eligibility?.eligible} onClick={() => void submitApplication()}>
                {say("Apply for role", "भूमिका माँगें", "ଭୂମିକା ମାଗନ୍ତୁ")}
              </button>
              <button type="button" className="secondary-button" disabled={busy || !roleService} onClick={() => void refreshRoles()}>
                {say("Refresh", "ताज़ा करें", "ସତେଜ କରନ୍ତୁ")}
              </button>
            </div>
            {eligibility && (
              <p role="status">
                {say("Your details", "आपका विवरण", "ଆପଣଙ୍କ ବିବରଣୀ")}: {eligibility.profileComplete ? say("complete", "पूरा", "ସମ୍ପୂର୍ଣ୍ଣ") : say("not complete", "अधूरा", "ଅସମ୍ପୂର୍ଣ୍ଣ")}. {say("People who signed through you", "आपके ज़रिए हस्ताक्षर करने वाले", "ଆପଣଙ୍କ ମାଧ୍ୟମରେ ଦସ୍ତଖତ କରିଥିବା ଲୋକ")}: {eligibility.qualificationCount} / {eligibility.qualificationRequired}
              </p>
            )}
            {statusMessage && <p role="status">{statusMessage}</p>}
            {errorMessage && (
              <div role="alert" className="panel">
                <p>{errorMessage}</p>
                <button type="button" className="secondary-button" onClick={() => void refreshRoles()}>{say("Try again", "फिर कोशिश करें", "ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ")}</button>
              </div>
            )}
            {roleSnapshot && roleService && activeCampaign && <InvitePeople key={targetRole} service={roleService} snapshot={roleSnapshot} workspaceId={workspaceId} campaign={activeCampaign} role={targetRole} onChanged={refreshRoles} />}
            {roleSnapshot && roleSnapshot.applications.length === 0 && roleSnapshot.assignments.length === 0 && <p>{say("Nobody has asked for a role in this campaign yet.", "इस अभियान में अभी किसी ने भूमिका नहीं माँगी।", "ଏହି ଅଭିଯାନରେ ଏପର୍ଯ୍ୟନ୍ତ କେହି ଭୂମିକା ମାଗିନାହାନ୍ତି।")}</p>}
            <div className="v-work">
              {(roleSnapshot?.applications ?? []).map((raw) => {
                const app = toRoleApplication(raw);
                return (
                  <div className="panel" key={app.id}>
                    <strong>{roleName(app.roleId)}, {app.scope.jurisdictionId}</strong>
                    <RoleApplicantStatus
                      application={app}
                      locale={language}
                      onWithdraw={async (applicationId) => {
                        if (!roleService) return;
                        const origin = currentView.current;
                        try {
                          await roleService.withdrawApplication({
                            applicationId,
                            expectedVersion: app.version,
                            reason: "Withdrawn by applicant",
                            operationId: crypto.randomUUID()
                          });
                          if (currentView.current !== origin) return;
                          setStatusMessage(say("The request was taken back.", "अनुरोध वापस लिया गया।", "ଅନୁରୋଧ ଫେରାଗଲା।"));
                          await refreshRoles();
                        } catch (err) {
                          if (currentView.current !== origin) return;
                          setErrorMessage(told(err, "The request could not be taken back. Try again.", "अनुरोध वापस नहीं लिया जा सका। फिर कोशिश करें।", "ଅନୁରୋଧ ଫେରାଇହେଲା ନାହିଁ। ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"));
                        }
                      }}
                    />
                    {["submitted", "under_review", "more_information_required"].includes(app.status) && (
                      <RoleReviewerDecision
                        application={app}
                        locale={language}
                        onDecision={async (applicationId, decision, reason) => {
                          if (!roleService) return;
                          const origin = currentView.current;
                          try {
                            let snapshotId = typeof raw.eligibility_snapshot_id === "string"
                              ? raw.eligibility_snapshot_id
                              : undefined;
                            if (decision === "approved") {
                              const fresh = await roleService.revalidateApplicationEligibility(applicationId);
                              if (currentView.current !== origin) return;
                              if (!fresh.eligible) {
                                setErrorMessage(say("This person no longer meets the conditions for the role, so it cannot be approved now.", "यह व्यक्ति अब इस भूमिका की शर्तें पूरी नहीं करता, इसलिए अभी मंज़ूरी नहीं दी जा सकती।", "ଏହି ବ୍ୟକ୍ତି ଆଉ ଭୂମିକାର ସର୍ତ୍ତ ପୂରଣ କରୁନାହାନ୍ତି, ତେଣୁ ଏବେ ଅନୁମୋଦନ ହୋଇପାରିବ ନାହିଁ।"));
                                return;
                              }
                              snapshotId = fresh.eligibilitySnapshotId;
                            }
                            await roleService.decideApplication({
                              applicationId,
                              expectedVersion: app.version,
                              decision,
                              reason,
                              currentEligibilitySnapshotId: snapshotId,
                              assignmentId: decision === "approved" ? crypto.randomUUID() : undefined,
                              operationId: crypto.randomUUID()
                            });
                            if (currentView.current !== origin) return;
                            setStatusMessage(say("The decision was saved.", "फ़ैसला सहेजा गया।", "ନିଷ୍ପତ୍ତି ସାଇତାଗଲା।"));
                            await refreshRoles();
                          } catch (err) {
                            if (currentView.current !== origin) return;
                            setErrorMessage(told(err, "The decision was not accepted. You may not decide on your own request.", "फ़ैसला स्वीकार नहीं हुआ। आप अपने ही अनुरोध पर फ़ैसला नहीं कर सकते।", "ନିଷ୍ପତ୍ତି ଗ୍ରହଣ ହେଲା ନାହିଁ। ଆପଣ ନିଜ ଅନୁରୋଧ ଉପରେ ନିଷ୍ପତ୍ତି ନେଇପାରିବେ ନାହିଁ।"));
                          }
                        }}
                      />
                    )}
                  </div>
                );
              })}
              {(roleSnapshot?.assignments ?? []).map((assign) => {
                const id = String(assign.assignment_id ?? "");
                const status = String(assign.status ?? "");
                const version = Number(assign.version ?? 1);
                return (
                  <div className="panel" key={id}>
                    <strong>{roleName(String(assign.role_id ?? ""))}, {String(assign.jurisdiction_id ?? "")}</strong>
                    <p>{status === "active" ? say("Has this role now", "अभी यह भूमिका है", "ଏବେ ଏହି ଭୂମିକା ଅଛି") : say("Had this role earlier", "पहले यह भूमिका थी", "ପୂର୍ବରୁ ଏହି ଭୂମିକା ଥିଲା")}</p>
                    {status === "active" && roleService && (
                      <button
                        type="button"
                        className="danger-button"
                        onClick={async () => {
                          const origin = currentView.current;
                          try {
                            await roleService.revokeAssignment({
                              assignmentId: id,
                              expectedVersion: version,
                              reason: "Revoked by reviewer",
                              operationId: crypto.randomUUID()
                            });
                            if (currentView.current !== origin) return;
                            setStatusMessage(say("The role was taken back.", "भूमिका वापस ली गई।", "ଭୂମିକା ଫେରାଗଲା।"));
                            await refreshRoles();
                          } catch (err) {
                            if (currentView.current !== origin) return;
                            setErrorMessage(told(err, "The role could not be taken back. Try again.", "भूमिका वापस नहीं ली जा सकी। फिर कोशिश करें।", "ଭୂମିକା ଫେରାଇହେଲା ନାହିଁ। ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"));
                          }
                        }}
                      >
                        {say("Take the role back", "भूमिका वापस लें", "ଭୂମିକା ଫେରାନ୍ତୁ")}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
