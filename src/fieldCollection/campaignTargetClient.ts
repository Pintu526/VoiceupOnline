import { getCurrentWorkspaceId } from "../backend.ts";
import { getVoiceupSupabaseClient } from "../voiceupSupabaseClient.ts";

export interface CampaignDailyTargetState {
  dailyTarget: number;
  revision: number;
  source: "server" | "default";
  updatedBy: string | null;
  updatedAt: string | null;
  canEdit: boolean;
}

function getClient(explicitWorkspaceId?: string) {
  const workspaceId = explicitWorkspaceId || getCurrentWorkspaceId();
  if (!workspaceId) throw new Error("fc_campaign_target_workspace_unavailable");
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const url = env?.VITE_SUPABASE_URL;
  const anonKey = env?.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("fc_campaign_target_backend_unavailable");
  return { client: getVoiceupSupabaseClient(url, anonKey), workspaceId };
}

export async function fetchCampaignDailyTarget(
  campaignId: string,
  workspaceId?: string
): Promise<CampaignDailyTargetState> {
  const { client, workspaceId: wsId } = getClient(workspaceId);
  const { data, error } = await client.rpc("voiceup_fc_get_campaign_target_v1", {
    p_workspace_id: wsId,
    p_campaign_id: campaignId
  });
  if (error || !data || typeof data !== "object") {
    throw new Error(error?.message || "fc_campaign_target_load_failed");
  }
  return data as CampaignDailyTargetState;
}

export async function saveCampaignDailyTarget(input: {
  campaignId: string;
  dailyTarget: number;
  expectedRevision?: number;
  workspaceId?: string;
}): Promise<CampaignDailyTargetState> {
  const target = Math.round(Number(input.dailyTarget));
  if (!Number.isFinite(target) || target < 1 || target > 50000) {
    throw new Error("fc_campaign_target_invalid");
  }
  const { client, workspaceId } = getClient(input.workspaceId);
  const { data, error } = await client.rpc("voiceup_fc_set_campaign_target_v1", {
    p_workspace_id: workspaceId,
    p_campaign_id: input.campaignId,
    p_daily_target: target,
    p_expected_revision:
      typeof input.expectedRevision === "number" ? input.expectedRevision : null
  });
  if (error || !data || typeof data !== "object") {
    throw new Error(error?.message || "fc_campaign_target_save_failed");
  }
  return data as CampaignDailyTargetState;
}
