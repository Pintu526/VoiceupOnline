import {
  normalizePublicCampaignSlug
} from "./publicCampaignSlug.ts";
import { workspaceStatesEqual } from "./workspaceStateMerge.ts";

type JsonRecord = Record<string, unknown>;

export type WorkspaceOwnershipErrorCode =
  | "workspace_organization_required"
  | "organization_identity_change_forbidden"
  | "campaign_identity_required"
  | "duplicate_campaign_identity"
  | "campaign_removal_forbidden"
  | "campaign_identity_change_forbidden"
  | "foreign_campaign_forbidden"
  | "signer_identity_required"
  | "duplicate_signer_identity"
  | "signer_campaign_forbidden"
  | "signer_campaign_change_forbidden"
  | "resource_campaign_forbidden"
  | "campaign_admin_assignment_required"
  | "campaign_admin_scope_forbidden";

export class WorkspaceOwnershipError extends Error {
  readonly code: WorkspaceOwnershipErrorCode;

  constructor(code: WorkspaceOwnershipErrorCode) {
    super(code);
    this.name = "WorkspaceOwnershipError";
    this.code = code;
  }
}

export interface ForeignCampaignOwnership {
  campaignIds: ReadonlyMap<string, string>;
  campaignSlugs: ReadonlyMap<string, string>;
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function records(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function requiredString(value: unknown, code: WorkspaceOwnershipErrorCode): string {
  const result = String(value ?? "").trim();
  if (!result) throw new WorkspaceOwnershipError(code);
  return result;
}

function uniqueBy(values: string[], code: WorkspaceOwnershipErrorCode): void {
  if (new Set(values).size !== values.length) throw new WorkspaceOwnershipError(code);
}

function recordMap(value: unknown): Map<string, JsonRecord> {
  return new Map(records(value).map((entry) => [String(entry.id ?? "").trim(), entry]));
}

function validateCampaignOwnedResources(
  state: JsonRecord,
  workspaceId: string,
  campaignIds: ReadonlySet<string>
): void {
  for (const collectionName of ["scanItems", "media", "campaignMedia", "supporterMedia"]) {
    for (const resource of records(state[collectionName])) {
      const campaignId = String(resource.campaignId ?? "").trim();
      if (campaignId && !campaignIds.has(campaignId)) {
        throw new WorkspaceOwnershipError("resource_campaign_forbidden");
      }
      const resourceWorkspaceId = String(resource.workspaceId ?? "").trim();
      if (resourceWorkspaceId && resourceWorkspaceId !== workspaceId) {
        throw new WorkspaceOwnershipError("resource_campaign_forbidden");
      }
    }
  }
}

export function validateWorkspaceStateOwnership(input: {
  workspaceId: string;
  authoritativeState: unknown;
  requestedState: unknown;
  foreignOwnership?: ForeignCampaignOwnership;
}): void {
  const authoritative = isRecord(input.authoritativeState) ? input.authoritativeState : {};
  const requested = isRecord(input.requestedState) ? input.requestedState : {};
  const previousOrganization = isRecord(authoritative.organization) ? authoritative.organization : {};
  const nextOrganization = isRecord(requested.organization) ? requested.organization : {};
  const previousOrganizationId = requiredString(
    previousOrganization.id,
    "workspace_organization_required"
  );
  const nextOrganizationId = requiredString(nextOrganization.id, "workspace_organization_required");
  if (previousOrganizationId !== nextOrganizationId) {
    throw new WorkspaceOwnershipError("organization_identity_change_forbidden");
  }

  const previousCampaigns = recordMap(authoritative.campaigns);
  const nextCampaigns = records(requested.campaigns);
  const nextIds = nextCampaigns.map((campaign) => requiredString(campaign.id, "campaign_identity_required"));
  const nextSlugs = nextCampaigns.map((campaign) => {
    const slug = normalizePublicCampaignSlug(campaign.slug);
    if (!slug) throw new WorkspaceOwnershipError("campaign_identity_required");
    return slug;
  });
  uniqueBy(nextIds, "duplicate_campaign_identity");
  uniqueBy(nextSlugs, "duplicate_campaign_identity");
  const nextIdSet = new Set(nextIds);

  for (const [campaignId, previousCampaign] of previousCampaigns) {
    if (!campaignId || !nextIdSet.has(campaignId)) {
      throw new WorkspaceOwnershipError("campaign_removal_forbidden");
    }
    const nextCampaign = nextCampaigns.find((campaign) => String(campaign.id ?? "").trim() === campaignId)!;
    if (normalizePublicCampaignSlug(nextCampaign.slug) !== normalizePublicCampaignSlug(previousCampaign.slug)) {
      throw new WorkspaceOwnershipError("campaign_identity_change_forbidden");
    }
  }

  for (const [index, campaign] of nextCampaigns.entries()) {
    const campaignId = nextIds[index];
    const slug = nextSlugs[index];
    const embeddedWorkspaceId = String(campaign.workspaceId ?? "").trim();
    const embeddedOrganizationId = String(campaign.organizationId ?? "").trim();
    if (
      (embeddedWorkspaceId && embeddedWorkspaceId !== input.workspaceId)
      || (embeddedOrganizationId && embeddedOrganizationId !== nextOrganizationId)
      || (input.foreignOwnership?.campaignIds.has(campaignId)
        && input.foreignOwnership.campaignIds.get(campaignId) !== input.workspaceId)
      || (input.foreignOwnership?.campaignSlugs.has(slug)
        && input.foreignOwnership.campaignSlugs.get(slug) !== input.workspaceId)
    ) {
      throw new WorkspaceOwnershipError("foreign_campaign_forbidden");
    }
  }

  const previousSigners = recordMap(authoritative.signers);
  const nextSigners = records(requested.signers);
  const signerIds = nextSigners.map((signer) => requiredString(signer.id, "signer_identity_required"));
  uniqueBy(signerIds, "duplicate_signer_identity");
  for (const signer of nextSigners) {
    const signerId = String(signer.id ?? "").trim();
    const campaignId = requiredString(signer.campaignId, "signer_campaign_forbidden");
    if (!nextIdSet.has(campaignId)) {
      throw new WorkspaceOwnershipError("signer_campaign_forbidden");
    }
    const previousSigner = previousSigners.get(signerId);
    if (previousSigner && String(previousSigner.campaignId ?? "").trim() !== campaignId) {
      throw new WorkspaceOwnershipError("signer_campaign_change_forbidden");
    }
    const consentWorkspaceId = String(signer.consentWorkspaceId ?? "").trim();
    if (consentWorkspaceId && consentWorkspaceId !== input.workspaceId) {
      throw new WorkspaceOwnershipError("signer_campaign_forbidden");
    }
  }
  validateCampaignOwnedResources(requested, input.workspaceId, nextIdSet);
}

function collectionIsCampaignScoped(
  authoritativeValue: unknown,
  requestedValue: unknown,
  assignedCampaignIds: ReadonlySet<string>
): boolean {
  const authoritative = records(authoritativeValue);
  const requested = records(requestedValue);
  const untouchedAuthoritative = authoritative.filter(
    (entry) => !assignedCampaignIds.has(String(entry.campaignId ?? entry.id ?? ""))
  );
  const untouchedRequested = requested.filter(
    (entry) => !assignedCampaignIds.has(String(entry.campaignId ?? entry.id ?? ""))
  );
  return workspaceStatesEqual(untouchedAuthoritative, untouchedRequested);
}

export function validateCampaignAdminWorkspaceChange(input: {
  authoritativeState: unknown;
  requestedState: unknown;
  assignedCampaignIds: ReadonlySet<string>;
}): void {
  if (input.assignedCampaignIds.size === 0) {
    throw new WorkspaceOwnershipError("campaign_admin_assignment_required");
  }
  const authoritative = isRecord(input.authoritativeState) ? input.authoritativeState : {};
  const requested = isRecord(input.requestedState) ? input.requestedState : {};
  const scopedCollections = new Set(["campaigns", "signers", "scanItems", "auditLogs"]);

  for (const key of new Set([...Object.keys(authoritative), ...Object.keys(requested)])) {
    if (scopedCollections.has(key)) continue;
    if (!workspaceStatesEqual(authoritative[key], requested[key])) {
      throw new WorkspaceOwnershipError("campaign_admin_scope_forbidden");
    }
  }
  for (const key of scopedCollections) {
    if (!collectionIsCampaignScoped(authoritative[key], requested[key], input.assignedCampaignIds)) {
      throw new WorkspaceOwnershipError("campaign_admin_scope_forbidden");
    }
  }
}

const CAMPAIGN_SCOPED_COLLECTIONS = [
  "campaigns",
  "signers",
  "scanItems",
  "auditLogs",
  "media",
  "campaignMedia",
  "supporterMedia"
] as const;

function sanitizeOrganizationForCampaignScope(organization: unknown): unknown {
  if (!isRecord(organization)) return null;
  // Delegates need feature limits, branding and geography. New organization
  // fields must remain server-only until specifically reviewed for this scope.
  const visible: JsonRecord = { ownerEmail: "", billingEmail: "", paymentReference: "" };
  for (const key of [
    "id", "name", "plan", "subscriptionStatus", "trialEndsAt", "monthlySignatureLimit",
    "monthlyScanLimit", "monthlyMessageLimit", "bonusSignatureCredits", "bonusScanCredits",
    "bonusMessageCredits", "customBranding", "customDomain", "seats", "campaignDurationDays",
    "supporterCountEstimate", "enabledFeatureKeys", "locationGovernance", "bonusStorageMb",
    "bonusOperatorSeats", "bonusSmsCredits", "bonusWhatsappCredits", "bonusOcrPages", "bonusAiCredits"
  ]) {
    if (Object.prototype.hasOwnProperty.call(organization, key)) visible[key] = organization[key];
  }
  return visible;
}

/**
 * R01: Server-side campaign-scoped workspace projection.
 * Filters campaigns, signers, scans, audits, and media to ONLY the caller's live
 * authorized campaigns and masks workspace-level billing/owner PII.
 * Must be applied to BOTH `state` and `baseState` on load and save responses.
 */
export function projectWorkspaceStateForAssignedCampaigns(
  state: unknown,
  assignedCampaignIds: ReadonlySet<string>
): JsonRecord {
  const source = isRecord(state) ? state : {};
  const projected: JsonRecord = {};
  for (const key of Object.keys(source)) {
    if (key === "organization") {
      projected[key] = sanitizeOrganizationForCampaignScope(source[key]);
      continue;
    }
    if ((CAMPAIGN_SCOPED_COLLECTIONS as readonly string[]).includes(key)) {
      const items = records(source[key]);
      projected[key] = items.filter((entry) => {
        const campaignId = String(entry.campaignId ?? (key === "campaigns" ? entry.id : "") ?? "").trim();
        return Boolean(campaignId && assignedCampaignIds.has(campaignId));
      });
      continue;
    }
    projected[key] = source[key];
  }
  return projected;
}

/**
 * R01: Reconstructs the full authoritative server document from a delegated caller's
 * campaign-scoped save payload, preserving every hidden/unassigned campaign's data
 * byte-for-byte from `authoritativeState`. Rejects any mutation outside assigned scope.
 */
export function reconstructFullWorkspaceStateFromScopedProjection(input: {
  authoritativeState: unknown;
  scopedRequestedState: unknown;
  assignedCampaignIds: ReadonlySet<string>;
}): JsonRecord {
  if (input.assignedCampaignIds.size === 0) {
    throw new WorkspaceOwnershipError("campaign_admin_assignment_required");
  }
  const authoritative = isRecord(input.authoritativeState) ? input.authoritativeState : {};
  const requested = isRecord(input.scopedRequestedState) ? input.scopedRequestedState : {};
  const projectedAuthoritative = projectWorkspaceStateForAssignedCampaigns(authoritative, input.assignedCampaignIds);

  // Guard all non-collection keys (including masked organization & global settings)
  for (const key of new Set([...Object.keys(projectedAuthoritative), ...Object.keys(requested)])) {
    if ((CAMPAIGN_SCOPED_COLLECTIONS as readonly string[]).includes(key)) continue;
    if (!workspaceStatesEqual(projectedAuthoritative[key], requested[key])) {
      throw new WorkspaceOwnershipError("campaign_admin_scope_forbidden");
    }
  }

  const reconstructed: JsonRecord = { ...authoritative };
  for (const key of CAMPAIGN_SCOPED_COLLECTIONS) {
    const serverEntries = records(authoritative[key]);
    const requestedEntries = records(requested[key]);
    for (const entry of requestedEntries) {
      const campaignId = String(entry.campaignId ?? (key === "campaigns" ? entry.id : "") ?? "").trim();
      if (!campaignId || !input.assignedCampaignIds.has(campaignId)) {
        throw new WorkspaceOwnershipError("campaign_admin_scope_forbidden");
      }
    }
    if (!Array.isArray(authoritative[key]) && requestedEntries.length === 0) {
      continue;
    }
    const preservedHidden = serverEntries.filter((entry) => {
      const campaignId = String(entry.campaignId ?? (key === "campaigns" ? entry.id : "") ?? "").trim();
      return !campaignId || !input.assignedCampaignIds.has(campaignId);
    });
    reconstructed[key] = [...preservedHidden, ...requestedEntries];
  }
  return reconstructed;
}

export function collectForeignCampaignOwnership(
  rows: Array<{ id?: unknown; data?: unknown }>,
  targetWorkspaceId: string
): ForeignCampaignOwnership {
  const campaignIds = new Map<string, string>();
  const campaignSlugs = new Map<string, string>();
  for (const row of rows) {
    const workspaceId = String(row.id ?? "").trim();
    if (!workspaceId || workspaceId === targetWorkspaceId || !isRecord(row.data)) continue;
    for (const campaign of records(row.data.campaigns)) {
      const campaignId = String(campaign.id ?? "").trim();
      const slug = normalizePublicCampaignSlug(campaign.slug);
      if (campaignId) campaignIds.set(campaignId, workspaceId);
      if (slug) campaignSlugs.set(slug, workspaceId);
    }
  }
  return { campaignIds, campaignSlugs };
}
