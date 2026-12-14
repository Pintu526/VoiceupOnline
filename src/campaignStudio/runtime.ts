import type {
  Campaign,
  CampaignContentLanguage,
  CampaignLocalizedContentMap
} from "../types.ts";
import {
  DEFAULT_CAMPAIGN_STUDIO_POLICY,
  inheritCampaignStudioPolicy,
  validateCampaignStudioPolicy,
  type CampaignStudioPolicy
} from "./policy.ts";

export const CAMPAIGN_STUDIO_SCHEMA_VERSION = 1 as const;

export type CampaignStudioRevisionStatus = "draft" | "published" | "superseded";

export interface CampaignStudioSnapshot {
  schemaVersion: typeof CAMPAIGN_STUDIO_SCHEMA_VERSION;
  policy: CampaignStudioPolicy;
  localizedContent: CampaignLocalizedContentMap;
}

export interface CampaignStudioRevision {
  id: string;
  campaignId: string;
  sequence: number;
  status: CampaignStudioRevisionStatus;
  snapshot: CampaignStudioSnapshot;
  checksum: string;
  createdAt: string;
  createdBy: string;
  publishedAt?: string;
  publishedBy?: string;
  sourceRevisionId?: string;
  rollbackOfRevisionId?: string;
}

export interface CampaignStudioPreview {
  revisionId: string;
  campaignId: string;
  checksum: string;
  generatedAt: string;
  snapshot: CampaignStudioSnapshot;
}

export interface CampaignStudioState {
  revisions: CampaignStudioRevision[];
  activeRevisionId?: string;
}

const protectedCampaignFields = [
  "adminEmail",
  "adminPasscode",
  "adminProvisioningStatus",
  "maxScansAllowed"
] as const satisfies readonly (keyof Campaign)[];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, stableValue(entry)])
  );
}

