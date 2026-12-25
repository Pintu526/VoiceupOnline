// R1 runtime projection: validates the public-safe projection returned by voiceup_engine_runtime (untrusted network
// data), recompiles its configuration with the shared kernel so presentation follows the same rules as the owner
// preview, and decides which areas an application offers. Area visibility here is presentation only; every read and
// write behind an area is authorized again by the database (voiceup_engine_portal, engine.can).
import type { Blueprint, ContractKey, EngineContracts, Json, Offering } from "../contracts.ts";
import { composeBlueprintPreview } from "../preview.ts";
import { createEngineRegistry, type EngineRegistry } from "../registry.ts";
import type { RuntimeArea } from "./route.ts";
import { brandOk, type Brand } from "../saas/look/brand.ts";

export interface RuntimeProjection {
  installationId: string;
  slug: string;
  releaseClass: "preview" | "production";
  readinessLabel: "persistent_application" | "production_certified";
  application: { key: string; name: string };
  version: number;
  etag: string;
  configuration: Pick<Blueprint, "schemaVersion" | "key" | "applicationType" | "defaultLocale" | "locales" | "pages"> & {
    capabilities: ContractKey[];
    /** Public configuration by contract key (20261222110000, ENG-IR-010). Absent from older servers. */
    capabilityConfiguration?: Record<string, Record<string, Json>>;
    serviceConfiguration?: Record<string, Record<string, Json>>;
  };
  /** Contracts pinned by the active release (forward migration 20261221090000). Absent from older servers. */
  contracts?: EngineContracts;
  /** Present when the installation is a marketplace licensed by a SaaS business (20261224090000). */
  marketplace?: { name: string; branding: Brand };
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export class RuntimeProjectionError extends Error {}

export function parseRuntimeProjection(value: unknown): RuntimeProjection {
  const fail = (what: string): never => { throw new RuntimeProjectionError(`invalid runtime projection: ${what}`); };
  if (!isRecord(value)) return fail("not an object");
  if (typeof value.installationId !== "string" || !uuid.test(value.installationId)) fail("installationId");
  if (typeof value.slug !== "string") fail("slug");
  if (value.releaseClass !== "preview" && value.releaseClass !== "production") fail("releaseClass");
  if (value.readinessLabel !== "persistent_application" && value.readinessLabel !== "production_certified") fail("readinessLabel");
  if (value.readinessLabel === "production_certified" && value.releaseClass !== "production") fail("readiness does not match class");
  const application = value.application;
  if (!isRecord(application) || typeof application.key !== "string" || typeof application.name !== "string") fail("application");
  if (!Number.isSafeInteger(value.version) || (value.version as number) < 1) fail("version");
  if (typeof value.etag !== "string" || !/^[0-9a-f]{64}$/.test(value.etag)) fail("etag");
  const c = value.configuration;
  if (!isRecord(c) || !Array.isArray(c.capabilities) || !c.capabilities.every((k) => typeof k === "string") || !Array.isArray(c.pages) ||
    !isRecord(c.locales) || typeof c.defaultLocale !== "string" || typeof c.applicationType !== "string") fail("configuration");
  for (const field of ["capabilityConfiguration", "serviceConfiguration"] as const) {
    const map = isRecord(c) ? c[field] : undefined;
    if (map !== undefined && (!isRecord(map) || !Object.values(map).every(isRecord))) fail(field);
  }
  if (value.contracts !== undefined) {
    const k = value.contracts;
    if (!isRecord(k) || !["applicationTypes", "capabilities", "services", "components"].every((f) => Array.isArray(k[f]))) fail("contracts");
  }
  if (value.marketplace !== undefined) {
    const m = value.marketplace;
    if (!isRecord(m) || typeof m.name !== "string" || !isRecord(m.branding) || !brandOk(m.branding)) fail("marketplace");
  }
  return value as unknown as RuntimeProjection;
}

/**
 * AR-03: the registry a release is rendered with. A release is rendered with the exact contracts it pinned when the
 * server provides them ("release"), so registry and frontend upgrades cannot change or break it. Older servers fall back
 * to the contracts bundled with the frontend ("bundled"); a pin the bundle does not know is then refused, never guessed.
 */
export function registryFor(projection: RuntimeProjection, bundled: EngineRegistry):
  { source: "release" | "bundled"; registry: EngineRegistry } {
  if (!projection.contracts) return { source: "bundled", registry: bundled };
  try {
    return { source: "release", registry: createEngineRegistry(projection.contracts) };
  } catch {
    throw new RuntimeProjectionError("invalid runtime projection: release contracts are not a closed registry");
  }
}

/**
 * Rebuilds a kernel blueprint from the projection (services follow from the registry), with each capability's and
 * service's public configuration, and composes its pages. The kernel validates that configuration against the release's
 * own versioned schema, so an unknown or invalid value refuses the render instead of being guessed (ENG-IR-010).
 */
export function composeRuntime(projection: RuntimeProjection, locale: string, registry: EngineRegistry) {
  const c = projection.configuration;
  const configured = (map: Record<string, Record<string, Json>> | undefined, key: string) =>
    map && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : {};
  const services = [...new Set(c.capabilities.flatMap((key) => registry.capabilities.get(key)?.services ?? []))];
  const blueprint: Blueprint = {
    schemaVersion: c.schemaVersion, key: c.key, applicationType: c.applicationType, defaultLocale: c.defaultLocale,
    locales: c.locales, pages: c.pages,
    capabilities: c.capabilities.map((key) => ({ key, configuration: configured(c.capabilityConfiguration, key) })),
    services: services.map((key) => ({ key, configuration: configured(c.serviceConfiguration, key) }))
  };
  const composed = composeBlueprintPreview(blueprint, locale, registry);
  if (!composed.ok) return composed;
  const byKey = (entries: Blueprint["capabilities"]) => new Map(entries.map((e) => [e.key as string, e.configuration]));
  return { ...composed, configuration: { capabilities: byKey(blueprint.capabilities), services: byKey(blueprint.services) } };
}

/** Areas an application offers: public and account always; seller for products, provider for services; admin always. */
export function offeredAreas(offerings: readonly Offering[]): RuntimeArea[] {
  return ["public", "account", ...(offerings.includes("product") ? ["seller" as const] : []),
    ...(offerings.includes("service") ? ["provider" as const] : []), "admin"];
}

/**
 * Permission behind each portal (ENG-IR-009). public.voiceup_engine_portal enforces it; this map documents the contract
 * for role definitions. The account area is self-service: any signed-in person sees only their own memberships there,
 * and customer operations require the customer permission.
 */
export const portalAction = {
  customer: "engine.portal.customer.access",
  seller: "engine.portal.seller.access",
  provider: "engine.portal.provider.access",
  admin: "engine.installation.manage"
} as const;
export type Portal = keyof typeof portalAction;

export function pickLocale(projection: RuntimeProjection, requested: string | null): string {
  return requested && Object.prototype.hasOwnProperty.call(projection.configuration.locales, requested)
    ? requested : projection.configuration.defaultLocale;
}
