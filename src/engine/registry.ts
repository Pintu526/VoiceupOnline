import type {
  ApplicationType, CapabilityContract, ComponentContract, EngineContracts,
  Readiness, ServiceContract, ValidationIssue, VersionedContract
} from "./contracts.ts";
import { contractKey, identifier, issue, MAX_DOCUMENT_BYTES, validateJsonDocument } from "./validation.ts";
import { validateRegistryShape } from "./registryValidation.ts";

export interface EngineRegistry {
  applicationTypes: ReadonlyMap<string, ApplicationType>;
  capabilities: ReadonlyMap<string, CapabilityContract>;
  services: ReadonlyMap<string, ServiceContract>;
  components: ReadonlyMap<string, ComponentContract>;
}

function index<T extends { key: string }>(entries: readonly T[], validKey: RegExp): Map<string, T> {
  const result = new Map<string, T>();
  for (const entry of entries) {
    if (entry.key.length > 128 || !validKey.test(entry.key)) throw new Error(`Invalid registry key: ${entry.key}`);
    if (result.has(entry.key)) throw new Error(`Duplicate registry key: ${entry.key}`);
    result.set(entry.key, entry);
  }
  return result;
}

function freezeSnapshot(value: unknown): void {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freezeSnapshot);
    Object.freeze(value);
  }
}

function readonlyView<T>(map: Map<string, T>): ReadonlyMap<string, T> {
  const view: ReadonlyMap<string, T> = {
    get size() { return map.size; },
    get: (key) => map.get(key),
    has: (key) => map.has(key),
    keys: () => map.keys(),
    values: () => map.values(),
    entries: () => map.entries(),
    [Symbol.iterator]: () => map.entries(),
    forEach: (callback, thisArg) => map.forEach((value, key) => callback.call(thisArg, value, key, view))
  };
  return Object.freeze(view);
}

export function createEngineRegistry(contracts: EngineContracts): EngineRegistry {
  const [invalid] = validateJsonDocument(contracts, MAX_DOCUMENT_BYTES);
  if (invalid) throw new TypeError(`${invalid.path}: ${invalid.message}`);
  const snapshot: unknown = JSON.parse(JSON.stringify(contracts));
  validateRegistryShape(snapshot);
  freezeSnapshot(snapshot);

  const registry: EngineRegistry = Object.freeze({
    applicationTypes: readonlyView(index(snapshot.applicationTypes, identifier)),
    capabilities: readonlyView(index(snapshot.capabilities, contractKey)),
    services: readonlyView(index(snapshot.services, contractKey)),
    components: readonlyView(index(snapshot.components, contractKey))
  });
  validateReferences(registry);
  return registry;
}

function validateReferences(registry: EngineRegistry): void {
  const visitState = new Map<string, "visiting" | "visited">();
  function visit(capability: CapabilityContract, depth: number) {
    const state = visitState.get(capability.key);
    if (state === "visiting") throw new TypeError(`Capability dependency cycle at ${capability.key}.`);
    if (state === "visited") return;
    if (depth >= 128) throw new TypeError("Capability dependency depth exceeds the supported limit.");
    visitState.set(capability.key, "visiting");
    for (const typeKey of capability.applicationTypes) {
      const app = registry.applicationTypes.get(typeKey);
      if (!app || capability.requiredOfferings?.some((mode) => !app.offerings.includes(mode))) {
        throw new TypeError(`${capability.key}: Invalid application type or offering ${typeKey}.`);
      }
    }
    for (const service of capability.services) {
      if (!registry.services.has(service)) throw new TypeError(`${capability.key}: Unknown service ${service}.`);
    }
    for (const dependency of capability.dependencies) {
      const target = registry.capabilities.get(dependency);
      if (!target || capability.applicationTypes.some((type) => !target.applicationTypes.includes(type))) {
        throw new TypeError(`${capability.key}: Unknown or incompatible dependency ${dependency}.`);
      }
      visit(target, depth + 1);
    }
    visitState.set(capability.key, "visited");
  }

  for (const capability of registry.capabilities.values()) visit(capability, 0);
  for (const component of registry.components.values()) {
    const owned = new Set<string>();
    for (const capabilityKey of component.capabilities) {
      const capability = registry.capabilities.get(capabilityKey);
      if (!capability) throw new TypeError(`${component.key}: Unknown capability ${capabilityKey}.`);
      capability.services.forEach((service) => owned.add(service));
    }
    for (const [event, service] of Object.entries(component.events)) {
      if (!registry.services.has(service) || !owned.has(service)) {
        throw new TypeError(`${component.key}: Event ${event} must reference a service owned by a declared capability.`);
      }
    }
  }
}

export interface CapabilityReadiness {
  key: string;
  declared: Readiness;
  effective: Readiness;
  blockedBy: string[];
}

export function resolveCapabilities(
  registry: EngineRegistry,
  appType: ApplicationType,
  pins: readonly string[],
  servicePins: ReadonlySet<string>,
  issues: ValidationIssue[]
): CapabilityReadiness[] {
  const selected = new Set(pins);
  const active = new Set<string>();
  const visited = new Map<string, CapabilityReadiness>();
  const missing = "MISSING";

  function visit(key: string): CapabilityReadiness | undefined {
    if (active.has(key)) {
      issue(issues, "$.capabilities", `Dependency cycle at ${key}.`, "cycle");
      return undefined;
    }
    const prior = visited.get(key);
    if (prior) return prior;
    const capability = registry.capabilities.get(key);
    if (!capability || !selected.has(key)) {
      issue(issues, "$.capabilities", `Required capability ${key} is not pinned and registered.`, "dependency");
      return undefined;
    }
    if (active.size >= 128) {
      issue(issues, "$.capabilities", "Capability dependency depth exceeds the supported limit.", "dependency");
      return undefined;
    }

    active.add(key);
    const blocked = new Set<string>();
    if (!capability.applicationTypes.includes(appType.key)
        || capability.requiredOfferings?.some((mode) => !appType.offerings.includes(mode))) {
      issue(issues, "$.capabilities", `${key} does not support ${appType.key}.`, "incompatible");
    }
    for (const dependency of [...capability.dependencies].sort()) {
      if (visit(dependency)?.effective !== "READY") blocked.add(dependency);
    }
    for (const serviceKey of [...capability.services].sort()) {
      const service = registry.services.get(serviceKey);
      if (!service || !servicePins.has(serviceKey)) {
        issue(issues, "$.services", `${key} requires the registered service ${serviceKey} to be pinned.`, "dependency");
      }
      if (!servicePins.has(serviceKey) || (service?.readiness ?? missing) !== "READY") blocked.add(serviceKey);
    }
    active.delete(key);
    const effective = capability.readiness === "READY" && blocked.size ? "PARTIAL" : capability.readiness;
    const result = { key, declared: capability.readiness, effective, blockedBy: [...blocked].sort() };
    visited.set(key, result);
    return result;
  }

  [...selected].sort().forEach(visit);
  return [...visited.values()];
}

export function checkPins(
  entries: readonly Pick<VersionedContract, "key">[],
  path: string,
  issues: ValidationIssue[]
): void {
  const seen = new Set<string>();
  for (const entry of entries) {
    const name = entry.key.split("@")[0];
    if (seen.has(name)) issue(issues, path, `Only one version of ${name} may be pinned.`, "duplicate");
    seen.add(name);
  }
}
