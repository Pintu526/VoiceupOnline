// AR-01 and AR-02: versioned capability families and the release-to-requirement traceability contract.
//
// Capability family (AR-02): "family:<name>@<major>.<minor>.<patch>", an immutable named set of concrete contract keys that
// together provide one business capability (for example family:commerce.catalog@1.0.0 = offers, catalogue cards, search).
// Requirements may map to a family before its members exist; the family is certified only when every member is.
//
// Release trace (AR-01): when a release is published, the application's requirement set is frozen with it. The database
// stores (R3 migration, designed here, not yet built):
//   engine.requirement_set(application_id, version -> application_version, requirements jsonb, requirements_sha256 =
//     engine.sha256(requirements), confirmed_by, confirmed_at)  -- immutable like application_version
//   application_version.approval.requirementsSha256 must equal requirement_set.requirements_sha256
//   production release check: the stored trace has productionEligible = true (RI-04)
// This module computes the trace both sides use, so the browser report and the database decision cannot diverge.
import { assessCoverage, validateRequirements, type Certification, type CapabilityCatalog, type CoverageClass,
  type Requirement, type RequirementIssue } from "./model.ts";

export interface CapabilityFamily {
  key: `family:${string}@${number}.${number}.${number}`;
  description: string;
  members: string[];
}

const familyKey = /^family:[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*@(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const contractKey = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*@(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

export function validateFamilies(families: readonly CapabilityFamily[]): RequirementIssue[] {
  const issues: RequirementIssue[] = [];
  const seen = new Set<string>();
  for (const f of families) {
    const id = typeof f?.key === "string" ? f.key : "?";
    if (!familyKey.test(id)) issues.push({ id, code: "invalid_family_key" });
    if (seen.has(id)) issues.push({ id, code: "duplicate_family" });
    seen.add(id);
    if (!Array.isArray(f.members) || f.members.length === 0 || f.members.some((m) => !contractKey.test(m))) issues.push({ id, code: "invalid_family_members" });
    else if (new Set(f.members).size !== f.members.length) issues.push({ id, code: "duplicate_family_member" });
  }
  return issues;
}

/**
 * Catalog over concrete contracts and versioned families. A family is certified when every member is certified,
 * a gap when any member is unknown or revoked, otherwise uncertified (available).
 */
export function catalogWithFamilies(contracts: Record<string, Certification>, families: readonly CapabilityFamily[]): CapabilityCatalog {
  const own = (key: string) => Object.prototype.hasOwnProperty.call(contracts, key) ? contracts[key] : undefined;
  const byKey = new Map(families.map((f) => [f.key as string, f]));
  return {
    certification(reference) {
      const family = byKey.get(reference);
      if (!family) return own(reference);
      const states = family.members.map(own);
      if (states.some((s) => s === undefined || s === "revoked")) return "revoked";
      return states.every((s) => s === "certified") ? "certified" : "uncertified";
    }
  };
}

export interface ReleaseTraceEntry {
  id: string;
  coverage: CoverageClass;
  /** Mapped capabilities (contracts or family members) that the release actually pins. */
  pinned: string[];
  /** Mapped capabilities the release does not pin: the requirement is not delivered by this release. */
  notPinned: string[];
}

export interface ReleaseTrace {
  schemaVersion: "engine.requirements-trace/v1";
  applicationKey: string;
  version: number;
  dnaSha256: string;
  entries: ReleaseTraceEntry[];
  openMust: string[];
  productionEligible: boolean;
  issues: RequirementIssue[];
}

/** Canonical form stored and hashed by the database (engine.sha256 over canonical JSON); stable order by ID. */
export function canonicalRequirementSet(requirements: readonly Requirement[]): Requirement[] {
  return [...requirements].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Trace of one release against its frozen requirement set. A confirmed must-have counts as delivered only if it is
 * certified AND every mapped capability (or family member) is pinned by the release.
 */
export function traceRelease(input: {
  applicationKey: string; version: number; dnaSha256: string; pins: readonly string[];
  requirements: readonly Requirement[]; catalog: CapabilityCatalog; families?: readonly CapabilityFamily[];
}): ReleaseTrace {
  const families = new Map((input.families ?? []).map((f) => [f.key as string, f]));
  const pins = new Set(input.pins);
  const report = assessCoverage(input.requirements, input.catalog);
  const issues = [...report.issues, ...validateFamilies(input.families ?? [])];
  const entries = report.entries.map((entry) => {
    const req = input.requirements.find((r) => r.id === entry.id)!;
    const concrete = (req.capabilities ?? []).flatMap((key) => families.get(key)?.members ?? [key]);
    const pinned = concrete.filter((key) => pins.has(key));
    const notPinned = concrete.filter((key) => !pins.has(key));
    const coverage: CoverageClass = entry.coverage === "certified" && notPinned.length ? "available" : entry.coverage;
    return { id: entry.id, coverage, pinned, notPinned };
  });
  const openMust = entries.filter((e) => {
    const r = input.requirements.find((x) => x.id === e.id)!;
    return r.priority === "must" && r.origin === "confirmed" && e.coverage !== "certified";
  }).map((e) => e.id);
  return { schemaVersion: "engine.requirements-trace/v1", applicationKey: input.applicationKey, version: input.version,
    dnaSha256: input.dnaSha256, entries, openMust, productionEligible: openMust.length === 0 && issues.length === 0, issues };
}

export { validateRequirements };
