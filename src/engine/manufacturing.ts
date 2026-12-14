import { contrastRatio } from "../businessOs/design/theme.ts";
import { compileBlueprint } from "./blueprint.ts";
import type { Blueprint, EngineContracts, ObjectSchema, Schema, ValidationIssue } from "./contracts.ts";
import { fixtureContracts } from "./fixtures.ts";
import { applicationTypes, manufacturingProfiles, type ManufacturingProfile, type ManufacturingType } from "./manufacturingProfiles.ts";
import { createEngineRegistry } from "./registry.ts";
import { issue, validateJsonDocument, validateSchema } from "./validation.ts";

export const manufacturingVersion = "engine.manufacturing/v1";
export const previewReadiness = "CONFIGURED PREVIEW";

const text = (maxLength: number): Schema => ({ type: "text", maxLength });
const list = (items: Schema, maxItems: number): Schema => ({ type: "list", items, maxItems });
const object = (fields: Record<string, Schema>): ObjectSchema => ({
  type: "object",
  fields: Object.fromEntries(Object.entries(fields).map(([key, schema]) => [key, { schema }]))
});
const icons = ["leaf", "education", "lamp", "catering", "care", "repair", "farm", "event", "artisan", "consulting", "application"];
const profileShape = object({
  key: text(64), name: text(80), industry: text(100), description: text(320),
  applicationType: { type: "enum", values: applicationTypes },
  providerRole: text(60), accent: text(7), icon: { type: "enum", values: icons },
  layout: { type: "enum", values: ["grid", "list"] },
  categories: list(object({ name: text(72), subcategory: text(72), examples: list(text(100), 4) }), 8)
});

const catalogContract = fixtureContracts.capabilities[0];
const engineRegistry = createEngineRegistry({
  ...(fixtureContracts as EngineContracts),
  capabilities: [
    { ...catalogContract, applicationTypes: [...catalogContract.applicationTypes, "custom"] },
    ...fixtureContracts.capabilities.slice(1)
  ]
});

export type ManufacturingSource = "profile" | "deterministic" | "provider";
export interface ManufacturingProvider {
  generateProfile(input: { prompt: string; applicationType?: ManufacturingType; schema: ObjectSchema }): Promise<unknown>;
}

function slot(key: string, label: string) {
  return { key, label };
}

function validateProfile(input: unknown) {
  const issues = validateJsonDocument(input, 16_384);
  if (issues.length) return { ok: false as const, issues };
  validateSchema(input, profileShape, "$", issues);
  if (issues.length) return { ok: false as const, issues };

  const profile = input as ManufacturingProfile;
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(profile.key)) issue(issues, "$.key", "Use a URL-safe application key.");
  if (!/^#[a-f\d]{6}$/i.test(profile.accent)) issue(issues, "$.accent", "Use a six-digit hex color.");
  else if (contrastRatio(profile.accent, "#fcfdf9") < 4.5) issue(issues, "$.accent", "Choose a darker accent for sufficient contrast.");
  for (const field of ["name", "industry", "description", "providerRole"] as const) {
    if (!profile[field].trim()) issue(issues, `$.${field}`, "Enter a value.");
  }
  if (!profile.categories.length) issue(issues, "$.categories", "Add a catalogue category.");
  for (const [index, category] of profile.categories.entries()) {
    if (!category.name.trim() || !category.subcategory.trim() || !category.examples.length || category.examples.some((name) => !name.trim())) {
      issue(issues, `$.categories[${index}]`, "Enter a category, subcategory and sample listing.");
    }
  }
  const categoryNames = profile.categories.map(({ name }) => name.trim().toLowerCase());
  if (new Set(categoryNames).size !== categoryNames.length) issue(issues, "$.categories", "Category names must be unique.");
  return issues.length ? { ok: false as const, issues } : { ok: true as const, profile: structuredClone(profile) };
}

function assembleApplication(profile: ManufacturingProfile, blueprint: Blueprint, source: ManufacturingSource) {
  const { key, name, industry, description, applicationType, providerRole, accent, icon, layout, categories } = profile;
  const hasProducts = applicationType === "product" || applicationType === "hybrid";
  const isCustom = applicationType === "custom";
  const canBook = applicationType === "booking";
  const roles = [slot("customer", "Customer"), slot("provider", providerRole), slot("application-admin", "Application administrator")];
  const portals = [
    { ...roles[0], purpose: "Browse the catalogue" },
    { ...roles[1], purpose: "Manage listings" },
    { ...roles[2], purpose: "Manage configuration and access" }
  ];
  if (hasProducts) {
    const manufacturer = slot("manufacturer", "Manufacturer");
    roles.push(manufacturer);
    portals.push({ ...manufacturer, purpose: "Manage product specifications" });
  }

  return {
    schemaVersion: manufacturingVersion,
    configurationVersion: 1,
    identity: { key, name, industry, description },
    businessModel: applicationType,
    stakeholders: roles.map(({ label }) => label),
    roles,
    portals,
    entities: ["category", "subcategory", "listing", "offer", ...(hasProducts ? ["manufacturer"] : [])],
    categories: categories.map((category, index) => ({ ...category, key: `category-${index + 1}` })),
    customFields: hasProducts
      ? [{ key: "unit", label: "Selling unit", type: "text" }]
      : [{ key: "duration", label: "Duration in minutes", type: "integer" }],
    branding: { accent, icon, layout },
    media: key === "goudhan" && source === "profile" ? [{
      src: "/brands/goudhan/gau-samman-hero.svg", alt: "Goudhan brand illustration", provenance: "repository asset"
    }] : [],
    workflows: [
      { key: "browse", label: "Browse catalogue", enabled: true },
      { key: canBook ? "booking" : "enquiry", label: canBook ? "Booking requests" : "Enquiries", enabled: false }
    ],
    capabilities: blueprint.capabilities.map(({ key: capability }) => capability),
    readiness: previewReadiness,
    source,
    blueprint,
    catalogueTitle: isCustom ? "Sample records" : hasProducts && applicationType === "product" ? "Sample products" : "Sample listings"
  };
}

