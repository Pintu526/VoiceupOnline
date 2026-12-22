import { getCurrentWorkspaceId } from "../backend.ts";
import { getVoiceupSupabaseClient } from "../voiceupSupabaseClient.ts";

export type ProveEvidenceCategory =
  | "participation"
  | "consent"
  | "field_scan"
  | "financial"
  | "authority"
  | "milestone"
  | "media"
  | "other";

export type ProveVerificationState = "verified" | "reported" | "unverified" | "unavailable";
export type ProveMilestoneStatus = "planned" | "in_progress" | "evidence_submitted" | "verified" | "blocked";

export interface ProveEvidenceItem {
  id: string;
  category: ProveEvidenceCategory;
  title: string;
  summary: string;
  sourceRef: string;
  verificationState: ProveVerificationState;
  evidenceDate: string;
  sha256Hash: string;
  revision: number;
  verifiedAt: string | null;
  createdAt: string;
}

export interface ProveMilestone {
  id: string;
  title: string;
  targetLabel: string;
  outcomeSummary: string;
  status: ProveMilestoneStatus;
  dueDate: string | null;
  revision: number;
  updatedAt: string;
}

export interface ProveFundAuditFeedItem {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
}

export interface ProveServerState {
  persistence: "server_postgres";
  summary: {
    verifiedEvidenceCount: number;
    reportedEvidenceCount: number;
    unverifiedEvidenceCount: number;
    milestoneCount: number;
    fundContributionsPaise: number;
    fundExpenditurePaise: number;
    fundReconciledCount: number;
  };
  evidenceItems: ProveEvidenceItem[];
  milestones: ProveMilestone[];
  fundAuditFeed: ProveFundAuditFeedItem[];
}

function makeKey(prefix: string): string {
  const rand = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${rand}`;
}

function getClient(explicitWorkspaceId?: string) {
  const workspaceId = explicitWorkspaceId || getCurrentWorkspaceId();
  if (!workspaceId) throw new Error("prove_workspace_unavailable");
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const url = env?.VITE_SUPABASE_URL;
  const anonKey = env?.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("prove_backend_unavailable");
  return { client: getVoiceupSupabaseClient(url, anonKey), workspaceId };
}

export async function fetchProveServerState(campaignId: string, workspaceId?: string): Promise<ProveServerState> {
  const { client, workspaceId: wsId } = getClient(workspaceId);
  const { data, error } = await client.rpc("voiceup_prove_get_state", {
    p_workspace_id: wsId,
    p_campaign_id: campaignId || "__workspace__"
  });
  if (error || !data || typeof data !== "object") {
    throw new Error(error?.message || "prove_load_failed");
  }
  return data as ProveServerState;
}

export async function addProveEvidence(input: {
  campaignId: string;
  category: ProveEvidenceCategory;
  title: string;
  summary: string;
  sourceRef: string;
  verificationState: Exclude<ProveVerificationState, "verified">;
  evidenceDate: string;
  sha256Hash: string;
}): Promise<{ id: string }> {
  const { client, workspaceId } = getClient();
  const { data, error } = await client.rpc("voiceup_prove_add_evidence", {
    p_workspace_id: workspaceId,
    p_campaign_id: input.campaignId || "__workspace__",
    p_category: input.category,
    p_title: input.title,
    p_summary: input.summary,
    p_source_ref: input.sourceRef,
    p_verification_state: input.verificationState,
    p_evidence_date: input.evidenceDate,
    p_sha256_hash: input.sha256Hash,
    p_idempotency_key: makeKey("evidence")
  });
  if (error || !data) throw new Error(error?.message || "prove_evidence_save_failed");
  return data as { id: string };
}

export async function verifyProveEvidence(input: {
  campaignId: string;
  evidenceId: string;
  expectedRevision: number;
  targetState: "verified" | "reported" | "unverified";
}): Promise<void> {
  const { client, workspaceId } = getClient();
  const { error } = await client.rpc("voiceup_prove_verify_evidence", {
    p_workspace_id: workspaceId,
    p_campaign_id: input.campaignId || "__workspace__",
    p_evidence_id: input.evidenceId,
    p_expected_revision: input.expectedRevision,
    p_target_state: input.targetState
  });
  if (error) throw new Error(error.message || "prove_verify_failed");
}

export async function addProveMilestone(input: {
  campaignId: string;
  title: string;
  targetLabel: string;
  outcomeSummary: string;
  status: ProveMilestoneStatus;
  dueDate: string | null;
}): Promise<{ id: string }> {
  const { client, workspaceId } = getClient();
  const { data, error } = await client.rpc("voiceup_prove_add_milestone", {
    p_workspace_id: workspaceId,
    p_campaign_id: input.campaignId || "__workspace__",
    p_title: input.title,
    p_target_label: input.targetLabel,
    p_outcome_summary: input.outcomeSummary,
    p_status: input.status,
    p_due_date: input.dueDate || null,
    p_idempotency_key: makeKey("milestone")
  });
  if (error || !data) throw new Error(error?.message || "prove_milestone_save_failed");
  return data as { id: string };
}
