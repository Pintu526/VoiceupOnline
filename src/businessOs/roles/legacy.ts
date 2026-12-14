import type { RoleAssignment, RoleScope } from "./types.ts";

export interface LegacyCoordinatorRecord {
  sourceId: string;
  accountId?: string;
  tenantId?: string;
  workspaceId?: string;
  campaignId?: string;
  jurisdictionId?: string;
  jurisdictionPath?: string[];
  status: "active" | "inactive" | "suspended" | string;
  createdAt?: string;
}

export interface LegacyCoordinatorQuarantine {
  sourceId: string;
  reasons: string[];
}

function legacyScope(record: LegacyCoordinatorRecord): RoleScope | undefined {
  if (
    !record.tenantId
    || !record.workspaceId
    || !record.campaignId
    || !record.jurisdictionId
    || !record.jurisdictionPath?.length
    || record.jurisdictionPath.some((id) => !id.trim())
  ) return undefined;
  return {
    tenantId: record.tenantId,
    workspaceId: record.workspaceId,
    campaignId: record.campaignId,
    jurisdictionId: record.jurisdictionId,
    jurisdictionPath: record.jurisdictionPath
  };
}

export function reconcileLegacyCoordinatorAssignments(options: {
  records: LegacyCoordinatorRecord[];
  existingAssignments: RoleAssignment[];
  reconciledAt: string;
}) {
  if (!Number.isFinite(Date.parse(options.reconciledAt))) throw new Error("legacy_reconciliation_time_invalid");
  const assignments: RoleAssignment[] = [];
  const preservedAssignmentIds: string[] = [];
  const quarantine: LegacyCoordinatorQuarantine[] = [];
  for (const record of options.records) {
    const reasons: string[] = [];
    const scope = legacyScope(record);
    if (!record.sourceId.trim()) reasons.push("source_id_required");
    if (!record.accountId?.trim()) reasons.push("account_mapping_required");
    if (!scope) reasons.push("canonical_scope_mapping_required");
    if (!record.createdAt || !Number.isFinite(Date.parse(record.createdAt))) reasons.push("source_timestamp_required");
    if (!(["active", "inactive", "suspended"] as string[]).includes(record.status)) {
      reasons.push("legacy_status_unmapped");
    }
    if (reasons.length || !scope || !record.accountId || !record.createdAt) {
      quarantine.push({ sourceId: record.sourceId, reasons });
      continue;
    }
    const existing = options.existingAssignments.find((assignment) => (
      assignment.roleId === "coordinator"
      && assignment.accountId === record.accountId
      && assignment.scope.tenantId === scope.tenantId
      && assignment.scope.workspaceId === scope.workspaceId
      && assignment.scope.campaignId === scope.campaignId
      && assignment.scope.jurisdictionId === scope.jurisdictionId
    ));
    if (existing) {
      preservedAssignmentIds.push(existing.id);
      continue;
    }
    assignments.push({
      id: `legacy:coordinator:${record.sourceId}`,
      roleId: "coordinator",
      accountId: record.accountId,
      scope,
      status: record.status === "active" ? "active" : "suspended",
      origin: "legacy",
      approvedAt: record.createdAt,
      approvedBy: "legacy-origin-no-historical-approval",
      version: 1
    });
  }
  return {
    generatedAssignments: assignments,
    preservedAssignmentIds,
    quarantine,
    reconciledAt: options.reconciledAt,
    summary: {
      inspected: options.records.length,
      generated: assignments.length,
      preserved: preservedAssignmentIds.length,
      quarantined: quarantine.length
    }
  };
}
