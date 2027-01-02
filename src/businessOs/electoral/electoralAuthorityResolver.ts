import type { AuthorityRule, CampaignCategory } from "../../contracts/authority.ts";
import type { AuthorityDirectoryEntry } from "../../authorityDirectory.ts";
import type {
  BlockConstituencyMapping,
  ElectoralConstituencyRecord,
  ElectoralResolutionResult
} from "./electoralAuthorityTypes.ts";
import {
  ODISHA_ASSEMBLY_CONSTITUENCIES,
  ODISHA_BLOCK_CONSTITUENCY_MAPPINGS,
  ODISHA_DISTRICT_ALIASES,
  ODISHA_ELECTORAL_METADATA
} from "./odishaAssemblyDataset.ts";
import { ODISHA_TOWN_CONSTITUENCIES, type TownConstituencies } from "./odishaTownConstituencies.ts";
import { registerElectoralResolver } from "./electoralGateway.ts";

export interface ElectoralDatasetRegistration {
  stateCode: string;
  stateName: string;
  lgdStateId: string;
  assemblyTerm: string;
  sourceUrl: string;
  jurisdictionSource: string;
  jurisdictionSourceUrl: string;
  retrievedOn: string;
  districtAliases: Record<string, string>;
  constituencies: readonly ElectoralConstituencyRecord[];
  blockMappings: readonly BlockConstituencyMapping[];
  towns: readonly TownConstituencies[];
}

const REGISTRY: ElectoralDatasetRegistration[] = [
  {
    stateCode: ODISHA_ELECTORAL_METADATA.stateCode,
    stateName: ODISHA_ELECTORAL_METADATA.stateName,
    lgdStateId: ODISHA_ELECTORAL_METADATA.lgdStateId,
    assemblyTerm: ODISHA_ELECTORAL_METADATA.assemblyTerm,
    sourceUrl: ODISHA_ELECTORAL_METADATA.sourceUrl,
    jurisdictionSource: ODISHA_ELECTORAL_METADATA.jurisdictionSource,
    jurisdictionSourceUrl: ODISHA_ELECTORAL_METADATA.jurisdictionSourceUrl,
    retrievedOn: ODISHA_ELECTORAL_METADATA.retrievedOn,
    districtAliases: ODISHA_DISTRICT_ALIASES,
    constituencies: ODISHA_ASSEMBLY_CONSTITUENCIES,
    blockMappings: ODISHA_BLOCK_CONSTITUENCY_MAPPINGS,
    towns: ODISHA_TOWN_CONSTITUENCIES
  }
];

const normalizeKey = (value: string | undefined): string =>
  (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s*\(sadar\)\s*|\s+sadar\s*/g, "")
    .replace(/\((?:sc|st)\)/g, "")
    .replace(/[^a-z0-9]/g, "");

/** The place lists write a town as "Cuttack Municipal Corporation", "Jatani Municipality", "Konark NAC", "Sambalpur (M)", "Cuttack (M.Corp)" or only by its name. */
const townWords = /\s*(?:municipal corporation|municipality|notified area council|nagar panchayat|town panchayat|local body|\(\s*m\.?(?:\s*corp\.?|\s*c\.?)?\s*\)|\(?\s*n\.?a\.?c\.?\s*\)?)\s*$/i;

export function getElectoralDatasetForState(state: string | undefined): ElectoralDatasetRegistration | null {
  const key = normalizeKey(state);
  if (!key) return null;
  return (
    REGISTRY.find(
      (ds) =>
        normalizeKey(ds.stateName) === key ||
        ds.stateCode === key ||
        (ds.stateCode === "21" && (key === "orissa" || key === "od"))
    ) ?? null
  );
}

export function resolveElectoralDistrictName(
  dataset: ElectoralDatasetRegistration,
  rawDistrict: string | undefined
): string | null {
  const k = normalizeKey(rawDistrict);
  if (!k) return null;
  const alias = dataset.districtAliases[k];
  if (alias) return alias;
  const exact = dataset.constituencies.find((c) => normalizeKey(c.lgdDistrictName) === k);
  return exact ? exact.lgdDistrictName : null;
}

export function formatConstituencyLabel(record: ElectoralConstituencyRecord): string {
  const suffix = record.reservation === "GEN" ? "" : ` (${record.reservation})`;
  return `${record.constituencyName}${suffix}`;
}

