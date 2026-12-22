// R2 owner journeys on the Engine platform: a local draft becomes a server draft (expected revision), an immutable
// release (the previewed hash only) and a preview installation (idempotent provisioning), then appears under
// My applications with its address /engine/<slug>. The database re-checks every authorization; this module only
// sequences the calls and turns their stable errors into outcomes the owner UI can show.
import type { Blueprint } from "../contracts.ts";
import { EngineError, toEngineError } from "../platform/commands.ts";
import type { InstallationSummary, ReleaseClass } from "../platform/client.ts";
import type { ServerImpact } from "../runtime/upgradeImpact.ts";
import type { ManufacturingClock } from "../requirements/intelligence.ts";

/** The subset of the platform client the journey needs (see createEnginePlatformClient). */
export interface OwnerPlatform {
  createApplication(applicationKey: string, name: string): Promise<{ applicationId: string }>;
  getDraft(applicationKey: string): Promise<{ revision: number | null; sha256: string | null }>;
  saveDraft(applicationKey: string, expectedRevision: number | null, dna: Blueprint):
    Promise<{ revision: number; sha256: string; issueCount: number }>;
  publishVersion(applicationKey: string, expectedDraftRevision: number, previewSha256: string): Promise<{ version: number; sha256: string }>;
  provisionInstallation(input: { applicationKey: string; version: number; workspaceId: string; slug: string;
    releaseClass: ReleaseClass; idempotencyKey: string }): Promise<{ installationId: string; status: string; replayed: boolean }>;
  setActiveVersion(installationId: string, version: number, expectedVersion: number, reason: string, acknowledgement?: string): Promise<unknown>;
  upgradeImpact(installationId: string, version: number): Promise<ServerImpact>;
  listVersions(applicationKey: string): Promise<{ version: number; sha256?: string; pins?: string[] }[]>;
  myInstallations(): Promise<InstallationSummary[]>;
}

/** Mirrors the reserved list and slug rule in voiceup_engine_provision_installation (checked by tests). */
export const reservedSlugs: readonly string[] = ["admin", "api", "app", "apps", "assets", "create", "dev", "docs", "engine",
  "login", "mail", "manufacture", "static", "staging", "status", "support", "www", "account", "campaign", "campaignos",
  "voiceup", "gaumata"];
const slugRule = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;

export function isValidSlug(slug: string): boolean {
  return slugRule.test(slug) && !slug.includes("--") && !reservedSlugs.includes(slug);
}

/** Suggests an address from the application name; falls back to a stable one derived from the draft identity. */
export function suggestSlug(name: string, draftId: string): string {
  const base = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[0-9-]+/, "").slice(0, 48)
    .replace(/-+$/, "");
  if (isValidSlug(base)) return base;
  const fallback = `app-${draftId.replace(/[^0-9a-f]/g, "").slice(0, 8)}`;
  return isValidSlug(`${base}-${fallback.slice(4)}`) ? `${base}-${fallback.slice(4)}` : fallback;
}

/** Application key used on the server; equal to the DNA key prepareBlueprint produces. */
export const applicationKeyFor = (draftId: string) => `draft-${draftId}`;

/** Same request, same key: a retried provisioning call replays instead of creating a second installation. */
export const provisioningKey = (applicationKey: string, version: number, slug: string) => `${applicationKey}:v${version}:${slug}`.slice(0, 128);

export type PublishOutcome =
  | { ok: true; applicationKey: string; draftRevision: number; version: number; installationId: string; slug: string;
      replayed: boolean; upgraded: boolean; impact?: ServerImpact }
  | { ok: false; stage: "draft" | "publish" | "install"; code: string; status: number; detail?: string; impact?: ServerImpact;
      version?: number };

const failure = (stage: "draft" | "publish" | "install", error: unknown): PublishOutcome => {
  const e = error instanceof EngineError ? error : toEngineError(error);
  return { ok: false, stage, code: e.code, status: e.status, ...(e.detail ? { detail: e.detail } : {}) };
};

/** Saves the blueprint as the server draft, creating the application on first use. Never overwrites a newer draft. */
export async function syncDraft(platform: OwnerPlatform, name: string, blueprint: Blueprint) {
  const applicationKey = blueprint.key;
  let current: { revision: number | null };
  try {
    current = await platform.getDraft(applicationKey);
  } catch (error) {
    const e = toEngineError(error);
    if (e.status !== 404) throw e;
    current = { revision: null };
  }
  if (current.revision === null) {
    try { await platform.createApplication(applicationKey, name); } catch (error) {
      const e = toEngineError(error);
      if (!(e.status === 409 && e.code === "application_exists")) throw e;
    }
  }
  const saved = await platform.saveDraft(applicationKey, current.revision, blueprint);
  if (saved.issueCount > 0) throw new EngineError(422, "draft_has_issues");
  return { applicationKey, ...saved };
}

/**
 * Publishes the owner's current blueprint and installs it as a preview application. Each stage stops on the first
 * failure and reports it; earlier stages stay done, so running the journey again resumes rather than duplicating.
 */
