import { createWorkspaceAuthEventGuard } from "./workspaceAuthEventGuard";
import { workspaceHydrationDeadline } from "./workspaceHydration";
import { purgeGrowthExecutionStorage } from "./growth/commands/storage";
import { canonicalPublicSigningPhone } from "../supabase/functions/voiceup-public-signing/phone";
import type { CampaignStudioConfiguration, CampaignStudioEditorRevision, CampaignStudioEditorState } from "./campaignStudio/editor";

import { getVoiceupSupabaseClient } from "./voiceupSupabaseClient";
import { discoverAdministrativeAdmission, type AdministrativePortal, type AdministrativeAdmission } from "./businessOs/roles/administrativeContextClient";
import { discoverAdministrativeAdmissionOutcome } from "./businessOs/roles/administrativeAdmissionOutcome";
import { resolvePortalAdmission } from "./businessOs/roles/administrativeAdmissionResolution";
import { getSaasAdminPasswordRecoveryRedirectTo } from "./adminPasswordRecoveryRedirect";
import {
  normalizePublicCampaignSlug,
  publicCampaignSlugsMatch
} from "../supabase/functions/_shared/publicCampaignSlug";
import { getPublicCampaignUrl } from "./utils/links";
import type {
  AuditLogEntry,
  AuthorityRule,
  Campaign,
  CommercialPackage,
  ConfirmationQueueItem,
  IntegrationSettings,
  Organization,
  PaperCollectorVerificationStatus,
  PaperConsentHistoryEntry,
  ParticipationRequest,
  ParticipationRequestSubmission,
  PublicParticipationRequest,
  ScanReviewItem,
  Signer
} from "./types";
import type { LocationDeletions, LocationOverrideReferences, LocationOverrides } from "./geography";
import type {
  CoordinatorDraft,
  CoordinatorNetworkSnapshot,
  CoordinatorStatus
} from "./coordinators";
import { geographyForRole } from "./coordinators";
import { normalizeIndianPhone } from "./shared/deduplication/supporterIdentity";
import {
  evaluateSecureFieldUploadAccess,
  secureFieldUploadRoles,
  type CampaignAdminAssignment,
  type SecureFieldUploadAccess
} from "./secureFieldUploadAuth";
import {
  evaluateWorkspaceMembership,
  evaluateWorkspaceResourceAssignment,
  type WorkspaceMembershipStatus,
  type WorkspaceResourceAssignmentStatus
} from "./authorization/workspaceAccess";
import { readPublicSigningBackendError } from "./publicSigningJourney";
import type { LocationBrowserCatalogRequest } from "./businessOs/location/browser/LocationBrowserCatalogContract.ts";
import type { OnboardingOtpChannel, OnboardingOtpPolicy } from "./onboardingOtpPolicy";
import { selectAuthorizedLocationCatalogWorkspace } from "./businessOs/location/browser/WorkspaceCatalogAuthorization.ts";
import { createUnverifiedLocationReference } from "./businessOs/location/persistence/LocationReferenceGovernance.ts";
import {
  WorkspaceEditingContextCoordinator,
  WorkspaceEditingContextError,
  WorkspaceContextSaveQueue,
  type WorkspaceContextInvalidationReason,
  type WorkspaceEditingContext,
  type WorkspaceEditingIdentity
} from "./workspaceEditingContext";
import {
  reconcileWorkspaceSaveBaseline,
  type WorkspaceBaselineReconciliationResult
} from "./workspaceBaselineSync";
import {
  finalizeVerifiedWorkspaceLoad,
  resolveWorkspaceSelectionLifecycle,
  selectVerifiedVoiceupWorkspace,
  voiceupCustomerSessionWorkspaceStorageKey as customerSessionWorkspaceKey,
  voiceupWorkspaceSelectionChangedEvent as workspaceSelectionChangedEvent,
  voiceupWorkspaceSelectionStorageKey as customerWorkspaceKey,
  type WorkspaceSelectionLifecycleResolution,
} from "./workspaceSelectionLifecycle";

export interface VoiceupRemoteState {
  campaigns: Campaign[];
  signers: Signer[];
  authorities: AuthorityRule[];
  organization: Organization;
  activeCampaignId?: string;
  scanItems: ScanReviewItem[];
  locationOverrides: LocationOverrides;
  locationOverrideReferences?: LocationOverrideReferences;
  locationDeletions: LocationDeletions;
  auditLogs?: AuditLogEntry[];
  integrations?: IntegrationSettings;
  commercialPackages?: CommercialPackage[];
}

export interface VoiceupAccessContext {
  platformAdmin: boolean;
  workspaceMember: boolean;
  customerWorkspace: boolean;
  role: string;
  email: string;
  workspaceId: string;
}

export class WorkspaceSaveError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string
  ) {
    super(message);
    this.name = "WorkspaceSaveError";
  }
}

export interface PublicCampaignPayload {
  workspaceId?: string;
  campaign: Campaign;
  customLocations?: PublicCampaignCustomLocation[];
  organization?: Organization;
  authorities: AuthorityRule[];
  metrics: {
    total: number;
    verified: number;
    pending: number;
    duplicates: number;
    online: number;
    scanned: number;
    progress: number;
    digitalSupporters?: number;
    paperRecordsReceived?: number;
    paperRecordsDigitised?: number;
    paperRecordsPending?: number;
    verifiedSupporters?: number;
    activeGeographyCoverage?: number;
    coordinatorCounts?: {
      total: number;
      active: number;
    };
  };
}

export interface PublicCampaignCustomLocation {
  country: string;
  state?: string;
  district?: string;
  block?: string;
  panchayat?: string;
  village?: string;
  postalCode?: string;
}

export interface PublicCampaignJourney {
  supporterCode: string;
  displayName: string;
  campaignTitle: string;
  campaignSlug: string;
  publicCampaignUrl: string;
  joinedDate: string | null;
  state: string | null;
  district: string | null;
  status: "verified" | "pending";
  referralCount: number;
}

export type CampaignLocationLeafLevel =
  | "country"
  | "state"
  | "district"
  | "block"
  | "panchayat"
  | "village";

export interface CampaignLocationPath {
  country: string;
  state?: string;
  district?: string;
  block?: string;
  panchayat?: string;
  village?: string;
  postalCode?: string;
  locationReference?: import("./businessOs/location/persistence/PersistedLocationReference.ts").PersistedLocationReference | null;
}

export interface CampaignLocationRecord extends CampaignLocationPath {
  id: string;
  leafLevel: CampaignLocationLeafLevel;
  source: "campaign_manual" | "campaign_import";
  active: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignLocationScope {
  workspaceId: string;
  campaignId: string;
  campaignSlug: string;
}

/** A database-aggregated campaign policy path. It is not a canonical identity. */
export interface CampaignLocationHierarchyEntry extends CampaignLocationPath {
  leafLevel: CampaignLocationLeafLevel;
  verificationStatus: "unverified_custom";
  canonicalNodeId: null;
  officialCode: null;
}

export interface CampaignLocationSummary {
  active: number;
  inactive: number;
  configuredRows?: { active: number; inactive: number };
  levelsRepresented: number;
  coverage: {
    states: number;
    districts: number;
    blocks: number;
    panchayats: number;
    villages: number;
    pins: number;
  };
  distinctValues?: {
    states: number;
    districts: number;
    blocks: number;
    panchayats: number;
    villages: number;
    pins: number;
  };
  coverageSemantics?: "distinct_normalized_ancestry_paths";
  configurationVersion: number;
}

export class CampaignLocationApiError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "CampaignLocationApiError";
  }
}

export type PublicParticipationAction =
  | "save_draft"
  | "submit_support"
  | "resume_verified_supporter"
  | "update_profile"
  | "record_consents"
  | "read_participation_requests"
  | "submit_coordinator_application"
  | "sync_coordinator_application_state";

export interface SupporterAccountClaimGrant {
  token: string;
  expiresAt: string;
}

export type ParticipationReceiptStatus =
  | "sent"
  | "queued"
  | "failed"
  | "not_requested"
  | "unavailable";

export interface ParticipationReceiptResult {
  status: ParticipationReceiptStatus;
}

export interface PublicParticipationResult {
  outcome?: "screen_submission_received";
  action: PublicParticipationAction;
  signer: Signer | null;
  profile: Signer | null;
  supporterStatus: string;
  coordinatorApplicationStatus?: string;
  message: string;
  metrics: PublicCampaignPayload["metrics"];
  supporterAccountClaimGrant?: SupporterAccountClaimGrant;
  participationReceipt?: ParticipationReceiptResult;
}

export interface OtpRequestResult {
  challengeId: string;
  resendAfterSeconds: number;
  message: string;
  otp?: string;
  screenOtp?: string;
  verificationMethod?: "phone_otp" | "email_otp" | "whatsapp_otp" | "screen_otp";
  developmentOtp?: string;
}

export interface OtpVerifyResult {
  verified: boolean;
  verificationToken: string;
  verificationMethod?: "phone_otp" | "email_otp" | "whatsapp_otp" | "screen_otp";
  phoneOwnershipVerified?: boolean;
  emailOwnershipVerified?: boolean;
  whatsappOwnershipVerified?: boolean;
  customerSessionToken?: string;
  workspaceId?: string;
  message: string;
}

export type ScanApprovalResultCode =
  | "approval_completed"
  | "approval_already_completed"
  | "existing_supporter_returned"
  | "exact_phone_duplicate_blocked"
  | "verified_account_duplicate_blocked"
  | "verified_email_duplicate_blocked"
  | "conflicting_identity_blocked"
  | "same_source_row_blocked"
  | "already_approved"
  | "validation_failed"
  | "consent_missing"
  | "stale_review_version"
  | "unauthorized"
  | "review_item_not_found"
  | "system_error";

export interface ScanApprovalRpcResult {
  code: ScanApprovalResultCode;
  blocking: boolean;
  message: string;
  reviewItemId: string;
  supporterId?: string;
  matchedSupporterId?: string;
  collectorVerificationStatus?: PaperCollectorVerificationStatus;
  activationGrantId?: string;
  activationToken?: string;
  existingAccountRecognized?: boolean;
  alreadyLinked?: boolean;
  requiresReSigning?: boolean;
  queuedNotifications?: number;
  blockedNotifications?: number;
}

export interface PaperSupporterActivationResolution {
  valid: boolean;
  code?: string;
  status?: string;
  workspaceId?: string;
  campaignId?: string;
  campaignSlug?: string;
  campaignTitle?: string;
  supporterId?: string;
  supporterDisplayName?: string;
  paperApproved?: boolean;
  requiresReSigning?: boolean;
  existingAccountRecognized?: boolean;
  alreadyLinked?: boolean;
  approvedAt?: string;
}

export interface PaperSupporterActivationClaimResult {
  claimed: boolean;
  alreadyLinked: boolean;
  requiresReSigning: false;
  workspaceId?: string;
  campaignId?: string;
  supporterId?: string;
}

export interface ApproveScanReviewItemRequest {
  workspaceId: string;
  campaignId: string;
  reviewItemId: string;
  expectedVersion: number;
  uploadFingerprint: string;
  sourceReference: string;
  sourceRowFingerprint: string;
  approvalKey: string;
  reviewPayload: ScanReviewItem;
  supporterFields: ScanReviewItem["parsedSigner"] & Partial<Signer>;
  consent: {
    paperConsentRecorded: boolean;
    smsConsent: boolean;
    whatsappConsent: boolean;
    noOngoingCommunications: boolean;
    consentPurpose?: string;
    consentCapturedAt?: string;
    consentCapturedBy?: string;
    consentVersion?: string;
    consentTextSnapshot?: string;
    consentSource?: "paper_field_collection";
    consentHistory?: PaperConsentHistoryEntry[];
  };
}

export interface AuthoritativeFieldCollectionState {
  reviewItems: ScanReviewItem[];
  supporters: Signer[];
  auditLogs: AuditLogEntry[];
}

export interface CoordinatorOtpRequestResult {
  challengeId: string;
  resendAfterSeconds: number;
  message: string;
  developmentOtp?: string;
}

export interface CoordinatorOtpVerifyResult {
  verified: boolean;
  verificationToken: string;
  message: string;
}

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const fallbackWorkspaceId = (import.meta.env.VITE_VOICEUP_WORKSPACE_ID as string | undefined) || "default";
const customerSessionKey = "voiceup-customer-session-v1";

export const isBackendConfigured = Boolean(supabaseUrl && supabaseAnonKey);

const supabase = isBackendConfigured
  ? getVoiceupSupabaseClient(supabaseUrl!, supabaseAnonKey!)
  : null;

const workspaceEditingContexts = new WorkspaceEditingContextCoordinator();
let workspaceViewLease: { contextId: string; expiresAt: number; authorizationScope: string } | null = null;
let workspaceAuthPrincipal: string | null | undefined;
let workspaceAuthExpiresAt = 0;
const workspaceSaveQueue = new WorkspaceContextSaveQueue();
const workspaceContextInvalidationListeners = new Set<(reason: WorkspaceContextInvalidationReason) => void>();

let passwordRecoveryUserId = "";
const passwordRecoveryWaiters = new Set<(ready: boolean) => void>();

function setPasswordRecoverySession(userId: string): void {
  passwordRecoveryUserId = userId;
  for (const waiter of passwordRecoveryWaiters) waiter(Boolean(userId));
  passwordRecoveryWaiters.clear();
}

// Capture the one event that proves the current browser session came from a genuine
// Supabase recovery link. A normal SIGNED_IN or restored session never opens the reset gate.
const shouldInvalidateWorkspaceAuth = createWorkspaceAuthEventGuard();

if (supabase) {
  supabase.auth.onAuthStateChange((event, session) => {
    workspaceAuthPrincipal = session?.user?.id ?? null;
    workspaceAuthExpiresAt = session?.expires_at ? session.expires_at * 1000 : 0;
    if (event === "PASSWORD_RECOVERY" && session?.user?.id) {
      setPasswordRecoverySession(session.user.id);
    } else if (event === "SIGNED_OUT") {
      setPasswordRecoverySession("");
    }
    if (shouldInvalidateWorkspaceAuth(event, session)) {
      invalidateWorkspaceEditingContext("authentication_changed");
    }
  });
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.storageArea !== window.localStorage) return;
    if (event.key === customerSessionKey || event.key === customerSessionWorkspaceKey) {
      invalidateWorkspaceEditingContext("customer_session_changed");
    } else if (event.key === customerWorkspaceKey) {
      invalidateWorkspaceEditingContext("workspace_selection_changed");
    }
  });
  window.addEventListener(workspaceSelectionChangedEvent, () => {
    invalidateWorkspaceEditingContext("workspace_selection_changed");
  });
}

/** Shared Supabase transport for opt-in GauPoints read-only RPCs. */
export function getGauPointsClient() {
  return supabase;
}

/** Reuses the one authenticated VoiceUp client for the platform catalog RPC. */
export function getPlatformCampaignCatalogClient() {
  return requireSupabase();
}

export const isSupabaseAuthAvailable = Boolean(supabase);
export const isSupabaseStorageAvailable = Boolean(supabase);

/** Portal discovery only; does not grant workspace or resource access. */
export async function loadAdministrativeAdmission(portal: AdministrativePortal): Promise<AdministrativeAdmission | null> {
  try {
    const client = requireSupabase();
    return await discoverAdministrativeAdmission(portal, (name, options) =>
      client.functions.invoke<unknown>(name, options)
    );
  } catch {
    return null;
  }
}

