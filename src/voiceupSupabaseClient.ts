import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { VOICEUP_AUTH_STORAGE_KEY } from "./authSession.ts";

// These entrypoints capture and clear their callback URL before explicitly
// exchanging the code. All other routes retain Supabase's automatic callback
// handling, including Google redirects back to a campaign.
export function usesManualAuthCallback(pathname: string): boolean {
  return pathname === "/supporter-email-confirmed.html"
    || pathname === "/supporter-reset-password.html";
}

type ClientFactory<T> = (
  url: string,
  anonKey: string,
  options: {
    auth: {
      storageKey: string;
      persistSession: true;
      autoRefreshToken: true;
      detectSessionInUrl: boolean;
      flowType: "pkce";
    };
  }
) => T;

export function createVoiceupClientRegistry<T>(factory: ClientFactory<T>) {
  let entry: { url: string; anonKey: string; client: T } | undefined;
  return (url: string, anonKey: string, pathname: string): T => {
    if (entry) {
      if (entry.url !== url || entry.anonKey !== anonKey) {
        throw new Error("VoiceUp Supabase client configuration changed");
      }
      return entry.client;
    }
    const client = factory(url, anonKey, {
      auth: {
        storageKey: VOICEUP_AUTH_STORAGE_KEY,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: !usesManualAuthCallback(pathname),
        flowType: "pkce"
      }
    });
    entry = { url, anonKey, client };
    return client;
  };
}

const getClient = createVoiceupClientRegistry<SupabaseClient>(createClient);

export function getVoiceupSupabaseClient(url: string, anonKey: string): SupabaseClient {
  const pathname = typeof window === "undefined" ? "" : window.location.pathname;
  return getClient(url, anonKey, pathname);
}
