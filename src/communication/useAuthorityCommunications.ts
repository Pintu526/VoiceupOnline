import { useMemo } from "react";
import { getCurrentWorkspaceId } from "../backend.ts";
import { createAuthorityCommunications } from "../businessOs/authorityCommunications.ts";
import { getVoiceupSupabaseClient } from "../voiceupSupabaseClient.ts";

/** The history of one campaign on VoiceUp's server. Each call finds out by itself whether a server is there. */
export function useAuthorityCommunications(campaignId: string) {
  return useMemo(() => createAuthorityCommunications(async (name, args) => {
    const env = (import.meta as { env?: Record<string, string | undefined> }).env, url = env?.VITE_SUPABASE_URL, key = env?.VITE_SUPABASE_ANON_KEY;
    if (!url || !key) throw new Error("authority_history_backend_unavailable");
    return getVoiceupSupabaseClient(url, key).rpc(name, args);
  }, getCurrentWorkspaceId(), campaignId), [campaignId]);
}
