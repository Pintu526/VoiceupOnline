// Business OS: the lasting record of communication with authorities. The server keeps it (voiceup_authority_communications) and decides who
// may see it and what may follow what. A browser records what a person did; only the server can say "queued", "handed over" or "delivered".
import type { CommunicationStage, SignatureSummary } from "../authority/engagementWords.ts";
import type { CampaignCommunicationChannel, CampaignCommunicationHistoryEntry } from "../communication/campaignCommunication.ts";

export const communicationStatuses = ["draft", "approved", "queued", "submitted_to_provider", "delivered", "failed", "recorded_manually", "withdrawn"] as const;
export type AuthorityCommunicationStatus = typeof communicationStatuses[number];
export type AuthorityContactState = "not_needed" | "verified" | "review_due" | "in_use" | "typed";
export type AuthorityCommunicationAction = "save_draft" | "approve" | "open_app" | "record_sent" | "record_reply" | "record_failure" | "retry" | "follow_up" | "follow_up_done" | "withdraw";
export type LetterLanguage = "en" | "hi" | "or";
export interface RecordedOffice { id?: string; name: string; department: string; position: string; reviewedOn?: string; source?: string }
export interface AuthorityCommunication {
  id: string; campaignId: string; authorityId: string | null; authority: RecordedOffice; copies: RecordedOffice[];
  channel: CampaignCommunicationChannel; contact: string | null; contactState: AuthorityContactState;
  subject: string; body?: string; locale: LetterLanguage; templateVersion?: string; attachments: { id: string; name: string; size: number; mime: string }[];
  status: AuthorityCommunicationStatus; revision: number; attempts: number; provider: string | null; providerReference: string | null; failure: string | null;
  origin: "server" | "device"; deviceRecordedAt: string | null; createdAt: string; approvedAt: string | null; updatedAt: string;
  sentOn: string | null; repliedOn: string | null; followUpOn: string | null; followUpNote: string | null; participantConsent?: "agreed" | "withdrawn" | null;
  /** The letter of a single supporter. It is counted; its words are never handed out. */
  individual?: boolean;
  /** Where the letter stands, read by the server from the facts. Absent while the engagement migration is not applied. */
  stage?: CommunicationStage; officeReference?: string | null; acknowledgedOn?: string | null; escalatedOn?: string | null; escalatedTo?: RecordedOffice | null; closedOn?: string | null;
  outcome?: CommunicationOutcome | null; reviewRequestedAt?: string | null; assignedTo?: string | null; assignedName?: string | null; evidence?: CommunicationEvidence[]; summaryKey?: string | null;
}
export type CommunicationOutcome = "accepted" | "partly_accepted" | "rejected" | "no_answer" | "other";
export interface CommunicationEvidence { documentId?: string; name: string; link?: string; addedOn: string }
export type EngagementAction = "request_approval" | "decline_approval" | "acknowledge" | "set_reference" | "escalate" | "close" | "reopen" | "assign" | "add_evidence" | "link_summary";
export interface CommunicationPolicy {
  mode: "manual" | "consolidated" | "milestone" | "scheduled"; milestones: number[]; everyDays: number | null; startsOn: string | null; byLocation: boolean; secondPerson: boolean; minimumDays: number; individualAllowed: boolean; revision: number;
}
export interface EngagementOverview {
  stages: Partial<Record<CommunicationStage, number>>; offices: { id: string; name: string; letters: number; sent: number; acknowledged: number; answered: number; open: number; last: string | null }[];
  next: { id: string; subject: string; office: string; on: string; note: string | null; late: boolean }[]; mine: number; policy: CommunicationPolicy;
  summariesDue: { key: string; milestone?: number; on?: string }[]; signatures: SignatureSummary; team: { id: string; name: string; you: boolean }[];
}
/** Counts only. A place with fewer than ten signatures is counted as a place and not named. */
export interface SignaturePlaces {
  seats: { authorityId: string; count: number }[]; seatsNotNamed: number; blocks: { district: string; block: string; count: number }[]; blocksNotNamed: number; withoutPlace: number;
  /** Supporters hand in their own letters themselves; this only says how many there are. */
  individual: { agreed: number; handedIn: number };
}
export interface AuthorityCommunicationEvent { id: string; kind: string; at: string; on: string | null; role: string; you: boolean; by: string | null; detail: { note?: string; attempt?: number; reference?: string; to?: string; evidence?: string; outcome?: CommunicationOutcome; summary?: string } }
export interface AuthorityCommunicationFilters { authority?: string; locale?: string; channel?: string; status?: string; search?: string; from?: string; to?: string; due?: boolean; stage?: string; mine?: boolean; after?: string; limit?: number }
export interface AuthorityCommunicationPage {
  items: AuthorityCommunication[]; more: boolean; total: number; all: number; due: number;
  counts: Partial<Record<AuthorityCommunicationStatus, number>>; authorities: { id: string; name: string }[]; stages?: Partial<Record<CommunicationStage, number>>;
}
/** One part of the whole history. The same `marker` on every part says that nothing was changed in between. */
export interface AuthorityCommunicationExportPage { items: AuthorityCommunication[]; more: boolean; total: number; marker: string }
export interface LetterInput {
  authorityId?: string; authority?: { name: string; department: string; position: string }; copyIds?: string[]; attachmentIds?: string[];
  channel: CampaignCommunicationChannel; contact?: string; subject: string; body: string; locale: LetterLanguage; templateVersion: string; namesAgreed?: boolean; repeat?: boolean;
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
export function createAuthorityCommunications(rpc: Rpc, workspaceId: string, campaignId: string, newId: () => string = () => crypto.randomUUID()) {
  const scope = { p_workspace_id: workspaceId, p_campaign_id: campaignId };
  const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await rpc(name, { ...scope, ...args });
    if (error || !data) throw new Error(error?.message || "authority_communication_no_answer");
    return data as T;
  };
  return {
    list: (filters: AuthorityCommunicationFilters = {}) => call<AuthorityCommunicationPage>("voiceup_list_authority_communications", { p_filters: filters }),
    /** For up to 2,000 letters in one answer; the server refuses more. The screens use exportPage, which has no such end. */
    export: (filters: AuthorityCommunicationFilters = {}) => call<AuthorityCommunicationPage>("voiceup_list_authority_communications", { p_filters: { ...filters, export: true } }),
    exportPage: (exportId: string, filters: AuthorityCommunicationFilters, page: { size: number; text: boolean; marker?: string; after?: string }) => call<AuthorityCommunicationExportPage>("voiceup_export_authority_communications", { p_export_id: exportId, p_filters: filters, p_page: page }),
    get: (id: string) => call<AuthorityCommunication & { events: AuthorityCommunicationEvent[] }>("voiceup_get_authority_communication", { p_id: id }),
    /** The same request id makes a second attempt after a lost connection harmless. */
    act: (action: AuthorityCommunicationAction, id: string, revision: number, input: object = {}, request = newId()) =>
      call<AuthorityCommunication>("voiceup_manage_authority_communication", { p_action: action, p_id: id, p_expected_revision: revision, p_request_id: request, p_input: input }),
    /** Steps after the writing: approval, receipt, escalation, closing, responsibility, evidence. */
    advance: (action: EngagementAction, id: string, revision: number, input: object = {}, request = newId()) =>
      call<AuthorityCommunication>("voiceup_advance_authority_communication", { p_action: action, p_id: id, p_expected_revision: revision, p_request_id: request, p_input: input }),
    overview: () => call<EngagementOverview>("voiceup_authority_engagement_overview", {}),
    places: () => call<SignaturePlaces>("voiceup_authority_signature_places", {}),
    savePolicy: (revision: number, policy: Omit<CommunicationPolicy, "revision">) => call<CommunicationPolicy>("voiceup_save_authority_communication_policy", { p_expected_revision: revision, p_policy: policy }),
    bring: (records: DeviceRecord[]) => call<{ added: number; known: number; refused: string[] }>("voiceup_import_authority_communications", { p_records: records })
  };
}
export type AuthorityCommunications = ReturnType<typeof createAuthorityCommunications>;