export async function loadPortalAdmission(
  portal: AdministrativePortal,
  accountId: string
): Promise<AdministrativeAdmission | null> {
  return resolvePortalAdmission(portal, accountId, {
    discoverOutcome: async (requested) => {
      try {
        const client = requireSupabase();
        return await discoverAdministrativeAdmissionOutcome(requested, (name, options) =>
          client.functions.invoke<unknown>(name, options)
        );
      } catch {
        return { outcome: "unavailable" };
      }
    },
    getVerifiedAccountId: async () => (await getCurrentAuthUser())?.id ?? null,
    isPlatformOwner: async () => (await getAuthContext()).platformAdmin === true
  });
}

export const administrativeAdmissionDependencies = {
  getAccountId: async (): Promise<string | null> => (await getCurrentAuthUser())?.id ?? null,
  discover: loadPortalAdmission
};

function requireSupabase() {
  if (!supabase) throw new Error("Supabase is not configured.");
  return supabase;
}

function createId(prefix: string) {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const random = Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${prefix}-${Date.now()}-${random}`;
}

function createSecureToken(prefix: string) {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const random = Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${random}`;
}

function slugifyValue(value: string) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "voice-campaign";
}

function toTitleCase(value: string) {
  return String(value || "")
    .trim()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ") || "New Voiceup Campaign";
}

function inferGoal(goalText: string) {
  const numberMatch = String(goalText || "").replace(/,/g, "").match(/\d{2,}/);
  if (!numberMatch) return 100;
  const parsed = Number(numberMatch[0]);
  if (!Number.isFinite(parsed)) return 100;
  return Math.min(Math.max(parsed, 25), 1000000);
}

function inferCategory(text: string): Campaign["category"] {
  const normalized = String(text || "").toLowerCase();
  if (/cow|forest|tree|river|water|pollution|climate|animal|environment/.test(normalized)) return "Environment";
  if (/school|student|college|education|teacher/.test(normalized)) return "Education";
  if (/blood|health|hospital|doctor|medicine|clinic/.test(normalized)) return "Health";
  if (/road|bus|train|traffic|transport|metro/.test(normalized)) return "Transport";
  if (/house|housing|rent|slum|apartment/.test(normalized)) return "Housing";
  return "Civic";
}

function addDaysIso(days: number) {
  return new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
}

function normalizePhone(value: string) {
  return String(value || "").replace(/[^\d+]/g, "");
}

function isValidPublicPhone(value: string) {
  return /^[0-9]{8,15}$/.test(normalizePhone(value).replace(/\D/g, ""));
}

function asInvokeRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object") return null;
  return value as Record<string, unknown>;
}

function extractReturnedOtp(payload: unknown): string | undefined {
  const records: Array<Record<string, unknown> | null> = [asInvokeRecord(payload)];
  const root = asInvokeRecord(payload);
  if (root?.data) records.push(asInvokeRecord(root.data));
  if (typeof payload === "string") {
    try {
      records.push(asInvokeRecord(JSON.parse(payload)));
    } catch {
      /* ignore malformed invoke body */
    }
  }
  for (const record of records) {
    if (!record) continue;
    for (const key of ["otp", "developmentOtp"]) {
      const digits = String(record[key] ?? "").replace(/\D/g, "");
      if (/^\d{4,8}$/.test(digits)) return digits;
    }
  }
  return undefined;
}

async function readClonedInvokeJson(
  response: { clone?: () => { json?: () => Promise<unknown> } } | undefined
) {
  try {
    return await response?.clone?.()?.json?.();
  } catch {
    return undefined;
  }
}

function trustedPublicError(
  error: { message: string; code?: string } | null,
  fallbackMessage: string
) {
  if (error?.code && /^[a-z][a-z0-9_]{1,63}$/.test(error.code)) return error;
  return { message: fallbackMessage, code: "server_error" };
}

function hasDuplicateSigner(candidate: unknown, signers: Signer[], campaignId: string) {
  const input = (candidate ?? {}) as Record<string, unknown>;
  const email = String(input.email ?? "").trim().toLowerCase();
  const phone = normalizePhone(String(input.phone ?? ""));
  return signers.some((signer) => {
    if (signer.campaignId !== campaignId) return false;
    const signerEmail = String(signer.email ?? "").trim().toLowerCase();
    const signerPhone = normalizePhone(String(signer.phone ?? ""));
    return Boolean((email && signerEmail === email) || (phone && signerPhone === phone));
  });
}

function getCampaignMetrics(campaign: Campaign, signers: Signer[]): PublicCampaignPayload["metrics"] {
  const campaignSigners = signers.filter((signer) => signer.campaignId === campaign.id);
  const verified = campaignSigners.filter((signer) => signer.status === "verified").length;
  const pending = campaignSigners.filter((signer) => signer.status === "pending").length;
  const duplicates = campaignSigners.filter((signer) => signer.status === "duplicate").length;
  const online = campaignSigners.filter((signer) => signer.source === "online").length;
  const scanned = campaignSigners.filter((signer) => signer.source === "scan").length;
  const target = campaign.maxSignersAllowed > 0 ? campaign.maxSignersAllowed : campaign.goal;
  return {
    total: campaignSigners.length,
    verified,
    pending,
    duplicates,
    online,
    scanned,
    progress: target > 0 ? Math.min(Math.round((verified / target) * 100), 100) : 0
  };
}

function publicAuthoritiesForCampaign(state: VoiceupRemoteState, campaign: Campaign) {
  return Array.isArray(state.authorities)
    ? state.authorities.filter((authority) => {
        if (authority.category && authority.category !== "Any" && authority.category !== campaign.category) return false;
        if (authority.state && campaign.state && authority.state !== campaign.state) return false;
        if (authority.district && campaign.district && authority.district !== campaign.district) return false;
        return true;
      })
    : [];
}

interface WorkspaceStateSnapshot {
  state: VoiceupRemoteState | null;
  updatedAt: string | null;
  authorizationExpiresAt?: string | null;
  authorizationScope?: string;
}

interface WorkspaceSaveBaseline {
  serverState: VoiceupRemoteState | Record<string, unknown>;
  clientState: VoiceupRemoteState | Record<string, unknown>;
  updatedAt: string | null;
}

const workspaceSaveBaselines = new Map<string, WorkspaceSaveBaseline>();

export interface AuthorizedWorkspaceStateLoad {
  context: WorkspaceEditingContext;
  state: VoiceupRemoteState | null;
}

export function isWorkspaceEditingContextCurrent(context: WorkspaceEditingContext | null): boolean {
  return Boolean(context && workspaceEditingContexts.isCurrent(context)
    && readSelectedWorkspaceId() === context.workspaceId
    && workspaceViewLease?.contextId === context.contextId
    && Date.now() < workspaceViewLease.expiresAt
    && (context.authenticationKind !== "supabase" || (
      workspaceAuthPrincipal === context.principalId
      && (!workspaceAuthExpiresAt || Date.now() < workspaceAuthExpiresAt)
    )));
}

export function getWorkspaceHydrationDeadline(context: WorkspaceEditingContext): number {
  if (workspaceViewLease?.contextId !== context.contextId) return 0;
  return Math.min(workspaceViewLease.expiresAt,
    context.authenticationKind === "supabase" ? workspaceAuthExpiresAt || Infinity : Infinity);
}

/** Renew only authority; never replace unsaved workspace state during a background check. */
export async function revalidateWorkspaceHydration(context: WorkspaceEditingContext): Promise<void> {
  return coalesceBackendRead(`hydrate:proof:${backendAuthorizationGeneration}:${context.principalId}:${context.workspaceId}:${context.contextId}`, async () => {
  const lease = workspaceViewLease;
  const identity = await captureWorkspaceEditingIdentity(context.workspaceId);
  workspaceEditingContexts.requireCurrent(context, identity);
  const proof = await readWorkspaceSnapshotById(identity.workspaceId, identity.customerSessionToken);
  const completionIdentity = await captureWorkspaceEditingIdentity(context.workspaceId);
  workspaceEditingContexts.requireCurrent(context, completionIdentity);
  if (!lease || lease !== workspaceViewLease || !proof.authorizationScope
    || proof.authorizationScope !== lease.authorizationScope) {
    throw new WorkspaceEditingContextError("Workspace authorization changed.", "stale_context");
  }
  const expiresAt = workspaceHydrationDeadline(Date.now(), proof.authorizationExpiresAt);
  if (expiresAt <= Date.now()) throw new WorkspaceEditingContextError("Workspace authorization expired.", "invalid_identity");
  workspaceViewLease = { ...lease, expiresAt };
  }, 0);
}

export function subscribeWorkspaceEditingContextInvalidation(
  listener: (reason: WorkspaceContextInvalidationReason) => void
): () => void {
  workspaceContextInvalidationListeners.add(listener);
  return () => workspaceContextInvalidationListeners.delete(listener);
}

const INFLIGHT_BACKEND_READS = new Map<string, Promise<unknown>>();
const SHORT_BACKEND_READ_CACHE = new Map<string, { value: unknown; expiresAt: number }>();
const SHORT_READ_TTL_MS = 2_000;
let backendAuthorizationGeneration = 0;

function clearBackendReadCache(): void {
  INFLIGHT_BACKEND_READS.clear();
  SHORT_BACKEND_READ_CACHE.clear();
}

async function coalesceBackendRead<T>(
  key: string,
  loader: () => Promise<T>,
  ttlMs = SHORT_READ_TTL_MS
): Promise<T> {
  const cached = SHORT_BACKEND_READ_CACHE.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as T;
  }
  const existing = INFLIGHT_BACKEND_READS.get(key);
  if (existing) {
    return existing as Promise<T>;
  }
  const generation = backendAuthorizationGeneration;
  const promise = loader()
    .then((result) => {
      if (ttlMs > 0 && generation === backendAuthorizationGeneration) {
        SHORT_BACKEND_READ_CACHE.set(key, { value: result, expiresAt: Date.now() + ttlMs });
      }
      return result;
    })
    .finally(() => {
      if (INFLIGHT_BACKEND_READS.get(key) === promise) INFLIGHT_BACKEND_READS.delete(key);
    });
  INFLIGHT_BACKEND_READS.set(key, promise);
  return promise;
}

export function invalidateWorkspaceEditingContext(
  reason: WorkspaceContextInvalidationReason = "manual",
  notify = true
): void {
  workspaceEditingContexts.invalidate(reason);
  backendAuthorizationGeneration += 1;
  workspaceViewLease = null;
  workspaceSaveBaselines.clear();
  clearBackendReadCache();
  if (reason === "logout" || reason === "authentication_changed") {
    purgeGrowthExecutionStorage();
  }
  if (notify) {
    for (const listener of workspaceContextInvalidationListeners) listener(reason);
  }
}

export function discardWorkspaceEditingContext(context: WorkspaceEditingContext): void {
  if (workspaceEditingContexts.isCurrent(context)) {
    invalidateWorkspaceEditingContext("load_replaced", false);
  }
}

async function readWorkspaceSnapshotById(
  workspaceId: string,
  customerSessionToken: string
): Promise<WorkspaceStateSnapshot> {
  const client = requireSupabase();
  const { data, error, response } = await client.functions.invoke<{
    state?: VoiceupRemoteState | null;
    updatedAt?: string | null;
    authorizationExpiresAt?: string | null;
    authorizationScope?: string;
    error?: string;
    code?: string;
  }>("voiceup-workspace-state", {
    body: { action: "load", workspaceId, customerSessionToken }
  });
  if (error) {
    const body = await readPublicSigningBackendError(response);
    throw new WorkspaceSaveError(
      body?.message ?? "Authorized workspace load failed.",
      response?.status,
      body?.code
    );
  }
  if (data?.error) throw new WorkspaceSaveError(data.error, response?.status, data.code);
  return {
    state: data?.state ?? null,
    updatedAt: data?.updatedAt ? String(data.updatedAt) : null,
    authorizationExpiresAt: data?.authorizationExpiresAt ?? null,
    authorizationScope: data?.authorizationScope
  };
}

export interface CampaignAdminOperationalState {
  campaigns: Campaign[];
  signers: Signer[];
  scanItems: ScanReviewItem[];
  auditLogs: AuditLogEntry[];
  organization: Organization;
  activeCampaignId: string;
}

export async function loadCampaignAdminOperationalState(
  workspaceId: string,
  campaignId: string,
  campaignSlug: string
): Promise<CampaignAdminOperationalState> {
  const client = requireSupabase();
  const { data, error, response } = await client.functions.invoke<{
    state?: CampaignAdminOperationalState;
    workspaceId?: string;
    campaignId?: string;
    campaignSlug?: string;
    error?: string;
    code?: string;
  }>("voiceup-workspace-state", {
    body: {
      action: "load_campaign_admin",
      workspaceId,
      campaignId,
      campaignSlug
    }
  });

  if (error) {
    const details = await readPublicSigningBackendError(response);
    throw new WorkspaceSaveError(
      details?.message ?? "Campaign data could not be loaded.",
      response?.status,
      details?.code
    );
  }

  if (
    !data?.state ||
    data.error ||
    data.workspaceId !== workspaceId ||
    data.campaignId !== campaignId ||
    data.campaignSlug?.trim().toLowerCase() !== campaignSlug.trim().toLowerCase() ||
    data.state.activeCampaignId !== campaignId ||
    !data.state.organization ||
    !Array.isArray(data.state.campaigns) ||
    data.state.campaigns.length !== 1 ||
    data.state.campaigns[0]?.id !== campaignId ||
    !Array.isArray(data.state.signers) ||
    data.state.signers.some(signer => signer.campaignId !== campaignId) ||
    !Array.isArray(data.state.scanItems) ||
    data.state.campaigns[0]?.slug?.trim().toLowerCase() !== campaignSlug.trim().toLowerCase() ||
    data.state.scanItems.some(item => item.campaignId !== campaignId) ||
    !Array.isArray(data.state.auditLogs) ||
    data.state.auditLogs.some(item => item.campaignId !== campaignId)
  ) {
    throw new WorkspaceSaveError("Invalid campaign authorization context.");
  }

  // FC-WS-01: Synchronize the verified workspace selection ONLY after the server
  // proves ownership/scope above, so /admin/<slug> modules (Field Collection,
  // Organise, Command Center, Fund, Prove) target the real workspace instead of "default".
  if (typeof window !== "undefined") {
    persistVerifiedWorkspaceSelection({
      workspaceIdToPersist: workspaceId,
      customerSessionWorkspaceIdToPreserve:
        readCustomerSessionToken() && !readBoundCustomerSessionWorkspaceId()
          ? readSelectedWorkspaceId()
          : ""
    });
  }

  return data.state;
}

function readCustomerSessionToken(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(customerSessionKey) ?? "";
}

function readWorkspaceId(): string {
  if (typeof window === "undefined") return fallbackWorkspaceId;
  return window.localStorage.getItem(customerWorkspaceKey) || fallbackWorkspaceId;
}

function readSelectedWorkspaceId(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(customerWorkspaceKey)?.trim() ?? "";
}

function readBoundCustomerSessionWorkspaceId(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(customerSessionWorkspaceKey)?.trim() ?? "";
}

function readCustomerSessionWorkspaceId(): string {
  return readBoundCustomerSessionWorkspaceId() || readSelectedWorkspaceId();
}

function persistVerifiedWorkspaceSelection(input: {
  workspaceIdToPersist: string;
  customerSessionWorkspaceIdToPreserve: string;
}): void {
  if (typeof window === "undefined") return;
  // Preserve the legacy customer token/workspace pairing before an authenticated
  // load replaces the shared selection. Other tabs receive the native storage
  // event; this tab has already begun a new editing generation.
  if (input.customerSessionWorkspaceIdToPreserve) {
    window.localStorage.setItem(
      customerSessionWorkspaceKey,
      input.customerSessionWorkspaceIdToPreserve
    );
  }
  if (input.workspaceIdToPersist) {
    window.localStorage.setItem(customerWorkspaceKey, input.workspaceIdToPersist);
  }
}

