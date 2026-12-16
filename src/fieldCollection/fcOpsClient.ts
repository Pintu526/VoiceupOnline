// Typed wrappers over the Field Collection operations RPCs (migration 20261216065000). Authorisation, scope and
// jurisdiction are enforced in the database; this module only shapes arguments and normalises errors.
import type { RpcCaller } from "./participantNotificationClient.ts";

export class FcOpsError extends Error {
  readonly code: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "FcOpsError";
    this.code = (message.match(/fc_[a-z_]+/)?.[0]) ?? code ?? "fc_ops_error";
  }
}

export type PipelineDashboard = {
  statusCounts: Record<string, number>;
  backlog: {
    open: number; parkedIncomplete: number; ageUnder1Day: number; age1To3Days: number; age3To7Days: number; ageOver7Days: number; withoutGeography: number;
  };
  throughput: Array<{ day: string; captured: number; approved: number; rejected: number }>;
  byGeography: Array<{ geography: string; open: number; approved: number; total: number }>;
  reviewers: Array<{ reviewerUserId: string; approved: number; rejected: number }>;
  conversion: { approvedRows: number; approvedWithSupporter: number; activationGrantsIssued: number; activationsClaimed: number };
  windowDays: number;
};

export type BatchReconciliation = {
  batchId: string; status: string; updatedAt: string; jurisdictionPath: string[];
  reported: { sheets: number; rows: number; approved: number; failed: number };
  actual: { sheets: number; rows: number; approved: number; rejected: number; open: number; parked: number; failedRows: number; duplicateBlocked: number };
  sheetsByOcrStatus: Record<string, number>;
  discrepancies: string[];
};

export type TeamMember = {
  memberUserId: string; role: "collector" | "volunteer" | "reviewer" | "coordinator"; status: "active" | "paused" | "revoked";
  jurisdictionPath: string[]; depth: number; dailyTarget: number; openRowsInScope: number; activeLeases: number; reviewedLast7Days: number;
};

export type ParkReason = "missing_name" | "missing_mobile" | "invalid_mobile" | "illegible" | "missing_geography" | "other";
export const PARK_REASONS: readonly ParkReason[] = ["missing_name", "missing_mobile", "invalid_mobile", "illegible", "missing_geography", "other"];

/** "India / Odisha / Khordha" -> ["India","Odisha","Khordha"]; blanks dropped. */
export function parseJurisdictionPath(text: string): string[] {
  return text.split(/[\/>,]/).map((part) => part.trim().replace(/\s+/g, " ")).filter(Boolean);
}

/** Team level label from path depth. Country-level = national; state; district; anything deeper is regional/local. */
export function teamLevel(path: readonly string[]): "national" | "state" | "district" | "regional" {
  return path.length <= 1 ? "national" : path.length === 2 ? "state" : path.length === 3 ? "district" : "regional";
}

export function createFcOpsClient(rpc: RpcCaller, workspaceId: string, campaignId: string) {
  async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await rpc(fn, { p_workspace_id: workspaceId, p_campaign_id: campaignId, ...args });
    if (error) throw new FcOpsError(error.message, error.code);
    return data as T;
  }
  return {
    dashboard: (days = 14) => call<PipelineDashboard>("voiceup_fc_pipeline_dashboard_v1", { p_days: days }),
    teamOverview: () => call<TeamMember[]>("voiceup_fc_team_overview_v1"),
    upsertTeamMember: (m: { userId: string; role: TeamMember["role"]; path: string[]; dailyTarget?: number; status?: TeamMember["status"] }) =>
      call<{ assignmentId: string }>("voiceup_fc_upsert_team_member_v1", {
        p_actor_user_id: m.userId, p_operational_role: m.role, p_jurisdiction_path: m.path, p_daily_target: m.dailyTarget ?? 100, p_status: m.status ?? "active"
      }),
    claim: (opts: { limit?: number; leaseMinutes?: number; geography?: string[] | null } = {}) =>
      call<{ items: Array<{ rowId: string; rowVersion: number }>; leaseMinutes: number }>("voiceup_fc_claim_review_work_v1", {
        p_limit: opts.limit ?? 25, p_lease_minutes: opts.leaseMinutes ?? 30, p_geography: opts.geography ?? null
      }),
    release: (rowIds: string[]) => call<{ released: number }>("voiceup_fc_release_review_work_v1", { p_row_ids: rowIds }),
    resolveGeography: (limit = 500) =>
      call<{ scanned: number; resolved: number; unresolved: number; ambiguous: number }>("voiceup_fc_resolve_geography_v1", { p_limit: limit }),
    park: (rowId: string, reasons: ParkReason[], note?: string) =>
      call<{ parked: boolean }>("voiceup_fc_park_row_v1", { p_row_id: rowId, p_reasons: reasons, p_note: note ?? null }),
    resolveFollowup: (rowId: string) => call<{ resolved: boolean }>("voiceup_fc_resolve_followup_v1", { p_row_id: rowId }),
    /** Assign or move work. Exactly one of batchId / sheetIds; reviewer assign, reviewer clear, and/or batch collector. */
    reassign: (o: { batchId?: string; sheetIds?: string[]; reviewerUserId?: string | null; clearReviewer?: boolean; collectorUserId?: string | null }) =>
      call<{ sheetsUpdated: number; leasesReleased: number }>("voiceup_fc_reassign_work_v1", {
        p_batch_id: o.batchId ?? null, p_sheet_ids: o.sheetIds ?? null, p_reviewer_user_id: o.reviewerUserId ?? null,
        p_clear_reviewer: o.clearReviewer === true, p_collector_user_id: o.collectorUserId ?? null
      }),
    reconciliation: (limit = 50, before: string | null = null) =>
      call<{ items: BatchReconciliation[]; limit: number }>("voiceup_fc_batch_reconciliation_v1", { p_limit: limit, p_before: before })
  };
}
export type FcOpsClient = ReturnType<typeof createFcOpsClient>;