/** What a refusal means, in words of the screen's phrase tables. */
const refusals: [RegExp, string][] = [
  [/_duplicate/, "The same letter was already approved within the last 24 hours."],
  [/_changed$|communication_changed/, "Somebody changed this record in the meantime. It was opened again; look at it and repeat your step."],
  [/_too_fast/, "That was many steps in one minute. Wait a minute, then go on."],
  [/_private_contact/, "The text contains a supporter's telephone number or e-mail address. Remove it: it must not reach an authority."],
  [/_name_needs_consent/, "The text contains the name of a supporter."],
  [/_contact_changed/, "The office's address has changed since. Write a new letter to the current address."],
  [/_contact_invalid/, "Enter a complete official address for this channel."],
  [/_no_consent/, "The supporter has withdrawn their consent. This letter can no longer be used."],
  [/_office_unknown/, "This office is no longer in the workspace. Choose it again."],
  [/_document_unknown/, "This document is no longer part of the campaign. Save the campaign first, then choose it again."],
  [/_no_more_attempts/, "Five attempts have failed. Check the address and write a new letter."],
  [/_date$/, "Choose a valid date. Something that has happened cannot be in the future."],
  [/_reason_needed/, "Say why it did not go through."],
  [/_step_not_possible|_not_a_draft/, "This step does not fit the record's present state."],
  [/_invalid|_replay_mismatch/, "Something in the letter is missing or too long. Check the office, the subject and the text."]
];
const engagementRefusals: [RegExp, string][] = [
  [/_communication_closed/, "This letter is closed. Open it again first."],
  [/_second_person/, "In this campaign a second person approves each letter. Ask for approval."],
  [/_too_soon/, "This office was written to recently. The campaign's rules ask for more days in between."],
  [/_individual_not_allowed/, "Supporters hand in their own letters themselves. Nobody can approve, open or record one for them."],
  [/_export_changed/, "The history was changed while it was being saved. Try again in a moment."],
  [/_export_(?:incomplete|too_large)/, "The list could not be completed, so nothing was saved. Try again."],
  [/_export_stopped/, "Stopped. Nothing was saved."],
  [/_policy_loosening_denied/, "Only an administrator of the workspace can take away the second person or shorten the days in between."],
  [/_evidence_needed/, "Add the office's number, a document or a secure web address."],
  [/_evidence_invalid/, "The web address must begin with https://."],
  [/_evidence_full/, "Twenty pieces of evidence are kept already."],
  [/_person_unknown/, "This person may not open the history of this campaign."],
  [/_summary_not_due/, "This summary was begun already, or it is not due."],
  [/_policy_changed/, "Somebody changed the rules in the meantime. They were opened again."],
  [/_policy_locked/, "Your organisation has locked the authority settings."],
  [/_policy_individual_denied/, "Only an administrator of the workspace can allow letters of single supporters."],
  [/_policy_invalid/, "These rules do not fit together. Check the numbers and dates."]
];
/** As refusalWords, with the refusals of the steps after the writing. Their words are in engagementWords.ts. */
export function engagementRefusal(error: unknown): string | undefined {
  const text = error instanceof Error ? error.message : "";
  return /^authority_(?:communication|policy)_/.test(text) ? engagementRefusals.find(([pattern]) => pattern.test(text))?.[1] ?? refusalWords(error) : undefined;
}
export function refusalWords(error: unknown): string | undefined {
  const text = error instanceof Error ? error.message : "";
  if (/authority_communication_contact_changed/.test(text)) return refusals[5][1];
  return text.startsWith("authority_communication_") ? refusals.find(([pattern]) => pattern.test(text))?.[1] : undefined;
}