export async function publishAndInstall(platform: OwnerPlatform, input: {
  name: string; blueprint: Blueprint; workspaceId: string; slug: string;
  /** Owner confirmed a breaking upgrade (removed contracts or major versions) after seeing its impact. */
  acceptBreaking?: boolean;
  /** Optional manufacturing clock: stages are timed and persistent_installation is marked on success. */
  clock?: ManufacturingClock;
}): Promise<PublishOutcome> {
  const outcome = await publishSteps(platform, input);
  if (outcome.ok && !outcome.upgraded) input.clock?.mark("persistent_installation");
  return outcome;
}

async function publishSteps(platform: OwnerPlatform, input: Parameters<typeof publishAndInstall>[1]): Promise<PublishOutcome> {
  const timed = <T>(name: string, work: () => Promise<T>) => input.clock ? input.clock.stage(name, work) : work();
  if (!isValidSlug(input.slug)) return { ok: false, stage: "install", code: "invalid_slug", status: 400 };
  // An installation of this application at this address is upgraded; an address used by another application stops
  // here, before anything is published.
  let existing: InstallationSummary | undefined;
  try { existing = (await platform.myInstallations()).find((row) => row.slug === input.slug); } catch (error) { return failure("draft", error); }
  if (existing && existing.application !== input.blueprint.key) return { ok: false, stage: "install", code: "slug_taken", status: 409 };
  let draft: Awaited<ReturnType<typeof syncDraft>>;
  try { draft = await timed("server_draft", () => syncDraft(platform, input.name, input.blueprint)); } catch (error) { return failure("draft", error); }
  // An unchanged configuration reuses its latest release, so retries and confirmations never duplicate releases.
  let release: { version: number };
  try {
    // Any earlier release with the same configuration hash is reused (the database refuses duplicates).
    const same = (await platform.listVersions(draft.applicationKey)).filter((v) => v.sha256 === draft.sha256)
      .reduce<{ version: number } | undefined>((top, v) => !top || v.version > top.version ? v : top, undefined);
    release = same ? { version: same.version }
      : await timed("release", () => platform.publishVersion(draft.applicationKey, draft.revision, draft.sha256));
  } catch (error) { return failure("publish", error); }
  if (existing) {
    try {
      if (existing.activeVersion === null) return { ok: false, stage: "install", code: "installation_not_active", status: 409 };
      let impact: ServerImpact | undefined;
      if (existing.activeVersion !== release.version) {
        // The database computes the impact and issues the acknowledgement; it refuses breaking moves without it.
        impact = await platform.upgradeImpact(existing.installationId, release.version);
        // A breaking upgrade stops before the live installation changes; the new release stays published for review.
        if (impact.breaking && !input.acceptBreaking) {
          return { ok: false, stage: "install", code: "upgrade_requires_confirmation", status: 409, impact, version: release.version };
        }
        const moved = await platform.setActiveVersion(existing.installationId, release.version, existing.activeVersion, "owner_publish",
          impact.breaking && impact.acknowledgement ? impact.acknowledgement : undefined) as
          { changed?: boolean } | null;
        if (moved?.changed !== true) return { ok: false, stage: "install", code: "activation_refused", status: 422 };
      }
      return { ok: true, applicationKey: draft.applicationKey, draftRevision: draft.revision, version: release.version,
        installationId: existing.installationId, slug: input.slug, replayed: false, upgraded: true, ...(impact ? { impact } : {}) };
    } catch (error) { return failure("install", error); }
  }
  try {
    const installed = await timed("provisioning", () => platform.provisionInstallation({
      applicationKey: draft.applicationKey, version: release.version, workspaceId: input.workspaceId, slug: input.slug,
      releaseClass: "preview", idempotencyKey: provisioningKey(draft.applicationKey, release.version, input.slug)
    }));
    if (installed.status !== "active") return { ok: false, stage: "install", code: "provisioning_failed", status: 422 };
    return { ok: true, applicationKey: draft.applicationKey, draftRevision: draft.revision, version: release.version,
      installationId: installed.installationId, slug: input.slug, replayed: installed.replayed, upgraded: false };
  } catch (error) { return failure("install", error); }
}

export interface LiveApplication { installationId: string; slug: string; status: string; releaseClass: ReleaseClass;
  activeVersion: number | null; application: string; administrator: boolean; href: string }

/** My applications: validated installation list, newest last, with the runtime address and the caller's administration right. */
export async function loadLiveApplications(platform: OwnerPlatform): Promise<LiveApplication[]> {
  const rows = await platform.myInstallations();
  if (!Array.isArray(rows)) throw new EngineError(500, "invalid_response");
  return rows.filter((row) => row && typeof row.slug === "string" && isValidSlug(row.slug) && typeof row.installationId === "string")
    .map((row) => ({
      installationId: row.installationId, slug: row.slug, status: row.status, releaseClass: row.releaseClass,
      activeVersion: row.activeVersion, application: row.application,
      administrator: Array.isArray(row.roles) && row.roles.some((r) => r.role === "installation-admin"),
      href: `/engine/${row.slug}`
    }));
}