function persistVerifiedCustomerWorkspaceSelection(identity: WorkspaceEditingIdentity): void {
  if (
    typeof window === "undefined"
    || identity.principalId
    || !identity.customerSessionToken
    || readSelectedWorkspaceId() === identity.workspaceId
  ) return;
  window.localStorage.setItem(customerWorkspaceKey, identity.workspaceId);
}

export function getSelectedWorkspaceId(): string {
  return readSelectedWorkspaceId();
}

export function getCurrentWorkspaceId(): string {
  return readWorkspaceId();
}

export async function selectAuthorizedPlatformCampaign(input: {
  workspaceId: string;
  campaignId: string;
}): Promise<void> {
  const workspaceId = input.workspaceId.trim();
  const campaignId = input.campaignId.trim();
  if (!workspaceId || !campaignId) {
    throw new WorkspaceEditingContextError(
      "An exact workspace and campaign identity is required.",
      "invalid_identity"
    );
  }

  const initialSession = await getCurrentAuthSession();
  if (!initialSession?.userId) {
    throw new WorkspaceEditingContextError(
      "Authenticated platform authorization is required.",
      "invalid_identity"
    );
  }

  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<{
    ok?: boolean;
    role?: string;
    workspaceId?: string;
    campaignId?: string;
  }>("voiceup-workspace-state", {
    body: { action: "access_campaign", workspaceId, campaignId }
  });
  if (
    error
    || !data?.ok
    || data.role !== "platform_owner"
    || data.workspaceId !== workspaceId
    || data.campaignId !== campaignId
  ) {
    throw new WorkspaceEditingContextError(
      "Platform campaign access could not be verified.",
      "invalid_identity"
    );
  }

  const completionSession = await getCurrentAuthSession();
  if (completionSession?.userId !== initialSession.userId) {
    throw new WorkspaceEditingContextError(
      "Authenticated identity changed during campaign selection.",
      "stale_load"
    );
  }

  selectVerifiedVoiceupWorkspace(workspaceId);
}

interface WorkspaceMembershipContext {
  workspaceId: string;
  workspaceMember: boolean;
  platformAdmin: boolean;
  role: string;
}

async function resolveWorkspaceMembershipContext(
  userId: string,
  preferredWorkspaceId = readWorkspaceId(),
  requireFresh = false
): Promise<WorkspaceMembershipContext> {
  const generation = backendAuthorizationGeneration;
  const load = async (): Promise<WorkspaceMembershipContext> => {
  const { data: orgMembership, error: orgMembershipError } = await requireSupabase()
    .from("organization_members")
    .select("role")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();

  const { data: workspaceMemberships, error: workspaceMembershipError } = await requireSupabase()
    .from("voiceup_workspace_members")
    .select("workspace_id,role,active")
    .eq("user_id", userId)
    .eq("active", true);

  if (orgMembershipError || workspaceMembershipError) {
    throw new WorkspaceEditingContextError(
      "Workspace authorization could not be verified.",
      "invalid_identity"
    );
  }

  const activeMemberships = workspaceMemberships ?? [];
  const exactWorkspaceMembership = activeMemberships.find(
    (membership) => membership.workspace_id === preferredWorkspaceId
  );

  const orgRole = orgMembership?.role ?? "";
  const hasActiveWorkspacePlatformOwner = activeMemberships.some(
    (membership) => membership.role === "platform_owner"
  );
  const platformAdmin = orgRole === "platform_owner" || hasActiveWorkspacePlatformOwner;
  const workspaceMembership = exactWorkspaceMembership
    ?? (!platformAdmin && activeMemberships.length === 1 ? activeMemberships[0] : undefined);
  const workspaceRole = workspaceMembership?.role ?? "";
  const role = workspaceRole || (platformAdmin ? "platform_owner" : orgRole);

  return {
    workspaceId: workspaceMembership?.workspace_id
      ?? (platformAdmin ? preferredWorkspaceId : ""),
    workspaceMember: Boolean(workspaceMembership?.workspace_id && workspaceMembership.active === true),
    platformAdmin,
    role
  };
  };
  const result = await (requireFresh ? load() : coalesceBackendRead(
    `auth:membership:${generation}:${userId}:${preferredWorkspaceId}`, load, 0
  ));
  if (generation !== backendAuthorizationGeneration) {
    throw new WorkspaceEditingContextError("Authentication changed during membership verification.", "stale_context");
  }
  return result;
}

async function resolveWorkspaceId(): Promise<string | null> {
  if (!supabase) return null;

  const { data: userData, error: userError } = await supabase.auth.getUser();
  const user = userError ? null : userData.user;
  if (user) {
    const membership = await resolveWorkspaceMembershipContext(user.id);
    return membership.workspaceId || null;
  }

  const customerSessionToken = readCustomerSessionToken();
  const selectedWorkspaceId = readCustomerSessionWorkspaceId();
  return customerSessionToken && selectedWorkspaceId ? selectedWorkspaceId : null;
}

async function callCampaignStudioEditor(
  operation: "state" | "save" | "publish",
  workspaceId: string,
  campaignId: string,
  parameters: Record<string, unknown> = {}
): Promise<CampaignStudioEditorState> {
  const { data, error } = await requireSupabase().rpc("voiceup_campaign_studio_editor_" + operation, {
    p_workspace_id: workspaceId,
    p_campaign_id: campaignId,
    ...parameters
  });
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object" || !Array.isArray(data.revisions)) {
    throw new Error("campaign_studio_unavailable");
  }
  return data as CampaignStudioEditorState;
}

export interface StudioLifecycle {
  availability?: import("./campaignStudio/lifecycle").CampaignAvailability;
  status: Campaign["status"];
  archived: boolean;
  token: string;
}

async function callStudioLifecycle(operation: "lifecycle_state" | "transition_lifecycle", parameters: Record<string, unknown>): Promise<StudioLifecycle> {
  const { data, error } = await requireSupabase().rpc("voiceup_cp2_" + operation, parameters);
  if (error) throw new Error(error.message);
  if (!data || typeof data.token !== "string" || typeof data.archived !== "boolean" ||
      !["Draft", "Published", "Paused", "Closed"].includes(data.status)) throw new Error("cp2_lifecycle_unavailable");
  return data as StudioLifecycle;
}

export function readStudioLifecycle(workspaceId: string, campaignId: string) {
  return callStudioLifecycle("lifecycle_state", { p_workspace_id: workspaceId, p_campaign_id: campaignId });
}

export function transitionStudioLifecycle(workspaceId: string, campaignId: string, action: "pause" | "resume" | "complete", token: string) {
  return callStudioLifecycle("transition_lifecycle", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId, p_action: action, p_token: token
  });
}

export interface StudioFeatureGovernance {
  canSetPolicy: boolean;
  canAllocate: boolean;
  features: Array<{
    featureKey: string;
    policyConfigured: boolean;
    enabled: boolean;
    providerKey: string | null;
    governanceSupported?: boolean;
    providers?: Array<{ key: string; operational: boolean }>;
    status?: "legacy" | "disabled" | "configuration_required" | "not_allocated" | "exhausted" | "available";
    allocation: { startsAt: string; endsAt: string; quota: number; used: number; remaining?: number;
      commercialModel?: import("./campaignStudio/commercial").CommercialModel; unitPriceMinor?: number; budgetMinor?: number | null } | null;
  }>;
  history?: Array<{ feature_key: string; starts_at: string; ends_at: string; quota: number; used: number }>;
  recentAudit: Array<{ id: number; action: string; resource_key: string; recorded_at: string }>;
}

export async function readStudioFeatureGovernance(workspaceId: string, campaignId: string): Promise<StudioFeatureGovernance> {
  const { data, error } = await requireSupabase().rpc("voiceup_cp2_features", { p_workspace_id: workspaceId, p_campaign_id: campaignId });
  if (error) throw new Error(error.message);
  if (!data || !Array.isArray(data.features) || !Array.isArray(data.recentAudit)) throw new Error("cp2_feature_unavailable");
  return data as StudioFeatureGovernance;
}

export async function saveStudioFeaturePolicy(workspaceId: string, campaignId: string, feature: string, enabled: boolean, provider: string | null) {
  const { error } = await requireSupabase().rpc("voiceup_cp2_set_feature_policy", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId, p_feature: feature, p_enabled: enabled, p_provider: provider
  });
  if (error) throw new Error(error.message);
}

export async function saveStudioFeatureAllocation(workspaceId: string, campaignId: string, feature: string, start: string, end: string, quota: number) {
  const { error } = await requireSupabase().rpc("voiceup_cp2_set_feature_allocation", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId, p_feature: feature, p_start: start, p_end: end, p_quota: quota
  });
  if (error) throw new Error(error.message);
}

export async function saveStudioCommercialAllocation(workspaceId: string, campaignId: string, feature: string, start: string,
  model: import("./campaignStudio/commercial").CommercialModel, price: number, budget: number | null) {
  const { error } = await requireSupabase().rpc("voiceup_cp2_set_commercial_allocation", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId, p_feature: feature, p_start: start,
    p_model: model, p_unit_price_minor: price, p_budget_minor: budget
  });
  if (error) throw new Error(error.message);
}

export interface StudioDelegation {
  id: string;
  userId: string;
  expiresAt: string | null;
  jurisdiction: { labelSnapshot: string } | null;
}

export async function loadStudioDelegations(workspaceId: string, campaignId: string): Promise<StudioDelegation[]> {
  const { data, error } = await requireSupabase().rpc("voiceup_cp2_list_delegations", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId
  });
  if (error) throw new Error(error.message);
  if (!Array.isArray(data)) throw new Error("cp2_delegation_unavailable");
  return data as StudioDelegation[];
}

export async function assignStudioExistingMember(workspaceId: string, campaignId: string, userId: string) {
  const { error } = await requireSupabase().rpc("voiceup_cp2_assign_existing_member", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId, p_user_id: userId
  });
  if (error) throw new Error(error.message);
}

export async function updateStudioDelegation(
  workspaceId: string, campaignId: string, id: string, expiry: string | null,
  jurisdiction: import("./businessOs/location/persistence/PersistedLocationReference").PersistedCanonicalLocationReference | null | undefined,
  revoke: boolean
) {
  const { error } = await requireSupabase().rpc("voiceup_cp2_update_delegation", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId, p_assignment_id: id, p_expires_at: expiry,
    p_replace_jurisdiction: jurisdiction !== undefined, p_jurisdiction: jurisdiction ?? null, p_revoke: revoke
  });
  if (error) throw new Error(error.message);
}

export async function loadCampaignStudioEditor(campaignId: string) {
  const workspaceId = await resolveWorkspaceId();
  if (!workspaceId) throw new Error("campaign_studio_forbidden");
  const state = await callCampaignStudioEditor("state", workspaceId, campaignId);
  const { data: context, error } = await requireSupabase().rpc("voiceup_cp2_configuration_context", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId
  });
  if (error) throw new Error(error.message);
  return { workspaceId, state: { ...state, context } as CampaignStudioEditorState };
}

export interface CampaignPlanWorkItem {
  id: string;
  assignmentId: string;
  title: string;
  target: number;
  progress: number;
  startsOn: string;
  dueOn: string;
  revision: number;
  location: string;
  responsible: string;
  status: "scheduled" | "active" | "overdue" | "complete";
  canReport: boolean;
}

export interface CampaignPlanWork {
  workspaceId: string;
  canManage: boolean;
  location: string | null;
  assignees: Array<{ id: string; role: string; label: string }>;
  work: CampaignPlanWorkItem[];
}

type CampaignPlanWorkChange =
  | { requestId: string; assignmentId: string; title: string; target: number; startsOn: string; dueOn: string }
  | { id: string; revision: number; assignmentId: string }
  | { id: string; revision: number; progress: number };

export async function loadCampaignPlanWork(campaignId: string): Promise<CampaignPlanWork> {
  const generation = backendAuthorizationGeneration;
  const workspaceId = await resolveWorkspaceId();
  if (!workspaceId || generation !== backendAuthorizationGeneration) throw new Error("plan_access_required");
  const { data, error } = await requireSupabase().rpc("voiceup_read_campaign_plan_work", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId
  });
  if (error) throw new Error(error.message);
  if (generation !== backendAuthorizationGeneration || !Array.isArray(data?.work) || !Array.isArray(data?.assignees)) {
    throw new Error("plan_unavailable");
  }
  return { ...data, workspaceId };
}

export async function saveCampaignPlanWork(workspaceId: string, campaignId: string, change: CampaignPlanWorkChange) {
  const generation = backendAuthorizationGeneration;
  if (await resolveWorkspaceId() !== workspaceId || generation !== backendAuthorizationGeneration) {
    throw new Error("plan_access_required");
  }
  const { error } = await requireSupabase().rpc("voiceup_save_campaign_plan_work", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId,
    p_id: "id" in change ? change.id : null,
    p_create_id: "requestId" in change ? change.requestId : null,
    p_revision: "revision" in change ? change.revision : null,
    p_assignment_id: "assignmentId" in change ? change.assignmentId : null,
    p_title: "title" in change ? change.title : null,
    p_target: "target" in change ? change.target : null,
    p_progress: "progress" in change ? change.progress : null,
    p_starts_on: "startsOn" in change ? change.startsOn : null,
    p_due_on: "dueOn" in change ? change.dueOn : null
  });
  if (error) throw new Error(error.message);
  if (generation !== backendAuthorizationGeneration) throw new Error("plan_access_required");
}

export async function saveCampaignStudioDraft(workspaceId: string, campaign: Campaign, expected: Campaign | null): Promise<Campaign> {
  const { data, error } = await requireSupabase().rpc("voiceup_cp2_save_campaign_draft", {
    p_workspace_id: workspaceId, p_campaign: { ...campaign, adminPasscode: "", status: "Draft" }, p_expected_campaign: expected
  });
  if (error) throw new Error(error.message);
  if (!data || data.id !== campaign.id || data.slug !== campaign.slug || data.status !== "Draft") throw new Error("campaign_studio_draft_invalid");
  return data as Campaign;
}

export function saveCampaignStudioEditor(
  workspaceId: string,
  campaignId: string,
  expected: CampaignStudioEditorState,
  configuration: CampaignStudioConfiguration | null,
  restoreRevisionId?: string
) {
  return callCampaignStudioEditor("save", workspaceId, campaignId, {
    p_expected_revision_id: expected.revisions[0]?.id ?? null,
    p_expected_current_checksum: expected.currentChecksum,
    p_configuration: configuration,
    p_restore_revision_id: restoreRevisionId ?? null
  });
}

export function publishCampaignStudioEditor(
  workspaceId: string,
  campaignId: string,
  preview: CampaignStudioEditorRevision
) {
  return callCampaignStudioEditor("publish", workspaceId, campaignId, {
    p_revision_id: preview.id,
    p_expected_checksum: preview.checksum
  });
}

export async function loadMoreCampaignStudioRevisions(workspaceId: string, campaignId: string, before: number) {
  const { data, error } = await requireSupabase().rpc("voiceup_campaign_studio_editor_history", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId, p_before: before, p_limit: 30
  });
  if (error) throw new Error(error.message);
  if (!Array.isArray(data)) throw new Error("campaign_studio_unavailable");
  return data as CampaignStudioEditorRevision[];
}

