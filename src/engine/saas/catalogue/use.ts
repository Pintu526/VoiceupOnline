// One way to call the database and to show what came of it, shared by the newer screens.
import { useCallback, useMemo, useState } from "react";
import { toEngineError } from "../../platform/commands";
import { faultSentence } from "../../platform/fault";
import { useLoad, type Commerce } from "../commerce/parts";

export function useRpc(c: Commerce) { return useCallback(async <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => { const { data, error } = await c.saas.supabase.rpc(`voiceup_engine_${name}`, args); if (error) { const e = toEngineError(error); if (e.status >= 500 && name !== "market_fault") report(c, e.code); throw e; } return data as T; }, [c.saas]); }
/** Tells the marketplace that something broke: where and which kind, never what a person wrote. */
const report = (c: Commerce, code: string) => { const area = /\/(account|seller|provider|admin)\/?$/.exec(location.pathname)?.[1] ?? "home"; void c.saas.supabase.rpc("voiceup_engine_market_fault", { p_installation_id: c.inst, p_area: area, p_code: code.replace(/[^\w.-]/g, "_").slice(0, 60) || "unknown" }).then(() => undefined, () => undefined); };
export interface Told { kind: "ok" | "error"; text: string }
/** Runs one action, reloads, and says how it went. `refused` turns a refusal into a sentence. */
export function useDo(c: Commerce, options: { done: string; refused: (code: string, detail?: string) => string; reload?: () => Promise<void> }) {
  const rpc = useRpc(c), [busy, setBusy] = useState(false), [message, setMessage] = useState<Told>();
  const run = async <T,>(name: string, args: Record<string, unknown>): Promise<T | undefined> => {
    setBusy(true); setMessage(undefined);
    try { const r = await rpc<T>(name, args); await options.reload?.(); setMessage({ kind: "ok", text: options.done }); return r ?? ({} as T); }
    catch (e) { const x = toEngineError(e); if (/_conflict$|_closed$/.test(x.code)) await options.reload?.(); setMessage({ kind: "error", text: faultSentence(x.code) ?? options.refused(x.code, x.detail) }); return undefined; }
    finally { setBusy(false); }
  };
  return { busy, message, run, say: setMessage };
}
export function useRpcLoad<T>(c: Commerce, name: string, args: Record<string, unknown>) { const rpc = useRpc(c), key = JSON.stringify(args); return useLoad(() => rpc<T>(name, JSON.parse(key) as Record<string, unknown>), [rpc, name, key]); }
/** A small list kept only in this browser. Works without storage, just without memory. */
export function useKept<T>(name: string, most: number) {
  const read = () => { try { const v: unknown = JSON.parse(localStorage.getItem(name) ?? "[]"); return Array.isArray(v) ? (v as T[]).slice(0, most) : []; } catch { return []; } };
  const [rows, setRows] = useState<T[]>(read);
  return useMemo(() => ({ rows, put: (row: T, same: (a: T, b: T) => boolean) => { const next = [row, ...read().filter((x) => !same(x, row))].slice(0, most); try { localStorage.setItem(name, JSON.stringify(next)); } catch { /* not kept */ } setRows(next); }, clear: () => { try { localStorage.removeItem(name); } catch { /* nothing kept */ } setRows([]); } }), [rows, name, most]);
}
