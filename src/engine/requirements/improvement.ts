// Continuous capability improvement (owner directive, 21 Dec 2026): customer requirement gaps become prioritized
// proposals for reusable capabilities. The engine only proposes. Approval needs named humans (owner always; security and
// legal for risky subjects), certification stays the registry's evidence-based process, and nothing here can change
// Production or certify itself.
import type { CoverageReport, Requirement } from "./model.ts";

export const riskFlags = ["payments", "personal-data", "minors", "health", "mlm", "external-cost", "security-boundary"] as const;
export type RiskFlag = typeof riskFlags[number];

export interface GapObservation {
  requirementId: string;
  /** Capability family (versioned or not) the gap belongs to; proposals are grouped by it. */
  family: string;
  /** Who needed it: an installation or prospective customer reference (no personal data). */
  customer: string;
  confirmed: boolean;
  priority: Requirement["priority"];
}

export interface ProposalInput {
  family: string;
  observations: GapObservation[];
  /** Competitor evidence classes for the family (D documented, T third party, C claim, H hands-on). */
  evidence: ("D" | "T" | "C" | "H" | "U")[];
  /** Application types or industries that would reuse the capability. */
  reuseTargets: string[];
  effortAgentHours: number;
  unresolvedDependencies: string[];
  risks: RiskFlag[];
  breakingUpgrade: boolean;
}

export interface ImprovementProposal {
  family: string;
  score: number;
  band: "next" | "soon" | "later";
  factors: { frequency: number; demand: number; competitive: number; reuse: number; effort: number; dependencies: number; risk: number; upgrade: number };
  requiredApprovals: ("owner" | "security" | "legal" | "finance")[];
  certificationRequired: true;
  status: "proposed";
  requirementIds: string[];
}

const evidenceWeight = { H: 3, D: 2, T: 1, C: 0.5, U: 0 } as const;

/** Deterministic score: same inputs, same order, same result. Higher is more valuable per unit of effort and risk. */
export function proposeImprovements(inputs: readonly ProposalInput[]): ImprovementProposal[] {
  const proposals = inputs.map((p): ImprovementProposal => {
    const customers = new Set(p.observations.map((o) => o.customer));
    const frequency = Math.min(customers.size, 10) / 10;
    const demand = Math.min(p.observations.filter((o) => o.confirmed && o.priority === "must").length, 10) / 10;
    const competitive = Math.min(p.evidence.reduce((a, e) => a + evidenceWeight[e], 0), 6) / 6;
    const reuse = Math.min(new Set(p.reuseTargets).size, 5) / 5;
    const effort = 1 / (1 + Math.max(p.effortAgentHours, 0) / 10);
    const dependencies = 1 / (1 + p.unresolvedDependencies.length);
    const risk = 1 / (1 + p.risks.length * 0.5);
    const upgrade = p.breakingUpgrade ? 0.5 : 1;
    const value = 0.3 * frequency + 0.3 * demand + 0.2 * competitive + 0.2 * reuse;
    const score = Math.round(value * effort * dependencies * risk * upgrade * 1000) / 1000;
    const approvals: ImprovementProposal["requiredApprovals"] = ["owner"];
    if (p.risks.some((r) => r === "payments" || r === "security-boundary" || r === "personal-data")) approvals.push("security");
    if (p.risks.some((r) => r === "mlm" || r === "minors" || r === "health" || r === "personal-data")) approvals.push("legal");
    if (p.risks.some((r) => r === "payments" || r === "external-cost")) approvals.push("finance");
    return { family: p.family, score, band: "later", requiredApprovals: approvals, certificationRequired: true, status: "proposed",
      factors: { frequency, demand, competitive, reuse, effort, dependencies, risk, upgrade },
      requirementIds: [...new Set(p.observations.map((o) => o.requirementId))].sort() };
  });
  proposals.sort((a, b) => b.score - a.score || a.family.localeCompare(b.family));
  proposals.forEach((p, i) => { p.band = i < 3 && p.score > 0.1 ? "next" : p.score > 0.05 ? "soon" : "later"; });
  return proposals;
}

/** Gaps of a coverage report as observations for one customer (installation or prospect). */
export function observationsFrom(report: CoverageReport, requirements: readonly Requirement[], customer: string): GapObservation[] {
  return report.entries.filter((e) => e.coverage === "gap" || e.coverage === "available").flatMap((e) => {
    const r = requirements.find((x) => x.id === e.id)!;
    const families = r.capabilities.length ? r.capabilities : ["family:unmapped@0.0.0"];
    return families.map((family) => ({ requirementId: e.id, family, customer, confirmed: r.origin === "confirmed", priority: r.priority }));
  });
}

export interface ApprovalRecord { role: ImprovementProposal["requiredApprovals"][number]; approver: string; at: string }

/**
 * A proposal becomes "approved for development" only with every required human approval. Automated actors (the
 * engine, agents, schedulers) can never approve, so the system cannot approve or certify its own proposals.
 */
export function approvalState(proposal: ImprovementProposal, approvals: readonly ApprovalRecord[]):
  { approved: boolean; missing: ImprovementProposal["requiredApprovals"]; rejected: ApprovalRecord[] } {
  const automated = (a: ApprovalRecord) => /^(system|engine|agent|automation|scheduler|claude)(:|$)/i.test(a.approver) || !a.approver.trim();
  const valid = approvals.filter((a) => !automated(a));
  const missing = proposal.requiredApprovals.filter((role) => !valid.some((a) => a.role === role));
  return { approved: missing.length === 0, missing, rejected: approvals.filter(automated) };
}