export async function loadCampaignStudioPreview(workspaceId: string, campaignId: string, revision: CampaignStudioEditorRevision) {
  const { data, error } = await requireSupabase().rpc("voiceup_campaign_studio_editor_preview", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId, p_revision_id: revision.id, p_checksum: revision.checksum
  });
  if (error) throw new Error(error.message);
  if (!data?.campaign || data.campaign.id !== campaignId) throw new Error("campaign_studio_unavailable");
  return data as PublicCampaignPayload;
}

async function resolveLocationCatalogWorkspaceId(requestedWorkspaceId: string): Promise<string | null> {
  const requested = requestedWorkspaceId.trim();
  if (!requested) return null;
  if (!supabase) return requested === readWorkspaceId() ? requested : null;

  const { data: userData, error: userError } = await supabase.auth.getUser();
  const user = userError ? null : userData.user;
  if (!user) return null;

  const membership = await resolveWorkspaceMembershipContext(user.id);
  return selectAuthorizedLocationCatalogWorkspace(requested, membership);
}

/**
 * Authenticated workspace transport for the canonical browser catalog.
 * Ordinary callers are pinned to their active workspace membership. A trusted
 * platform owner may request the selected workspace; the Edge function repeats
 * the platform/workspace authorization before returning canonical data.
 */
export async function invokeWorkspaceLocationCatalog(
  request: LocationBrowserCatalogRequest
): Promise<unknown> {
  const client = requireSupabase();
  const requestedWorkspaceId = request.access.type === "workspace"
    ? request.access.workspaceId
    : "";
  const workspaceId = requestedWorkspaceId.trim();
  if (!workspaceId) {
    throw new Error("Authenticated workspace access is required.");
  }
  const cacheKey = `loc:ws:${workspaceId}:${JSON.stringify(request)}`;
  return coalesceBackendRead(cacheKey, async () => {
    const { data, error } = await client.functions.invoke(
      "voiceup-location-catalog-v1",
      {
        body: {
          ...request,
          access: { type: "workspace", workspaceId }
        }
      }
    );
    if (error) throw new Error("Canonical location catalog could not be loaded.");
    return data;
  }, 5_000);
}

/**
 * Public, read-only transport for C11. The gateway re-resolves this slug to an
 * actually published campaign on every request; no browser session or server
 * Location API credential is accepted from the caller.
 */
export async function invokePublicCampaignLocationCatalog(
  request: LocationBrowserCatalogRequest
): Promise<unknown> {
  const campaignSlug = request.access.type === "public_campaign"
    ? request.access.campaignSlug.trim()
    : "";
  if (!campaignSlug) throw new Error("Published campaign access is required.");

  const client = requireSupabase();
  const { data, error } = await client.functions.invoke(
    "voiceup-location-catalog-v1",
    {
      body: {
        ...request,
        access: { type: "public_campaign", campaignSlug }
      }
    }
  );
  if (error) throw new Error("Canonical location catalog could not be loaded.");
  return data;
}

export function clearCustomerSessionToken(): void {
  invalidateWorkspaceEditingContext("logout");
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(customerSessionKey);
  window.localStorage.removeItem(customerSessionWorkspaceKey);
  window.localStorage.removeItem(customerWorkspaceKey);
}

function writeCustomerSessionToken(token: string, workspaceId?: string): void {
  if (typeof window === "undefined" || !token) return;
  invalidateWorkspaceEditingContext("onboarding_transition");
  window.localStorage.setItem(customerSessionKey, token);
  if (workspaceId) {
    window.localStorage.setItem(customerSessionWorkspaceKey, workspaceId);
    window.localStorage.setItem(customerWorkspaceKey, workspaceId);
  }
}

const otpChallengeStoreKey = "voiceup-otp-challenges-v1";

type LocalOtpChallenge = {
  challengeId: string;
  phone: string;
  purpose: "public-signing" | "onboarding";
  code: string;
  expiresAt: number;
  attempts: number;
};

function readLocalOtpChallenges(): LocalOtpChallenge[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(otpChallengeStoreKey) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalOtpChallenges(challenges: LocalOtpChallenge[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(otpChallengeStoreKey, JSON.stringify(challenges));
}

export async function getCurrentAuthUser() {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getUser();
  if (error) return null;
  return data.user;
}

/**
 * Fail-fast check for a real, locally-held Supabase Auth session (session + user + access
 * token all present) -- used to guard protected Edge Function calls (e.g. Campaign Admin
 * provisioning) so they are never attempted without a valid Supabase user JWT. Never returns
 * or logs the access token itself.
 */
export async function getCurrentAuthSession(): Promise<{ userId: string } | null> {
  if (!supabase) return null;
  return coalesceBackendRead("auth:session", async () => {
    if (!supabase) return null;
    const { data, error } = await supabase.auth.getSession();
    if (error) return null;
    const session = data.session;
    if (!session?.user?.id || !session.access_token) return null;
    return { userId: session.user.id };
  }, 1_500);
}

/** One bounded request to the staging text assistant. The session is attached here and is never returned. */
export async function sendCampaignAiRequest(body: Record<string, unknown>, signal: AbortSignal): Promise<Response> {
  const session = supabase ? (await supabase.auth.getSession()).data.session : null;
  return fetch("/api/voiceup-campaign-text-ai", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(session?.access_token && supabaseAnonKey ? { Authorization: `Bearer ${session.access_token}`, apikey: supabaseAnonKey } : {})
    },
    body: JSON.stringify(body),
    signal
  });
}

export async function verifySecureFieldUploadAccess(
  expectedWorkspaceId: string,
  storageProvider: string,
  knownUser?: { id: string } | null
): Promise<SecureFieldUploadAccess> {
  // When the caller just established (or already holds) the authenticated user from
  // signInWithPassword()/getCurrentAuthUser(), use it directly instead of issuing a second,
  // redundant getUser() round-trip immediately after sign-in.
  const user = knownUser !== undefined ? knownUser : await getCurrentAuthUser();
  if (!supabase || !user) {
    return evaluateSecureFieldUploadAccess({
      supabaseConfigured: Boolean(supabase),
      storageProvider,
      userId: user?.id,
      currentWorkspaceId: expectedWorkspaceId
    });
  }

  const { data: membership, error } = await supabase
    .from("voiceup_workspace_members")
    .select("workspace_id,user_id,role,active")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();

  const resolvedWorkspaceId = membership?.workspace_id || expectedWorkspaceId;

  return evaluateSecureFieldUploadAccess({
    supabaseConfigured: true,
    storageProvider,
    userId: user.id,
    currentWorkspaceId: resolvedWorkspaceId,
    membership: error || !membership
      ? null
      : {
          workspaceId: membership.workspace_id,
          userId: membership.user_id,
          role: membership.role,
          active: membership.active === true
        }
  });
}

export interface CampaignAdminAssignmentContext {
  assignment: CampaignAdminAssignment | null;
  assignmentStatus: WorkspaceResourceAssignmentStatus;
  workspaceMembershipActive: boolean;
  hasValidWorkspaceMembershipRole: boolean;
  membershipStatus: WorkspaceMembershipStatus;
}

/**
 * Resolves the database-verified facts needed by `evaluateCampaignAdminLoginAccess`, using
 * the generic, reusable `evaluateWorkspaceResourceAssignment` / `evaluateWorkspaceMembership`
 * evaluators from `./authorization/workspaceAccess` (see that module for the full typed
 * status set). Both queries are filtered by `user_id = authenticatedUserId` explicitly (in
 * addition to Postgres RLS already scoping every row to `auth.uid()`) so a browser-supplied
 * user id can never widen what is returned -- and are deliberately broader than a single
 * exact-match row so the evaluators can distinguish *why* access fails (wrong workspace,
 * wrong role, inactive, ambiguous, etc.) rather than only "found" or "not found". Must only
 * be called AFTER a successful `signInWithPassword`/`getCurrentAuthUser` call.
 */
export async function resolveCampaignAdminAssignmentContext(
  workspaceId: string,
  resourceId: string,
  resourceSlug: string,
  authenticatedUserId: string,
  applicationKey = "voiceup",
  role = "campaign_admin"
): Promise<CampaignAdminAssignmentContext> {
  const denied = (
    assignmentStatus: WorkspaceResourceAssignmentStatus,
    membershipStatus: WorkspaceMembershipStatus
  ): CampaignAdminAssignmentContext => ({
    assignment: null,
    assignmentStatus,
    workspaceMembershipActive: false,
    hasValidWorkspaceMembershipRole: false,
    membershipStatus
  });

  if (!supabase || !authenticatedUserId) return denied("query_failed", "query_failed");

  const [assignmentResponse, membershipResponse] = await Promise.all([
    supabase
      .from("workspace_resource_members")
      .select("user_id,workspace_id,application_key,role,resource_type,resource_id,resource_slug,active")
      .eq("user_id", authenticatedUserId)
      .eq("application_key", applicationKey)
      .eq("resource_type", "campaign")
      .eq("resource_id", resourceId),
    supabase
      .from("voiceup_workspace_members")
      .select("user_id,workspace_id,role,active")
      .eq("user_id", authenticatedUserId)
  ]);

  const assignmentResult = evaluateWorkspaceResourceAssignment(
    assignmentResponse.error
      ? null
      : (assignmentResponse.data ?? []).map((row) => ({
          userId: row.user_id,
          workspaceId: row.workspace_id,
          applicationKey: row.application_key,
          role: row.role,
          resourceType: row.resource_type,
          resourceId: row.resource_id,
          resourceSlug: row.resource_slug ?? undefined,
          active: row.active === true
        })),
    Boolean(assignmentResponse.error),
    {
      applicationKey,
      workspaceId,
      resourceType: "campaign",
      resourceId,
      resourceSlug,
      requiredRole: role,
      authenticatedUserId
    }
  );

  const membershipResult = evaluateWorkspaceMembership(
    membershipResponse.error
      ? null
      : (membershipResponse.data ?? []).map((row) => ({
          userId: row.user_id,
          workspaceId: row.workspace_id,
          role: row.role,
          active: row.active === true
        })),
    Boolean(membershipResponse.error),
    { workspaceId, authenticatedUserId, validRoles: secureFieldUploadRoles }
  );

  const membershipValid = membershipResult.status === "membership_found";

  return {
    assignment:
      assignmentResult.status === "assignment_found" && assignmentResult.assignment
        ? {
            userId: assignmentResult.assignment.userId,
            workspaceId: assignmentResult.assignment.workspaceId,
            resourceType: assignmentResult.assignment.resourceType,
            resourceId: assignmentResult.assignment.resourceId,
            resourceSlug: assignmentResult.assignment.resourceSlug ?? undefined,
            active: assignmentResult.assignment.active
          }
        : null,
    assignmentStatus: assignmentResult.status,
    workspaceMembershipActive: membershipValid,
    hasValidWorkspaceMembershipRole: membershipValid,
    membershipStatus: membershipResult.status
  };
}

export interface ProvisionWorkspaceMemberRequest {
  workspaceId: string;
  applicationKey: string;
  role: string;
  email?: string;
  password?: string;
  selfAssign?: boolean;
  assignment: { resourceType: string; resourceId: string; resourceSlug?: string };
}

export interface ProvisionWorkspaceMemberResult {
  userId: string;
  authUserAction: "create" | "reuse";
  verificationRequired?: boolean;
  workspaceMembership: { workspaceId: string; role: string; active: boolean };
  assignment: {
    id: string;
    transition: "create" | "already_active" | "replace";
    resourceType: string;
    resourceId: string;
    resourceSlug: string;
    active: boolean;
  };
}

/**
 * A safe, typed provisioning failure. `message` is always end-user-safe (it
 * originates only from the Edge Function's own `error` field or a generic
 * fallback -- never from raw Supabase client internals) and NEVER contains
 * the submitted password. `code` is an optional machine-readable reason
 * (e.g. "identity_conflict") a caller can branch on without parsing text.
 */
export class ProvisionWorkspaceMemberError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = "ProvisionWorkspaceMemberError";
    this.code = code;
  }
}

/**
 * Calls the `provision-workspace-member` Edge Function. Never sends or stores the
 * service-role key -- this uses the same authenticated anon-key client as every other
 * Supabase call, so the bearer token forwarded is always the currently signed-in SaaS
 * Admin's own session token; the Edge Function itself independently re-verifies the
 * caller's authorization via that token. The password is only ever included in this
 * single request body -- it is never logged, never echoed back, and never appears in
 * any error thrown from here.
 */
export async function provisionWorkspaceMember(
  request: ProvisionWorkspaceMemberRequest
): Promise<ProvisionWorkspaceMemberResult> {
  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<
    ProvisionWorkspaceMemberResult & { error?: string; code?: string }
  >("provision-workspace-member", { body: request });

  if (error) {
    // A refusal arrives here with its answer still unread; without it a person would only see "non-2xx status code".
    const answer = await (error as { context?: { json?: () => Promise<unknown> } }).context?.json?.().catch(() => null) as { error?: unknown; code?: unknown } | null | undefined;
    if (typeof answer?.error === "string") {
      throw new ProvisionWorkspaceMemberError(answer.error, typeof answer.code === "string" ? answer.code : undefined);
    }
    throw new ProvisionWorkspaceMemberError(error.message || "Unable to provision the workspace member.");
  }
  if (!data) {
    throw new ProvisionWorkspaceMemberError("Unable to provision the workspace member.");
  }
  if (data.error) {
    throw new ProvisionWorkspaceMemberError(data.error, data.code);
  }

  return data;
}

/**
 * Assigns the already authenticated workspace member to a campaign without
 * creating or modifying an Auth identity. The Edge Function verifies the
 * caller's workspace authority and preserves any existing workspace role.
 */
export async function assignCurrentWorkspaceMemberAsCampaignAdmin(input: {
  workspaceId: string;
  campaignId: string;
  campaignSlug: string;
}): Promise<ProvisionWorkspaceMemberResult> {
  return provisionWorkspaceMember({
    workspaceId: input.workspaceId,
    applicationKey: "voiceup",
    role: "campaign_admin",
    selfAssign: true,
    assignment: {
      resourceType: "campaign",
      resourceId: input.campaignId,
      resourceSlug: input.campaignSlug
    }
  });
}

async function resolveSecureStorageWorkspaceId(): Promise<string | null> {
  const expectedWorkspaceId = readWorkspaceId();
  const access = await verifySecureFieldUploadAccess(
    expectedWorkspaceId,
    "Supabase Storage"
  );
  return access.available ? access.workspaceId : null;
}

export async function getAuthContext(): Promise<VoiceupAccessContext> {
  if (!supabase) {
    return {
      platformAdmin: false,
      workspaceMember: false,
      customerWorkspace: false,
      role: "",
      email: "",
      workspaceId: fallbackWorkspaceId
    };
  }
  const client = supabase;
  const workspaceHint = readCustomerSessionWorkspaceId() || readWorkspaceId();
  const generation = backendAuthorizationGeneration;
  const { data: userData, error: userError } = await coalesceBackendRead(
    `auth:verified-user:${generation}`, () => client.auth.getUser(), 0
  );
  const user = userError ? null : userData.user;
  if (generation !== backendAuthorizationGeneration) {
    throw new WorkspaceEditingContextError("Authentication changed during authorization.", "stale_context");
  }
  const context = await coalesceBackendRead(`auth:context:${generation}:${user?.id ?? "anonymous"}:${workspaceHint}`, async () => {

    if (!user) {
      const workspaceId = readCustomerSessionWorkspaceId();
      const customerSessionToken = readCustomerSessionToken();
      if (workspaceId && customerSessionToken) {
        const { data, error } = await client.functions.invoke<{
          ok?: boolean;
          role?: string;
        }>("voiceup-workspace-state", {
          body: { action: "access", workspaceId, customerSessionToken }
        });
        if (!error && data?.ok) {
          return {
            platformAdmin: false,
            workspaceMember: false,
            customerWorkspace: true,
            role: data.role ?? "customer_admin",
            email: "",
            workspaceId
          };
        }
      }
      return {
        platformAdmin: false,
        workspaceMember: false,
        customerWorkspace: false,
        role: "",
        email: "",
        workspaceId: fallbackWorkspaceId
      };
    }

    const membership = await resolveWorkspaceMembershipContext(user.id);

    return {
      platformAdmin: membership.platformAdmin,
      workspaceMember: membership.workspaceMember,
      customerWorkspace: false,
      role: membership.role,
      email: user.email ?? "",
      workspaceId: membership.workspaceId || ""
    };
  }, 0);
  if (generation !== backendAuthorizationGeneration) {
    throw new WorkspaceEditingContextError("Authentication changed during authorization.", "stale_context");
  }
  return context;
}

