// Decides where owner drafts live for this session and loads the account's drafts (R2).
import { useCallback, useEffect, useMemo, useState } from "react";
import { getVoiceupSupabaseClient } from "../../voiceupSupabaseClient";
import { createEnginePlatformClient } from "../platform/client";
import { toEngineError } from "../platform/commands";
import { loadAccountDrafts, type AccountDraft } from "./accountDrafts";

export type OwnerPlatform = ReturnType<typeof createEnginePlatformClient>;
export interface OwnerAccount {
  /** checking: still deciding; on: drafts are saved to the account; off: browser only; error: account unreachable. */
  status: "checking" | "on" | "off" | "error";
  drafts: AccountDraft[];
  unreadable: string[];
  platform?: OwnerPlatform;
  refresh: () => Promise<void>;
}

export function useOwnerAccount(): OwnerAccount {
  const connection = useMemo(() => {
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
    if (!url || !key) return null;
    const supabase = getVoiceupSupabaseClient(url, key);
    return { supabase, platform: createEnginePlatformClient(supabase) };
  }, []);
  const [state, setState] = useState<Omit<OwnerAccount, "refresh">>({ status: connection ? "checking" : "off", drafts: [], unreadable: [] });
  const refresh = useCallback(async () => {
    if (!connection) return;
    try {
      const { data } = await connection.supabase.auth.getSession();
      if (!data.session) { setState({ status: "off", drafts: [], unreadable: [] }); return; }
      const { drafts, unreadable } = await loadAccountDrafts(connection.platform);
      setState({ status: "on", drafts, unreadable, platform: connection.platform });
    } catch (error) {
      const e = toEngineError(error);
      // Not an Engine administrator: drafts stay in this browser, as before.
      setState(e.status === 401 || e.status === 403 ? { status: "off", drafts: [], unreadable: [] }
        : { status: "error", drafts: [], unreadable: [] });
    }
  }, [connection]);
  useEffect(() => { void refresh(); }, [refresh]);
  return { ...state, refresh };
}
