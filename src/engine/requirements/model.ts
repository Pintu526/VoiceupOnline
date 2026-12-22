// Requirement Intelligence: the shared traceability contract (strategic directive of 21 Dec 2026).
// Every requirement has a stable ID, source, priority, status, mapped capabilities, acceptance criteria and evidence.
// Coverage is computed against the capability registry and its certification state; every input requirement appears in
// the report exactly once, so no unsupported requirement can be silently omitted. Status claims are checked against
// evidence, so nothing reads as verified without the matching proof. Pure functions: the same code serves the owner UI,
// the Edge Function, the manufacturing pipeline (R17/R21) and the register checks in tests.

export const requirementStatuses = [
  "NOT IMPLEMENTED", "PARTIALLY IMPLEMENTED", "IMPLEMENTED", "SOURCE VERIFIED", "NATIVE VERIFIED",
  "DEVELOPMENT VERIFIED", "USER JOURNEY VERIFIED", "BLOCKED", "COMPLETE"
] as const;
export type RequirementStatus = typeof requirementStatuses[number];

/** Where the requirement came from. Only "confirmed" binds scope; the others need the customer's confirmation. */
export const requirementOrigins = ["confirmed", "proposed", "implicit", "competitive", "regulatory"] as const;
export type RequirementOrigin = typeof requirementOrigins[number];

export const requirementPriorities = ["must", "should", "could", "wont"] as const;
export type RequirementPriority = typeof requirementPriorities[number];

export const evidenceKinds = ["document", "test", "native", "development", "journey", "review"] as const;
export type EvidenceKind = typeof evidenceKinds[number];

export interface RequirementEvidence {
  kind: EvidenceKind;
  /** Test name, file path, run identifier or review reference. */
  ref: string;
  sha256?: string;
}

export interface Requirement {
  id: string;
  title: string;
  source: { document: string; reference: string };
  origin: RequirementOrigin;
  priority: RequirementPriority;
  status: RequirementStatus;
  /** Capability contract keys (name@x.y.z) or versioned capability families (family:name@x.y.z) that satisfy it. */
  capabilities: string[];
  acceptance: string[];
  evidence: RequirementEvidence[];
  dependsOn?: string[];
  /** Required for "wont" and BLOCKED: who decided and why. Makes exclusions explicit instead of silent. */
  decision?: { reason: string; by: string };
}

export interface RequirementIssue { id: string; code: string; detail?: string }

const idPattern = /^[A-Z][A-Z0-9]{1,5}-[0-9]{2,4}[a-z]?$/;
// Concrete contract (name@x.y.z) or versioned capability family (family:name@x.y.z, AR-02).
const capabilityPattern = /^(?:family:)?[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*@(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

/** Evidence each status needs before it may be claimed. Lower statuses need none. */
const statusEvidence: Partial<Record<RequirementStatus, EvidenceKind[]>> = {
  "SOURCE VERIFIED": ["test"],
  "NATIVE VERIFIED": ["native"],
  "DEVELOPMENT VERIFIED": ["development"],
  "USER JOURNEY VERIFIED": ["journey"],
  COMPLETE: ["journey", "review"]
};

const isText = (value: unknown, max = 2000): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;

/** Validates a requirement set. Returns every issue; an empty list means the set is traceable. */
export function validateRequirements(input: readonly Requirement[]): RequirementIssue[] {
  const issues: RequirementIssue[] = [];
  const ids = new Set<string>();
  for (const r of input) {
    const id = typeof r?.id === "string" ? r.id : "?";
    const issue = (code: string, detail?: string) => issues.push({ id, code, ...(detail ? { detail } : {}) });
    if (!idPattern.test(id)) issue("invalid_id");
    if (ids.has(id)) issue("duplicate_id");
    ids.add(id);
    if (!isText(r.title, 500)) issue("missing_title");
    if (!isText(r.source?.document, 300) || !isText(r.source?.reference, 300)) issue("missing_source");
    if (!requirementOrigins.includes(r.origin)) issue("invalid_origin");
    if (!requirementPriorities.includes(r.priority)) issue("invalid_priority");
    if (!requirementStatuses.includes(r.status)) issue("invalid_status");
    if (!Array.isArray(r.capabilities) || r.capabilities.some((key) => !capabilityPattern.test(key))) issue("invalid_capability_reference");
    if (!Array.isArray(r.acceptance) || r.acceptance.some((item) => !isText(item))) issue("invalid_acceptance");
    else if ((r.priority === "must" || r.priority === "should") && r.acceptance.length === 0) issue("missing_acceptance");
    if (!Array.isArray(r.evidence) || r.evidence.some((e) => !evidenceKinds.includes(e?.kind) || !isText(e?.ref, 500) ||
      (e.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(e.sha256)))) issue("invalid_evidence");
    const kinds = new Set((Array.isArray(r.evidence) ? r.evidence : []).map((e) => e?.kind));
    for (const needed of statusEvidence[r.status] ?? []) if (!kinds.has(needed)) issue("status_without_evidence", `${r.status} needs ${needed}`);
    if ((r.priority === "wont" || r.status === "BLOCKED") && (!isText(r.decision?.reason) || !isText(r.decision?.by, 200))) {
      issue("missing_decision");
    }
    if (r.status === "COMPLETE" && r.origin !== "confirmed") issue("unconfirmed_scope_complete");
  }
  const byId = new Map(input.map((r) => [r.id, r]));
  for (const r of input) {
    for (const dep of r.dependsOn ?? []) if (!byId.has(dep)) issues.push({ id: r.id, code: "unknown_dependency", detail: dep });
  }
  // Dependency cycles make sequencing undefined.
  const state = new Map<string, 1 | 2>();
  const visit = (id: string, path: string[]): void => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) { issues.push({ id, code: "dependency_cycle", detail: [...path, id].join(" > ") }); return; }
    state.set(id, 1);
    for (const dep of byId.get(id)?.dependsOn ?? []) if (byId.has(dep)) visit(dep, [...path, id]);
    state.set(id, 2);
  };
  for (const r of input) visit(r.id, []);
  return issues;
}

