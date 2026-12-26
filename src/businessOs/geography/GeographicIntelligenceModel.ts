import type { Campaign, Signer } from "../../types";
import {
  canonicalFirstLocationLabel,
  canonicalSnapshotForLevel
} from "../location/persistence/LocationReferenceGovernance.ts";

export const geographicDrillLevels = ["state", "district", "block", "panchayat"] as const;

export type GeographicDrillLevel = (typeof geographicDrillLevels)[number];
export type GeographicMetric = "supporters" | "verified" | "coordinators" | "fieldCollection";

export interface GeographicSelection {
  level: GeographicDrillLevel;
  canonicalNodeId: string;
  label: string;
}

export interface GeographicMetricRow {
  key: string;
  canonicalNodeId: string;
  label: string;
  supporters: number;
  verified: number;
  coordinators: number;
  fieldCollection: number;
}

export interface GeographicIntelligenceModel {
  rows: GeographicMetricRow[];
  unresolvedSupporters: number;
  totalSupporters: number;
  level: GeographicDrillLevel;
}

export function isVerifiedSupporter(signer: Signer): boolean {
  // A confirmed phone counts as verified on the map, but never a duplicate or a rejected row.
  return signer.status === "verified" || (signer.status === "pending" && signer.otpVerified === true);
}

export function isAppointedCoordinator(signer: Signer): boolean {
  return signer.coordinatorApplication?.status === "Approved"
    && Boolean(signer.coordinatorApplication.authoritativeCoordinatorId);
}

export function geographicSupporterLabel(signer: Signer): string {
  return canonicalFirstLocationLabel(signer);
}

export function defaultGeographicSelection(campaign: Campaign | undefined): GeographicSelection[] {
  if (!campaign || campaign.campaignScope !== "state_province") return [];
  const state = canonicalSnapshotForLevel(campaign.locationReference, "state");
  return state
    ? [{ level: "state", canonicalNodeId: state.canonicalNodeId, label: state.labelSnapshot }]
    : [];
}

function uniqueSigners(signers: readonly Signer[]): Signer[] {
  const byId = new Map<string, Signer>();
  for (const signer of signers) {
    if (signer.id && !byId.has(signer.id)) byId.set(signer.id, signer);
  }
  return [...byId.values()];
}

function matchesSelection(signer: Signer, selection: readonly GeographicSelection[]): boolean {
  return selection.every((selected) =>
    canonicalSnapshotForLevel(signer.locationReference, selected.level)?.canonicalNodeId
      === selected.canonicalNodeId
  );
}

export function buildGeographicIntelligenceModel(
  signers: readonly Signer[],
  level: GeographicDrillLevel,
  selection: readonly GeographicSelection[] = []
): GeographicIntelligenceModel {
  const scopedSigners = uniqueSigners(signers).filter((signer) => matchesSelection(signer, selection));
  const rows = new Map<string, GeographicMetricRow>();
  let unresolvedSupporters = 0;

  for (const signer of scopedSigners) {
    const node = canonicalSnapshotForLevel(signer.locationReference, level);
    if (!node) {
      unresolvedSupporters += 1;
      continue;
    }
    const key = `${level}:${node.canonicalNodeId}`;
    const row = rows.get(key) ?? {
      key,
      canonicalNodeId: node.canonicalNodeId,
      label: node.labelSnapshot,
      supporters: 0,
      verified: 0,
      coordinators: 0,
      fieldCollection: 0
    };
    row.supporters += 1;
    if (isVerifiedSupporter(signer)) row.verified += 1;
    if (isAppointedCoordinator(signer)) row.coordinators += 1;
    if (signer.source === "field" || signer.source === "scan") row.fieldCollection += 1;
    rows.set(key, row);
  }

  return {
    rows: [...rows.values()].sort((left, right) =>
      right.supporters - left.supporters || left.label.localeCompare(right.label)
    ),
    unresolvedSupporters,
    totalSupporters: scopedSigners.length,
    level
  };
}

export function geographicMetricValue(
  row: GeographicMetricRow,
  metric: GeographicMetric
): number {
  return row[metric];
}
