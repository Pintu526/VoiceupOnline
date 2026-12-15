import type { PersistedLocationReference } from "../location/persistence/PersistedLocationReference.ts";

/** Only server-validated LGD identities may be used for regional aggregation. */
export function verifiedGeographicIds(reference: PersistedLocationReference | null | undefined): string[] {
  if (!reference || reference.verificationState !== "canonical_verified" || reference.sourceDataset !== "india-lgd") return [];
  return [reference.canonicalNodeId, ...reference.lineageSnapshot.map(item => item.canonicalNodeId)];
}

export function inGeographicScope(ids: readonly string[], parentId: string): boolean {
  return parentId === "in" ? ids.length > 0 : ids.includes(parentId);
}

export interface VolunteerAssignmentScope {
  accountId: string;
  jurisdictionId: string;
}

export function activeVolunteerAssignments(
  assignments: readonly Record<string, unknown>[],
  workspaceId: string,
  campaignId: string,
  now = Date.now()
): VolunteerAssignmentScope[] {
  return assignments.flatMap(row => {
    const { account_id: accountId, jurisdiction_id: jurisdictionId, expires_at: expiry } = row;
    if (!workspaceId || !campaignId || row.tenant_id !== workspaceId || row.workspace_id !== workspaceId
      || row.campaign_id !== campaignId || row.role_id !== "volunteer"
      || row.status !== "active" || row.revoked_at != null
      || typeof accountId !== "string" || !accountId.trim()
      || typeof jurisdictionId !== "string" || !jurisdictionId.trim()
      || (expiry != null && (typeof expiry !== "string" || !(Date.parse(expiry) > now)))) return [];
    return [{ accountId, jurisdictionId: jurisdictionId === "IN" ? "in" : jurisdictionId }];
  });
}

export function countVolunteers(
  entries: readonly { accountId: string; ids: readonly string[] }[],
  parentId: string,
  childId?: string
): number {
  return new Set(entries.filter(entry => inGeographicScope(entry.ids, parentId) &&
    (!childId || entry.ids.includes(childId))).map(entry => entry.accountId)).size;
}