export async function signInWithSupabase(email: string, password: string) {
  if (!supabase) {
    throw new Error("Supabase Auth is required for platform administration.");
  }

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    throw new Error(error.message);
  }
  return data.user;
}

export async function requestSaasAdminPasswordRecovery(email: string): Promise<void> {
  const client = requireSupabase();
  const redirectTo = getSaasAdminPasswordRecoveryRedirectTo(window.location.origin);
  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw new Error("password_recovery_request_failed");
}

export async function waitForPasswordRecoverySession(): Promise<boolean> {
  if (!supabase) return false;
  if (passwordRecoveryUserId) return true;

  // getSession waits for the client's URL initialization. The recovery event is then
  // delivered asynchronously; retain a short bounded wait without accepting the session
  // itself as proof, because an ordinary signed-in session is not a recovery grant.
  const { error } = await supabase.auth.getSession();
  if (error) return false;
  if (passwordRecoveryUserId) return true;

  return await new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ready: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      passwordRecoveryWaiters.delete(finish);
      resolve(ready);
    };
    const timeoutId = window.setTimeout(() => finish(false), 2_000);
    passwordRecoveryWaiters.add(finish);
    if (passwordRecoveryUserId) finish(true);
  });
}

export async function updatePasswordFromRecovery(newPassword: string): Promise<void> {
  if (!supabase || !passwordRecoveryUserId) {
    throw new Error("recovery_session_invalid");
  }

  const recoveryUserId = passwordRecoveryUserId;
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (
    sessionError
    || !sessionData.session?.user?.id
    || sessionData.session.user.id !== recoveryUserId
  ) {
    setPasswordRecoverySession("");
    throw new Error("recovery_session_invalid");
  }

  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw new Error("password_update_failed");
  setPasswordRecoverySession("");
}

export async function signOutSupabase() {
  invalidateWorkspaceEditingContext("logout");
  purgeGrowthExecutionStorage();
  if (!supabase) return;
  await supabase.auth.signOut();
}

interface CapturedWorkspaceEditingIdentity {
  identity: WorkspaceEditingIdentity;
  selection: WorkspaceSelectionLifecycleResolution;
}

async function captureWorkspaceEditingIdentityResolution(
  expectedWorkspaceId?: string,
  synchronizeAuthenticatedSelection = false
): Promise<CapturedWorkspaceEditingIdentity> {
  const authSession = await getCurrentAuthSession();
  if (authSession) {
    const { data, error } = await requireSupabase().auth.getUser();
    if (error || data.user?.id !== authSession.userId) {
      throw new WorkspaceEditingContextError("Workspace authentication could not be verified.", "invalid_identity");
    }
  }
  const persistedWorkspaceId = readSelectedWorkspaceId();
  const customerSessionToken = readCustomerSessionToken();
  const customerSessionWorkspaceId = readCustomerSessionWorkspaceId();
  let preferredWorkspaceId = persistedWorkspaceId;

  // Bootstrap only an unselected authenticated workspace load.
  // Never override an explicit workspace selection.
  if (
    authSession?.userId &&
    synchronizeAuthenticatedSelection &&
    !preferredWorkspaceId
  ) {
    const { data: memberships, error } = await requireSupabase()
      .from("voiceup_workspace_members")
      .select("workspace_id")
      .eq("user_id", authSession.userId)
      .eq("role", "platform_owner")
      .eq("active", true);

    if (error) {
      throw new WorkspaceEditingContextError(
        "Initial workspace authorization could not be verified.",
        "invalid_identity"
      );
    }

    if (memberships?.length === 1) {
      preferredWorkspaceId = memberships[0].workspace_id;
    }
  }

  const workspaceId = authSession?.userId
    ? (await resolveWorkspaceMembershipContext(authSession.userId, preferredWorkspaceId, true)).workspaceId
    : customerSessionToken ? customerSessionWorkspaceId : "";
  if (!workspaceId || (expectedWorkspaceId && workspaceId !== expectedWorkspaceId)) {
    throw new WorkspaceEditingContextError(
      "Workspace access changed while the operation was in progress.",
      "workspace_mismatch"
    );
  }
  const selection = resolveWorkspaceSelectionLifecycle({
    authorizedWorkspaceId: workspaceId,
    persistedWorkspaceId,
    principalId: authSession?.userId ?? "",
    customerSessionToken,
    customerSessionWorkspaceId: readBoundCustomerSessionWorkspaceId(),
    synchronizeAuthenticatedSelection
  });
  return {
    selection,
    identity: {
      workspaceId,
      selectedWorkspaceId: selection.selectedWorkspaceId,
      principalId: authSession?.userId ?? "",
      customerSessionToken: selection.customerSessionToken
    }
  };
}

async function captureWorkspaceEditingIdentity(
  expectedWorkspaceId?: string
): Promise<WorkspaceEditingIdentity> {
  return (await captureWorkspaceEditingIdentityResolution(expectedWorkspaceId)).identity;
}

export async function loadRemoteState(): Promise<AuthorizedWorkspaceStateLoad | null> {
  if (!supabase) return null;
  const loadTicket = workspaceEditingContexts.beginLoad();
  workspaceSaveBaselines.clear();

  const initialCapture = await captureWorkspaceEditingIdentityResolution(undefined, true);
  const initialIdentity = initialCapture.identity;
  const snapshot = await readWorkspaceSnapshotById(
    initialIdentity.workspaceId,
    initialIdentity.customerSessionToken
  );
  const currentCapture = await captureWorkspaceEditingIdentityResolution(
    initialIdentity.workspaceId,
    true
  );
  const currentIdentity = currentCapture.identity;
  if (!snapshot.authorizationScope
    || workspaceHydrationDeadline(Date.now(), snapshot.authorizationExpiresAt) <= Date.now()) {
    throw new WorkspaceEditingContextError("Workspace authorization proof is missing or expired.", "invalid_identity");
  }
  if (
    currentIdentity.selectedWorkspaceId !== initialIdentity.selectedWorkspaceId
    || currentIdentity.principalId !== initialIdentity.principalId
    || currentIdentity.customerSessionToken !== initialIdentity.customerSessionToken
  ) {
    throw new WorkspaceEditingContextError(
      "Workspace context changed during loading.",
      "stale_load"
    );
  }

  const context = finalizeVerifiedWorkspaceLoad({
    activate: () => workspaceEditingContexts.activate(loadTicket, currentIdentity),
    persistSelection: () => {
      persistVerifiedWorkspaceSelection(currentCapture.selection);
      // A customer-only selection is synchronized only after the Edge API has
      // verified that token/workspace pair and this load is still current.
      persistVerifiedCustomerWorkspaceSelection(currentIdentity);
    }
  });
  const baselineState = snapshot.state ?? {};
  workspaceViewLease = {
    contextId: context.contextId,
    expiresAt: workspaceHydrationDeadline(Date.now(), snapshot.authorizationExpiresAt),
    authorizationScope: snapshot.authorizationScope ?? ""
  };
  workspaceSaveBaselines.set(context.contextId, {
    serverState: baselineState,
    clientState: baselineState,
    updatedAt: snapshot.updatedAt
  });
  return { context, state: snapshot.state };
}

export async function reloadRemoteState(
  originatingContext: WorkspaceEditingContext
): Promise<AuthorizedWorkspaceStateLoad | null> {
  const identity = await captureWorkspaceEditingIdentity(originatingContext.workspaceId);
  workspaceEditingContexts.requireCurrent(originatingContext, identity);
  return loadRemoteState();
}

export type WorkspaceSaveOutcome = "saved" | "unchanged";

async function performRemoteStateSave(
  context: WorkspaceEditingContext,
  state: VoiceupRemoteState
): Promise<WorkspaceSaveOutcome> {
  const client = requireSupabase();
  const identity = await captureWorkspaceEditingIdentity(context.workspaceId);
  const authorizedIdentity = workspaceEditingContexts.requireCurrent(context, identity);
  const baseline = workspaceSaveBaselines.get(context.contextId);
  if (!baseline) {
    throw new Error("Workspace save blocked: reload the authorized workspace.");
  }

  const workspaceId = context.workspaceId;
  const baseState = baseline.serverState as VoiceupRemoteState;
  const expectedUpdatedAt = baseline.updatedAt;

  if (
    !baseState.organization?.id ||
    !state.organization?.id ||
    baseState.organization.id !== state.organization.id
  ) {
    throw new Error("Workspace save blocked: organization identity mismatch.");
  }

  // Ignore top-level JSON property ordering when detecting unchanged state.
  const before = baseline.clientState as Record<string, unknown>;
  const after = state as unknown as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];

  // The server owns the public retry ledger. createRemoteState omits it,
  // while the full server baseline is still required for conflict checks.
  if (keys.every(
    (key) => (key === "publicParticipationIdempotency" && !Object.prototype.hasOwnProperty.call(after, key))
      || JSON.stringify(before[key]) === JSON.stringify(after[key])
  )) {
    return "unchanged";
  }

  const { data, error, response } = await client.functions.invoke<{
    ok?: boolean;
    state?: VoiceupRemoteState;
    updatedAt?: string | null;
    error?: string;
    code?: string;
  }>("voiceup-workspace-state", {
    body: {
      workspaceId,
      action: "save",
      state,
      baseState,
      expectedUpdatedAt,
      customerSessionToken: authorizedIdentity.customerSessionToken
    }
  });

  if (error) {
    const body = await readPublicSigningBackendError(response);
    const fallback = error instanceof Error ? error.message : "Workspace save failed.";
    throw new WorkspaceSaveError(body?.message ?? fallback, response?.status, body?.code);
  }
  if (data?.error) {
    throw new WorkspaceSaveError(data.error, response?.status, data.code);
  }
  if (!data?.ok || !data.state) {
    throw new Error("Workspace save response was incomplete.");
  }

  const completionIdentity = await captureWorkspaceEditingIdentity(context.workspaceId);
  workspaceEditingContexts.requireCurrent(context, completionIdentity);
  workspaceSaveBaselines.set(context.contextId, {
    serverState: data.state,
    clientState: state,
    updatedAt: data.updatedAt ?? expectedUpdatedAt
  });
  return "saved";
}

/**
 * Reconciles the local workspace save baseline against the latest authoritative
 * server snapshot after direct RPC mutations (such as paper scan approval)
 * using serialized queue execution, three-way merge over actual client state,
 * and pre/post-async editing context validation.
 */
export function syncWorkspaceSaveBaseline(
  originatingContext: WorkspaceEditingContext,
  currentClientState: VoiceupRemoteState
): Promise<WorkspaceBaselineReconciliationResult<VoiceupRemoteState> | null> {
  if (!supabase) return Promise.resolve(null);
  return reconcileWorkspaceSaveBaseline({
    originatingContext,
    currentClientState,
    coordinator: workspaceEditingContexts,
    saveQueue: workspaceSaveQueue,
    baselines: workspaceSaveBaselines,
    captureIdentity: captureWorkspaceEditingIdentity,
    readSnapshot: readWorkspaceSnapshotById
  });
}

export function saveRemoteState(
  context: WorkspaceEditingContext,
  state: VoiceupRemoteState
): Promise<WorkspaceSaveOutcome> {
  if (!supabase) return Promise.reject(new Error("Shared database is unavailable."));
  return workspaceSaveQueue.enqueue(context, () => performRemoteStateSave(context, state));
}

export async function approveScanReviewItem(
  request: ApproveScanReviewItemRequest
): Promise<ScanApprovalRpcResult> {
  const client = requireSupabase();
  const { data, error } = await client.rpc("approve_voiceup_scan_review_item", {
    p_workspace_id: request.workspaceId,
    p_campaign_id: request.campaignId,
    p_review_item_id: request.reviewItemId,
    p_expected_version: request.expectedVersion,
    p_upload_fingerprint: request.uploadFingerprint,
    p_source_reference: request.sourceReference,
    p_source_row_fingerprint: request.sourceRowFingerprint,
    p_approval_key: request.approvalKey,
    p_review_payload: request.reviewPayload,
    p_supporter_fields: request.supporterFields,
    p_consent: request.consent
  });
  if (error || !data || typeof data !== "object") {
    return {
      code: "system_error",
      blocking: true,
      message: "The review item could not be approved safely. Retry after refreshing.",
      reviewItemId: request.reviewItemId
    };
  }
  return data as ScanApprovalRpcResult;
}

export async function loadAuthoritativeFieldCollectionState(
  workspaceId: string,
  campaignId: string
): Promise<AuthoritativeFieldCollectionState> {
  const client = requireSupabase();
  const [reviewResponse, supporterResponse, auditResponse] = await Promise.all([
    client
      .from("voiceup_scan_review_items")
      .select("review_payload,status,supporter_id,approval_key,upload_fingerprint,source_row_fingerprint,version,historical_link_uncertain")
      .eq("workspace_id", workspaceId)
      .eq("campaign_id", campaignId),
    client
      .from("voiceup_scan_supporters")
      .select("supporter_payload")
      .eq("workspace_id", workspaceId)
      .eq("campaign_id", campaignId),
    client
      .from("voiceup_field_collection_audit")
      .select("audit_payload")
      .eq("workspace_id", workspaceId)
      .eq("campaign_id", campaignId)
      .order("created_at", { ascending: false })
  ]);

  const firstError = reviewResponse.error ?? supporterResponse.error ?? auditResponse.error;
  if (firstError) throw new Error(firstError.message);

  return {
    reviewItems: (reviewResponse.data ?? []).map((row) => ({
      ...(row.review_payload as ScanReviewItem),
      status: row.status === "approved" ? "Approved" : row.status === "rejected" ? "Rejected" : "Needs review",
      supporterId: row.supporter_id ?? undefined,
      approvalKey: row.approval_key ?? undefined,
      uploadFingerprint: row.upload_fingerprint,
      sourceRowFingerprint: row.source_row_fingerprint,
      reviewVersion: row.version,
      historicalLinkUncertain: row.historical_link_uncertain
    })),
    supporters: (supporterResponse.data ?? []).map((row) => row.supporter_payload as Signer),
    auditLogs: (auditResponse.data ?? []).map((row) => row.audit_payload as AuditLogEntry)
  };
}

export async function recordScanApprovalBatchAudit(input: {
  workspaceId: string;
  campaignId: string;
  batchId: string;
  resultCode: "batch_started" | "batch_completed" | "batch_partial_failure";
  counts?: Record<string, number>;
}): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc("record_voiceup_scan_batch_audit", {
    p_workspace_id: input.workspaceId,
    p_campaign_id: input.campaignId,
    p_batch_id: input.batchId,
    p_result_code: input.resultCode,
    p_counts: input.counts ?? {}
  });
  if (error) throw new Error(error.message);
}

