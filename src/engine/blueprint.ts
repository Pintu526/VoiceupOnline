import type { Blueprint, Json, ObjectSchema, Schema, ValidationIssue } from "./contracts.ts";
import { checkPins, resolveCapabilities, type CapabilityReadiness, type EngineRegistry } from "./registry.ts";
import { contractKey, hasOwn, identifier, issue, validateJsonDocument, validateSchema } from "./validation.ts";

const text = (maxLength: number): Schema => ({ type: "text", maxLength });
const list = (items: Schema, maxItems: number): Schema => ({ type: "list", items, maxItems });
const record = (maxEntries: number): Schema => ({ type: "record", maxEntries });
const shell = (fields: ObjectSchema["fields"]): ObjectSchema => ({ type: "object", fields });
const configShape = shell({
  schemaVersion: { schema: { type: "enum", values: ["engine.config/v1"] } },
  key: { schema: text(96) },
  applicationType: { schema: text(96) },
  defaultLocale: { schema: text(24) },
  locales: { schema: record(16) },
  capabilities: { schema: list(shell({ key: { schema: text(128) }, configuration: { schema: record(64) } }), 64) },
  services: { schema: list(shell({ key: { schema: text(128) }, configuration: { schema: record(64) } }), 64) },
  pages: { schema: list(shell({
    slug: { schema: text(96) },
    titleKey: { schema: text(96) },
    components: { schema: list(shell({
      key: { schema: text(128) },
      props: { schema: record(64) },
      labelKey: { schema: text(96), optional: true },
      bindings: { schema: record(32), optional: true }
    }), 32) }
  }), 32) },
  access: { schema: shell({
    roles: { schema: list(shell({
      key: { schema: text(48) },
      labelKey: { schema: text(96) },
      permissions: { schema: list(text(96), 64) }
    }), 32) }
  }), optional: true }
});

/** Actions every installation supports, independent of pinned capabilities. */
export const CORE_ACTIONS = Object.freeze([
  "engine.installation.read",
  "engine.installation.manage",
  "engine.members.read",
  "engine.members.manage",
  // Portal admission (ENG-IR-009): each portal has its own permission; reading an installation opens none of them.
  "engine.portal.customer.access",
  "engine.portal.seller.access",
  "engine.portal.provider.access"
] as const);
/** System role held by an installation's administrators; it cannot be redefined by configuration. */
export const INSTALLATION_ADMIN_ROLE = "installation-admin";
const actionPattern = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)+$/;

/** Actions grantable by roles of a configuration: core actions plus those required by its pinned services. */
export function allowedActions(registry: EngineRegistry, servicePins: Iterable<string>): string[] {
  const actions = new Set<string>(CORE_ACTIONS);
  for (const key of servicePins) {
    for (const action of registry.services.get(key)?.requiredActions ?? []) actions.add(action);
  }
  return [...actions].sort();
}

export type BlueprintResult =
  | { ok: false; issues: ValidationIssue[] }
  | { ok: true; blueprint: Blueprint; readiness: CapabilityReadiness[]; canonicalJson: string };