function checksumSnapshot(snapshot: CampaignStudioSnapshot): string {
  const input = JSON.stringify(stableValue(snapshot));
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `cs1_${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function revisionId(campaignId: string, sequence: number, checksum: string): string {
  return `${campaignId}:studio:${sequence}:${checksum.slice(-8)}`;
}

function assertCampaignStudioRevisionIntegrity(revision: CampaignStudioRevision): void {
  if (
    !Number.isSafeInteger(revision.sequence)
    || revision.sequence < 1
    || checksumSnapshot(revision.snapshot) !== revision.checksum
    || revisionId(revision.campaignId, revision.sequence, revision.checksum) !== revision.id
  ) throw new Error("campaign_studio_revision_integrity_invalid");
}

function assertCampaignStudioStateScope(state: CampaignStudioState, campaignId: string): void {
  if (state.revisions.some((revision) => revision.campaignId !== campaignId)) {
    throw new Error("campaign_studio_state_scope_mismatch");
  }
  const revisionIds = new Set<string>();
  const revisionSequences = new Set<number>();
  for (const revision of state.revisions) {
    assertCampaignStudioRevisionIntegrity(revision);
    if (revisionIds.has(revision.id) || revisionSequences.has(revision.sequence)) {
      throw new Error("campaign_studio_revision_history_invalid");
    }
    revisionIds.add(revision.id);
    revisionSequences.add(revision.sequence);
  }
  if (
    state.activeRevisionId
    && !state.revisions.some((revision) =>
      revision.id === state.activeRevisionId && revision.status === "published"
    )
  ) throw new Error("campaign_studio_active_revision_invalid");
}

function normalizedSnapshot(input: {
  policy?: CampaignStudioPolicy;
  localizedContent?: CampaignLocalizedContentMap;
}): CampaignStudioSnapshot {
  return {
    schemaVersion: CAMPAIGN_STUDIO_SCHEMA_VERSION,
    policy: inheritCampaignStudioPolicy(input.policy),
    localizedContent: clone(input.localizedContent ?? {})
  };
}

export function validateCampaignStudioSnapshot(snapshot: CampaignStudioSnapshot): string[] {
  const errors = snapshot.schemaVersion === CAMPAIGN_STUDIO_SCHEMA_VERSION
    ? validateCampaignStudioPolicy(snapshot.policy)
    : ["unsupported_studio_schema_version"];
  for (const [language, content] of Object.entries(snapshot.localizedContent)) {
    if (!(["en", "hi", "or"] as CampaignContentLanguage[]).includes(language as CampaignContentLanguage)) {
      errors.push("unsupported_content_language");
      continue;
    }
    if (!content || typeof content !== "object") errors.push("localized_content_invalid");
  }
  return [...new Set(errors)];
}

export function createCampaignStudioDraft(options: {
  campaign: Campaign;
  state?: CampaignStudioState;
  actorId: string;
  now?: string;
  fromRevisionId?: string;
}): CampaignStudioRevision {
  if (options.state) assertCampaignStudioStateScope(options.state, options.campaign.id);
  const revisions = options.state?.revisions ?? [];
  const source = options.fromRevisionId
    ? revisions.find((revision) => revision.id === options.fromRevisionId)
    : undefined;
  if (options.fromRevisionId && !source) throw new Error("campaign_studio_source_revision_not_found");
  if (source && source.campaignId !== options.campaign.id) {
    throw new Error("campaign_studio_source_scope_mismatch");
  }
  const snapshot = source
    ? clone(source.snapshot)
    : normalizedSnapshot({
        policy: options.campaign.studioPolicy,
        localizedContent: options.campaign.localizedContent
      });
  const sourceErrors = validateCampaignStudioSnapshot(snapshot);
  if (sourceErrors.length) throw new Error(`campaign_studio_source_invalid:${sourceErrors.join(",")}`);
  const checksum = checksumSnapshot(snapshot);
  const sequence = revisions.reduce((highest, revision) => Math.max(highest, revision.sequence), 0) + 1;
  return {
    id: revisionId(options.campaign.id, sequence, checksum),
    campaignId: options.campaign.id,
    sequence,
    status: "draft",
    snapshot,
    checksum,
    createdAt: options.now ?? new Date().toISOString(),
    createdBy: options.actorId,
    sourceRevisionId: source?.id
  };
}

export function updateCampaignStudioDraft(
  revision: CampaignStudioRevision,
  changes: Partial<Pick<CampaignStudioSnapshot, "policy" | "localizedContent">>
): CampaignStudioRevision {
  if (revision.status !== "draft") throw new Error("campaign_studio_revision_not_draft");
  assertCampaignStudioRevisionIntegrity(revision);
  const snapshot = normalizedSnapshot({
    policy: changes.policy ?? revision.snapshot.policy,
    localizedContent: changes.localizedContent ?? revision.snapshot.localizedContent
  });
  const errors = validateCampaignStudioSnapshot(snapshot);
  if (errors.length) throw new Error(`campaign_studio_policy_invalid:${errors.join(",")}`);
  const checksum = checksumSnapshot(snapshot);
  return {
    ...revision,
    id: revisionId(revision.campaignId, revision.sequence, checksum),
    snapshot,
    checksum
  };
}

export function previewCampaignStudioRevision(
  revision: CampaignStudioRevision,
  now = new Date().toISOString()
): CampaignStudioPreview {
  assertCampaignStudioRevisionIntegrity(revision);
  const errors = validateCampaignStudioSnapshot(revision.snapshot);
  if (errors.length) throw new Error(`campaign_studio_policy_invalid:${errors.join(",")}`);
  return {
    revisionId: revision.id,
    campaignId: revision.campaignId,
    checksum: revision.checksum,
    generatedAt: now,
    snapshot: clone(revision.snapshot)
  };
}

export function publishCampaignStudioRevision(options: {
  state: CampaignStudioState;
  draft: CampaignStudioRevision;
  preview: CampaignStudioPreview;
  actorId: string;
  now?: string;
}): CampaignStudioState {
  if (options.draft.status !== "draft") throw new Error("campaign_studio_revision_not_draft");
  assertCampaignStudioStateScope(options.state, options.draft.campaignId);
  assertCampaignStudioRevisionIntegrity(options.draft);
  if (options.state.revisions.some((revision) => (
    revision.id === options.draft.id || revision.sequence === options.draft.sequence
  ))) throw new Error("campaign_studio_revision_collision");
  if (
    options.preview.revisionId !== options.draft.id
    || options.preview.checksum !== options.draft.checksum
    || options.preview.campaignId !== options.draft.campaignId
    || checksumSnapshot(options.preview.snapshot) !== options.draft.checksum
    || checksumSnapshot(options.draft.snapshot) !== options.draft.checksum
  ) throw new Error("campaign_studio_preview_stale");
  const errors = validateCampaignStudioSnapshot(options.draft.snapshot);
  if (errors.length) throw new Error(`campaign_studio_policy_invalid:${errors.join(",")}`);
  const publishedAt = options.now ?? new Date().toISOString();
  const revisions = options.state.revisions
    .filter((revision) => revision.id !== options.draft.id)
    .map((revision) => revision.status === "published"
      ? { ...revision, status: "superseded" as const }
      : revision);
  const published: CampaignStudioRevision = {
    ...clone(options.draft),
    status: "published",
    publishedAt,
    publishedBy: options.actorId
  };
  return { revisions: [...revisions, published], activeRevisionId: published.id };
}

export function createCampaignStudioRollback(options: {
  campaign: Campaign;
  state: CampaignStudioState;
  targetRevisionId: string;
  actorId: string;
  now?: string;
}): CampaignStudioRevision {
  assertCampaignStudioStateScope(options.state, options.campaign.id);
  const target = options.state.revisions.find((revision) => revision.id === options.targetRevisionId);
  if (!target || target.campaignId !== options.campaign.id || target.status === "draft") {
    throw new Error("campaign_studio_rollback_target_invalid");
  }
  const draft = createCampaignStudioDraft({
    campaign: options.campaign,
    state: options.state,
    actorId: options.actorId,
    now: options.now,
    fromRevisionId: target.id
  });
  return { ...draft, rollbackOfRevisionId: target.id };
}

export function applyCampaignStudioRevision(
  campaign: Campaign,
  revision: CampaignStudioRevision
): Campaign {
  if (revision.status !== "published" || revision.campaignId !== campaign.id) {
    throw new Error("campaign_studio_revision_not_active");
  }
  assertCampaignStudioRevisionIntegrity(revision);
  const errors = validateCampaignStudioSnapshot(revision.snapshot);
  if (errors.length) throw new Error(`campaign_studio_policy_invalid:${errors.join(",")}`);
  const protectedValues = Object.fromEntries(
    protectedCampaignFields.map((field) => [field, campaign[field]])
  ) as Pick<Campaign, (typeof protectedCampaignFields)[number]>;
  return {
    ...campaign,
    ...protectedValues,
    studioPolicy: clone(revision.snapshot.policy),
    localizedContent: clone(revision.snapshot.localizedContent)
  };
}
