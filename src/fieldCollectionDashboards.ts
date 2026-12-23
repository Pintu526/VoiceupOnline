import type {
  AuditLogEntry,
  ConfirmationQueueItem,
  PaperCollectorVerificationStatus,
  ScanReviewItem,
  Signer
} from "./types.ts";

export type FieldCollectionRoleView =
  | "collector"
  | "volunteer"
  | "coordinator"
  | "campaign_admin";

export interface CollectorPerformanceRow {
  collectorKey: string;
  collectorLabel: string;
  verificationStatus: PaperCollectorVerificationStatus;
  total: number;
  approved: number;
  needsReview: number;
  rejected: number;
}

export interface BatchSummaryRow {
  batchId: string;
  total: number;
  approved: number;
  needsReview: number;
  rejected: number;
}

export interface PaginatedSlice<T> {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  items: T[];
}

export interface FieldCollectionJurisdictionScope {
  state?: string;
  district?: string;
  block?: string;
  panchayat?: string;
  address?: string;
  canonicalGeographyId?: string;
}

export interface FieldCollectionViewerContext {
  authorizedRole: FieldCollectionRoleView;
  actorUserId?: string;
  accountId?: string;
  coordinatorId?: string;
  assignedJurisdiction?: FieldCollectionJurisdictionScope;
  assignedGeographyIds?: readonly string[];
}

export interface FieldCollectionRoleDashboard {
  roleView: FieldCollectionRoleView;
  authorizedRole: FieldCollectionRoleView;
  jurisdictionScoped: boolean;
  outboxHiddenForRole: boolean;
  dailyTarget: number;
  todayCapturedCount: number;
  capturedTotal: number;
  needsReviewCount: number;
  approvedCount: number;
  rejectedCount: number;
  supportersCreatedCount: number;
  duplicateOrBlockedCount: number;
  verifiedCollectorCount: number;
  reviewerAttestedCount: number;
  reportedUnverifiedCount: number;
  outboxQueuedCount: number;
  outboxBlockedOrFailedCount: number;
  outboxDeliveredOrSentCount: number;
  scopedQueue: ScanReviewItem[];
  collectorBreakdown: CollectorPerformanceRow[];
  batchBreakdown: BatchSummaryRow[];
  auditHistory: AuditLogEntry[];
}

export function paginateFieldCollectionList<T>(
  items: readonly T[],
  requestedPage = 1,
  pageSize = 25
): PaginatedSlice<T> {
  const safeSize = Math.max(1, Math.min(100, Math.trunc(pageSize)));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const page = Math.max(1, Math.min(totalPages, Math.trunc(requestedPage)));
  const start = (page - 1) * safeSize;
  return {
    page,
    pageSize: safeSize,
    totalItems,
    totalPages,
    items: items.slice(start, start + safeSize)
  };
}