export function resolveConstituenciesForLocation(input: {
  state?: string;
  district?: string;
  block?: string;
  lgdBlockId?: string;
  constituencyCode?: string;
}): ElectoralResolutionResult {
  const dataset = getElectoralDatasetForState(input.state);
  if (!dataset) {
    return {
      mode: "unmapped",
      requiresExplicitSelection: false,
      resolved: null,
      candidates: [],
      mappingConfidence: null
    };
  }

  // 1. Explicit constituency selection always wins (e.g. split block or user override).
  if (input.constituencyCode?.trim()) {
    const targetCode = input.constituencyCode.trim().toUpperCase();
    const explicit = dataset.constituencies.find(
      (c) => c.acCode.toUpperCase() === targetCode || String(c.acNo) === targetCode
    );
    if (explicit) {
      return {
        mode: "explicit",
        requiresExplicitSelection: false,
        resolved: explicit,
        candidates: [explicit],
        mappingConfidence: "verified_single_block",
        lgdDistrictName: explicit.lgdDistrictName
      };
    }
  }

  const canonicalDistrict = resolveElectoralDistrictName(dataset, input.district);
  const districtConstituencies = canonicalDistrict
    ? dataset.constituencies.filter((c) => c.lgdDistrictName === canonicalDistrict)
    : [];

  // 2. Verified block or town -> constituency. A block name counts only inside its own district: Odisha has a Rayagada and a
  //    Nuagaon block in two districts each. A town can carry the name of a rural block next to it (Bhubaneswar), so where the
  //    name alone cannot tell them apart, both are offered and nothing is chosen for the signer.
  const place = (input.block ?? "").trim();
  if ((input.lgdBlockId || place) && (canonicalDistrict || input.lgdBlockId)) {
    const isTown = townWords.test(place);
    const key = normalizeKey(place.replace(townWords, ""));
    const town = key ? dataset.towns.find((t) => t.district === canonicalDistrict && normalizeKey(t.town) === key) : undefined;
    const block = dataset.blockMappings.find((m) =>
      input.lgdBlockId ? m.lgdBlockId === input.lgdBlockId : Boolean(key) && m.lgdDistrictName === canonicalDistrict && normalizeKey(m.blockName) === key
    );
    // Somebody who names a town or city is always asked, and never given the block next to it: wards move between seats.
    if (isTown && town && !input.lgdBlockId) {
      return {
        mode: "district_selection_required",
        requiresExplicitSelection: true,
        resolved: null,
        candidates: districtConstituencies,
        likely: districtConstituencies.filter((c) => town.acNos.includes(c.acNo)),
        mappingConfidence: "district_only_uncertain",
        lgdDistrictName: canonicalDistrict ?? undefined,
        lgdBlockName: town.town
      };
    }
    const acNos = new Set([
      ...(town && !input.lgdBlockId ? town.acNos : []),
      ...(block ? block.constituencies.map((link) => link.acNo) : [])
    ]);
    const mappedAcs = dataset.constituencies.filter((c) => acNos.has(c.acNo));
    if (mappedAcs.length > 0) {
      const certain = mappedAcs.length === 1;
      return {
        mode: certain ? "auto_single_block" : "ambiguous_split_block",
        requiresExplicitSelection: !certain,
        resolved: certain ? mappedAcs[0] : null,
        candidates: mappedAcs,
        mappingConfidence: certain ? "verified_single_block" : "verified_split_block",
        lgdDistrictName: block?.lgdDistrictName ?? canonicalDistrict ?? undefined,
        lgdBlockName: block?.blockName ?? town?.town
      };
    }
  }

  // 3. Fall back to district-wide explicit selection when block mapping is absent/uncertain.
  if (districtConstituencies.length > 0) {
    return {
      mode: "district_selection_required",
      requiresExplicitSelection: true,
      resolved: null,
      candidates: districtConstituencies,
      mappingConfidence: "district_only_uncertain",
      lgdDistrictName: canonicalDistrict ?? undefined
    };
  }

  return {
    mode: "unmapped",
    requiresExplicitSelection: false,
    resolved: null,
    candidates: [],
    mappingConfidence: null
  };
}

export function constituencyToAuthorityId(record: ElectoralConstituencyRecord): string {
  return `electoral-${record.acCode.toLowerCase()}`;
}

