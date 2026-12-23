import { purposes } from "../businessOs/location/smart/model.ts";
import type { CapabilityContract, ComponentContract, ContractKey, EngineContracts, ObjectSchema } from "./contracts.ts";
import { fixtureContracts } from "./fixtures.ts";
import { resolveCapabilities, type EngineRegistry } from "./registry.ts";

const baseline = fixtureContracts as EngineContracts;
const empty: ObjectSchema = { type: "object", fields: {} };
export const applicationTypes = [...baseline.applicationTypes, { key: "team-directory", offerings: [] }];
const types = applicationTypes.map(({ key }) => key);
const serviceTypes = applicationTypes.filter(({ offerings }) => offerings.includes("service")).map(({ key }) => key);
export const ownerPins = {
  smartLocation: "smart-location@1.0.0",
  shell: "presentation.shell@1.0.0", shellComponent: "presentation.header@1.0.0",
  showcase: "catalog.preview@1.1.0", showcaseComponent: "catalog.cards@1.2.0",
  booking: "booking.requests@1.1.0", bookingComponent: "booking.request-button@1.1.0",
  bookingService: "booking.request@1.0.0"
} as const;

type CapabilitySource = {
  key: ContractKey;
  source: string;
  state: "existing" | "limited" | "planned";
  requires?: readonly ContractKey[];
  scope: "workspace" | "installation" | "campaign";
};
export const capabilitySources = [
  { key: "identity@1.0.0", source: "src/universalIdentity.ts", state: "existing", scope: "workspace" },
  { key: "geography@1.0.0", source: "src/businessOs/geography/LocationApiV1Contract.ts", state: "existing", scope: "workspace" },
  { key: "multilingual@1.0.0", source: "src/i18n/provider.tsx", state: "existing", scope: "installation" },
  { key: "crm@1.0.0", source: "src/pages/app/MovementCrmTab.tsx", state: "existing", scope: "campaign", requires: ["identity@1.0.0"] },
  { key: "subscriptions@1.0.0", source: "src/entitlements/subscriptionLifecycle.ts", state: "existing", scope: "workspace", requires: ["identity@1.0.0"] },
  { key: "payments@1.0.0", source: "src/pages/app/SaasTab.tsx", state: "planned", scope: "workspace", requires: ["subscriptions@1.0.0"] },
  { key: "workflows@1.0.0", source: "src/coordinators/network.ts", state: "limited", scope: "campaign", requires: ["crm@1.0.0"] },
  { key: "analytics@1.0.0", source: "src/growth/services/analyticsService.ts", state: "existing", scope: "campaign" },
  { key: "referrals@1.0.0", source: "src/growth/services/referralService.ts", state: "existing", scope: "campaign", requires: ["identity@1.0.0"] },
  { key: "rewards@1.0.0", source: "src/growth/rewards/rewardRuntimeService.ts", state: "existing", scope: "campaign", requires: ["identity@1.0.0"] },
  { key: "ai-assistance@1.0.0", source: "src/ai/mockProvider.ts", state: "limited", scope: "campaign" },
  { key: "notifications@1.0.0", source: "supabase/functions/_shared/notificationPolicyContract.ts", state: "existing", scope: "campaign", requires: ["identity@1.0.0"] }
] as const satisfies readonly CapabilitySource[];

// Evidence descriptors advertise discovery, without importing campaign runtimes or registering a live service.
const discovery: CapabilityContract[] = (capabilitySources as readonly CapabilitySource[]).map((item) => ({
  key: item.key, description: item.source,
  readiness: item.key === "multilingual@1.0.0" ? "READY" : item.state === "planned" ? "MISSING" : "PARTIAL",
  applicationTypes: types, dependencies: item.requires ?? [], services: [],
  configuration: empty
}));

const capabilities: CapabilityContract[] = [
  { key: ownerPins.shell, description: "Application presentation shell.", readiness: "READY",
    applicationTypes: types, dependencies: [], services: [], configuration: empty },
  { key: ownerPins.showcase, description: "Authored preview items.", readiness: "READY", applicationTypes: types,
    dependencies: [ownerPins.shell], services: [], configuration: empty },
  { key: ownerPins.booking, description: "Disabled booking preview without a catalogue dependency.", readiness: "DISABLED",
    applicationTypes: serviceTypes, requiredOfferings: ["service"], dependencies: [ownerPins.shell],
    services: [ownerPins.bookingService], configuration: empty },
  ...discovery
];

const components: ComponentContract[] = [
  { key: ownerPins.shellComponent, description: "Shared introduction and navigation.", category: "content",
    props: empty, events: {}, capabilities: [ownerPins.shell], accessibility: { labelRequired: false } },
  { ...baseline.components[0], key: ownerPins.showcaseComponent, capabilities: [ownerPins.showcase] },
  { ...baseline.components[1], key: ownerPins.bookingComponent, capabilities: [ownerPins.booking] }
];

export const businessContracts: EngineContracts = {
  applicationTypes, services: baseline.services,
  capabilities: [...baseline.capabilities, ...capabilities],
  components: [...baseline.components, ...components]
};

// The original registry seed is immutable. Register this extension separately in each environment.
export const smartLocationContract: CapabilityContract = {
  key: ownerPins.smartLocation, description: "User-confirmed location selection on this device.",
  readiness: "READY", applicationTypes: types, dependencies: [ownerPins.shell], services: [],
  configuration: { type: "object", fields: { purpose: { schema: { type: "enum", values: purposes } } } },
  publicConfiguration: ["purpose"]
};
export const installedContracts: EngineContracts = {
  ...businessContracts, capabilities: [...businessContracts.capabilities, smartLocationContract]
};

export function discoverCapabilities(registry: EngineRegistry, appKey: string) {
  const type = registry.applicationTypes.get(appKey);
  if (!type) return [];
  const contracts = [...registry.capabilities.values()].filter((contract) => contract.applicationTypes.includes(appKey));
  const pins = contracts.map(({ key }) => key);
  const readiness = resolveCapabilities(registry, type, pins, new Set(registry.services.keys()), []);
  return contracts.flatMap((contract) => {
    const evidence = (capabilitySources as readonly CapabilitySource[]).find(({ key }) => key === contract.key);
    if (!evidence && contract.key !== ownerPins.showcase && contract.key !== ownerPins.booking) return [];
    const status = readiness.find(({ key }) => key === contract.key);
    return [{ contract, evidence, status,
      boundary: contract.key === "multilingual@1.0.0" ? "inherited" as const : !evidence ? "preview" as const : "unwired" as const }];
  });
}
