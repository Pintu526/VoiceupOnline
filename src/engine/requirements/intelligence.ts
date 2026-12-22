// Customer Requirement Intelligence architecture (owner directive, 21 Dec 2026): seven reusable stages with typed
// contracts, and the manufacturing clock that measures every stage of ten-minute manufacturing.
//
// Stage                     Input -> output                                                   State
// 1 Business Discovery      brief -> explicit requirements, ambiguities, external dependencies  contract only (R17, AI optional)
// 2 Industry Intelligence   industry profile -> implicit requirements                           contract only (R17, manufacturingProfiles)
// 3 Competitive Intelligence capability family -> competitor evidence                           data: docs/engine/requirements/COMPETITIVE_REQUIREMENTS.json
// 4 Requirement Intelligence requirements -> validated, traceable set                           implemented: validateRequirements
// 5 Solution Intelligence   requirements -> capability families / contracts -> DNA proposal     contract only (R17)
// 6 Gap Intelligence        requirements + registry -> coverage, gaps, costs, external deps     implemented: assessCoverage (+ costs in R17)
// 7 Certification Intelligence release + requirements -> trace, production eligibility          implemented: traceRelease
//
// Every stage is deterministic given its inputs; AI may only propose inputs to stages 1, 2 and 5, and its proposals pass
// through stage 4 like any other requirement. Nothing is dropped between stages: each output carries every input ID.
import type { Requirement, RequirementIssue } from "./model.ts";

export const intelligenceStages = ["business-discovery", "industry", "competitive", "requirement", "solution", "gap", "certification"] as const;
export type IntelligenceStage = typeof intelligenceStages[number];

export interface DiscoveryResult {
  requirements: Requirement[];
  ambiguities: { requirementId?: string; question: string }[];
  conflicts: { ids: string[]; reason: string }[];
  externalDependencies: { kind: "merchant-onboarding" | "legal-review" | "paid-provider" | "domain" | "content" | "other";
    description: string; requirementIds: string[]; estimatedCost?: { amount: number; currency: string; period: "one-off" | "monthly" } }[];
}

export interface SolutionProposal {
  /** Requirement ID -> capability families or contracts proposed to satisfy it. Unmapped IDs stay listed with []. */
  mapping: Record<string, string[]>;
  issues: RequirementIssue[];
}

/** Stage implementations a manufacturing run plugs in. Optional stages fall back to owner-guided input. */
export interface IntelligenceProviders {
  discover?(brief: { text: string; locale: string }): Promise<DiscoveryResult>;
  industry?(profileKey: string): Promise<Requirement[]>;
  propose?(requirements: readonly Requirement[]): Promise<SolutionProposal>;
}

/** Checks the no-silent-omission rule across a stage boundary: every input ID appears in the output. */
export function assertCarried(stage: IntelligenceStage, inputIds: readonly string[], outputIds: readonly string[]): void {
  const out = new Set(outputIds);
  const lost = inputIds.filter((id) => !out.has(id));
  if (lost.length) throw new Error(`${stage} dropped requirements: ${lost.join(", ")}`);
}

// ---------------------------------------------------------------- manufacturing clock

/** Milestones measured separately (directive section 6). Each is reached at most once per run. */
export const manufacturingMilestones = ["brief", "blueprint", "preview", "persistent_installation", "verified_application", "commercial_ready"] as const;
export type ManufacturingMilestone = typeof manufacturingMilestones[number];

export interface ManufacturingReport {
  startedAt: number;
  milestones: Partial<Record<ManufacturingMilestone, { at: number; elapsedMs: number; engineMs: number }>>;
  /** Time spent waiting on things outside Engine control (owner approval, merchant onboarding, DNS), by kind. */
  externalMs: Record<string, number>;
  stages: { stage: string; ms: number }[];
}

/**
 * Wall-clock measurement of one manufacturing run. engineMs excludes recorded external waits, so "ten minutes" is
 * measured on Engine work only while the elapsed time stays visible. The clock is injected for deterministic tests.
 */
export function createManufacturingClock(now: () => number = () => Date.now()) {
  const startedAt = now();
  const milestones: ManufacturingReport["milestones"] = {};
  const externalMs: Record<string, number> = {};
  const stages: ManufacturingReport["stages"] = [];
  let waiting: { kind: string; since: number } | undefined;
  const external = () => Object.values(externalMs).reduce((a, b) => a + b, 0) + (waiting ? now() - waiting.since : 0);
  return {
    mark(milestone: ManufacturingMilestone) {
      if (milestones[milestone]) throw new Error(`milestone ${milestone} already reached`);
      const index = manufacturingMilestones.indexOf(milestone);
      if (manufacturingMilestones.slice(index + 1).some((later) => milestones[later])) throw new Error(`milestone ${milestone} out of order`);
      const at = now();
      milestones[milestone] = { at, elapsedMs: at - startedAt, engineMs: at - startedAt - external() };
    },
    async stage<T>(name: string, work: () => Promise<T>): Promise<T> {
      const begin = now();
      try { return await work(); } finally { stages.push({ stage: name, ms: now() - begin }); }
    },
    waitExternal(kind: string) {
      if (waiting) throw new Error("an external wait is already open");
      waiting = { kind, since: now() };
    },
    resumeEngine() {
      if (!waiting) throw new Error("no external wait is open");
      externalMs[waiting.kind] = (externalMs[waiting.kind] ?? 0) + now() - waiting.since;
      waiting = undefined;
    },
    report(): ManufacturingReport {
      return { startedAt, milestones: { ...milestones }, externalMs: { ...externalMs }, stages: [...stages] };
    }
  };
}
export type ManufacturingClock = ReturnType<typeof createManufacturingClock>;