export async function loadCoordinatorNetwork(): Promise<CoordinatorNetworkSnapshot> {
  const client = requireSupabase();
  const workspaceId = await resolveWorkspaceId();
  if (!workspaceId) throw new Error("Authenticated workspace access is required.");
  const { data, error } = await client.rpc("get_voiceup_coordinator_network_with_location", {
    p_workspace_id: workspaceId
  });
  if (error || !data) throw new Error(error?.message || "Coordinator network could not be loaded.");
  return data as CoordinatorNetworkSnapshot;
}

async function extractFunctionErrorMessage(error: unknown, fallback: string): Promise<string> {
  if (error && typeof error === "object" && "context" in error) {
    const context = (error as { context?: unknown }).context;
    if (context && typeof context === "object" && "json" in context && typeof (context as { json?: unknown }).json === "function") {
      try {
        const body = await (context as Response).clone().json() as { error?: unknown; message?: unknown };
        if (typeof body?.error === "string" && body.error.trim()) return body.error.trim();
        if (typeof body?.message === "string" && body.message.trim()) return body.message.trim();
      } catch {
        // Fall through to standard error message.
      }
    }
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

export async function requestCoordinatorMobileOtp(
  workspaceId: string,
  phone: string
): Promise<CoordinatorOtpRequestResult> {
  const client = requireSupabase();
  const normalizedPhone = normalizeIndianPhone(phone);
  if (!normalizedPhone.verified) throw new Error("Enter a valid 10-digit Indian mobile number.");
  const { data, error } = await client.functions.invoke<{
    challengeId?: string;
    resendAfterSeconds?: number;
    message?: string;
    otp?: string;
    error?: string;
  }>("voiceup-otp", {
    body: {
      action: "send",
      purpose: "coordinator-mobile",
      workspaceId,
      phone: normalizedPhone.normalized,
      metadata: { source: "coordinator-network" }
    }
  });
  if (error || data?.error || !data?.challengeId) {
    throw new Error(data?.error || await extractFunctionErrorMessage(error, "Verification code could not be sent."));
  }
  return {
    challengeId: data.challengeId,
    resendAfterSeconds: data.resendAfterSeconds ?? 30,
    message: data.message ?? "Verification code sent.",
    developmentOtp: import.meta.env.DEV ? data.otp : undefined
  };
}

export async function verifyCoordinatorMobileOtp(input: {
  workspaceId: string;
  phone: string;
  challengeId: string;
  code: string;
}): Promise<CoordinatorOtpVerifyResult> {
  const client = requireSupabase();
  const normalizedPhone = normalizeIndianPhone(input.phone);
  if (!normalizedPhone.verified) throw new Error("Enter a valid 10-digit Indian mobile number.");
  const { data, error } = await client.functions.invoke<{
    verified?: boolean;
    verificationToken?: string;
    message?: string;
    error?: string;
  }>("voiceup-otp", {
    body: {
      action: "verify",
      purpose: "coordinator-mobile",
      workspaceId: input.workspaceId,
      phone: normalizedPhone.normalized,
      challengeId: input.challengeId,
      code: input.code,
      metadata: { source: "coordinator-network" }
    }
  });
  if (error || data?.error || !data?.verified || !data.verificationToken) {
    throw new Error(data?.error || await extractFunctionErrorMessage(error, "Mobile verification failed."));
  }
  return {
    verified: true,
    verificationToken: data.verificationToken,
    message: data.message ?? "Mobile number verified."
  };
}

export async function saveCoordinator(
  workspaceId: string,
  draft: CoordinatorDraft,
  verificationToken = ""
): Promise<{ id: string; referralCode: string; version: number }> {
  const client = requireSupabase();
  const { geography, campaignIds, ...coordinator } = draft;
  const { data, error } = await client.rpc("upsert_voiceup_coordinator_with_location", {
    p_workspace_id: workspaceId,
    p_coordinator: coordinator,
    p_geography: geographyForRole(geography, draft.role),
    p_campaign_ids: campaignIds,
    p_verification_token: verificationToken || null
  });
  if (error || !data) throw new Error(error?.message || "Coordinator could not be saved.");
  return data as { id: string; referralCode: string; version: number };
}

export async function changeCoordinatorStatus(input: {
  workspaceId: string;
  coordinatorId: string;
  status: CoordinatorStatus;
  expectedVersion: number;
}): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc("set_voiceup_coordinator_status", {
    p_workspace_id: input.workspaceId,
    p_coordinator_id: input.coordinatorId,
    p_status: input.status,
    p_expected_version: input.expectedVersion
  });
  if (error) throw new Error(error.message);
}

export async function removeCoordinator(input: {
  workspaceId: string;
  coordinatorId: string;
  expectedVersion: number;
}): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc("delete_voiceup_coordinator", {
    p_workspace_id: input.workspaceId,
    p_coordinator_id: input.coordinatorId,
    p_expected_version: input.expectedVersion
  });
  if (error) throw new Error(error.message);
}

export async function uploadCoordinatorPhoto(
  coordinatorId: string,
  file: File
): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
  if (file.size > 5 * 1024 * 1024) throw new Error("Coordinator photos must be 5 MB or smaller.");
  const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const result = await uploadPrivateFileToStorage(
    "campaign-private",
    `coordinators/${coordinatorId}/profile-${Date.now()}.${extension}`,
    file
  );
  return result.path;
}

export async function openCoordinatorPhoto(path: string): Promise<string> {
  return createSignedStorageUrl("campaign-private", path, 300);
}

export async function loadPublicCampaign(slug: string): Promise<PublicCampaignPayload | null> {
  if (!supabase) return null;
  const normalizedSlug = normalizePublicCampaignSlug(slug);
  if (!normalizedSlug) return null;
  const { data, error } = await supabase.functions.invoke<{
    campaign?: PublicCampaignPayload | null;
  }>("voiceup-public-campaign", {
    body: { slug: normalizedSlug }
  });
  if (error) {
    throw new Error("Campaign could not be loaded.");
  }
  const campaign = data?.campaign?.campaign;
  if (!campaign || !publicCampaignSlugsMatch(campaign.slug, normalizedSlug)) return null;
  return data?.campaign ?? null;
}

/** The campaigns shown on a customer's own web address. A server that does not know this question yet answers with an error. */
export async function listPortalCampaigns(hostname: string): Promise<unknown> {
  if (!supabase) throw new Error("backend_unavailable");
  const { data, error } = await supabase.functions.invoke("voiceup-public-campaign", { body: { action: "list_portal_campaigns", hostname, includeSummary: true } });
  if (error) throw new Error("portal_unavailable");
  return data;
}

export async function loadPublicCampaignJourney(referralCode: string): Promise<PublicCampaignJourney | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.functions.invoke<{
    journey?: Omit<PublicCampaignJourney, "publicCampaignUrl"> | null;
  }>("voiceup-public-campaign", {
    body: { action: "read_campaign_journey", referralCode }
  });
  if (error) throw new Error("Campaign journey could not be loaded.");
  if (!data?.journey) return null;
  return {
    ...data.journey,
    publicCampaignUrl: getPublicCampaignUrl(data.journey.campaignSlug)
  };
}

type CampaignLocationFunctionResponse = {
  locations?: Array<CampaignLocationRecord | CampaignLocationHierarchyEntry>;
  summary?: Omit<CampaignLocationSummary, "configurationVersion">;
  total?: number;
  limit?: number;
  offset?: number;
  hasMore?: boolean;
  nextOffset?: number | null;
  location?: Pick<CampaignLocationRecord, "id" | "version">;
  configurationVersion?: number;
  result?: "created" | "reactivated" | "duplicate" | "deactivated";
  error?: string;
};

async function invokeCampaignLocationApi(body: Record<string, unknown>): Promise<CampaignLocationFunctionResponse> {
  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<CampaignLocationFunctionResponse>(
    "voiceup-campaign-locations",
    { body }
  );
  const code = data?.error;
  if (error || code) throw new CampaignLocationApiError(code || "server_error");
  return data ?? {};
}

export async function readCampaignLocations(
  scope: CampaignLocationScope,
  options: { active?: boolean; parentPath?: Partial<CampaignLocationPath>; limit?: number; offset?: number } = {}
): Promise<{
  locations: CampaignLocationRecord[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  nextOffset: number | null;
  configurationVersion: number;
}> {
  const response = await invokeCampaignLocationApi({
    action: "read_campaign_locations",
    ...scope,
    ...options
  });
  return {
    locations: (response.locations ?? []) as CampaignLocationRecord[],
    total: response.total ?? 0,
    limit: response.limit ?? 500,
    offset: response.offset ?? 0,
    hasMore: response.hasMore ?? false,
    nextOffset: response.nextOffset ?? null,
    configurationVersion: response.configurationVersion ?? 0
  };
}

export async function readPublicCampaignLocationHierarchy(
  campaignSlug: string,
  parentPath: Partial<CampaignLocationPath>
): Promise<{
  locations: CampaignLocationHierarchyEntry[];
  total: number;
  configurationVersion: number;
}> {
  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<CampaignLocationFunctionResponse>(
    "voiceup-public-campaign",
    {
      body: {
        action: "read_campaign_location_hierarchy",
        slug: campaignSlug,
        parentPath
      }
    }
  );
  if (error || data?.error) throw new CampaignLocationApiError(data?.error || "server_error");
  return {
    locations: (data?.locations ?? []) as CampaignLocationHierarchyEntry[],
    total: data?.total ?? 0,
    configurationVersion: data?.configurationVersion ?? 0
  };
}

export async function readCampaignLocationHierarchy(
  scope: CampaignLocationScope,
  parentPath: Partial<CampaignLocationPath>
): Promise<{
  locations: CampaignLocationHierarchyEntry[];
  total: number;
  configurationVersion: number;
}> {
  const response = await invokeCampaignLocationApi({
    action: "read_campaign_location_hierarchy",
    ...scope,
    parentPath
  });
  return {
    locations: (response.locations ?? []) as CampaignLocationHierarchyEntry[],
    total: response.total ?? 0,
    configurationVersion: response.configurationVersion ?? 0
  };
}

export async function readCampaignLocationSummary(
  scope: CampaignLocationScope
): Promise<CampaignLocationSummary> {
  const response = await invokeCampaignLocationApi({
    action: "read_campaign_location_summary",
    ...scope
  });
  if (!response.summary) throw new CampaignLocationApiError("server_error");
  return {
    ...response.summary,
    configurationVersion: response.configurationVersion ?? 0
  };
}

export async function addCampaignLocation(
  scope: CampaignLocationScope,
  path: CampaignLocationPath,
  idempotencyKey: string
): Promise<{ location: Pick<CampaignLocationRecord, "id" | "version">; configurationVersion: number; result: string }> {
  const response = await invokeCampaignLocationApi({
    action: "add_campaign_location",
    ...scope,
    path,
    idempotencyKey
  });
  if (!response.location || !response.result) throw new CampaignLocationApiError("server_error");
  return {
    location: response.location,
    configurationVersion: response.configurationVersion ?? 0,
    result: response.result
  };
}

export async function deactivateCampaignLocation(
  scope: CampaignLocationScope,
  locationId: string,
  expectedVersion: number
): Promise<{ location: Pick<CampaignLocationRecord, "id" | "version">; configurationVersion: number }> {
  const response = await invokeCampaignLocationApi({
    action: "deactivate_campaign_location",
    ...scope,
    locationId,
    expectedVersion
  });
  if (!response.location) throw new CampaignLocationApiError("server_error");
  return {
    location: response.location,
    configurationVersion: response.configurationVersion ?? 0
  };
}

export interface CampaignLocationImportRow extends CampaignLocationPath {
  rowNumber: number;
  normalizedPath?: string;
  leafLevel?: CampaignLocationLeafLevel;
  classification: string;
  errorCode?: string | null;
}

export interface CampaignLocationImport {
  importId: string;
  status: "validating" | "validation_failed" | "ready" | "importing" | "completed" | "failed";
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateInFileRows: number;
  existingRows: number;
  reactivationRows: number;
  masterConflictRows: number;
  configurationVersion?: number;
  rows: CampaignLocationImportRow[];
}

export async function validateCampaignLocationImport(
  scope: CampaignLocationScope,
  rows: CampaignLocationPath[],
  idempotencyKey: string,
  contentHash: string
): Promise<CampaignLocationImport> {
  return await invokeCampaignLocationApi({
    action: "validate_campaign_location_import", ...scope, rows, idempotencyKey, contentHash
  }) as CampaignLocationImport;
}

export async function commitCampaignLocationImport(
  scope: CampaignLocationScope, importId: string, idempotencyKey: string, contentHash: string
): Promise<{ importId: string; configurationVersion: number }> {
  return await invokeCampaignLocationApi({
    action: "commit_campaign_location_import", ...scope, importId, idempotencyKey, contentHash
  }) as { importId: string; configurationVersion: number };
}

export async function readCampaignLocationImport(
  scope: CampaignLocationScope, importId: string
): Promise<CampaignLocationImport> {
  return await invokeCampaignLocationApi({
    action: "read_campaign_location_import", ...scope, importId
  }) as CampaignLocationImport;
}

export interface CommunicationOtpRequest {
  identifier: string;
  channel: OnboardingOtpChannel;
  purpose: "public-signing" | "onboarding";
  metadata?: Record<string, unknown>;
}

export async function requestCommunicationOtp({
  identifier,
  channel,
  purpose,
  metadata = {}
}: CommunicationOtpRequest): Promise<OtpRequestResult> {
  const normalizedIdentifier = channel === "email"
    ? identifier.trim().toLowerCase()
    : purpose === "public-signing" ? canonicalPublicSigningPhone(identifier) ?? "" : normalizePhone(identifier);
  if (channel === "email"
    ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedIdentifier)
    : !isValidPublicPhone(normalizedIdentifier)) {
    throw new PublicSignatureSubmissionError(
      channel === "email" ? "Enter a valid email address." : "Enter a valid phone number.",
      channel === "email" ? "invalid_email" : "invalid_phone"
    );
  }
  if (supabase) {
    const { data, error, response } = await supabase.functions.invoke<{
      challengeId?: string;
      resendAfterSeconds?: number;
      message?: string;
      otp?: string;
      verificationMethod?: "phone_otp" | "email_otp" | "whatsapp_otp" | "screen_otp";
      error?: string;
      code?: string;
    }>("voiceup-otp", {
      body: {
        action: "send",
        identifier: normalizedIdentifier,
        ...(channel !== "email" ? { phone: normalizedIdentifier } : {}),
        channel,
        purpose,
        metadata
      }
    });
    if (error || data?.error || !data?.challengeId) {
      const safeError = error ? await readPublicSigningBackendError(response) : null;
      const publicError = trustedPublicError(
        data?.error ? { message: data.error, code: data.code } : safeError,
        "Verification code could not be sent. Please retry."
      );
      throw new PublicSignatureSubmissionError(
        publicError.message,
        publicError.code
      );
    }
    const invokeBody = await readClonedInvokeJson(response);
    const returnedOtp = extractReturnedOtp(invokeBody) ?? extractReturnedOtp(data);
    return {
      challengeId: data.challengeId,
      resendAfterSeconds: data.resendAfterSeconds ?? 30,
      message: data.message ?? "Verification code sent.",
      otp: returnedOtp,
      screenOtp: data.verificationMethod === "screen_otp" ? returnedOtp : undefined,
      verificationMethod: data.verificationMethod,
      developmentOtp: data.verificationMethod === "screen_otp" || !import.meta.env.DEV ? undefined : returnedOtp,
      // A phone or e-mail code never leaves this function in a published build, even if a server were to send it back.
      ...(data.verificationMethod === "screen_otp" || import.meta.env.DEV ? {} : { otp: undefined })
    };
  }
  if (purpose === "public-signing" || channel === "email") {
    throw new PublicSignatureSubmissionError(
      "Verification service is temporarily unavailable. Please retry.",
      "server_error"
    );
  }
  // Onboarding must never issue browser-generated OTPs or claim phone ownership.
  if (purpose === "onboarding" || !import.meta.env.DEV) {
    throw new PublicSignatureSubmissionError(
      "Verification service is temporarily unavailable. Please retry.",
      "server_error"
    );
  }
  const challenges = readLocalOtpChallenges().filter((item) => item.expiresAt > Date.now());
  const challengeId = createId("otp");
  const code = String(Math.floor(100000 + Math.random() * 900000));
  challenges.push({
    challengeId,
    phone: normalizedIdentifier,
    purpose,
    code,
    expiresAt: Date.now() + 10 * 60 * 1000,
    attempts: 0
  });
  writeLocalOtpChallenges(challenges);
  return {
    challengeId,
    resendAfterSeconds: 30,
    message: metadata && Object.keys(metadata).length >= 0 ? "Development OTP generated." : "Development OTP generated.",
    developmentOtp: code
  };
}

