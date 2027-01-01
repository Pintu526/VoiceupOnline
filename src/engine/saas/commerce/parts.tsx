import { Trouble } from "../ready/Ready";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Star } from "lucide-react";
import { useReturned } from "../returned";
import type { Locale } from "../../ui/copy";
import { toEngineError } from "../../platform/commands";
import { faultSentence } from "../../platform/fault";
import { translateSaas, type SaasTranslate } from "../copy";
import { formatNumber } from "../model";
import { Message, type Saas } from "../shared";
import { createCommerceClient, type CommerceClient, type Contact, type Schedule } from "./client";
import { explainCommerce, translateCommerce, type CommerceKey, type CommerceTranslate } from "./copy";

export interface Commerce { api: CommerceClient; saas: Saas; inst: string; locale: Locale; t: CommerceTranslate; ts: SaasTranslate }
export function useCommerce(saas: Saas, inst: string, locale: Locale): Commerce {
  return useMemo(() => ({ api: createCommerceClient(saas.supabase), saas, inst, locale, t: translateCommerce(locale), ts: translateSaas(locale) }), [saas, inst, locale]);
}

/** Runs one action at a time; a refusal becomes a sentence, and stale data is reloaded by the caller. */
export function useRun(t: CommerceTranslate) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string }>();
  const run = useCallback(async (work: () => Promise<unknown>, done?: CommerceKey, refused?: (code: string) => void) => {
    setBusy(true); setMessage(undefined);
    try { await work(); if (done) setMessage({ kind: "ok", text: t(done) }); return true; }
    catch (error) { const e = toEngineError(error); setMessage({ kind: "error", text: faultSentence(e.code) ?? explainCommerce(e, t) }); refused?.(e.code); return false; }
    finally { setBusy(false); }
  }, [t]);
  return { busy, message, run, say: setMessage };
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<{ code: string; detail?: string }>();
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const turn = latest.current += 1;
    try { const next = await load(); if (turn === latest.current) { setData(next); setError(undefined); } }
    catch (e) { if (turn === latest.current) setError(toEngineError(e)); }
  }, deps);
  useEffect(() => { void reload(); }, [reload]); useReturned(reload);
  return { data, error, reload };
}
export function Loaded<T>({ value, c, children }: { value: { data?: T; error?: { code: string; detail?: string }; reload?: () => Promise<void> }; c: Commerce; children: (data: T) => ReactNode }) {
  if (value.data === undefined) return value.error ? (faultSentence(value.error.code) || value.error.code === "internal_error" ? <Trouble code={value.error.code} locale={c.locale} again={value.reload} /> : <p role="alert">{explainCommerce(value.error, c.t)}</p>) : <p role="status">{c.ts("loading")}</p>;
  return <>{children(value.data)}</>;
}

