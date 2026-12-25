import { useCallback, useMemo, useRef, useState } from "react";
import { getVoiceupSupabaseClient } from "../../voiceupSupabaseClient";
import { toEngineError } from "../platform/commands";
import { faultSentence, plainFault } from "../platform/fault";
import { createSaasClient, type LicenceState, type Right } from "./client";
import { explain, type SaasKey, type SaasTranslate } from "./copy";
import { createTerritoryBook, type TerritoryBook } from "./RightsEditor";
import type { Category } from "./client";
import type { Locale } from "../ui/copy";
import { categoryName, territoryName } from "./model";

const online = () => typeof navigator === "undefined" || navigator.onLine !== false;
type Client = ReturnType<typeof getVoiceupSupabaseClient>;
/** The same connection; a failed call says why (no connection, not set up here, signed out) instead of "something went wrong". */
function sayingWhy(client: Client): Client {
  const rpc = async (...args: Parameters<Client["rpc"]>) => { const answer = await client.rpc(...args); return answer.error ? { ...answer, error: plainFault({ ...answer.error, status: answer.status }, online()) } : answer; };
  return new Proxy(client, { get(target, key) { if (key === "rpc") return rpc; const value = Reflect.get(target, key, target) as unknown; return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value; } });
}

/** The signed-in connection, or null where the VoiceUp service is not configured. */
export function useSaas() {
  return useMemo(() => {
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
    if (!url || !key) return null;
    const supabase = sayingWhy(getVoiceupSupabaseClient(url, key));
    const client = createSaasClient(supabase);
    return { supabase, client, book: createTerritoryBook(client.territories),
      userId: async () => (await supabase.auth.getSession()).data.session?.user.id };
  }, []);
}
export type Saas = NonNullable<ReturnType<typeof useSaas>>;

/** Runs one action at a time and turns a refusal into a sentence. */
export function useAction(t: SaasTranslate) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string }>();
  const run = useCallback(async (work: () => Promise<unknown>, success?: SaasKey, onRefused?: (code: string) => void) => {
    setBusy(true);
    setMessage(undefined);
    try {
      await work();
      if (success) setMessage({ kind: "ok", text: t(success) });
      return true;
    } catch (error) {
      const e = toEngineError(error);
      setMessage({ kind: "error", text: faultSentence(e.code) ?? explain(e, t) });
      onRefused?.(e.code);
      return false;
    } finally { setBusy(false); }
  }, [t]);
  return { busy, message, run, say: setMessage };
}
export function Message({ value }: { value?: { kind: "ok" | "error"; text: string } }) {
  return value ? <p role={value.kind === "ok" ? "status" : "alert"} className="es-message" data-kind={value.kind}>{value.text}</p> : null;
}

/** The same request keeps its key, so a retry after a lost answer cannot act twice; a changed request gets a new one. */
export function useRequestKey() {
  const last = useRef<{ request: string; key: string }>(undefined);
  return (request: unknown) => {
    const text = JSON.stringify(request);
    if (last.current?.request !== text) last.current = { request: text, key: crypto.randomUUID() };
    return last.current.key;
  };
}

const states: Record<LicenceState, SaasKey> = { pending: "statePending", trial: "stateTrial", active: "stateActive", grace: "stateGrace", expired: "stateExpired", suspended: "stateSuspended", cancelled: "stateCancelled" };
export function StateTag({ state, t }: { state: LicenceState; t: SaasTranslate }) {
  return <span className="es-tag" data-state={state}>{t(states[state])}</span>;
}

export function RightsList({ rights, categories, book, locale, t }: { rights: Right[]; categories: Category[]; book: TerritoryBook; locale: Locale; t: SaasTranslate }) {
  return <ul className="es-right-list">{rights.map((r) => <li key={JSON.stringify([r.territory, r.category])}>
    <span>{territoryName(r.territory, book.names, locale, t("worldwide"))}</span><span aria-hidden="true">·</span><span>{categoryName(categories, r.category, locale, t("allCategories"))}</span>
    {r.exclusive && <b className="es-tag" data-state="exclusive">{t("exclusiveTag")}</b>}</li>)}</ul>;
}
