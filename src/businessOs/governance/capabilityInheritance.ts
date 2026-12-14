/** ADM05: Platform permission -> Application allocation -> Workspace entitlement ->
 * Campaign/application customization -> provider readiness. Every level must be exactly `true`
 * (default deny); the first non-true level denies and a lower level can never override it.
 * This is the UI/test mirror of the server decision; the server remains authoritative. */
export type CapabilityLevel = "platform" | "application" | "workspace" | "campaign" | "provider_readiness";
export interface CapabilityChain {
  platformPermitted?: boolean;
  applicationAllocated?: boolean;
  workspaceEntitled?: boolean;
  campaignEnabled?: boolean;
  provider?: { declared: boolean; operational: boolean } | null;
}
export interface CapabilityDecision { effective: boolean; deniedBy: CapabilityLevel | null }

export function resolveEffectiveCapability(chain: CapabilityChain, options: { requiresProvider?: boolean } = {}): CapabilityDecision {
  const steps: Array<[CapabilityLevel, unknown]> = [
    ["platform", chain.platformPermitted],
    ["application", chain.applicationAllocated],
    ["workspace", chain.workspaceEntitled],
    ["campaign", chain.campaignEnabled]
  ];
  if (options.requiresProvider !== false) {
    steps.push(["provider_readiness", chain.provider && chain.provider.declared === true && chain.provider.operational === true]);
  }
  for (const [level, value] of steps) if (value !== true) return { effective: false, deniedBy: level };
  return { effective: true, deniedBy: null };
}
