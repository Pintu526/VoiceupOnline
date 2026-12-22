import { getCurrentSupporterIdentity, getSupporterAuthClient } from "../supporterAuth.ts";

export type ReminderChannel = "email" | "whatsapp" | "sms";
export type ReminderFrequency = "off" | "daily" | "weekly" | "monthly";

export interface ReminderPreference {
  channel: ReminderChannel;
  frequency: ReminderFrequency;
  purpose: string;
  maxPerMonth: number;
  consentVersion: string;
  optedInAt: string | null;
  optedOutAt: string | null;
  revision: number;
  updatedAt: string;
}

export interface ReminderPreferencesState {
  automatedDeliveryEnabled: boolean;
  preferences: ReminderPreference[];
}

function errMsg(error: unknown, fallback: string): string {
  return error && typeof error === "object" && "message" in error && typeof (error as { message?: unknown }).message === "string"
    ? (error as { message: string }).message
    : fallback;
}

export async function fetchMyReminderPreferences(workspaceId: string, campaignId: string): Promise<ReminderPreferencesState> {
  const actor = await getCurrentSupporterIdentity();
  if (!actor) throw new Error("reminder_auth_required");
  const { data, error } = await getSupporterAuthClient().rpc("voiceup_get_my_reminder_preferences", {
    p_workspace_id: workspaceId,
    p_campaign_id: campaignId
  });
  if (error || !data || typeof data !== "object") {
    throw new Error(errMsg(error, "reminder_load_failed"));
  }
  return data as ReminderPreferencesState;
}

export async function saveMyReminderPreference(input: {
  workspaceId: string;
  campaignId: string;
  channel: ReminderChannel;
  frequency: ReminderFrequency;
  explicitOptIn: boolean;
  expectedRevision: number;
}): Promise<ReminderPreference & { automatedDeliveryEnabled: boolean }> {
  const actor = await getCurrentSupporterIdentity();
  if (!actor) throw new Error("reminder_auth_required");
  const { data, error } = await getSupporterAuthClient().rpc("voiceup_save_my_reminder_preference", {
    p_workspace_id: input.workspaceId,
    p_campaign_id: input.campaignId,
    p_channel: input.channel,
    p_frequency: input.frequency,
    p_explicit_opt_in: input.explicitOptIn,
    p_expected_revision: input.expectedRevision
  });
  if (error || !data) throw new Error(errMsg(error, "reminder_save_failed"));
  return data as ReminderPreference & { automatedDeliveryEnabled: boolean };
}