export function Tabs<K extends string>({ tabs, value, onChange, label, children }: { tabs: readonly (readonly [K, string])[]; value: K; onChange: (key: K) => void; label: string; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [vertical, setVertical] = useState(false);
  useEffect(() => {
    const sync = () => {
      if (!root.current) return;
      setVertical(getComputedStyle(root.current).flexDirection === "column");
    };
    sync();
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 1000px)");
    mq.addEventListener?.("change", sync);
    window.addEventListener("resize", sync);
    return () => { mq.removeEventListener?.("change", sync); window.removeEventListener("resize", sync); };
  }, [tabs.length, value]);
  return <div className="es-tabbed" data-many={tabs.length > 7 || undefined}><div className="es-tabs" role="tablist" aria-label={label} aria-orientation={vertical ? "vertical" : "horizontal"} ref={root}>{tabs.map(([key, text]) => <button key={key} type="button" role="tab" id={`ec-tab-${key}`} aria-controls="ec-panel" aria-selected={value === key} tabIndex={value === key ? 0 : -1} onClick={() => onChange(key)}
    onKeyDown={(e) => {
      const isVert = root.current ? getComputedStyle(root.current).flexDirection === "column" : vertical;
      const idx = tabs.findIndex(([k]) => k === key);
      let targetIdx = -1;
      if (e.key === "Home") targetIdx = 0;
      else if (e.key === "End") targetIdx = tabs.length - 1;
      else if (isVert && (e.key === "ArrowDown" || e.key === "ArrowUp")) targetIdx = (idx + (e.key === "ArrowDown" ? 1 : -1) + tabs.length) % tabs.length;
      else if (!isVert && (e.key === "ArrowRight" || e.key === "ArrowLeft")) targetIdx = (idx + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      if (targetIdx < 0 || !tabs.length) return;
      e.preventDefault();
      const next = tabs[targetIdx][0];
      onChange(next);
      root.current?.querySelector<HTMLElement>(`#ec-tab-${next}`)?.focus();
    }}>{text}</button>)}</div>
    <div role="tabpanel" id="ec-panel" aria-labelledby={`ec-tab-${value}`}>{children}</div></div>;
}

export function Stars({ rating, count, c }: { rating: number | null; count?: number; c: Commerce }) {
  if (rating === null) return null;
  return <span className="ec-stars"><Star size={15} aria-hidden="true" fill="currentColor" /><span aria-label={c.t("stars", { n: formatNumber(rating, c.locale) })}>{formatNumber(rating, c.locale)}</span>{count !== undefined && <small>({formatNumber(count, c.locale)})</small>}</span>;
}

const tag: Record<Locale, string> = { en: "en-IN", hi: "hi-IN", or: "or-IN" };
export const formatMoment = (value: string, locale: Locale, timeZone?: string) => new Intl.DateTimeFormat(tag[locale], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone }).format(new Date(value));
export const formatClock = (value: string, locale: Locale, timeZone: string) => new Intl.DateTimeFormat(tag[locale], { hour: "numeric", minute: "2-digit", timeZone }).format(new Date(value));
/** A time someone must turn up at, on the clock of the service itself, with that clock named. */
export const formatVisit = (value: string, locale: Locale, timeZone: string | null) => timeZone ? `${formatMoment(value, locale, timeZone)} (${zoneName(timeZone, locale)})` : formatMoment(value, locale);
export const formatDay = (value: string, locale: Locale, timeZone?: string) => new Intl.DateTimeFormat(tag[locale], { weekday: "long", day: "numeric", month: "long", timeZone }).format(new Date(value));
export const zoneName = (timeZone: string, locale: Locale) => new Intl.DateTimeFormat(tag[locale], { timeZone, timeZoneName: "long" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? timeZone;
/** Monday is 1, as in the schedule. */
export const weekday = (day: number, locale: Locale) => new Intl.DateTimeFormat(tag[locale], { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, day)));
export const wholeNumber = (text: string, max: number) => /^\d{1,9}$/.test(text.trim()) && Number(text) <= max ? Number(text) : undefined;
export const defaultSchedule: Schedule = { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata", durationMin: 60, bufferMin: 0, capacity: 1, noticeHours: 2, cancelHours: 24, horizonDays: 60, weekly: [1, 2, 3, 4, 5].map((day) => ({ day, from: "10:00", to: "17:00" })) };

export function ContactInputs({ value, onChange, address, c }: { value: Contact; onChange: (value: Contact) => void; address: boolean; c: Commerce }) {
  const field = (key: keyof Contact, required = false, auto?: string, type = "text") => <label>{c.t(key)}<input type={type} required={required} autoComplete={auto} maxLength={key === "note" ? 500 : 160} value={value[key] ?? ""} onChange={(e) => onChange({ ...value, [key]: e.target.value })} /></label>;
  return <fieldset className="ec-contact"><legend>{c.t("yourDetails")}</legend><p className="es-help">{c.t("detailsPrivacy")}</p><div className="es-pair">{field("name", true, "name")}{field("phone", true, "tel", "tel")}</div>
    {address && <><div className="es-pair">{field("line1", true, "address-line1")}{field("line2", false, "address-line2")}</div><div className="es-pair">{field("city", true, "address-level2")}{field("postcode", false, "postal-code")}</div></>}{field("note")}</fieldset>;
}
export const blankContact: Contact = { name: "", phone: "", line1: "", line2: "", city: "", postcode: "", note: "" };
export { Message };