export type Certification = "certified" | "uncertified" | "revoked";

/** What the Engine can offer: registered capability keys and families with their certification. */
export interface CapabilityCatalog {
  certification(reference: string): Certification | undefined;
}

export function catalogFrom(entries: Record<string, Certification>): CapabilityCatalog {
  return { certification: (reference) => Object.prototype.hasOwnProperty.call(entries, reference) ? entries[reference] : undefined };
}

/**
 * certified: every mapped capability is certified (and every dependency is certified).
 * available: every mapped capability exists, at least one is not yet certified, or a dependency is not certified.
 * gap: nothing mapped, or a mapped capability is unknown or revoked. Must be built or explicitly excluded.
 * blocked: an external decision blocks it (status BLOCKED with a recorded decision).
 * excluded: priority "wont" with a recorded decision. Visible in the report, never silently dropped.
 */
export type CoverageClass = "certified" | "available" | "gap" | "blocked" | "excluded";

export interface CoverageEntry {
  id: string;
  priority: RequirementPriority;
  origin: RequirementOrigin;
  status: RequirementStatus;
  coverage: CoverageClass;
  missing: string[];
  uncertified: string[];
  blockedBy: string[];
}

export interface CoverageReport {
  entries: CoverageEntry[];
  totals: Record<CoverageClass, number>;
  /** Must-have, customer-confirmed requirements that are not certified, in input order. */
  openMust: string[];
  /** True only when every confirmed must-have requirement is certified. Production labels require it. */
  productionEligible: boolean;
  issues: RequirementIssue[];
}

export function assessCoverage(input: readonly Requirement[], catalog: CapabilityCatalog): CoverageReport {
  const issues = validateRequirements(input);
  const own = new Map<string, Omit<CoverageEntry, "blockedBy">>();
  for (const r of input) {
    const capabilities = Array.isArray(r.capabilities) ? r.capabilities : [];
    const missing = capabilities.filter((key) => {
      const c = catalog.certification(key);
      return c === undefined || c === "revoked";
    });
    const uncertified = capabilities.filter((key) => catalog.certification(key) === "uncertified");
    let coverage: CoverageClass;
    if (r.priority === "wont") coverage = "excluded";
    else if (r.status === "BLOCKED") coverage = "blocked";
    else if (capabilities.length === 0 || missing.length) coverage = "gap";
    else coverage = uncertified.length ? "available" : "certified";
    if (!own.has(r.id)) own.set(r.id, { id: r.id, priority: r.priority, origin: r.origin, status: r.status, coverage, missing, uncertified });
  }
  // A requirement is only as covered as its dependencies.
  const resolved = new Map<string, CoverageClass>();
  const resolve = (id: string, seen: Set<string>): CoverageClass => {
    const cached = resolved.get(id);
    if (cached) return cached;
    const base = own.get(id)?.coverage ?? "gap";
    if (seen.has(id)) return base;
    seen.add(id);
    let result = base;
    if (base === "certified") {
      const deps = input.find((r) => r.id === id)?.dependsOn ?? [];
      if (deps.some((dep) => own.has(dep) && resolve(dep, seen) !== "certified")) result = "available";
    }
    resolved.set(id, result);
    return result;
  };
  const entries: CoverageEntry[] = input.map((r) => {
    const base = own.get(r.id)!;
    const blockedBy = (r.dependsOn ?? []).filter((dep) => own.has(dep) && resolve(dep, new Set()) !== "certified");
    return { ...base, priority: r.priority, origin: r.origin, status: r.status, coverage: resolve(r.id, new Set()), blockedBy };
  });
  const totals = { certified: 0, available: 0, gap: 0, blocked: 0, excluded: 0 } as Record<CoverageClass, number>;
  for (const entry of entries) totals[entry.coverage] += 1;
  const openMust = entries.filter((e) => e.priority === "must" && e.origin === "confirmed" && e.coverage !== "certified").map((e) => e.id);
  return { entries, totals, openMust, productionEligible: openMust.length === 0 && issues.length === 0, issues };
}

/** Deterministic acceptance test identifiers ("<ID>/AC<n>"), the seed for generated tests (R21). */
export function acceptanceCases(requirement: Requirement): { caseId: string; criterion: string }[] {
  return requirement.acceptance.map((criterion, index) => ({ caseId: `${requirement.id}/AC${index + 1}`, criterion }));
}
