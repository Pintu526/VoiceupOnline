// What a person may do at the field collection desk, in one place, so that the state shown and the buttons offered never disagree.
// The server decides in the end (voiceup_can_approve_field_collection and the storage policies allow the same people): platform owner,
// workspace administrator, field officer, and a campaign administrator with a current assignment to this campaign.
export type DeskRole = "collector" | "volunteer" | "coordinator" | "campaign_admin";
export type DeskReason = "work" | "checking" | "offline_copy" | "no_storage" | "sign_in" | "no_task" | "ended" | "plan" | "area_only";
export interface DeskAccess { mayWork: boolean; reason: DeskReason; areaOnly: boolean }

const ended = new Set(["membership_inactive"]), planned = new Set(["subscription_inactive", "field_collection_missing", "secure_upload_missing"]);
export function deskAccess(input: { connected: boolean; available: boolean; reason: string; role?: DeskRole; areaOnly?: boolean }): DeskAccess {
  const areaOnly = Boolean(input.areaOnly);
  if (input.connected && input.available) return { mayWork: true, reason: "work", areaOnly };
  const reason: DeskReason = !input.connected || input.reason === "supabase_unavailable" ? "offline_copy"
    // The person is allowed, but photos have no private store: nothing taken could be kept safely.
    : input.reason === "storage_provider_unavailable" || input.reason === "available" ? "no_storage"
    : input.reason === "unauthenticated" || input.reason === "session_marker_invalid" ? "sign_in"
    : input.reason === "workspace_unresolved" ? "checking"
    : planned.has(input.reason) ? "plan"
    : ended.has(input.reason) ? "ended"
    : input.role && input.role !== "campaign_admin" ? "area_only" : "no_task";
  return { mayWork: false, reason, areaOnly };
}
/** Coordinators, volunteers and collectors get only what the server returned for their area or their own sheets. */
export function inMyArea<T extends { id: string }>(items: readonly T[], allowed?: { areaOnly: boolean; ids: readonly string[] }): T[] {
  if (!allowed?.areaOnly) return [...items];
  const ids = new Set(allowed.ids); return items.filter((item) => ids.has(item.id));
}
