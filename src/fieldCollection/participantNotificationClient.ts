// Client for the Participant Notification Centre RPCs (migration 20261216020000).
// Framework-free: the caller injects an `rpc` function, e.g.  (fn, args) => supabase.rpc(fn, args)
// Authorisation and recipient eligibility are decided by the database; nothing here is trusted for security.

export type ParticipantChannel = "sms" | "whatsapp" | "email";
export type ParticipantTemplate = "participant_services_invite" | "participant_services_reminder";
export type ParticipantLanguage = "en" | "hi" | "or";

export type RpcCaller = (
  fn: string,
  args: Record<string, unknown>
) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;

export interface ParticipantFilters {
  source?: "paper";
  geography?: Record<string, string>;
  collectionFrom?: string;
  collectionTo?: string;
  collectorId?: string;
  hasPhone?: boolean;
  hasEmail?: boolean;
  activation?: "not_started" | "active" | "claimed" | "existing_account_recognized";
  previousCommunication?: "never" | "queued" | "sent" | "delivered" | "failed" | "blocked" | "suppressed";
}

export type ParticipantSelection =
  | { mode: "ids"; supporterIds: string[] }
  | { mode: "filter"; filters: ParticipantFilters; excludeIds: string[] }
  | { mode: "all"; excludeIds: string[] };

export type RecipientStatus =
  | "eligible"
  | "missing_contact"
  | "consent_unavailable"
  | "suppressed"
  | "already_notified"
  | "provider_unavailable";

export interface PreviewCounts {
  selected: number;
  eligible: number;
  missingContact: number;
  consentUnavailable: number;
  suppressed: number;
  alreadyNotified: number;
  providerUnavailable: number;
  lastStatus: Record<"queued" | "sent" | "delivered" | "failed" | "blocked" | "suppressed" | "never", number>;
}

export interface ChannelAvailability {
  enabled: boolean;
  providerReady: boolean;
  policyApproved: boolean;
}

export interface NotificationPreview {
  role: "campaign_admin" | "coordinator";
  channel: ParticipantChannel;
  templateKey: ParticipantTemplate;
  counts: PreviewCounts;
  channelAvailability: Record<ParticipantChannel, ChannelAvailability>;
  /** Problems that make the selection invalid. When non-empty the selection cannot be queued. */
  unsupportedFilters: string[];
  canQueue?: boolean;
  previews: Record<ParticipantLanguage, { subject?: string; body: string }>;
}

export interface RecipientRow {
  supporterId: string;
  displayName: string;
  destinationMasked: string;
  locale: ParticipantLanguage;
  status: RecipientStatus;
  lastStatus: string;
}

export interface RecipientPage {
  total: number;
  limit: number;
  offset: number;
  items: RecipientRow[];
}

/** One bounded chunk of a (possibly large) queueing batch. Continue until status is "completed". */
export interface QueueChunk {
  batchId: string;
  status: "processing" | "completed" | "cancelled";
  processedRows: number;
  queuedNow: number;
  totalSelected?: number;
  counts?: Partial<PreviewCounts> & { queued?: number };
  message?: string;
}

export interface QueueResult {
  batchId?: string;
  status: QueueChunk["status"];
  /** Total queued so far across all chunks. */
  queued: number;
  processedRows: number;
  totalSelected?: number;
  counts: Partial<PreviewCounts>;
  message?: string;
}

export function toQueueResult(chunk: QueueChunk): QueueResult {
  return {
    batchId: chunk.batchId,
    status: chunk.status,
    queued: chunk.counts?.queued ?? chunk.queuedNow,
    processedRows: chunk.counts?.selected ?? chunk.processedRows,
    totalSelected: chunk.totalSelected,
    counts: chunk.counts ?? {},
    message: chunk.message
  };
}

export interface TestResult {
  queued: boolean;
  status?: string;
  testId?: string;
  destinationMasked?: string;
  code?: string;
  message?: string;
}

export interface HistoryItem {
  id: string;
  supporterId: string;
  channel: ParticipantChannel;
  templateKey: string;
  status: string;
  destinationMasked: string;
  attemptCount: number;
  maxAttempts: number;
  lastErrorCode?: string;
  createdAt: string;
}

export class ParticipantNotificationError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "ParticipantNotificationError";
    this.code = code;
  }
}

/** Builds the server selection payload. Selection state lives in the browser, eligibility does not. */
export function buildSelection(
  mode: ParticipantSelection["mode"],
  selectedIds: ReadonlySet<string>,
  excludedIds: ReadonlySet<string>,
  filters: ParticipantFilters
): ParticipantSelection {
  if (mode === "filter") return { mode, filters, excludeIds: [...excludedIds] };
  if (mode === "all") return { mode, excludeIds: [...excludedIds] };
  return { mode: "ids", supporterIds: [...selectedIds] };
}

