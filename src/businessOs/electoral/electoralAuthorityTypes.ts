export type ConstituencyReservation = "GEN" | "SC" | "ST";

export interface ElectoralHistoryEntry {
  replacedAt: string;
  officeholder: string;
  party: string;
  reason: string;
  sourceUrl: string;
}

export interface ElectoralConstituencyRecord {
  acNo: number;
  acCode: string;
  constituencyName: string;
  reservation: ConstituencyReservation;
  lokSabha: string;
  lgdDistrictId: string;
  lgdDistrictCode: string;
  lgdDistrictName: string;
  extentSummary: string;
  mlaName: string;
  party: string;
  officialEmail: string;
  alternateEmails: string[];
  officialPhone: string;
  officialAddress: string;
  officialPhotoUrl: string;
  verificationStatus: "verified" | "conflict" | "unverified";
  sourceUrl: string;
  jurisdictionSourceUrl: string;
  retrievedOn: string;
  history?: ElectoralHistoryEntry[];
}

export type BlockMappingConfidence =
  | "verified_single_block"
  | "verified_split_block"
  | "district_only_uncertain";

export interface BlockConstituencyLink {
  acNo: number;
  scope: "full" | "partial";
}

export interface BlockConstituencyMapping {
  lgdBlockId: string;
  lgdBlockCode: string;
  blockName: string;
  lgdDistrictId: string;
  lgdDistrictName: string;
  confidence: BlockMappingConfidence;
  constituencies: BlockConstituencyLink[];
}

export interface ElectoralResolutionResult {
  mode:
    | "explicit"
    | "auto_single_block"
    | "ambiguous_split_block"
    | "district_selection_required"
    | "unmapped";
  requiresExplicitSelection: boolean;
  resolved: ElectoralConstituencyRecord | null;
  candidates: ElectoralConstituencyRecord[];
  /** For a town: the candidates that contain it by the official ward lists. Shown first; the signer still says which one. */
  likely?: ElectoralConstituencyRecord[];
  mappingConfidence: BlockMappingConfidence | null;
  lgdDistrictName?: string;
  lgdBlockName?: string;
}