export function constituencyToAuthorityDirectoryEntry(
  record: ElectoralConstituencyRecord,
  stateName = "Odisha"
): AuthorityDirectoryEntry {
  const acLabel = formatConstituencyLabel(record);
  const roleLabel = `MLA, ${acLabel}`;
  return {
    id: constituencyToAuthorityId(record),
    name: record.mlaName,
    designation: roleLabel,
    department: `${stateName} Legislative Assembly`,
    category: "Political",
    level: "Constituency",
    country: "India",
    state: stateName,
    district: record.lgdDistrictName,
    block: "",
    panchayat: "",
    ward: "",
    politicalParty: record.party,
    kind: "Political",
    email: record.officialEmail,
    phone: record.officialPhone,
    officeAddress: record.officialAddress,
    website: record.sourceUrl,
    socialLinks: [],
    status: "Active",
    notes: `${record.acCode} · ${acLabel} (${record.party}) · LGD District: ${record.lgdDistrictName} (${record.lgdDistrictCode}) · Verified ${record.retrievedOn} via ${record.sourceUrl} | Extent: ${record.extentSummary}`
  };
}

export function constituencyToAuthorityRule(
  record: ElectoralConstituencyRecord,
  category: CampaignCategory | "Any",
  stateName = "Odisha"
): AuthorityRule {
  const acLabel = formatConstituencyLabel(record);
  const evidence = {
    sourceUrl: record.sourceUrl,
    retrievedOn: record.retrievedOn
  };
  const jurisdictionEvidence = {
    sourceUrl: record.jurisdictionSourceUrl,
    retrievedOn: record.retrievedOn
  };

  return {
    id: constituencyToAuthorityId(record),
    name: `${record.mlaName} — MLA, ${acLabel}`,
    department: `${stateName} Legislative Assembly`,
    position: `MLA, ${acLabel}`,
    level: "district",
    state: stateName,
    district: record.lgdDistrictName,
    block: "",
    panchayat: "",
    address: record.officialAddress,
    phone: record.officialPhone,
    category,
    locationKeyword: acLabel,
    postalPrefix: "",
    email: record.officialEmail,
    submissionMethod: record.officialEmail ? "Email" : "Physical office",
    confidence: 100,
    constituencyCode: record.acCode,
    constituencyName: acLabel,
    constituencyReservation: record.reservation,
    party: record.party,
    electoralVerification: {
      status: record.verificationStatus,
      sourceUrl: record.sourceUrl,
      jurisdictionSourceUrl: record.jurisdictionSourceUrl,
      retrievedOn: record.retrievedOn
    },
    intelligence: {
      details: {
        officeholder: { value: record.mlaName, evidence },
        designation: { value: `Member of Legislative Assembly (${acLabel})`, evidence },
        department: { value: `${stateName} Legislative Assembly`, evidence },
        ...(record.officialPhotoUrl ? { photograph: { value: record.officialPhotoUrl, evidence } } : {}),
        responsibilities: { value: `Assembly Constituency ${record.acCode} (${record.extentSummary})`, evidence: jurisdictionEvidence },
        ...(record.officialEmail ? { email: { value: record.officialEmail, evidence } } : {}),
        ...(record.officialPhone ? { phone: { value: record.officialPhone, evidence } } : {}),
        ...(record.officialAddress ? { officeAddress: { value: record.officialAddress, evidence } } : {}),
        website: { value: record.sourceUrl, evidence }
      },
      officeholderHistory: (record.history ?? []).map((h) => ({
        replacedAt: `${h.replacedAt}T00:00:00.000Z`,
        officeholder: { value: h.officeholder, evidence: { sourceUrl: h.sourceUrl, retrievedOn: record.retrievedOn } },
        designation: { value: `Member of Legislative Assembly (${acLabel})`, evidence: { sourceUrl: h.sourceUrl, retrievedOn: record.retrievedOn } },
        department: { value: `${stateName} Legislative Assembly`, evidence: { sourceUrl: h.sourceUrl, retrievedOn: record.retrievedOn } }
      }))
    }
  };
}

export function listAllVerifiedOdishaMlaDirectoryEntries(): AuthorityDirectoryEntry[] {
  return ODISHA_ASSEMBLY_CONSTITUENCIES.map((record) =>
    constituencyToAuthorityDirectoryEntry(record, ODISHA_ELECTORAL_METADATA.stateName)
  );
}

export function findVerifiedOdishaConstituencyByAuthorityId(id: string): ElectoralConstituencyRecord | undefined {
  if (!id.startsWith("electoral-od-ac-")) return undefined;
  const code = id.replace(/^electoral-/, "").toUpperCase();
  return ODISHA_ASSEMBLY_CONSTITUENCIES.find((c) => c.acCode === code);
}

registerElectoralResolver({ getElectoralDatasetForState, resolveConstituenciesForLocation, resolveElectoralDistrictName });

export { ODISHA_ELECTORAL_METADATA, ODISHA_ASSEMBLY_CONSTITUENCIES, ODISHA_BLOCK_CONSTITUENCY_MAPPINGS };