function normGeo(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function scanMatchesViewerActor(item: ScanReviewItem, ctx: FieldCollectionViewerContext): boolean {
  const actorUserId = normGeo(ctx.actorUserId);
  const accountId = normGeo(ctx.accountId);
  const coordinatorId = normGeo(ctx.coordinatorId);
  if (!actorUserId && !accountId && !coordinatorId) return false;
  if (
    actorUserId
    && (normGeo(item.capturedByUserId) === actorUserId || normGeo(item.verifiedCollectorUserId) === actorUserId)
  ) {
    return true;
  }
  if (
    accountId
    && (normGeo(item.verifiedCollectorAccountId) === accountId || normGeo(item.collectorAccountId) === accountId)
  ) {
    return true;
  }
  if (
    coordinatorId
    && (normGeo(item.collectorCoordinatorId) === coordinatorId || normGeo(item.collectorId) === coordinatorId)
  ) {
    return true;
  }
  return false;
}

function extractCanonicalLocationIds(ref: unknown): string[] {
  if (!ref || typeof ref !== "object") return [];
  const obj = ref as Record<string, unknown>;
  const ids: string[] = [];
  for (const key of ["canonicalNodeId", "canonicalGeographyId", "villageId", "districtId", "stateId"]) {
    if (typeof obj[key] === "string" && obj[key]) ids.push(normGeo(obj[key] as string));
  }
  for (const listKey of ["parents", "lineageSnapshot"]) {
    const arr = obj[listKey];
    if (Array.isArray(arr)) {
      for (const entry of arr) {
        if (entry && typeof entry === "object" && typeof (entry as { canonicalNodeId?: unknown }).canonicalNodeId === "string") {
          ids.push(normGeo((entry as { canonicalNodeId: string }).canonicalNodeId));
        }
      }
    }
  }
  return ids.filter(Boolean);
}

function recordMatchesJurisdiction(
  candidate: {
    locationReference?: ScanReviewItem["locationReference"] | { canonicalGeographyId?: string; villageId?: string; districtId?: string; stateId?: string } | null;
    parsedSigner?: Pick<Signer, "state" | "district" | "block" | "panchayat" | "address">;
    state?: string;
    district?: string;
    block?: string;
    panchayat?: string;
    address?: string;
    collectorCoordinatorId?: string;
  },
  ctx: FieldCollectionViewerContext
): boolean {
  const coordId = normGeo(ctx.coordinatorId);
  if (coordId && normGeo(candidate.collectorCoordinatorId) === coordId) {
    return true;
  }
  const geoIds = new Set(
    [
      ctx.assignedJurisdiction?.canonicalGeographyId,
      ...(ctx.assignedGeographyIds ?? [])
    ]
      .map(normGeo)
      .filter(Boolean)
  );
  if (geoIds.size > 0 && candidate.locationReference) {
    const candidateGeoIds = extractCanonicalLocationIds(candidate.locationReference);
    if (candidateGeoIds.some((id) => geoIds.has(id))) {
      return true;
    }
    if (candidateGeoIds.length > 0) {
      return false;
    }
  }

  const scope = ctx.assignedJurisdiction;
  if (!scope) {
    return false;
  }
  const hasAnyScopeField = Boolean(
    normGeo(scope.state)
    || normGeo(scope.district)
    || normGeo(scope.block)
    || normGeo(scope.panchayat)
    || normGeo(scope.address)
  );
  if (!hasAnyScopeField) return false;

  const targetState = normGeo(candidate.parsedSigner?.state ?? candidate.state);
  const targetDistrict = normGeo(candidate.parsedSigner?.district ?? candidate.district);
  const targetBlock = normGeo(candidate.parsedSigner?.block ?? candidate.block);
  const targetPanchayat = normGeo(candidate.parsedSigner?.panchayat ?? candidate.panchayat);
  const targetAddress = normGeo(candidate.parsedSigner?.address ?? candidate.address);

  if (normGeo(scope.state) && targetState !== normGeo(scope.state)) return false;
  if (normGeo(scope.district) && targetDistrict !== normGeo(scope.district)) return false;
  if (normGeo(scope.block) && targetBlock !== normGeo(scope.block)) return false;
  if (normGeo(scope.panchayat) && targetPanchayat !== normGeo(scope.panchayat)) return false;
  if (normGeo(scope.address) && targetAddress !== normGeo(scope.address)) return false;
  return true;
}

export function buildFieldCollectionRoleDashboard(input: {
  roleView?: FieldCollectionRoleView;
  viewerContext: FieldCollectionViewerContext;
  campaignId: string;
  scanItems: readonly ScanReviewItem[];
  supporters: readonly Signer[];
  outboxItems?: readonly ConfirmationQueueItem[];
  auditLogs?: readonly AuditLogEntry[];
  collectorFilter?: string;
  dailyTarget?: number;
  nowIso?: string;
}): FieldCollectionRoleDashboard {
  const viewer = input.viewerContext;
  if (!viewer || !viewer.authorizedRole) {
    throw new Error("Unauthorized Field Collection dashboard viewer context.");
  }
  const requestedRole = input.roleView ?? viewer.authorizedRole;
  if (viewer.authorizedRole !== "campaign_admin" && requestedRole !== viewer.authorizedRole) {
    throw new Error(`Unauthorized Field Collection role escalation blocked: requested ${requestedRole}, authorized ${viewer.authorizedRole}.`);
  }
  const effectiveRole = requestedRole;

  const campaignScans = input.scanItems.filter((item) => item.campaignId === input.campaignId);
  const campaignSupporters = input.supporters.filter((signer) => signer.campaignId === input.campaignId);
  const campaignOutbox = (input.outboxItems ?? []).filter((item) => item.campaignId === input.campaignId);
  const todayPrefix = (input.nowIso ?? new Date().toISOString()).slice(0, 10);
  const normalizedFilter = input.collectorFilter?.trim().toLowerCase() ?? "";

  let scopedScans: ScanReviewItem[];
  if (effectiveRole === "collector") {
    scopedScans = campaignScans.filter((item) => scanMatchesViewerActor(item, viewer));
    if (normalizedFilter) {
      scopedScans = scopedScans.filter((item) => {
        const id = item.collectorId?.trim().toLowerCase() ?? "";
        const name = item.collectorName?.trim().toLowerCase() ?? "";
        return id === normalizedFilter || name.includes(normalizedFilter);
      });
    }
  } else if (effectiveRole === "volunteer") {
    const hasJurisdictionConstraint = Boolean(
      viewer.assignedJurisdiction
      || (viewer.assignedGeographyIds && viewer.assignedGeographyIds.length > 0)
    );
    scopedScans = campaignScans.filter(
      (item) =>
        item.status === "Needs review"
        && (!hasJurisdictionConstraint || recordMatchesJurisdiction(item, viewer))
    );
  } else if (effectiveRole === "coordinator") {
    scopedScans = campaignScans.filter((item) => recordMatchesJurisdiction(item, viewer));
  } else {
    scopedScans = campaignScans;
  }

  const scopedSupporterIds = new Set(
    scopedScans.map((item) => item.supporterId).filter((id): id is string => Boolean(id))
  );
  const scopedSupporters =
    effectiveRole === "campaign_admin"
      ? campaignSupporters
      : effectiveRole === "volunteer"
        ? []
        : effectiveRole === "collector"
          ? campaignSupporters.filter(
              (s) =>
                scopedSupporterIds.has(s.id)
                || (viewer.accountId && normGeo(s.accountId) === normGeo(viewer.accountId))
            )
          : campaignSupporters.filter(
              (s) => scopedSupporterIds.has(s.id) || recordMatchesJurisdiction(s, viewer)
            );

  const outboxHiddenForRole = effectiveRole === "collector" || effectiveRole === "volunteer";
  const scopedOutbox = outboxHiddenForRole
    ? []
    : effectiveRole === "campaign_admin"
      ? campaignOutbox
      : campaignOutbox.filter((o) =>
          scopedSupporters.some((s) => s.id === o.supporterId)
        );

  const reviewQueue = scopedScans.filter((item) => item.status === "Needs review");
  const scopedQueue =
    effectiveRole === "volunteer"
      ? [...reviewQueue].sort((a, b) => {
          const aUncertain = !a.parsedSigner.name.trim() || !a.parsedSigner.phone.trim() || !a.paperConsentRecorded;
          const bUncertain = !b.parsedSigner.name.trim() || !b.parsedSigner.phone.trim() || !b.paperConsentRecorded;
          if (aUncertain !== bUncertain) return aUncertain ? -1 : 1;
          return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
        })
      : reviewQueue;

  const collectorMap = new Map<string, CollectorPerformanceRow>();
  const batchMap = new Map<string, BatchSummaryRow>();
  let verifiedCollectorCount = 0;
  let reviewerAttestedCount = 0;
  let reportedUnverifiedCount = 0;

  for (const item of scopedScans) {
    const status = item.collectorVerificationStatus ?? "reported_unverified";
    if (status === "verified_authenticated_collector" || status === "verified_active_assignment") {
      verifiedCollectorCount += 1;
    } else if (status === "reviewer_attested_collector_assignment") {
      reviewerAttestedCount += 1;
    } else {
      reportedUnverifiedCount += 1;
    }

    const colKey =
      item.verifiedCollectorAccountId
      || item.collectorAssignmentId
      || item.collectorAccountId
      || item.collectorId?.trim()
      || item.collectorName?.trim()
      || item.collectorCoordinatorId
      || "unassigned";
    const colLabel = item.collectorName?.trim() || item.collectorId?.trim() || "Unattributed collector";
    const existingCol = collectorMap.get(colKey) ?? {
      collectorKey: colKey,
      collectorLabel: colLabel,
      verificationStatus: status,
      total: 0,
      approved: 0,
      needsReview: 0,
      rejected: 0
    };
    existingCol.total += 1;
    if (item.status === "Approved") existingCol.approved += 1;
    else if (item.status === "Rejected") existingCol.rejected += 1;
    else existingCol.needsReview += 1;
    collectorMap.set(colKey, existingCol);

    const batchId = item.sourceBatchId?.trim() || "unbatched";
    const existingBatch = batchMap.get(batchId) ?? {
      batchId,
      total: 0,
      approved: 0,
      needsReview: 0,
      rejected: 0
    };
    existingBatch.total += 1;
    if (item.status === "Approved") existingBatch.approved += 1;
    else if (item.status === "Rejected") existingBatch.rejected += 1;
    else existingBatch.needsReview += 1;
    batchMap.set(batchId, existingBatch);
  }

  const scopedReviewIds = new Set(scopedScans.map((s) => s.id));
  const auditHistory = (input.auditLogs ?? []).filter((entry) => {
    if (!entry || typeof entry !== "object") return false;
    if (entry.campaignId && entry.campaignId !== input.campaignId) return false;
    const action = typeof entry.action === "string" ? entry.action : "";
    if (!action.startsWith("scan.") && !entry.metadata?.resultCode) return false;
    if (effectiveRole === "campaign_admin") return true;
    const metaReviewId = typeof entry.metadata?.reviewItemId === "string" ? entry.metadata.reviewItemId : "";
    if (metaReviewId && scopedReviewIds.has(metaReviewId)) return true;
    const actor = typeof entry.metadata?.actorUserId === "string" ? normGeo(entry.metadata.actorUserId) : normGeo(entry.actor);
    return Boolean(viewer.actorUserId && actor === normGeo(viewer.actorUserId));
  });

  return {
    roleView: effectiveRole,
    authorizedRole: viewer.authorizedRole,
    jurisdictionScoped: viewer.authorizedRole !== "campaign_admin",
    outboxHiddenForRole,
    dailyTarget: input.dailyTarget ?? 25,
    todayCapturedCount: scopedScans.filter((item) => (item.createdAt ?? "").startsWith(todayPrefix)).length,
    capturedTotal: scopedScans.length,
    needsReviewCount: reviewQueue.length,
    approvedCount: scopedScans.filter((item) => item.status === "Approved").length,
    rejectedCount: scopedScans.filter((item) => item.status === "Rejected").length,
    supportersCreatedCount: scopedSupporters.filter((s) => s.source === "scan").length,
    duplicateOrBlockedCount: scopedSupporters.filter(
      (s) => s.status === "duplicate" || s.status === "rejected"
    ).length,
    verifiedCollectorCount,
    reviewerAttestedCount,
    reportedUnverifiedCount,
    outboxQueuedCount: scopedOutbox.filter((o) => o.status === "queued" || o.status === "sending").length,
    outboxBlockedOrFailedCount: scopedOutbox.filter(
      (o) =>
        o.status === "failed"
        || o.status === "blocked_provider_disabled"
        || o.status === "blocked_no_consent"
        || o.status === "blocked_invalid_destination"
    ).length,
    outboxDeliveredOrSentCount: scopedOutbox.filter((o) => o.status === "sent" || o.status === "delivered").length,
    scopedQueue,
    collectorBreakdown: [...collectorMap.values()].sort((a, b) => b.total - a.total),
    batchBreakdown: [...batchMap.values()].sort((a, b) => b.total - a.total),
    auditHistory: [...auditHistory].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  };
}
