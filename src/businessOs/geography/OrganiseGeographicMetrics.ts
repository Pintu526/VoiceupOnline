import type { PersistedLocationReference } from "../location/persistence/PersistedLocationReference.ts";

/** Only server-validated LGD identities may be used for regional aggregation. */
export function verifiedGeographicIds(reference: PersistedLocationReference | null | undefined): string[] {
  if (!reference || reference.verificationState !== "canonical_verified" || reference.sourceDataset !== "india-lgd") return [];
  return [reference.canonicalNodeId, ...reference.lineageSnapshot.map(item => item.canonicalNodeId)];
}

export function inGeographicScope(ids: readonly string[], parentId: string): boolean {
  return parentId === "in" ? ids.length > 0 : ids.includes(parentId);
}
