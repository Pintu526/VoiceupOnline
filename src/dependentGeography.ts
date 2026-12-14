import type { Campaign, SignerRequiredField } from "./types";

const dependentGeographyFields = new Set<SignerRequiredField>([
  "country",
  "state",
  "district",
  "block",
  "panchayat"
]);

export function isDependentGeographyField(field: SignerRequiredField): boolean {
  return dependentGeographyFields.has(field);
}

export function dependentCampaignRequiresCanonicalLocation(campaign: Campaign): boolean {
  if ((campaign.requiredFields ?? []).some(isDependentGeographyField)) return true;
  if ((campaign.signerLocationRestrictionLevel ?? "none") !== "none") return true;
  const country = campaign.country?.trim() ?? "";
  const inferredGlobal = campaign.geographyMode === "global"
    || (!campaign.geographyMode && Boolean(country) && country.toLowerCase() !== "india");
  return inferredGlobal
    && (campaign.campaignScope ?? "local") !== "global"
    && Boolean(country);
}