function canonicalJson(value: Json): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value).sort().map(
    (key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`
  ).join(",")}}`;
}

export interface BlueprintLimits {
  /** UTF-8 bytes in the compact JSON document. Limits are supplied by the caller. */
  maxSerializedBytes?: number;
}

export function compileBlueprint(input: unknown, registry: EngineRegistry, limits: BlueprintLimits = {}): BlueprintResult {
  const issues = validateJsonDocument(input, limits.maxSerializedBytes);
  if (issues.length) return { ok: false, issues };
  validateSchema(input, configShape, "$", issues);
  if (issues.length) return { ok: false, issues };

  const blueprint = input as Blueprint;
  const appType = registry.applicationTypes.get(blueprint.applicationType);
  if (!identifier.test(blueprint.key)) issue(issues, "$.key", "Invalid application key.");
  if (!appType) issue(issues, "$.applicationType", "Application type is not registered.", "unknown");
  const localePattern = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;
  const locales = Object.entries(blueprint.locales);
  for (const [locale, messages] of locales) {
    if (!localePattern.test(locale) || messages === null || typeof messages !== "object" || Array.isArray(messages)) {
      issue(issues, `$.locales.${locale}`, "Expected a locale and a text dictionary.");
      continue;
    }
    for (const [key, textValue] of Object.entries(messages)) {
      if (!identifier.test(key) || typeof textValue !== "string" || !textValue.trim() || textValue.length > 500) {
        issue(issues, `$.locales.${locale}.${key}`, "Expected a valid key and nonempty localized text.");
      }
    }
  }
  const defaultMessages = blueprint.locales[blueprint.defaultLocale];
  if (!localePattern.test(blueprint.defaultLocale) || !hasOwn(blueprint.locales, blueprint.defaultLocale)) {
    issue(issues, "$.defaultLocale", "Default locale must be present.");
  }
  function validateMessage(key: string, path: string) {
    if (!identifier.test(key) || !defaultMessages || typeof defaultMessages !== "object"
        || !hasOwn(defaultMessages, key) || typeof defaultMessages[key] !== "string") {
      issue(issues, path, "Expected a translation key in the default locale.");
    }
  }

  checkPins(blueprint.capabilities, "$.capabilities", issues);
  checkPins(blueprint.services, "$.services", issues);
  const servicePins = new Set<string>(blueprint.services.map((entry) => entry.key));
  const capabilityPins = new Set<string>(blueprint.capabilities.map((entry) => entry.key));
  for (const [kind, entries] of [["capabilities", blueprint.capabilities], ["services", blueprint.services]] as const) {
    entries.forEach((entry, index) => {
      const path = `$.${kind}[${index}]`;
      const contract = registry[kind].get(entry.key);
      if (!contract || !contractKey.test(entry.key)) {
        issue(issues, `${path}.key`, "Expected a registered, exact version.", "unknown");
      } else {
        validateSchema(entry.configuration, contract.configuration, `${path}.configuration`, issues);
      }
    });
  }
  const readiness = appType
    ? resolveCapabilities(registry, appType, [...capabilityPins], servicePins, issues)
    : [];
  const slugs = new Set<string>();
  if (!blueprint.pages.length) issue(issues, "$.pages", "At least one page is required.");
  blueprint.pages.forEach((page, pageIndex) => {
    const path = `$.pages[${pageIndex}]`;
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(page.slug)) issue(issues, `${path}.slug`, "Expected a single route segment.");
    if (slugs.has(page.slug)) issue(issues, `${path}.slug`, "Duplicate page slug.", "duplicate");
    slugs.add(page.slug);
    validateMessage(page.titleKey, `${path}.titleKey`);
    page.components.forEach((component, index) => {
      const componentPath = `${path}.components[${index}]`;
      const contract = registry.components.get(component.key);
      if (!contract || !contractKey.test(component.key)) {
        issue(issues, `${componentPath}.key`, "Component version is not registered.", "unknown");
        return;
      }
      validateSchema(component.props, contract.props, `${componentPath}.props`, issues);
      if (component.labelKey !== undefined) validateMessage(component.labelKey, `${componentPath}.labelKey`);
      else if (contract.accessibility.labelRequired) issue(issues, `${componentPath}.labelKey`, "An accessible label is required.");
      for (const key of contract.capabilities) {
        if (!capabilityPins.has(key)) issue(issues, componentPath, `Component requires ${key}.`, "dependency");
      }
      for (const [event, service] of Object.entries(component.bindings ?? {})) {
        if (!hasOwn(contract.events, event) || contract.events[event] !== service || !servicePins.has(service)) {
          issue(issues, `${componentPath}.bindings.${event}`, "Event must bind to its permitted, pinned service.", "dependency");
        }
      }
    });
  });
  if (blueprint.access !== undefined) {
    const allowed = new Set(allowedActions(registry, servicePins));
    const roleKeys = new Set<string>();
    blueprint.access.roles.forEach((role, index) => {
      const path = `$.access.roles[${index}]`;
      if (!identifier.test(role.key)) issue(issues, `${path}.key`, "Invalid role key.");
      else if (role.key === INSTALLATION_ADMIN_ROLE) issue(issues, `${path}.key`, "The installation administrator role is reserved.");
      if (roleKeys.has(role.key)) issue(issues, `${path}.key`, "Duplicate role key.", "duplicate");
      roleKeys.add(role.key);
      validateMessage(role.labelKey, `${path}.labelKey`);
      const granted = new Set<string>();
      role.permissions.forEach((action, actionIndex) => {
        const actionPath = `${path}.permissions[${actionIndex}]`;
        if (!actionPattern.test(action)) issue(issues, actionPath, "Invalid action name.");
        else if (!allowed.has(action)) issue(issues, actionPath, `Action ${action} is not provided by a pinned service.`, "dependency");
        if (granted.has(action)) issue(issues, actionPath, "Duplicate permission.", "duplicate");
        granted.add(action);
      });
    });
  }
  if (issues.length) return { ok: false, issues };
  const canonical = canonicalJson(input as Json);
  return { ok: true, blueprint: JSON.parse(canonical) as Blueprint, readiness, canonicalJson: canonical };
}