/** Removes empty strings so blank form fields never become filters. */
export function cleanFilters(raw: ParticipantFilters): ParticipantFilters {
  const out: ParticipantFilters = {};
  if (raw.geography) {
    const geography = Object.fromEntries(
      Object.entries(raw.geography).filter(([, value]) => value.trim() !== "")
    );
    if (Object.keys(geography).length > 0) out.geography = geography;
  }
  if (raw.collectionFrom) out.collectionFrom = raw.collectionFrom;
  if (raw.collectionTo) out.collectionTo = raw.collectionTo;
  if (raw.collectorId?.trim()) out.collectorId = raw.collectorId.trim();
  if (typeof raw.hasPhone === "boolean") out.hasPhone = raw.hasPhone;
  if (typeof raw.hasEmail === "boolean") out.hasEmail = raw.hasEmail;
  if (raw.activation) out.activation = raw.activation;
  if (raw.previousCommunication) out.previousCommunication = raw.previousCommunication;
  return out;
}

export function hasActiveFilters(filters: ParticipantFilters): boolean {
  return Object.keys(cleanFilters(filters)).length > 0;
}

export function isSelectionEmpty(selection: ParticipantSelection): boolean {
  return selection.mode === "ids" && selection.supporterIds.length === 0;
}

export type ParticipantErrorKind = "not_authorized" | "selection_too_large" | "invalid_selection" | "generic";

export function classifyParticipantError(error: unknown): ParticipantErrorKind {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const code = error instanceof ParticipantNotificationError ? error.code : undefined;
  if (code === "42501" || message.includes("participant_notifications_not_authorized")) return "not_authorized";
  if (message.includes("selection_too_large")) return "selection_too_large";
  if (message.includes("invalid_selection")) return "invalid_selection";
  return "generic";
}

export function createParticipantNotificationClient(rpc: RpcCaller, workspaceId: string, campaignId: string) {
  async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await rpc(fn, { p_workspace_id: workspaceId, p_campaign_id: campaignId, ...args });
    if (error) throw new ParticipantNotificationError(error.message, error.code);
    return data as T;
  }

  return {
    preview: (selection: ParticipantSelection, channel: ParticipantChannel, template: ParticipantTemplate) =>
      call<NotificationPreview>("voiceup_participant_notification_preview", {
        p_selection: selection, p_channel: channel, p_template_key: template
      }),
    listRecipients: (
      selection: ParticipantSelection, channel: ParticipantChannel, template: ParticipantTemplate,
      limit: number, offset: number
    ) =>
      call<RecipientPage>("voiceup_list_participant_notification_recipients", {
        p_selection: selection, p_channel: channel, p_template_key: template, p_limit: limit, p_offset: offset
      }),
    async queue(selection: ParticipantSelection, channel: ParticipantChannel, template: ParticipantTemplate): Promise<QueueResult> {
      return toQueueResult(await call<QueueChunk>("voiceup_queue_participant_notifications", {
        p_selection: selection, p_channel: channel, p_template_key: template
      }));
    },
    /** Resumable: safe to call again after a network failure or reload; the server holds the cursor. */
    async advance(batchId: string): Promise<QueueResult> {
      return toQueueResult(await call<QueueChunk>("voiceup_advance_participant_notification_batch", {
        p_batch_id: batchId, p_chunk: 500
      }));
    },
    sendTest: (channel: ParticipantChannel, locale: ParticipantLanguage) =>
      call<TestResult>("voiceup_send_participant_notification_test", { p_channel: channel, p_locale: locale }),
    recordOptOut: (supporterId: string, channel: ParticipantChannel | "all") =>
      call<{ recorded: boolean; cancelledQueued?: number }>("voiceup_record_participant_opt_out", {
        p_supporter_id: supporterId, p_channel: channel
      }),
    /** Existing FC10 RPC. Returns masked destinations only. */
    async history(): Promise<HistoryItem[]> {
      const result = await call<{ items?: HistoryItem[] }>("voiceup_list_field_collection_communications", {});
      return (result.items ?? []).filter((item) => {
        const raw = item as unknown as { templateKey?: unknown; template_key?: unknown } | null;
        const key = typeof raw?.templateKey === "string"
          ? raw.templateKey
          : typeof raw?.template_key === "string"
            ? raw.template_key
            : "";
        return key.startsWith("participant_services_");
      });
    },
    /** Existing FC10 RPC. Re-validates consent, policy and provider readiness server-side. */
    retry: (outboxId: string) =>
      call<{ retried: boolean; status?: string; message?: string }>("voiceup_retry_field_collection_notification", {
        p_outbox_id: outboxId
      })
  };
}

export type ParticipantNotificationClient = ReturnType<typeof createParticipantNotificationClient>;