export interface CampaignLocationLargeImportSession {
  importId: string;
  status: "validating" | "validation_failed" | "ready" | "importing" | "completed" | "failed" | "partial";
  importMode: "chunked";
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateInFileRows: number;
  existingRows: number;
  reactivationRows: number;
  masterConflictRows: number;
  importedRows: number;
  skippedRows: number;
  failedRows: number;
  chunkSize: number;
  totalChunks: number;
  completedChunks: number;
  configurationVersion?: number;
  chunks: Array<{
    chunkIndex: number;
    status: string;
    validRows: number;
    invalidRows: number;
    skippedRows: number;
    chunkRowCount: number;
  }>;
}

export interface CampaignLocationImportErrorRow extends CampaignLocationPath {
  rowNumber: number;
  classification: string;
  errorCode?: string | null;
}

export async function beginCampaignLocationLargeImport(
  scope: CampaignLocationScope,
  idempotencyKey: string,
  contentHash: string,
  totalRows: number,
  chunkSize: number,
  totalChunks: number
): Promise<Pick<CampaignLocationLargeImportSession, "importId" | "status" | "totalRows" | "totalChunks" | "completedChunks">> {
  return await invokeCampaignLocationApi({
    action: "begin_campaign_location_large_import",
    ...scope,
    idempotencyKey,
    contentHash,
    totalRows,
    chunkSize,
    totalChunks
  }) as Pick<CampaignLocationLargeImportSession, "importId" | "status" | "totalRows" | "totalChunks" | "completedChunks">;
}

export async function validateCampaignLocationImportChunk(
  scope: CampaignLocationScope,
  importId: string,
  chunkIndex: number,
  idempotencyKey: string,
  contentHash: string,
  rows: Array<CampaignLocationPath & { rowNumber: number }>
): Promise<Record<string, unknown>> {
  return await invokeCampaignLocationApi({
    action: "validate_campaign_location_import_chunk",
    ...scope,
    importId,
    chunkIndex,
    idempotencyKey,
    contentHash,
    rows
  }) as Record<string, unknown>;
}

export async function commitCampaignLocationImportChunk(
  scope: CampaignLocationScope,
  importId: string,
  chunkIndex: number,
  idempotencyKey: string,
  contentHash: string
): Promise<{ importId: string; chunkIndex: number; configurationVersion: number; importedRows: number; importStatus: string; completedChunks: number; totalChunks: number }> {
  return await invokeCampaignLocationApi({
    action: "commit_campaign_location_import_chunk",
    ...scope,
    importId,
    chunkIndex,
    idempotencyKey,
    contentHash
  }) as { importId: string; chunkIndex: number; configurationVersion: number; importedRows: number; importStatus: string; completedChunks: number; totalChunks: number };
}

export async function readCampaignLocationLargeImport(
  scope: CampaignLocationScope,
  importId: string
): Promise<CampaignLocationLargeImportSession> {
  return await invokeCampaignLocationApi({
    action: "read_campaign_location_large_import",
    ...scope,
    importId
  }) as CampaignLocationLargeImportSession;
}

export async function readCampaignLocationImportErrors(
  scope: CampaignLocationScope,
  importId: string
): Promise<{ rows: CampaignLocationImportErrorRow[] }> {
  return await invokeCampaignLocationApi({
    action: "read_campaign_location_import_errors",
    ...scope,
    importId
  }) as { rows: CampaignLocationImportErrorRow[] };
}

export async function requestOtp(
  phone: string,
  purpose: "public-signing" | "onboarding",
  metadata: Record<string, unknown> = {}
): Promise<OtpRequestResult> {
  return await requestCommunicationOtp({ identifier: phone, channel: "sms", purpose, metadata });
}

export interface CommunicationOtpVerification extends CommunicationOtpRequest {
  challengeId: string;
  code: string;
}

export async function verifyCommunicationOtp({
  challengeId,
  identifier,
  channel,
  code,
  purpose,
  metadata = {}
}: CommunicationOtpVerification): Promise<OtpVerifyResult> {
  const normalizedIdentifier = channel === "email"
    ? identifier.trim().toLowerCase()
    : purpose === "public-signing" ? canonicalPublicSigningPhone(identifier) ?? "" : normalizePhone(identifier);
  if (channel === "email"
    ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedIdentifier)
    : !isValidPublicPhone(normalizedIdentifier)) {
    throw new PublicSignatureSubmissionError(
      channel === "email" ? "Enter a valid email address." : "Enter a valid phone number.",
      channel === "email" ? "invalid_email" : "invalid_phone"
    );
  }
  if (supabase) {
    const { data, error, response } = await supabase.functions.invoke<{
      verified?: boolean;
      verificationToken?: string;
      verificationMethod?: "phone_otp" | "email_otp" | "whatsapp_otp" | "screen_otp";
      phoneOwnershipVerified?: boolean;
      emailOwnershipVerified?: boolean;
      whatsappOwnershipVerified?: boolean;
      message?: string;
      error?: string;
      code?: string;
    }>("voiceup-otp", {
      body: {
        action: "verify",
        challengeId,
        identifier: normalizedIdentifier,
        ...(channel !== "email" ? { phone: normalizedIdentifier } : {}),
        channel,
        code,
        purpose,
        metadata
      }
    });
    if (error || data?.error || !data?.verified || !data.verificationToken) {
      const safeError = error ? await readPublicSigningBackendError(response) : null;
      const publicError = trustedPublicError(
        data?.error ? { message: data.error, code: data.code } : safeError,
        "Phone verification failed. Please retry."
      );
      throw new PublicSignatureSubmissionError(
        publicError.message,
        publicError.code
      );
    }
    return {
      verified: true,
      verificationToken: data.verificationToken,
      verificationMethod: data.verificationMethod,
      phoneOwnershipVerified: data.phoneOwnershipVerified,
      emailOwnershipVerified: data.emailOwnershipVerified,
      whatsappOwnershipVerified: data.whatsappOwnershipVerified,
      message: data.message ?? "Verification complete."
    };
  }
  if (purpose === "public-signing" || channel === "email") {
    throw new PublicSignatureSubmissionError(
      "Verification service is temporarily unavailable. Please retry.",
      "server_error"
    );
  }
  // Only the server may verify ownership for creator onboarding.
  if (purpose === "onboarding") {
    throw new PublicSignatureSubmissionError(
      "Verification service is temporarily unavailable. Please retry.",
      "server_error"
    );
  }
  const challenges = readLocalOtpChallenges().filter((item) => item.expiresAt > Date.now());
  const challenge = challenges.find(
    (item) => item.challengeId === challengeId && item.phone === normalizedIdentifier && item.purpose === purpose
  );

  if (!challenge) {
    throw new Error("OTP challenge not found.");
  }

  if (challenge.code !== String(code).trim()) {
    challenge.attempts += 1;
    writeLocalOtpChallenges(challenges);
    throw new Error("Invalid OTP.");
  }

  const nextChallenges = challenges.filter((item) => item.challengeId !== challengeId);
  writeLocalOtpChallenges(nextChallenges);

  const result: OtpVerifyResult = {
    verified: true,
    verificationToken: createSecureToken("otpv"),
    verificationMethod: "phone_otp",
    phoneOwnershipVerified: true,
    message: metadata && Object.keys(metadata).length >= 0 ? "Verification complete." : "Verification complete."
  };
  return result;
}

export async function verifyOtp(
  challengeId: string,
  phone: string,
  code: string,
  purpose: "public-signing" | "onboarding",
  metadata: Record<string, unknown> = {}
): Promise<OtpVerifyResult> {
  return await verifyCommunicationOtp({
    challengeId,
    identifier: phone,
    channel: "sms",
    code,
    purpose,
    metadata
  });
}

export async function getOnboardingOtpPolicy(): Promise<OnboardingOtpPolicy> {
  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<OnboardingOtpPolicy & { error?: string }>("voiceup-otp", {
    body: { action: "get_policy", purpose: "onboarding" }
  });
  if (error || data?.error || !Array.isArray(data?.enabledChannels) || !Array.isArray(data?.operationalChannels)) {
    throw new Error("Verification policy is unavailable.");
  }
  return data;
}

export async function issueOnboardingEmailProof(): Promise<string> {
  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<{ verificationToken?: string; error?: string }>("voiceup-otp", {
    body: { action: "issue_onboarding_email_proof", purpose: "onboarding" }
  });
  if (error || data?.error || !data?.verificationToken) {
    throw new Error(data?.error || "Fresh email verification could not be established.");
  }
  return data.verificationToken;
}

export async function updateOnboardingOtpPolicy(input: {
  scope: "platform" | "application";
  verificationRequired: boolean;
  enabledChannels: OnboardingOtpChannel[];
  defaultChannel: OnboardingOtpChannel;
}): Promise<OnboardingOtpPolicy> {
  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<OnboardingOtpPolicy & { error?: string }>("voiceup-otp", {
    body: { action: "update_policy", purpose: "onboarding", ...input }
  });
  if (error || data?.error || !Array.isArray(data?.enabledChannels)) {
    throw new Error("Verification policy could not be saved.");
  }
  return data;
}

export async function reviewTrialCampaign(reviewDraft: object) {
  const { data, error } = await requireSupabase().functions.invoke<{
    revision: { campaign: Campaign; organization: Organization; authorities: AuthorityRule[] };
    principal: string; expires: number; signature: string;
  }>("voiceup-trial-review", { body: { action: "review", reviewDraft } });
  if (error || !data?.signature || !data.revision?.campaign) {
    throw new Error("Campaign preview unavailable. Nothing was published.");
  }
  return data;
}

export async function createTrialWorkspace(payload: unknown): Promise<{
  result: {
    campaign: Campaign;
    organization: Organization;
    userId: string;
    tenantId: string;
    workspaceId: string;
    shareUrl: string;
    shortUrl: string;
    qrValue: string;
    trialEndsAt: string;
    restored: boolean;
  };
  state: VoiceupRemoteState;
  customerSessionToken: string;
}> {
  // ORGANIZE bootstrap is server-authorized. Never create an admin workspace
  // with a browser-generated guest ID or browser-written database row.
  const client = requireSupabase();
  const { data: auth, error: authError } = await client.auth.getUser();
  if (authError || !auth.user?.id) {
    throw new Error("A verified onboarding session is required before creating a workspace.");
  }
  const request = (payload ?? {}) as Record<string, unknown>;
  const otpChannel = String(request.otpChannel ?? "email");
  if (otpChannel === "email" && (
    !auth.user.email_confirmed_at ||
    String(request.email ?? "").trim().toLowerCase() !== (auth.user.email ?? "").trim().toLowerCase()
  )) {
    throw new Error("The verified email must match the creator email.");
  }
  const { data, error } = await client.functions.invoke<{
    result: {
      campaign: Campaign;
      organization: Organization;
      userId: string;
      tenantId: string;
      workspaceId: string;
      shareUrl: string;
      shortUrl: string;
      qrValue: string;
      trialEndsAt: string;
      restored: boolean;
    };
    state: VoiceupRemoteState;
    customerSessionToken: string;
    error?: string;
  }>("voiceup-trial-review", { body: { payload: request } });
  if (error || !data?.result || !data?.state || !data.customerSessionToken) {
    throw new Error(data?.error || error?.message || "Secure onboarding failed.");
  }
  if (data.result.userId !== auth.user.id) {
    throw new Error("Onboarding returned an unexpected administrator identity.");
  }
  writeCustomerSessionToken(data.customerSessionToken, data.result.workspaceId);
  return {
    result: data.result,
    state: data.state,
    customerSessionToken: data.customerSessionToken
  };
}

export async function submitPublicSignatureSecure(
  slug: string,
  signer: unknown,
  consent?: {
    consentAccepted: boolean;
    consentText: string;
    consentVersion: string;
    consentAcceptedAt: string;
    consentSource: "public_web";
  },
  communicationConsent = false,
  idempotencyKey = createPublicParticipationIdempotencyKey("support")
): Promise<{ outcome: "screen_submission_received" } | {
  outcome?: never;
  signer: Signer;
  message: string;
  metrics: PublicCampaignPayload["metrics"];
  supporterAccountClaimGrant?: SupporterAccountClaimGrant;
  participationReceipt?: ParticipationReceiptResult;
}> {
  const result = await mutatePublicParticipation({
    slug,
    action: "submit_support",
    signer,
    consent,
    communicationConsent,
    idempotencyKey
  });
  if (result.outcome === "screen_submission_received") {
    return { outcome: "screen_submission_received" };
  }
  if (!result.signer) throw new Error("Signature submission failed.");
  return {
    signer: result.signer,
    message: result.message,
    metrics: result.metrics,
    supporterAccountClaimGrant: result.supporterAccountClaimGrant,
    participationReceipt: result.participationReceipt
  };
}

