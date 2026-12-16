import { getVoiceupSupabaseClient } from "../voiceupSupabaseClient.ts";
import { ParticipantNotificationCentre } from "./ParticipantNotificationCentre.tsx";
import type { ParticipantLanguage, RpcCaller } from "./participantNotificationClient.ts";

/** Same environment contract as portalClient.ts: authenticated user session, anon key, no service role in the browser. */
export const supabaseRpc: RpcCaller = (fn, args) => {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const url = env?.VITE_SUPABASE_URL;
  const anonKey = env?.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return Promise.resolve({ data: null, error: { message: "Supabase configuration is unavailable." } });
  }
  return getVoiceupSupabaseClient(url, anonKey).rpc(fn, args);
};

export interface ParticipantNotificationTabProps {
  workspaceId: string;
  campaignId: string;
  language: ParticipantLanguage;
}

/** Drop-in Field Collection tab. Authorisation is enforced by the database (campaign_admin or coordinator only). */
export function ParticipantNotificationTab({ workspaceId, campaignId, language }: ParticipantNotificationTabProps) {
  return <ParticipantNotificationCentre workspaceId={workspaceId} campaignId={campaignId} language={language} rpc={supabaseRpc} />;
}
