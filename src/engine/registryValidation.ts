import type { EngineContracts } from "./contracts.ts";
import { hasOwn, identifier, isRecord } from "./validation.ts";

function invalid(path: string, message: string): never {
  throw new TypeError(`${path}: ${message}`);
}

function record(value: unknown, path: string, required: readonly string[], optional: readonly string[] = []) {
  if (!isRecord(value)) invalid(path, "Expected an object.");
  for (const key of required) {
    if (!hasOwn(value, key)) invalid(`${path}.${key}`, "Required field is missing.");
  }
  for (const key of Object.keys(value).sort()) {
    if (!required.includes(key) && !optional.includes(key)) invalid(`${path}.${key}`, "Unknown field.");
  }
  return value;
}

function array(value: unknown, path: string, min = 0, max = 256): readonly unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) invalid(path, "Invalid array bounds.");
  return value;
}

function strings(value: unknown, path: string, valid: (item: string) => boolean, min = 0) {
  const seen = new Set<string>();
  for (const item of array(value, path, min)) {
    if (typeof item !== "string" || !valid(item)) invalid(path, "Invalid declaration.");
    if (seen.has(item)) invalid(path, `Duplicate declaration ${item}.`);
    seen.add(item);
  }
}

function integer(value: unknown, path: string, min: number, max: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    invalid(path, `Expected an integer between ${min} and ${max}.`);
  }
  return value;
}

const identified = (value: string) => value.length <= 128 && identifier.test(value);
const boundedText = (value: string) => value.length <= 4096 && Boolean(value.trim());
const offerings = ["product", "service"];
const readiness = ["READY", "PARTIAL", "MISSING", "DISABLED", "DEPRECATED", "SUSPENDED"];
const category = ["content", "navigation", "display", "entry", "system"];
const effects = ["read", "write", "notify", "charge"];
const scopes = ["workspace", "installation"];
const landmarks = ["main", "navigation", "region"];

function member(value: unknown, choices: readonly string[], path: string) {
  if (typeof value !== "string" || !choices.includes(value)) invalid(path, "Invalid declaration.");
}