// Records that a browser kept before the server did.
export interface DeviceRecord { id: string; channel: string; recipient: string; subject: string; body: string; at: string; reportedSent?: boolean; sentAt?: string; reportedReply?: boolean; replyAt?: string }
type Store = Pick<Storage, "getItem" | "setItem">;
const deviceKey = (campaignId: string) => `voiceup-campaign-communication:${campaignId}`, takenKey = (campaignId: string) => `voiceup-campaign-communication-taken:${campaignId}`;
/** One letter per text and recipient, with what its maker reported. "Delivered" was never proven on a device, so it is not taken over. */
export function readDeviceRecords(campaignId: string, store: Store): DeviceRecord[] {
  const read = (key: string): unknown[] => { try { const value = JSON.parse(store.getItem(key) ?? "[]"); return Array.isArray(value) ? value : []; } catch { return []; } };
  const taken = new Set(read(takenKey(campaignId))), groups = new Map<string, DeviceRecord>();
  const entries = (read(deviceKey(campaignId)) as CampaignCommunicationHistoryEntry[])
    .filter((e) => e && typeof e.id === "string" && typeof e.subject === "string" && typeof e.body === "string" && typeof e.recipient === "string" && Number.isFinite(Date.parse(e.createdAt)))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  for (const e of entries) {
    const key = [e.channel, e.recipient, e.subject, e.body].join("\u0000"), record = groups.get(key) ?? { id: e.id, channel: e.channel, recipient: e.recipient, subject: e.subject, body: e.body, at: e.createdAt };
    if (e.status === "self_reported_submission") { record.reportedSent = true; record.sentAt = e.createdAt; }
    if (e.status === "official_acknowledgment") { record.reportedReply = true; record.replyAt = e.createdAt; }
    groups.set(key, record);
  }
  return [...groups.values()].filter((record) => !taken.has(record.id));
}
/** The device's own copy stays; it is only not offered again. */
export function markDeviceRecordsTaken(campaignId: string, ids: string[], store: Store): void {
  try { const old = JSON.parse(store.getItem(takenKey(campaignId)) ?? "[]"); store.setItem(takenKey(campaignId), JSON.stringify([...new Set([...(Array.isArray(old) ? old : []), ...ids])].slice(-500))); } catch { /* offered again next time; the server knows them */ }
}

/** A table for a spreadsheet. A cell that a spreadsheet would run as a formula is written as text. */
export function communicationsCsv(rows: string[][], first = true): string {
  const cell = (value: string) => { const safe = /^[\s]*[=+\-@\t\r]/.test(value) ? `'${value}` : value; return `"${safe.replace(/"/g, '""')}"`; };
  return (first ? "\ufeff" : "") + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
