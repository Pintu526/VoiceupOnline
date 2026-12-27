import type {
  AuthorityRule,
  AuthorityTargetLevel,
  Campaign,
  Signer
} from "../types";
import { getCampaignGeographyMode, getCampaignLocationLabels } from "./campaign.ts";
import { canonicalScopeMatches } from "../businessOs/location/persistence/LocationReferenceGovernance.ts";
import { electoralResolver } from "../businessOs/electoral/electoralGateway.ts";

export function getAppealAuthority(
  campaign: Campaign,
  authorities: AuthorityRule[] = []
): AuthorityRule {
  const configuredAuthority = getConfiguredAppealAuthority(campaign, authorities);
  if (configuredAuthority) return configuredAuthority;

  const level = campaign.authorityTargetLevel ?? "district";
  const isIndiaDetailed = getCampaignGeographyMode(campaign) === "india_detailed";
  const locationLabels = getCampaignLocationLabels(campaign);

  if (level === "country") {
    const country = campaign.country?.trim() || (isIndiaDetailed ? "India" : "selected country");
    return {
      id: isIndiaDetailed ? "authority-prime-minister-india" : `authority-national-${country.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      name: isIndiaDetailed ? "Prime Minister of India" : `National authority for ${country}`,
      department: isIndiaDetailed ? "Government of India" : "National Government",
      position: isIndiaDetailed ? "Prime Minister" : "National Authority",
      level: "country",
      state: "",
      district: "",
      address: isIndiaDetailed ? "Prime Minister's Office, South Block, New Delhi" : "National authority office",
      phone: "",
      category: "Any",
      locationKeyword: country,
      postalPrefix: "",
      email: isIndiaDetailed ? "pmopg@gov.in" : "Configure national authority contact",
      submissionMethod: "Portal",
      confidence: 100
    };
  }

  if (level === "state") {
    return {
      id: `authority-region-${campaign.state || "state"}`,
      name: isIndiaDetailed
        ? campaign.state
          ? `Chief Minister of ${campaign.state}`
          : "Chief Minister of the selected state"
        : campaign.state
          ? `${locationLabels.state} authority for ${campaign.state}`
          : `${locationLabels.state} authority`,
      department: isIndiaDetailed ? "State Government" : "Regional Government",
      position: isIndiaDetailed ? "Chief Minister" : "Regional Authority",
      level: "state",
      state: campaign.state,
      district: "",
      address: "Chief Minister's Office",
      phone: "",
      category: "Any",
      locationKeyword: campaign.state,
      postalPrefix: "",
      email: "Configure official CMO contact",
      submissionMethod: "Portal",
      confidence: 100
    };
  }

  return {
    id: `authority-location-${campaign.district || "district"}`,
    name: isIndiaDetailed
      ? campaign.district
        ? `District Collector, ${campaign.district}`
        : "District Collector of the selected district"
      : campaign.district
        ? `${locationLabels.district} authority for ${campaign.district}`
        : `${locationLabels.district} authority`,
    department: isIndiaDetailed ? "District Administration" : "Local Administration",
    position: isIndiaDetailed ? "District Collector" : "Local Authority",
    level: "district",
    state: campaign.state,
    district: campaign.district,
    address: isIndiaDetailed ? "District Collector Office" : "Local authority office",
    phone: "",
    category: "Any",
    locationKeyword: campaign.district ?? "",
    postalPrefix: (campaign.postalCode ?? "").slice(0, 3),
    email: isIndiaDetailed ? "Configure official district collector contact" : "Configure local authority contact",
    submissionMethod: "Email",
    confidence: 100
  };
}

export function getConfiguredAppealAuthority(
  campaign: Campaign,
  authorities: AuthorityRule[] = []
): AuthorityRule | undefined {
  authorities = authorities.filter(isNamedRecipient);
  if (!campaign.selectedAuthorityId && addressesOwnMla(campaign, authorities)) return ownMla(campaign);
  if (campaign.selectedAuthorityId) {
    // A stale explicit selection must not silently reroute a petition.
    return getAuthorityOptionsForCampaign(campaign, authorities).find(
      (authority) => authority.id === campaign.selectedAuthorityId
    );
  }

  return getAuthorityOptionsForCampaign(campaign, authorities)[0];
}

/** The office that is kept with a signature. It is always the one the signer was shown; an open choice is never filled in for them. */
export function getSignerSelectedAuthority(
  campaign: Campaign,
  selectedAuthorityId: string,
  authorities: AuthorityRule[],
  signerLocation: SignerPlace = {}
): Pick<AuthorityRule, "id" | "name"> {
  const options = getPublicAuthorityOptions(campaign, authorities);
  const recipient = campaign.authoritySelectionMode !== "public_choice"
    ? getConfiguredAppealAuthority(campaign, authorities)
    : options.some(isMla)
      ? resolveElectoralAuthoritiesForSigner(campaign, options, signerLocation, selectedAuthorityId).chosen
      : options.find((item, index) => selectedAuthorityId ? item.id === selectedAuthorityId : index === 0);
  return recipient ?? { id: "", name: "" };
}

/** True when each signer writes to the MLA of their own constituency. */
export function addressesOwnMla(campaign: Campaign, authorities: AuthorityRule[]): boolean {
  return campaign.authoritySelectionMode === "public_choice" && getPublicAuthorityOptions(campaign, authorities).filter(isMla).length > 1;
}

/** Stands for "everybody's own MLA" where the campaign as a whole is described. It is never kept with a signature. */
export const ownMlaId = "electoral-own-mla";
function ownMla(campaign: Campaign): AuthorityRule {
  return { id: ownMlaId, name: "The MLA of each signer’s constituency", department: `${campaign.state} Legislative Assembly`, position: "Member of the Legislative Assembly",
    level: "district", state: campaign.state, district: campaign.district, address: `${campaign.state} Legislative Assembly`, phone: "", category: "Any", locationKeyword: "", postalPrefix: "", email: "", submissionMethod: "Email", confidence: 100 };
}

const isMla = (authority: AuthorityRule) => Boolean(authority.constituencyCode);

export function getPublicAuthorityOptions(
  campaign: Campaign,
  authorities: AuthorityRule[]
): AuthorityRule[] {
  return getAuthorityOptionsForCampaign(campaign, authorities).filter(isNamedRecipient);
}

function isNamedRecipient(authority: AuthorityRule): boolean {
  return Boolean(authority.id && authority.name?.trim() && authority.name.trim() !== "New Authority");
}

export function getAuthorityOptionsForCampaign(
  campaign: Campaign,
  authorities: AuthorityRule[]
): AuthorityRule[] {
  const level = campaign.authorityTargetLevel ?? "district";
  return authorities.filter((authority) => {
    if (authority.level !== "any" && authority.level !== level) return false;
    if (authority.category !== "Any" && authority.category !== campaign.category) return false;
    const canonicalMatch = canonicalScopeMatches(
      authority.jurisdictionLocationReference,
      campaign.locationReference
    );
    if (canonicalMatch !== undefined) return canonicalMatch;
    if (authority.panchayat && authority.panchayat !== campaign.panchayat) return false;
    if (authority.block && authority.block !== campaign.block) return false;
    // An MLA belongs to a statewide campaign too, and district names are compared in every official spelling.
    // Every other office keeps the exact rule it always had.
    if (
      level === "district" &&
      authority.district &&
      (isMla(authority)
        ? Boolean(campaign.district) && !districtsMatch(campaign.state, authority.district, campaign.district)
        : authority.district !== campaign.district)
    )
      return false;
    if (
      (level === "district" || level === "state") &&
      authority.state &&
      authority.state !== campaign.state
    )
      return false;
    return true;
  }).sort((first, second) => getAuthorityLocalityScore(second, campaign) - getAuthorityLocalityScore(first, campaign));
}

function districtsMatch(state: string | undefined, a: string, b: string | undefined): boolean {
  if (!b) return false;
  if (a.trim().toLowerCase() === b.trim().toLowerCase()) return true;
  const electoral = electoralResolver(), dataset = electoral?.getElectoralDatasetForState(state);
  if (!electoral || !dataset) return false;
  const first = electoral.resolveElectoralDistrictName(dataset, a);
  return Boolean(first) && first === electoral.resolveElectoralDistrictName(dataset, b);
}

export interface SignerPlace { district?: string; block?: string; constituencyCode?: string }

/**
 * The MLA for a signer's place, from the authorities that the campaign has added, without guessing where a block or town is
 * shared between constituencies. `options` are the likely ones, `inDistrict` all of the district (a signer may know better than
 * the map), `chosen` is what the signer picked or, where the place allows only one, that one.
 */
export function resolveElectoralAuthoritiesForSigner(
  campaign: Campaign,
  authorities: AuthorityRule[],
  signerLocation: SignerPlace,
  selectedAuthorityId = ""
): {
  mode: "auto_single_block" | "ambiguous_split_block" | "district_selection_required" | "explicit" | "all";
  requiresExplicitSelection: boolean;
  options: AuthorityRule[];
  inDistrict: AuthorityRule[];
  recommendedId: string;
  chosen: AuthorityRule | undefined;
} {
  const electoral = authorities.filter(isMla);
  if (electoral.length === 0) {
    return { mode: "all", requiresExplicitSelection: false, options: authorities, inDistrict: authorities, recommendedId: authorities[0]?.id ?? "",
      chosen: authorities.find((item, index) => selectedAuthorityId ? item.id === selectedAuthorityId : index === 0) };
  }
  const picked = (from: AuthorityRule[]) => from.find((item) => item.id === selectedAuthorityId);
  const unknown = () => ({ mode: "all" as const, requiresExplicitSelection: true, options: authorities, inDistrict: authorities, recommendedId: "", chosen: picked(authorities) });
  const resolver = electoralResolver();
  if (!resolver) return unknown();
  const district = signerLocation.district || campaign.district, among = (codes: { acCode: string }[]) => {
    const wanted = new Set(codes.map((c) => c.acCode.toUpperCase()));
    return electoral.filter((a) => wanted.has(a.constituencyCode!.toUpperCase()));
  };
  const result = resolver.resolveConstituenciesForLocation({
    state: campaign.state, district,
    // The campaign's own block says nothing about a signer who has given another district.
    block: signerLocation.block || (!signerLocation.district || signerLocation.district === campaign.district ? campaign.block : ""),
    constituencyCode: signerLocation.constituencyCode
  });
  const options = among(result.likely ?? result.candidates);
  const inDistrict = among(resolver.resolveConstituenciesForLocation({ state: campaign.state, district }).candidates);
  if (result.mode === "auto_single_block" || result.mode === "ambiguous_split_block") {
    const single = result.mode === "auto_single_block" && options.length === 1;
    return {
      mode: result.mode,
      requiresExplicitSelection: !single,
      options,
      inDistrict: options,
      recommendedId: single ? options[0].id : "",
      chosen: single ? options[0] : picked(options)
    };
  }
  // The campaign has not added the MLA of this place: the signer chooses from what the campaign offers, if anything fits.
  if (options.length === 0) return inDistrict.length ? { mode: "district_selection_required", requiresExplicitSelection: true, options: inDistrict, inDistrict, recommendedId: "", chosen: picked(inDistrict) } : unknown();
  const certain = options.length === 1 && result.candidates.length === 1 && result.mode === "explicit";
  return {
    mode: certain ? (result.mode as "auto_single_block" | "explicit") : result.mode === "district_selection_required" ? "district_selection_required" : "ambiguous_split_block",
    requiresExplicitSelection: !certain,
    options, inDistrict: inDistrict.length ? inDistrict : options,
    recommendedId: certain ? options[0].id : "",
    chosen: picked(inDistrict) ?? picked(options) ?? (certain ? options[0] : undefined)
  };
}

function getAuthorityLocalityScore(authority: AuthorityRule, campaign: Campaign): number {
  let score = 0;
  if (authority.panchayat && authority.panchayat === campaign.panchayat) score += 500;
  if (authority.block && authority.block === campaign.block) score += 400;
  if (authority.district && authority.district === campaign.district) score += 300;
  if (authority.state && authority.state === campaign.state) score += 200;
  if (authority.category === campaign.category) score += 100;
  if (authority.category === "Any") score += 10;
  return score + authority.confidence;
}

export function formatAuthorityDisplay(authority: AuthorityRule): string {
  return [authority.name.includes(authority.position) ? "" : authority.position, authority.name, authority.address]
    .filter(Boolean)
    .join(" - ");
}

export function getAuthorityPositionLabel(
  level: AuthorityTargetLevel | "any"
): string {
  if (level === "country") return "Prime Minister";
  if (level === "state") return "Chief Minister";
  if (level === "district") return "District Collector";
  return "Authority";
}

export function getAuthorityDepartmentLabel(
  level: AuthorityTargetLevel | "any"
): string {
  if (level === "country") return "Government of India";
  if (level === "state") return "State Government";
  if (level === "district") return "District Administration";
  return "Authority Office";
}

export function normalizeAuthorityLevel(value: string): AuthorityTargetLevel | "any" {
  const normalized = value.trim().toLowerCase();
  if (normalized.includes("country") || normalized.includes("prime")) return "country";
  if (normalized.includes("state") || normalized.includes("chief")) return "state";
  if (normalized.includes("district") || normalized.includes("collector"))
    return "district";
  return "any";
}

/** The offices behind the ids that a campaign keeps; one that is no longer in the list is left out. */
export function authoritiesById(authorities: AuthorityRule[], ids: string[] | undefined): AuthorityRule[] {
  return (ids ?? []).map((id) => authorities.find((item) => item.id === id)).filter((item): item is AuthorityRule => Boolean(item));
}

/**
 * The office that one signature belongs to. In an MLA campaign that is the MLA kept with the signature or, for a paper
 * signature without one, the MLA of its block or town where only one is possible.
 */
export function authorityOfSigner(
  campaign: Campaign, signer: Pick<Signer, "selectedAuthorityId" | "district" | "block">, authorities: AuthorityRule[], campaignAuthority: AuthorityRule | undefined
): AuthorityRule | undefined {
  const kept = authorities.find((item) => item.id === signer.selectedAuthorityId);
  if (!addressesOwnMla(campaign, authorities)) return kept ?? campaignAuthority;
  // Without a district nothing is known: the campaign's own place must not stand in for the signer's.
  return kept ?? (signer.district ? resolveElectoralAuthoritiesForSigner(campaign, getPublicAuthorityOptions(campaign, authorities), signer).chosen : undefined);
}