function schema(definition: unknown, path: string, depth = 0, objectOnly = false): void {
  if (depth > 12) invalid(path, "Schema depth limit exceeded.");
  if (!isRecord(definition)) invalid(path, "Expected a schema object.");
  if (objectOnly && definition.type !== "object") invalid(path, "Expected an object schema.");
  switch (definition.type) {
    case "object": {
      record(definition, path, ["type", "fields"]);
      if (!isRecord(definition.fields) || Object.keys(definition.fields).length > 256) invalid(path, "Invalid schema fields.");
      for (const [key, value] of Object.entries(definition.fields)) {
        const fieldPath = `${path}.fields.${key}`;
        if (!/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(key)) invalid(fieldPath, "Invalid field key.");
        const field = record(value, fieldPath, ["schema"], ["optional"]);
        if (hasOwn(field, "optional") && field.optional !== true) invalid(fieldPath, "Optional must be true when present.");
        schema(field.schema, `${fieldPath}.schema`, depth + 1);
      }
      return;
    }
    case "text":
      record(definition, path, ["type", "maxLength"]);
      integer(definition.maxLength, path, 0, 4096);
      return;
    case "enum":
      record(definition, path, ["type", "values"]);
      strings(definition.values, path, boundedText, 1);
      return;
    case "boolean":
      record(definition, path, ["type"]);
      return;
    case "integer": {
      record(definition, path, ["type", "min", "max"]);
      const min = integer(definition.min, `${path}.min`, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
      integer(definition.max, `${path}.max`, min, Number.MAX_SAFE_INTEGER);
      return;
    }
    case "list":
      record(definition, path, ["type", "items", "maxItems"]);
      integer(definition.maxItems, path, 0, 10_000);
      schema(definition.items, `${path}.items`, depth + 1);
      return;
    case "record":
      record(definition, path, ["type", "maxEntries"]);
      integer(definition.maxEntries, path, 0, 10_000);
      return;
    default:
      invalid(path, "Unknown schema type.");
  }
}

const sensitiveName = /secret|token|password|passwd|credential|private|api[._-]?key/i;

/** A public field must have a closed schema (no free-form record) and no credential-like name at any depth. */
function publicSchema(definition: unknown, path: string): void {
  if (!isRecord(definition)) return;
  if (definition.type === "record") invalid(path, "Free-form records cannot be public configuration.");
  if (definition.type === "list") publicSchema(definition.items, path);
  if (definition.type === "object" && isRecord(definition.fields)) {
    for (const [key, field] of Object.entries(definition.fields)) {
      if (sensitiveName.test(key)) invalid(`${path}.${key}`, "Sensitive fields cannot be public configuration.");
      publicSchema((field as { schema?: unknown }).schema, `${path}.${key}`);
    }
  }
}

function publicConfiguration(contract: Record<string, unknown>, path: string) {
  if (!hasOwn(contract, "publicConfiguration")) return;
  const fields = (contract.configuration as { fields: Record<string, { schema: unknown }> }).fields;
  strings(contract.publicConfiguration, `${path}.publicConfiguration`, (name) => hasOwn(fields, name));
  for (const name of contract.publicConfiguration as string[]) {
    if (sensitiveName.test(name)) invalid(`${path}.publicConfiguration`, `Sensitive field ${name} cannot be public.`);
    publicSchema(fields[name].schema, `${path}.publicConfiguration.${name}`);
  }
}

export function validateRegistryShape(input: unknown): asserts input is EngineContracts {
  const contracts = record(input, "$", ["applicationTypes", "services", "capabilities", "components"]);
  const key = (value: unknown, path: string) => {
    if (typeof value !== "string" || !value || value.length > 128) invalid(path, "Invalid registry key.");
  };
  const versioned = (value: Record<string, unknown>, path: string) => {
    key(value.key, `${path}.key`);
    if (typeof value.description !== "string" || !boundedText(value.description)) {
      invalid(`${path}.description`, "Expected nonempty description.");
    }
  };
  array(contracts.applicationTypes, "$.applicationTypes", 1).forEach((entry, index) => {
    const path = `$.applicationTypes[${index}]`;
    const type = record(entry, path, ["key", "offerings"]);
    key(type.key, `${path}.key`);
    strings(type.offerings, `${path}.offerings`, (item) => offerings.includes(item));
  });
  array(contracts.services, "$.services").forEach((entry, index) => {
    const path = `$.services[${index}]`;
    const service = record(entry, path, [
      "key", "description", "readiness", "configuration", "input", "output",
      "requiredActions", "requiredEntitlements", "effects", "dataScope"
    ], ["publicConfiguration"]);
    versioned(service, path);
    member(service.readiness, readiness, `${path}.readiness`);
    member(service.dataScope, scopes, `${path}.dataScope`);
    strings(service.requiredActions, `${path}.requiredActions`, identified);
    strings(service.requiredEntitlements, `${path}.requiredEntitlements`, identified);
    strings(service.effects, `${path}.effects`, (item) => effects.includes(item));
    for (const field of ["configuration", "input", "output"]) schema(service[field], `${path}.${field}`, 0, true);
    publicConfiguration(service, path);
  });
  array(contracts.capabilities, "$.capabilities").forEach((entry, index) => {
    const path = `$.capabilities[${index}]`;
    const capability = record(entry, path, [
      "key", "description", "readiness", "applicationTypes", "dependencies", "services", "configuration"
    ], ["requiredOfferings", "publicConfiguration"]);
    versioned(capability, path);
    member(capability.readiness, readiness, `${path}.readiness`);
    strings(capability.applicationTypes, `${path}.applicationTypes`, identified, 1);
    if (hasOwn(capability, "requiredOfferings")) {
      strings(capability.requiredOfferings, `${path}.requiredOfferings`, (item) => offerings.includes(item));
    }
    strings(capability.dependencies, `${path}.dependencies`, boundedText);
    strings(capability.services, `${path}.services`, boundedText);
    schema(capability.configuration, `${path}.configuration`, 0, true);
    publicConfiguration(capability, path);
  });
  array(contracts.components, "$.components").forEach((entry, index) => {
    const path = `$.components[${index}]`;
    const component = record(entry, path, [
      "key", "description", "category", "props", "capabilities", "events", "accessibility"
    ]);
    versioned(component, path);
    member(component.category, category, `${path}.category`);
    schema(component.props, `${path}.props`, 0, true);
    strings(component.capabilities, `${path}.capabilities`, boundedText);
    if (!isRecord(component.events) || Object.keys(component.events).length > 32) invalid(`${path}.events`, "Invalid events.");
    for (const [event, target] of Object.entries(component.events)) {
      if (!identified(event) || typeof target !== "string") invalid(`${path}.events`, "Invalid event binding.");
    }
    const accessibility = record(component.accessibility, `${path}.accessibility`, ["labelRequired"], ["landmark"]);
    if (typeof accessibility.labelRequired !== "boolean") invalid(`${path}.accessibility.labelRequired`, "Expected a boolean.");
    if (hasOwn(accessibility, "landmark")) member(accessibility.landmark, landmarks, `${path}.accessibility.landmark`);
  });
}