export type ManufacturedApplication = ReturnType<typeof assembleApplication>;
export type ManufacturingResult =
  | { ok: true; application: ManufacturedApplication }
  | { ok: false; issues: ValidationIssue[] };

export function manufactureApplication(input: unknown, source: ManufacturingSource): ManufacturingResult {
  const checked = validateProfile(input);
  if (!checked.ok) return checked;
  const { profile } = checked;
  const blueprint: Blueprint = {
    schemaVersion: "engine.config/v1", key: profile.key, applicationType: profile.applicationType,
    defaultLocale: "en", locales: { en: { "catalog.title": "Sample catalogue" } },
    capabilities: [{ key: catalogContract.key, configuration: {} }], services: [],
    pages: [{
      slug: "catalog", titleKey: "catalog.title",
      components: [{
        key: "catalog.cards@1.0.0", labelKey: "catalog.title",
        props: { columns: profile.layout === "grid" ? 2 : 1, sampleTitles: profile.categories.flatMap(({ examples }) => examples).slice(0, 8) }
      }]
    }]
  };
  const compiled = compileBlueprint(blueprint, engineRegistry);
  if (!compiled.ok) return compiled;
  return { ok: true, application: assembleApplication(profile, compiled.blueprint, source) };
}

const genericCatalogues: Record<ManufacturingType, { label: string; provider: string; category: string; subcategory: string; sample: string }> = {
  product: { label: "Product marketplace", provider: "Seller", category: "Products", subcategory: "Featured products", sample: "Sample product" },
  service: { label: "Service marketplace", provider: "Service provider", category: "Services", subcategory: "Featured services", sample: "Sample service" },
  hybrid: { label: "Hybrid marketplace", provider: "Provider", category: "Products and services", subcategory: "Featured offers", sample: "Sample offer" },
  booking: { label: "Booking application", provider: "Provider", category: "Appointments", subcategory: "Available services", sample: "Sample appointment" },
  custom: { label: "Custom SaaS", provider: "Operator", category: "Records", subcategory: "Featured records", sample: "Sample record" }
};

export const applicationTypeLabels = Object.fromEntries(applicationTypes.map((type) => [type, genericCatalogues[type].label]));

function inferType(prompt: string): ManufacturingType {
  const products = /\b(products?|goods|inventory|stock|sellers?|retail|store)\b/i.test(prompt);
  const services = /\b(services?|providers?|bookings?|appointments?|tutors?)\b/i.test(prompt);
  if (/\bhybrid\b/i.test(prompt) || (products && services)) return "hybrid";
  if (/\b(bookings?|appointments?|tutors?|lessons?)\b/i.test(prompt)) return "booking";
  if (products) return "product";
  return services ? "service" : "custom";
}

export async function manufactureFromPrompt(
  input: string,
  options: { applicationType?: ManufacturingType; provider?: ManufacturingProvider } = {}
): Promise<ManufacturingResult> {
  const prompt = input.trim();
  if (prompt.length < 8 || prompt.length > 1_000) {
    return { ok: false, issues: [{ path: "prompt", code: "invalid", message: "Describe the application in 8 to 1,000 characters." }] };
  }
  if (options.provider) {
    try {
      const result = manufactureApplication(await options.provider.generateProfile({ prompt, applicationType: options.applicationType, schema: structuredClone(profileShape) }), "provider");
      if (result.ok && (!options.applicationType || result.application.businessModel === options.applicationType)) return result;
    } catch {
      // An unavailable provider uses the same deterministic path as a rejected result.
    }
  }

  const words: string[] = prompt.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const matches = manufacturingProfiles.filter(({ key, applicationType }) =>
    words.includes(key) && (!options.applicationType || options.applicationType === applicationType));
  if (matches.length === 1) return manufactureApplication(matches[0], "profile");

  const applicationType = options.applicationType ?? inferType(prompt);
  const template = genericCatalogues[applicationType];
  const named = prompt.match(/\b(?:called|named)\s+["“]([^"”]{1,80})["”]/i)?.[1]?.trim();
  const name = named || template.label;
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-$/g, "") || applicationType;
  return manufactureApplication({
    key: key.slice(0, 64).replace(/-$/, ""),
    name, applicationType, industry: template.label, description: prompt.slice(0, 320),
    providerRole: template.provider, accent: "#2d6358", icon: "application",
    layout: applicationType === "booking" || applicationType === "service" ? "list" : "grid",
    categories: [{ name: template.category, subcategory: template.subcategory, examples: [template.sample] }]
  }, "deterministic");
}

export const manufacturedExamples = manufacturingProfiles.map((profile) => {
  const result = manufactureApplication(profile, "profile");
  if (!result.ok) throw new Error(`Invalid manufacturing profile ${profile.key}: ${result.issues[0]?.message}`);
  return result.application;
});
