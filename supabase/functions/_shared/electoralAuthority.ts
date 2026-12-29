import {
  ODISHA_ASSEMBLY_CONSTITUENCIES,
  ODISHA_BLOCK_CONSTITUENCY_MAPPINGS,
  ODISHA_DISTRICT_ALIASES
} from "../../../src/businessOs/electoral/odishaAssemblyDataset.ts";
import { ODISHA_TOWN_CONSTITUENCIES } from "../../../src/businessOs/electoral/odishaTownConstituencies.ts";
import type {
  BlockConstituencyMapping,
  ElectoralConstituencyRecord
} from "../../../src/businessOs/electoral/electoralAuthorityTypes.ts";

export interface PureElectoralDataset {
  stateCode: string;
  stateName: string;
  constituencies: readonly ElectoralConstituencyRecord[];
  blockMappings: readonly BlockConstituencyMapping[];
  districtAliases: Readonly<Record<string, string>>;
}

export interface PureElectoralResolution {
  mode: "explicit" | "auto_single_block" | "ambiguous_split_block" | "district_selection_required" | "unmapped";
  requiresExplicitSelection: boolean;
  candidates: readonly ElectoralConstituencyRecord[];
  likely?: readonly ElectoralConstituencyRecord[];
}

const ODISHA_PURE: PureElectoralDataset = {
  stateCode: "OD",
  stateName: "Odisha",
  constituencies: ODISHA_ASSEMBLY_CONSTITUENCIES,
  blockMappings: ODISHA_BLOCK_CONSTITUENCY_MAPPINGS,
  districtAliases: ODISHA_DISTRICT_ALIASES
};

function norm(value: string | undefined | null): string {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function getElectoralDatasetForState(stateName?: string | null): PureElectoralDataset | null {
  const n = norm(stateName);
  if (n === "odisha" || n === "orissa" || n === "od") return ODISHA_PURE;
  return null;
}

export function resolveElectoralDistrictName(dataset: PureElectoralDataset, raw?: string | null): string | null {
  const n = norm(raw);
  if (!n) return null;
  if (dataset.districtAliases[n]) return dataset.districtAliases[n];
  const hit = dataset.constituencies.find((c) => norm(c.lgdDistrictName) === n);
  if (hit) return hit.lgdDistrictName;
  for (const [alias, canonical] of Object.entries(dataset.districtAliases)) {
    if (norm(alias) === n) return canonical;
  }
  return null;
}

export function extractCanonicalPlaceFromLocationReference(locationReference: unknown): {
  district: string;
  block: string;
} {
  if (!locationReference || typeof locationReference !== "object" || Array.isArray(locationReference)) {
    return { district: "", block: "" };
  }
  const ref = locationReference as Record<string, unknown>;
  if (ref.verificationState !== "canonical_verified") return { district: "", block: "" };
  const lineage = [
    ...(Array.isArray(ref.lineageSnapshot) ? ref.lineageSnapshot : []),
    ref
  ].filter((n): n is Record<string, unknown> => Boolean(n && typeof n === "object" && !Array.isArray(n)));
  const distNode = [...lineage].reverse().find((n) => n.level === "district");
  const blkNode = [...lineage].reverse().find(
    (n) => n.level === "block" || [
      "municipality", "municipal_corporation", "nagar_panchayat",
      "notified_area_council", "town_panchayat", "other_local_body"
    ].includes(String(n.entityKind ?? ""))
  );
  return {
    district: String(distNode?.labelSnapshot ?? "").trim(),
    block: String(blkNode?.labelSnapshot ?? "").trim()
  };
}

export function resolveConstituenciesForLocation(input: {
  state?: string | null;
  district?: string | null;
  block?: string | null;
  acCode?: string | null;
}): PureElectoralResolution {
  const dataset = getElectoralDatasetForState(input.state);
  if (!dataset) return { mode: "unmapped", requiresExplicitSelection: false, candidates: [] };

  const byNo = new Map(dataset.constituencies.map((c) => [c.acNo, c]));
  const explicitCode = String(input.acCode ?? "").trim().toUpperCase();
  if (explicitCode) {
    const found = dataset.constituencies.find((c) => c.acCode.toUpperCase() === explicitCode);
    return found
      ? { mode: "explicit", requiresExplicitSelection: false, candidates: [found] }
      : { mode: "unmapped", requiresExplicitSelection: false, candidates: [] };
  }

  const canonicalDistrict = resolveElectoralDistrictName(dataset, input.district);
  if (!canonicalDistrict) return { mode: "unmapped", requiresExplicitSelection: false, candidates: [] };

  const districtRows = dataset.constituencies.filter((c) => c.lgdDistrictName === canonicalDistrict);
  const blockNorm = norm(input.block);
  if (!blockNorm) {
    return { mode: "district_selection_required", requiresExplicitSelection: true, candidates: districtRows };
  }

  const exactBlock = dataset.blockMappings.find(
    (m) => m.lgdDistrictName === canonicalDistrict && norm(m.blockName) === blockNorm
  );
  if (exactBlock) {
    const cands = exactBlock.constituencies
      .map((link) => byNo.get(link.acNo))
      .filter((x): x is ElectoralConstituencyRecord => Boolean(x));
    if (cands.length === 1 && exactBlock.confidence === "verified_single_block") {
      return { mode: "auto_single_block", requiresExplicitSelection: false, candidates: cands, likely: cands };
    }
    if (cands.length > 0) {
      return { mode: "ambiguous_split_block", requiresExplicitSelection: true, candidates: cands, likely: cands };
    }
  }

  const townHit = ODISHA_TOWN_CONSTITUENCIES.find(
    (t) => t.district === canonicalDistrict && norm(t.town) === blockNorm
  );
  if (townHit) {
    const likely = townHit.acNos.map((no) => byNo.get(no)).filter((x): x is ElectoralConstituencyRecord => Boolean(x));
    return {
      mode: "district_selection_required",
      requiresExplicitSelection: true,
      candidates: districtRows,
      likely: likely.length > 0 ? likely : districtRows
    };
  }

  return { mode: "district_selection_required", requiresExplicitSelection: true, candidates: districtRows };
}
