export type CampaignReadinessModule =
  | "growth"
  | "fieldCollection"
  | "aiCopilot";

export const CAMPAIGN_MODULE_READINESS:
  Readonly<Record<CampaignReadinessModule, boolean>> =
  Object.freeze({
    growth: false,
    fieldCollection: false,
    aiCopilot: false
  });

export function isCampaignModuleAvailable(
  module: CampaignReadinessModule,
  entitled: boolean
): boolean {
  return entitled && CAMPAIGN_MODULE_READINESS[module];
}
// The initial release excludes the new Act workspace and Field Collection portal.
// Development builds retain the existing workflows for isolated acceptance.
export function canPreviewDeferredCampaignOperations(
  productionBuild = import.meta.env?.PROD === true
): boolean {
  return !productionBuild;
}