export function createPublicParticipationIdempotencyKey(scope: string): string {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${scope}:${random}`;
}

export async function mutatePublicParticipation(input: {
  slug: string;
  action: PublicParticipationAction;
  phone?: string;
  otpVerificationToken?: string;
  idempotencyKey: string;
  signer?: unknown;
  consent?: {
    consentAccepted: boolean;
    consentText: string;
    consentVersion: string;
    consentAcceptedAt: string;
    consentSource: "public_web";
  };
  payload?: {
    profile?: Record<string, unknown>;
    consents?: Record<string, {
      granted: boolean;
      version: string;
      policyId?: string;
    }>;
    application?: Record<string, unknown>;
    baseUpdatedAt?: string;
  };
  communicationConsent?: boolean;
}): Promise<PublicParticipationResult> {
  const client = requireSupabase();
  const { data, error, response } = await client.functions.invoke<
    PublicParticipationResult & { error?: string; code?: string; retryable?: boolean }
  >("voiceup-public-signing", {
    body: {
      slug: input.slug,
      action: input.action,
      phone: input.phone,
      otpVerificationToken: input.otpVerificationToken,
      idempotencyKey: input.idempotencyKey,
      signer: input.signer,
      consent: input.consent,
      payload: input.payload,
      communicationConsent: input.communicationConsent,
      clientVersion: "public-participation-v1"
    }
  });
  if (error) {
    throw await readPublicParticipationInvokeError(error, response);
  }
  if (!data) {
    throw new Error("Participation request failed.");
  }
  if (data.error) {
    throw new PublicSignatureSubmissionError(data.error, data.code);
  }
  return data;
}

export async function submitParticipationRequest(input: {
  slug: string;
  phone: string;
  otpVerificationToken: string;
  idempotencyKey: string;
  request: ParticipationRequestSubmission;
}): Promise<{ request: ParticipationRequest; message: string }> {
  const client = requireSupabase();
  const { data, error, response } = await client.functions.invoke<{
    request?: ParticipationRequest;
    message?: string;
    error?: string;
    code?: string;
    retryable?: boolean;
  }>("voiceup-public-signing", {
    body: {
      slug: input.slug,
      action: "submit_participation_request",
      phone: input.phone,
      otpVerificationToken: input.otpVerificationToken,
      idempotencyKey: input.idempotencyKey,
      payload: { request: input.request },
      clientVersion: "public-participation-v1"
    }
  });
  if (error) {
    throw await readPublicParticipationInvokeError(error, response);
  }
  if (!data) {
    throw new Error("Participation request failed.");
  }
  if (data.error) {
    throw new PublicSignatureSubmissionError(data.error, data.code);
  }
  if (!data.request || !data.message) {
    throw new Error("Participation request response was incomplete.");
  }
  return { request: data.request, message: data.message };
}

export async function readOwnParticipationRequests(input: {
  slug: string;
  phone: string;
  otpVerificationToken: string;
}): Promise<PublicParticipationRequest[]> {
  const client = requireSupabase();
  const { data, error, response } = await client.functions.invoke<{
    requests?: PublicParticipationRequest[];
    error?: string;
    code?: string;
  }>("voiceup-public-signing", {
    body: {
      slug: input.slug,
      action: "read_participation_requests",
      phone: input.phone,
      otpVerificationToken: input.otpVerificationToken,
      clientVersion: "public-participation-v1"
    }
  });
  if (error) {
    throw await readPublicParticipationInvokeError(error, response);
  }
  if (!data) {
    throw new Error("Movement requests could not be loaded.");
  }
  if (data.error) {
    throw new PublicSignatureSubmissionError(data.error, data.code);
  }
  if (!Array.isArray(data.requests)) {
    throw new Error("Movement request response was incomplete.");
  }
  return data.requests;
}

export async function uploadPublicSupporterPhoto(input: {
  slug: string;
  supporterId: string;
  phone: string;
  otpVerificationToken: string;
  file: File;
}): Promise<{ signer: Signer; message: string }> {
  const client = requireSupabase();
  if (!input.file.type.startsWith("image/")) throw new Error("Choose an image file.");
  if (input.file.size <= 0 || input.file.size > 5 * 1024 * 1024) {
    throw new Error("Supporter photos must be 5 MB or smaller.");
  }
  const commonBody = {
    slug: input.slug,
    supporterId: input.supporterId,
    phone: input.phone,
    otpVerificationToken: input.otpVerificationToken
  };
  const { data: prepared, error: prepareError, response: prepareResponse } = await client.functions.invoke<{
    path?: string;
    token?: string;
    error?: string;
    code?: string;
  }>("voiceup-public-signing", {
    body: {
      ...commonBody,
      action: "prepare_supporter_photo",
      idempotencyKey: createPublicParticipationIdempotencyKey("photo-prepare"),
      contentType: input.file.type,
      fileSize: input.file.size
    }
  });
  if (prepareError || prepared?.error || !prepared?.path || !prepared.token) {
    const safeError = prepareError ? await readPublicSigningBackendError(prepareResponse) : null;
    const publicError = trustedPublicError(
      prepared?.error ? { message: prepared.error, code: prepared.code } : safeError,
      "Private photo upload could not be prepared."
    );
    throw new PublicSignatureSubmissionError(
      publicError.message,
      publicError.code
    );
  }

  const { error: uploadError } = await client.storage
    .from("campaign-private")
    .uploadToSignedUrl(prepared.path, prepared.token, input.file, {
      contentType: input.file.type,
      upsert: false
    });
  if (uploadError) throw new Error("Private photo upload failed. Please retry.");

  const { data: attached, error: attachError, response: attachResponse } = await client.functions.invoke<{
    signer?: Signer;
    message?: string;
    error?: string;
    code?: string;
  }>("voiceup-public-signing", {
    body: {
      ...commonBody,
      action: "attach_supporter_photo",
      idempotencyKey: createPublicParticipationIdempotencyKey("photo-attach"),
      path: prepared.path
    }
  });
  if (attachError || attached?.error || !attached?.signer) {
    const safeError = attachError ? await readPublicSigningBackendError(attachResponse) : null;
    const publicError = trustedPublicError(
      attached?.error ? { message: attached.error, code: attached.code } : safeError,
      "Private photo could not be attached."
    );
    throw new PublicSignatureSubmissionError(
      publicError.message,
      publicError.code
    );
  }
  return {
    signer: attached.signer,
    message: attached.message ?? "Private profile photo saved."
  };
}

export class PublicSignatureSubmissionError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = "PublicSignatureSubmissionError";
    this.code = code;
  }
}

interface PublicParticipationErrorResponse {
  clone?: () => PublicParticipationErrorResponse;
  json?: () => Promise<unknown>;
}

export async function readPublicParticipationInvokeError(
  invokeError: unknown,
  response?: PublicParticipationErrorResponse
): Promise<PublicSignatureSubmissionError> {
  const contextualResponse =
    response ??
    (
      invokeError &&
      typeof invokeError === "object" &&
      "context" in invokeError
        ? (invokeError as { context?: PublicParticipationErrorResponse }).context
        : undefined
    );
  const safeError = await readPublicSigningBackendError(contextualResponse);
  const publicError = trustedPublicError(safeError, "Participation request failed. Please retry.");
  return new PublicSignatureSubmissionError(publicError.message, publicError.code);
}

export async function uploadFileToStorage(bucket: string, path: string, file: File) {
  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    throw new Error("Authenticated workspace access is required before uploading files.");
  }

  const workspaceId = await resolveWorkspaceId();
  if (!workspaceId) {
    throw new Error("Authenticated user does not have a workspace membership.");
  }
  const workspaceScopedPath = path.startsWith(`${workspaceId}/`)
    ? path
    : `${workspaceId}/${path}`;

  const { error } = await supabase.storage.from(bucket).upload(workspaceScopedPath, file, {
    cacheControl: "3600",
    contentType: file.type || "application/octet-stream",
    upsert: false
  });

  if (error) {
    throw new Error(error.message);
  }

  const { data } = supabase.storage.from(bucket).getPublicUrl(workspaceScopedPath);

  return {
    path: workspaceScopedPath,
    publicUrl: data.publicUrl
  };
}

export async function uploadPrivateFileToStorage(bucket: string, path: string, file: File) {
  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    throw new Error("Authenticated workspace access is required before uploading files.");
  }

  const workspaceId = await resolveSecureStorageWorkspaceId();
  if (!workspaceId) {
    throw new Error("Authenticated user does not have a workspace membership.");
  }
  const workspaceScopedPath = path.startsWith(`${workspaceId}/`)
    ? path
    : `${workspaceId}/${path}`;

  const { error } = await supabase.storage.from(bucket).upload(workspaceScopedPath, file, {
    cacheControl: "3600",
    contentType: file.type || "application/octet-stream",
    upsert: false
  });
  if (error) throw new Error(error.message);

  return { path: workspaceScopedPath };
}

export async function createSignedStorageUrl(bucket: string, path: string, expiresInSeconds = 300) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const trimmedPath = path.trim();
  if (
    !trimmedPath
    || /^(?:data:|blob:|https?:|file:|\/\/|\\)/i.test(trimmedPath)
    || trimmedPath.startsWith("/")
    || trimmedPath.includes("..")
  ) {
    throw new Error("Invalid private storage object path.");
  }
  const user = await getCurrentAuthUser();
  if (!user) throw new Error("Authenticated workspace access is required before opening files.");
  const workspaceId = await resolveSecureStorageWorkspaceId();
  if (!workspaceId || !trimmedPath.startsWith(`${workspaceId}/`)) {
    throw new Error("The requested file is outside the authenticated workspace.");
  }

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(trimmedPath, Math.max(60, Math.min(expiresInSeconds, 600)));
  if (error || !data?.signedUrl) throw new Error(error?.message || "Unable to create signed file URL.");
  return data.signedUrl;
}

export interface AuthorizedPrivateScanEvidenceResult {
  authorized: boolean;
  bucket: "campaign-private";
  objectPath: string;
}

/**
 * Authorizes access to a private campaign scan evidence file on the server
 * (verifying workspace, campaign assignment, and safe object key scoping, and
 * recording an immutable audit entry) before minting a short-lived signed URL.
 */
export async function authorizePrivateScanEvidence(input: {
  workspaceId: string;
  campaignId: string;
  reviewItemId: string;
}): Promise<AuthorizedPrivateScanEvidenceResult> {
  const client = requireSupabase();
  const { data, error } = await client.rpc("voiceup_authorize_private_scan_evidence", {
    p_workspace_id: input.workspaceId,
    p_campaign_id: input.campaignId,
    p_review_item_id: input.reviewItemId
  });
  const payload = data as Partial<AuthorizedPrivateScanEvidenceResult> | null;
  if (error || !payload?.authorized || !payload.objectPath) {
    throw new Error(error?.message || "Private evidence access was denied for this campaign.");
  }
  return {
    authorized: true,
    bucket: "campaign-private",
    objectPath: payload.objectPath
  };
}

export async function openAuthorizedPrivateScanEvidence(
  workspaceId: string,
  campaignId: string,
  scan: Pick<ScanReviewItem, "id" | "campaignId" | "filePath">,
  expiresInSeconds = 300
): Promise<string> {
  const filePath = scan.filePath?.trim() ?? "";
  if (
    !filePath
    || /^(?:data:|blob:|https?:|file:|\/\/|\\)/i.test(filePath)
    || filePath.includes("..")
    || !filePath.startsWith(`${workspaceId}/${campaignId}/`)
    || scan.campaignId !== campaignId
  ) {
    throw new Error("Private evidence path does not belong to the authorized workspace and campaign.");
  }
  const authorized = await authorizePrivateScanEvidence({
    workspaceId,
    campaignId,
    reviewItemId: scan.id
  });
  return createSignedStorageUrl("campaign-private", authorized.objectPath, expiresInSeconds);
}


export async function invokeCampaignNotificationPolicies(
  request: {
    action: "list" | "save";
    workspaceId: string;
    campaignId: string;
    policy?: {
      eventType: string;
      channel: "email";
      enabled: boolean;
      expectedRevision: number;
    };
  }
): Promise<unknown> {
  const client = requireSupabase();

  if (getCurrentWorkspaceId() !== request.workspaceId) {
    throw new Error("notification_scope_changed");
  }

  const { data, error } = await client.functions.invoke(
    "voiceup-notification-policies",
    { body: request }
  );

  if (error) {
    const context = (error as { context?: Response }).context;
    if (context?.status === 409) {
      throw new Error("notification_revision_conflict");
    }
    throw new Error("notification_request_failed");
  }

  return data;
}

export async function authorityResearchWritesSupported(): Promise<boolean> {
  const { data, error } = await requireSupabase().rpc("voiceup_authority_research_writes_supported");
  return !error && data === true;
}

export async function discoverCampaignAuthority(workspaceId: string, campaignId: string,
  field?: import("../supabase/functions/_shared/publicOfficeholderProfiles.ts").PublicProfileField) {
  if (getCurrentWorkspaceId() !== workspaceId) throw new Error("authority_scope_changed");
  const { data, error } = await requireSupabase().functions.invoke<{
    discovery: import("../supabase/functions/_shared/odishaAuthorityDiscovery.ts").OdishaAuthorityDiscovery;
    locationReference: import("./businessOs/location/persistence/PersistedLocationReference.ts").PersistedCanonicalLocationReference;
  }>("voiceup-authority-discovery", { body: { workspaceId, campaignId, ...(field ? { field } : {}) } });
  if (error || !data?.discovery || !data.locationReference || getCurrentWorkspaceId() !== workspaceId) {
    throw new Error("authority_discovery_unavailable");
  }
  return data;
}

export async function listFieldCollectionCommunications(
  workspaceId: string,
  campaignId: string
): Promise<ConfirmationQueueItem[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc("voiceup_list_field_collection_communications", {
    p_workspace_id: workspaceId,
    p_campaign_id: campaignId
  });
  if (error || !data || typeof data !== "object") {
    throw new Error(error?.message || "Could not load Field Collection communication outbox.");
  }
  const items = (data as { items?: ConfirmationQueueItem[] }).items;
  return Array.isArray(items) ? items : [];
}

export async function retryFieldCollectionNotification(
  workspaceId: string,
  campaignId: string,
  outboxId: string
): Promise<{ retried: boolean; status?: string; attemptCount?: number; message?: string }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc("voiceup_retry_field_collection_notification", {
    p_workspace_id: workspaceId,
    p_campaign_id: campaignId,
    p_outbox_id: outboxId
  });
  if (error || !data || typeof data !== "object") {
    throw new Error(error?.message || "Could not retry Field Collection notification.");
  }
  return data as { retried: boolean; status?: string; attemptCount?: number; message?: string };
}

export async function resolvePaperSupporterActivation(
  activationToken: string
): Promise<PaperSupporterActivationResolution> {
  const client = requireSupabase();
  const { data, error } = await client.rpc("voiceup_resolve_paper_supporter_activation", {
    p_activation_token: activationToken
  });
  if (error || !data || typeof data !== "object") {
    return { valid: false, code: "activation_lookup_failed" };
  }
  return data as PaperSupporterActivationResolution;
}

export async function claimPaperSupporterActivation(
  activationToken: string
): Promise<PaperSupporterActivationClaimResult> {
  const client = requireSupabase();
  const { data, error } = await client.rpc("voiceup_claim_paper_supporter_activation", {
    p_activation_token: activationToken
  });
  if (error || !data || typeof data !== "object") {
    throw new Error(error?.message || "Could not activate paper supporter account access.");
  }
  return data as PaperSupporterActivationClaimResult;
}

export interface FieldCollectionServerDashboardPayload {
  authorizedRole: "collector" | "volunteer" | "coordinator" | "campaign_admin";
  actorUserId?: string;
  accountId?: string;
  coordinatorId?: string;
  jurisdictionScoped: boolean;
  scanItems: ScanReviewItem[];
  supporters: Signer[];
  outboxItems: ConfirmationQueueItem[];
  auditLogs: AuditLogEntry[];
}

export async function getFieldCollectionRoleDashboard(
  workspaceId: string,
  campaignId: string
): Promise<FieldCollectionServerDashboardPayload> {
  const client = requireSupabase();
  const { data, error } = await client.rpc("voiceup_get_field_collection_dashboard", {
    p_workspace_id: workspaceId,
    p_campaign_id: campaignId
  });
  if (error || !data || typeof data !== "object" || !(data as { authorizedRole?: string }).authorizedRole) {
    throw new Error(error?.message || "Unauthorized Field Collection dashboard access.");
  }
  const payload = data as Partial<FieldCollectionServerDashboardPayload>;
  return {
    authorizedRole: payload.authorizedRole!,
    actorUserId: payload.actorUserId,
    accountId: payload.accountId,
    coordinatorId: payload.coordinatorId,
    jurisdictionScoped: Boolean(payload.jurisdictionScoped),
    scanItems: Array.isArray(payload.scanItems) ? payload.scanItems : [],
    supporters: Array.isArray(payload.supporters) ? payload.supporters : [],
    outboxItems: Array.isArray(payload.outboxItems) ? payload.outboxItems : [],
    auditLogs: Array.isArray(payload.auditLogs) ? payload.auditLogs : []
  };
}

export async function campaignAssetRequest<T>(body:FormData|Record<string,unknown>):Promise<T>{
  const {data,error}=await requireSupabase().functions.invoke<T>("voiceup-campaign-assets",{body});
  if(error || !data) throw new Error("campaign_asset_unavailable");
  return data;
}
