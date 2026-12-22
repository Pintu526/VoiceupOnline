import { getCurrentWorkspaceId } from "../backend.ts";
import { getVoiceupSupabaseClient } from "../voiceupSupabaseClient.ts";

export interface FundBudgetLine {
  id: string;
  category: string;
  plannedPaise: number;
  notes: string;
  revision: number;
  updatedAt: string;
}

export type FundEntryKind = "contribution" | "expenditure";
export type FundEntryMode = "bank" | "upi" | "cash" | "in_kind" | "grant";
export type FundEntryStatus = "recorded" | "approved" | "reconciled" | "voided";

export interface FundLedgerEntry {
  id: string;
  kind: FundEntryKind;
  category: string;
  label: string;
  partyName: string;
  amountPaise: number;
  mode: FundEntryMode;
  reference: string;
  evidenceNote: string;
  date: string;
  status: FundEntryStatus;
  settlementState: "manual_unverified" | "manually_reconciled";
  revision: number;
  approvedAt: string | null;
  reconciledAt: string | null;
  voidedAt: string | null;
  voidReason: string;
  createdAt: string;
}

export interface FundAuditEvent {
  id: string;
  entityType: "budget" | "entry";
  entityId: string;
  action: string;
  actorUserId: string | null;
  createdAt: string;
}

export interface FundServerState {
  persistence: "server_postgres";
  onlinePaymentsEnabled: boolean;
  currency: "INR";
  summary: {
    plannedBudgetPaise: number;
    contributionsPaise: number;
    expenditurePaise: number;
    netBalancePaise: number;
    budgetVariancePaise: number;
    reconciledCount: number;
    approvedCount: number;
    activeEntryCount: number;
  };
  budgets: FundBudgetLine[];
  entries: FundLedgerEntry[];
  auditEvents: FundAuditEvent[];
}

export function paiseToInr(paise: number): number {
  return Number.isFinite(paise) ? paise / 100 : 0;
}

export function inrInputToPaise(value: string | number): number | null {
  const raw = typeof value === "number" ? String(value) : value.trim();
  if (!raw || !/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [rupees, frac = ""] = raw.split(".");
  const paise = Number(rupees) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(paise) || paise < 0 || paise > 9999999999999) return null;
  return paise;
}

export function formatInrFromPaise(paise: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  }).format(paiseToInr(paise));
}

export function makeFundIdempotencyKey(prefix: string): string {
  const rand = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${rand}`;
}

function getAuthenticatedClient(explicitWorkspaceId?: string) {
  const workspaceId = explicitWorkspaceId || getCurrentWorkspaceId();
  if (!workspaceId) {
    throw new Error("fund_workspace_unavailable");
  }
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const url = env?.VITE_SUPABASE_URL;
  const anonKey = env?.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("fund_backend_unavailable");
  }
  return { client: getVoiceupSupabaseClient(url, anonKey), workspaceId };
}

export async function fetchFundServerState(campaignId: string, workspaceId?: string): Promise<FundServerState> {
  const { client, workspaceId: wsId } = getAuthenticatedClient(workspaceId);
  const { data, error } = await client.rpc("voiceup_fund_get_state", {
    p_workspace_id: wsId,
    p_campaign_id: campaignId || "__workspace__"
  });
  if (error || !data || typeof data !== "object") {
    throw new Error(error?.message || "fund_load_failed");
  }
  return data as FundServerState;
}

export async function createFundBudget(input: {
  workspaceId?: string;
  campaignId: string;
  category: string;
  plannedPaise: number;
  notes: string;
  idempotencyKey?: string;
}): Promise<{ id: string; idempotentReplay: boolean }> {
  const { client, workspaceId } = getAuthenticatedClient(input.workspaceId);
  const { data, error } = await client.rpc("voiceup_fund_upsert_budget", {
    p_workspace_id: workspaceId,
    p_campaign_id: input.campaignId || "__workspace__",
    p_category: input.category,
    p_planned_paise: input.plannedPaise,
    p_notes: input.notes,
    p_idempotency_key: input.idempotencyKey || makeFundIdempotencyKey("budget")
  });
  if (error || !data) throw new Error(error?.message || "fund_budget_save_failed");
  return data as { id: string; idempotentReplay: boolean };
}

export async function archiveFundBudget(campaignId: string, budgetId: string, workspaceId?: string): Promise<void> {
  const { client, workspaceId: wsId } = getAuthenticatedClient(workspaceId);
  const { error } = await client.rpc("voiceup_fund_archive_budget", {
    p_workspace_id: wsId,
    p_campaign_id: campaignId || "__workspace__",
    p_budget_id: budgetId
  });
  if (error) throw new Error(error.message || "fund_budget_archive_failed");
}

export async function recordFundEntry(input: {
  workspaceId?: string;
  campaignId: string;
  kind: FundEntryKind;
  category: string;
  label: string;
  partyName: string;
  amountPaise: number;
  mode: FundEntryMode;
  reference: string;
  evidenceNote: string;
  date: string;
  idempotencyKey?: string;
}): Promise<{ id: string; idempotentReplay: boolean }> {
  const { client, workspaceId } = getAuthenticatedClient(input.workspaceId);
  const { data, error } = await client.rpc("voiceup_fund_record_entry", {
    p_workspace_id: workspaceId,
    p_campaign_id: input.campaignId || "__workspace__",
    p_kind: input.kind,
    p_category: input.category,
    p_label: input.label,
    p_party_name: input.partyName,
    p_amount_paise: input.amountPaise,
    p_mode: input.mode,
    p_reference: input.reference,
    p_evidence_note: input.evidenceNote,
    p_entry_date: input.date,
    p_idempotency_key: input.idempotencyKey || makeFundIdempotencyKey("entry")
  });
  if (error || !data) throw new Error(error?.message || "fund_entry_save_failed");
  return data as { id: string; idempotentReplay: boolean };
}

export async function transitionFundEntry(input: {
  workspaceId?: string;
  campaignId: string;
  entryId: string;
  action: "approve" | "reconcile" | "unreconcile" | "void";
  expectedRevision: number;
  reason?: string;
}): Promise<{ id: string; status: FundEntryStatus; revision: number }> {
  const { client, workspaceId } = getAuthenticatedClient(input.workspaceId);
  const { data, error } = await client.rpc("voiceup_fund_transition_entry", {
    p_workspace_id: workspaceId,
    p_campaign_id: input.campaignId || "__workspace__",
    p_entry_id: input.entryId,
    p_action: input.action,
    p_expected_revision: input.expectedRevision,
    p_reason: input.reason ?? ""
  });
  if (error || !data) throw new Error(error?.message || "fund_entry_transition_failed");
  return data as { id: string; status: FundEntryStatus; revision: number };
}
