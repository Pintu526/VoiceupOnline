// Figures by any choice, a board of kept reports, lines to watch, how things are running, and changing many goods at once.
import { ReportTime } from "../rules/Rules";
import { FigureNote } from "../helper/Helper";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Mic } from "lucide-react";
import { Button } from "../../../businessOs/design/Primitives";
import { useDo, useRpc, useRpcLoad } from "../catalogue/use";
import type { Category, ManagedListing, Path } from "../client";
import { download, toCsv } from "../commerce/csv";
import { formatMoment, Loaded, Message, type Commerce } from "../commerce/parts";
import { categoryName, formatDate, formatMoney, formatNumber, parseMoney, pathKey, territoryName } from "../model";
import type { Saas } from "../shared";
import type { Locale } from "../../ui/copy";
import { insightRefusal, translateInsight, type InsightKey } from "./copy";
import "./insight.css";

const measures = ["sales", "orders", "average", "buyers", "new_buyers", "visits", "conversion", "looks", "cancelled", "returned", "refunded", "commission", "rating", "requests"] as const, groups = ["none", "day", "week", "month", "category", "listing", "seller", "place", "kind", "status"] as const;
type Measure = typeof measures[number]; type Group = typeof groups[number];
interface Ask { measure: Measure; by?: Group; days?: number; compare?: boolean; category?: string[]; territory?: string[] }
interface Figure { measure: Measure; by: Group; from: string; to: string; currency: string | null; total: number | null; before: number | null; rows: { key: string | null; value: number | null; name?: string | null; before?: number }[]; earlier: { key: string; value: number }[] }
const overTime = (g?: Group) => g === "day" || g === "week" || g === "month";
/** The same rules as the database, so that a choice which cannot work is not offered. */
const fits = (m: Measure, g: Group, own: boolean) => !((m === "visits" || m === "conversion") && !(g === "none" || overTime(g))) && !(m === "looks" && (g === "place" || g === "status")) && !(m === "requests" && ["seller", "listing", "kind"].includes(g)) && !(own && g === "seller");
const useInsight = (c: Commerce, reload?: () => Promise<void>) => { const t = translateInsight(c.locale); return { t, n: (x: number) => formatNumber(x, c.locale), ...useDo(c, { done: t("done"), refused: (code, detail) => t(insightRefusal[code] ?? "xGeneric", { x: detail ?? "" }), reload }) }; };

function useWords(categories: Category[], c: Commerce) {
  const t = translateInsight(c.locale), [, named] = useState(0);
  return { value: (f: Pick<Figure, "currency">, v: number | null) => v === null ? t("none") : f.currency ? formatMoney(v, f.currency, c.locale) : formatNumber(v, c.locale),
    label: (g: Group, r: { key: string | null; name?: string | null }) => r.key === null ? t("unknown") : overTime(g) ? g === "month" ? new Intl.DateTimeFormat(`${c.locale}-IN`, { month: "short", year: "numeric" }).format(new Date(`${r.key}T12:00`)) : formatDate(r.key, c.locale) : g === "category" ? categoryName(categories, r.key.split("/"), c.locale, r.key) : g === "place" ? territoryName(r.key.split("/"), c.saas.book.names, c.locale, r.key) : g === "kind" ? t(r.key === "service" ? "service" : "product") : g === "status" ? c.ts(({ placed: "stPlaced", accepted: "stAccepted", fulfilled: "stFulfilled", completed: "stCompleted", cancelled: "stateCancelled", open: "stOpen", awarded: "stAwarded" } as const)[r.key as "placed"] ?? "stOpen") : r.name ?? r.key,
    learn: (f: Figure) => { if (f.by === "place") void c.saas.book.resolve(f.rows.flatMap((r) => r.key ? [r.key.split("/")] : [])).then(() => named((x) => x + 1)); } };
}
function Change({ f, c }: { f: Figure; c: Commerce }) {
  const t = translateInsight(c.locale); if (f.before === null || f.total === null) return null;
  const p = f.before ? Math.round((f.total - f.before) / f.before * 100) : null;
  return <span className="ei-change">{p === null ? "" : p > 0 ? `▲ ${t("up", { p: formatNumber(p, c.locale) })}` : p < 0 ? `▼ ${t("down", { p: formatNumber(-p, c.locale) })}` : t("same")}</span>;
}
const day = (at: number) => new Date(at + 19800000).toISOString().slice(0, 10); // the day in India, as the database counts it
/** Days, weeks and months without anything are part of the picture too. */
function whole(g: Group, rows: { key: string | null; value: number | null }[], from: number, to: number) {
  const known = new Map(rows.map((r) => [r.key, r.value])), keys: string[] = [];
  for (let at = from; at < to; at += 864e5) { const d = day(at), x = new Date(`${d}T00:00Z`); if (g === "week") x.setUTCDate(x.getUTCDate() - (x.getUTCDay() + 6) % 7); if (g === "month") x.setUTCDate(1); const key = x.toISOString().slice(0, 10); if (keys[keys.length - 1] !== key) keys.push(key); }
  return keys.map((key) => ({ key, value: known.get(key) ?? 0 }));
}
/** One figure: the number, how it changed, and its parts as bars. The same numbers are always there as a table. */
function FigureView({ f, categories, c }: { f: Figure; categories: Category[]; c: Commerce }) {
  const t = translateInsight(c.locale), w = useWords(categories, c), time = overTime(f.by); useEffect(() => w.learn(f), [f]);
  const from = Date.parse(f.from), to = Date.parse(f.to), line = time ? whole(f.by, f.rows, from, to) : [], past = f.earlier.length ? whole(f.by, f.earlier, 2 * from - to, from) : [];
  const most = Math.max(1, ...f.rows.map((r) => r.value ?? 0), ...f.rows.map((r) => r.before ?? 0), ...f.earlier.map((r) => r.value));
  return <div className="ei-figure"><p className="ei-total"><strong>{w.value(f, f.total)}</strong><Change f={f} c={c} />{f.before !== null && <small>{t("before", { v: w.value(f, f.before) })}</small>}</p>
    {f.by !== "none" && (!f.rows.length ? <p className="er-notice">{t("empty")}</p> : time ? <figure className="ei-time"><ol aria-hidden="true">{line.map((r, i) => <li key={r.key}><i style={{ blockSize: `${(r.value ?? 0) / most * 100}%` }} title={`${w.label(f.by, r)}: ${w.value(f, r.value)}`} />{(past[i]?.value ?? 0) > 0 && <b style={{ insetBlockEnd: `${past[i].value / most * 100}%` }} title={`${t("earlier")}: ${w.value(f, past[i].value)}`} />}</li>)}</ol><figcaption><span>{w.label(f.by, line[0])}</span>{line.length > 1 && <span>{w.label(f.by, line[line.length - 1])}</span>}</figcaption></figure>
      : <ul className="ei-bars">{f.rows.slice(0, 12).map((r) => <li key={r.key ?? "–"}><span>{w.label(f.by, r)}</span><span className="ei-bar" aria-hidden="true"><i style={{ inlineSize: `${(r.value ?? 0) / most * 100}%` }} />{r.before !== undefined && <b style={{ insetInlineStart: `${r.before / most * 100}%` }} />}</span><strong>{w.value(f, r.value)}</strong></li>)}</ul>)}
    {f.rows.length > 1 && <details className="ec-tool"><summary>{t("table")}</summary><div className="ec-scroll" tabIndex={0} role="region" aria-label={t("table")}><table><thead><tr><th scope="col">{t(`g_${f.by}`)}</th><th scope="col">{t(`m_${f.measure}`)}</th>{f.rows.some((r) => r.before !== undefined) && <th scope="col">{t("earlier")}</th>}</tr></thead><tbody>{f.rows.map((r) => <tr key={r.key ?? "–"}><th scope="row">{w.label(f.by, r)}</th><td>{w.value(f, r.value)}</td>{r.before !== undefined && <td>{w.value(f, r.before)}</td>}</tr>)}</tbody></table></div></details>}</div>;
}
function useFigure(ask: Ask, own: boolean, c: Commerce) { return useRpcLoad<Figure>(c, "market_figures", { p_installation_id: c.inst, p_input: ask, p_own: own }); }
function Card({ name, ask, own, categories, tools, c }: { name: string; ask: Ask; own: boolean; categories: Category[]; tools?: ReactNode; c: Commerce }) {
  const f = useFigure(ask, own, c), t = translateInsight(c.locale); return <li className="es-panel"><header><h3>{name}</h3>{tools}</header><small>{t(`m_${ask.measure}`)} · {t("lastDays", { n: formatNumber(ask.days ?? 30, c.locale) })}</small><Loaded value={f} c={c}>{(x) => <FigureView f={x} categories={categories} c={c} />}</Loaded></li>;
}
interface Kept { reports: { reportId: string; name: string; input: Ask; shared: boolean; mine: boolean }[]; watches: { watchId: string; name: string; input: Ask; test: "below" | "above" | "falls" | "rises"; value: number; hit: boolean; lastValue: number | null }[] }
/** For a seller (`own`) or the marketplace. */
export function FigureTool({ own, categories, c }: { own: boolean; categories: Category[]; c: Commerce }) {
  const kept = useRpcLoad<Kept>(c, "market_reports", { p_installation_id: c.inst, p_own: own }), w = useInsight(c, kept.reload), { t, n } = w, at = { p_installation_id: c.inst, p_own: own };
  const [ask, setAsk] = useState<Ask>({ measure: "sales", by: "day", days: 30, compare: true }), [name, setName] = useState(""), [shared, setShared] = useState(false), figure = useFigure(ask, own, c), words = useWords(categories, c);
  const choose = (x: Partial<Ask>) => { const next = { ...ask, ...x }; if (!fits(next.measure, next.by ?? "none", own)) next.by = "none"; setAsk(next); };
  const offered = measures.filter((m) => !(own && (m === "requests" || m === "commission" || m === "visits" || m === "conversion")));
  return <section className="ei-tool"><h2>{t("title")}</h2><Message value={w.message} />{(kept.data?.reports.length ?? 0) > 0 && <><h3>{t("board")}</h3><ul className="ei-board">{kept.data!.reports.map((r) => <Card key={r.reportId} name={r.name} ask={r.input} own={own} categories={categories} c={c} tools={r.mine && <><ReportTime reportId={r.reportId} name={r.name} c={c} /><Button busy={w.busy} aria-label={`${t("remove")}: ${r.name}`} onClick={() => void w.run("market_save_report", { ...at, p_report_id: r.reportId, p_input: null })}>{t("remove")}</Button></>} />)}</ul></>}
    <div className="es-panel"><div className="es-form ei-choose"><div className="es-pair"><label>{t("what")}<select value={ask.measure} onChange={(e) => choose({ measure: e.target.value as Measure })}>{offered.map((m) => <option key={m} value={m}>{t(`m_${m}`)}</option>)}</select></label><label>{t("by")}<select value={ask.by} onChange={(e) => choose({ by: e.target.value as Group })}>{groups.filter((g) => fits(ask.measure, g, own)).map((g) => <option key={g} value={g}>{t(`g_${g}`)}</option>)}</select></label><label>{t("period")}<select value={ask.days} onChange={(e) => choose({ days: Number(e.target.value) })}>{[7, 30, 90, 365].map((d) => <option key={d} value={d}>{t("lastDays", { n: n(d) })}</option>)}</select></label></div><label className="es-check"><input type="checkbox" checked={Boolean(ask.compare)} onChange={(e) => choose({ compare: e.target.checked })} />{t("compare")}</label></div>
      <Loaded value={figure} c={c}>{(f) => <><FigureView f={f} categories={categories} c={c} /><FigureNote about={`${t(`m_${f.measure}`)}, ${t("lastDays", { n: n(ask.days ?? 30) })}`} rows={f.rows.filter((r) => r.value !== null).map((r) => ({ name: words.label(f.by, r), value: f.currency ? formatMoney(r.value ?? 0, f.currency, c.locale) : n(r.value ?? 0) }))} c={c} /><div className="es-actions">{f.rows.length > 0 && <Button variant="outline" onClick={() => download(`${ask.measure}.csv`, toCsv([[t(`g_${f.by}`), t(`m_${f.measure}`), ...(f.currency ? ["currency"] : [])], ...f.rows.map((r) => [words.label(f.by, r), f.currency ? (r.value ?? 0) / 100 : r.value ?? "", ...(f.currency ? [f.currency] : [])])]))}>{t("csv")}</Button>}<Button variant="outline" onClick={() => print()}>{t("print")}</Button></div></>}</Loaded>{(ask.measure === "visits" || ask.measure === "conversion") && <p className="es-help">{t("noVisitors")}</p>}
      <form className="es-form ei-keep" onSubmit={(e) => { e.preventDefault(); void w.run("market_save_report", { ...at, p_report_id: null, p_input: { name, input: ask, shared: shared && !own } }).then((r) => { if (r) setName(""); }); }}><label>{t("name")}<input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>{!own && <label className="es-check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />{t("share")}</label>}<Button type="submit" variant="primary" busy={w.busy}>{t("keep")}</Button></form></div>
    <Watches own={own} kept={kept.data} offered={offered} w={w} c={c} /></section>;
}
function Watches({ own, kept, offered, w, c }: { own: boolean; kept?: Kept; offered: readonly Measure[]; w: ReturnType<typeof useInsight>; c: Commerce }) {
  const { t, n } = w, at = { p_installation_id: c.inst, p_own: own }, [f, setF] = useState({ measure: "sales" as Measure, days: 7, test: "falls" as Kept["watches"][number]["test"], value: "20" }), money = (m: Measure) => ["sales", "average", "refunded", "commission"].includes(m), share = (x: string) => x === "falls" || x === "rises";
  const shown = (x: Kept["watches"][number]) => share(x.test) ? `${n(x.value)}%` : money(x.input.measure) ? formatMoney(x.value, "INR", c.locale) : n(x.value);
  return <details className="es-panel"><summary>{t("watch")}</summary>{(kept?.watches.length ?? 0) > 0 && <ul className="es-rows">{kept!.watches.map((x) => <li key={x.watchId}><div><strong>{t("watching", { m: t(`m_${x.input.measure}`), n: n(x.input.days ?? 30), t: t(`w_${x.test}`), v: shown(x) })}</strong>{x.hit && <small><span className="es-tag" data-state="pending">{t("passed")}</span></small>}</div><Button busy={w.busy} aria-label={`${t("remove")}: ${x.name}`} onClick={() => void w.run("market_save_watch", { ...at, p_watch_id: x.watchId, p_input: null })}>{t("remove")}</Button></li>)}</ul>}
    <form className="es-form" onSubmit={(e) => { e.preventDefault(); const value = !share(f.test) && money(f.measure) ? parseMoney(f.value, "INR") : Number(f.value); void w.run("market_save_watch", { ...at, p_watch_id: null, p_input: { name: `${t(`m_${f.measure}`)}, ${t("lastDays", { n: n(f.days) })}`, input: { measure: f.measure, days: f.days }, test: f.test, value: value ?? -1 } }); }}><div className="es-pair"><label>{t("what")}<select value={f.measure} onChange={(e) => setF({ ...f, measure: e.target.value as Measure })}>{offered.map((m) => <option key={m} value={m}>{t(`m_${m}`)}</option>)}</select></label><label>{t("period")}<select value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })}>{[1, 7, 30].map((d) => <option key={d} value={d}>{t("lastDays", { n: n(d) })}</option>)}</select></label><label>{t("when")}<select value={f.test} onChange={(e) => setF({ ...f, test: e.target.value as typeof f.test })}>{(["falls", "rises", "below", "above"] as const).map((x) => <option key={x} value={x}>{t(`w_${x}`)}</option>)}</select></label><label>{t("line")}{!share(f.test) && money(f.measure) && " (INR)"}<input required inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></label></div><Button type="submit" variant="outline" busy={w.busy}>{t("addWatch")}</Button></form></details>;
}

// ---------------------------------------------------------------- how things are running
interface Work { work: string; at: string; goodAt: string | null; failed: number; problem?: string | null; ms?: number }
interface Health { work: Work[]; waiting: Record<string, { n: number; since: string | null }>; failed: Record<string, number>; faults: { area: string; code: string; n: number; at: string }[] }
const WorkList = ({ work, c }: { work: Work[]; c: { locale: Locale } }) => { const t = translateInsight(c.locale); return work.length ? <ul className="es-rows">{work.map((w) => <li key={w.work}><div><strong>{t(`k_${w.work}` as InsightKey)}</strong><small>{t("ran", { d: formatMoment(w.at, c.locale) })}{w.problem && ` · ${w.problem}`}</small></div>{w.failed > 0 && <span className="es-tag" data-state="expired">{t("bad", { n: formatNumber(w.failed, c.locale) })}</span>}</li>)}</ul> : <p className="es-help">{t("notRun")}</p>; };
export function HealthTool({ c }: { c: Commerce }) {
  const data = useRpcLoad<Health>(c, "market_health", { p_installation_id: c.inst }), t = translateInsight(c.locale), n = (x: number) => formatNumber(x, c.locale);
  return <details className="es-panel"><summary>{t("health")}</summary><Loaded value={data} c={c}>{(h) => { const waiting = Object.entries(h.waiting).filter(([, x]) => x.n), failed = Object.entries(h.failed).filter(([, x]) => x); return <>{!waiting.length && !failed.length && !h.faults.length && <p className="es-message" data-kind="ok">{t("good")}</p>}
    {waiting.length > 0 && <><h3>{t("waits")}</h3><ul className="es-rows">{waiting.map(([k, x]) => <li key={k}><div><strong>{t(`h_${k}` as InsightKey)}</strong><small>{t("since", { n: n(x.n), d: x.since ? formatMoment(x.since, c.locale) : "–" })}</small></div></li>)}</ul></>}{failed.length > 0 && <><h3>{t("failed")}</h3><ul className="es-rows">{failed.map(([k, x]) => <li key={k}><div><strong>{t(`h_${k}` as InsightKey)}</strong></div><span className="es-tag" data-state="expired">{n(x)}</span></li>)}</ul></>}
    <h3>{t("timed")}</h3><WorkList work={h.work} c={c} />{h.faults.length > 0 && <><h3>{t("faults")}</h3><ul className="es-rows">{h.faults.map((f) => <li key={f.area + f.code}><div><strong>{f.code}</strong><small>{f.area} · {formatMoment(f.at, c.locale)}</small></div><span>{n(f.n)}</span></li>)}</ul></>}</>; }}</Loaded></details>;
}
/** For VoiceUp itself, in Engine administration. */
export function PlatformHealth({ saas, locale }: { saas: Saas; locale: Locale }) {
  const t = translateInsight(locale), n = (x: number) => formatNumber(x, locale), [h, setH] = useState<{ writesAMinute: number; size: number; work: Work[]; counts: Record<string, number> }>(), [most, setMost] = useState("");
  const load = async (args = {}) => { const { data } = await saas.supabase.rpc("voiceup_engine_platform_health", args); if (data) { setH(data as typeof h); setMost(String((data as { writesAMinute: number }).writesAMinute)); } }; useEffect(() => { void load(); }, [saas]);
  return h ? <details className="es-panel"><summary>{t("pTitle")}</summary><dl className="es-usage">{([["marketplaces", n(h.counts.marketplaces)], ["ordersDay", n(h.counts.orders)], ["queue", n(h.counts.messagesWaiting)], ["toCheck", n(h.counts.paymentsToCheck)], ["size", `${n(Math.round(h.size / 1048576))} MB`]] as [InsightKey, string][]).map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{v}</dd></div>)}</dl><h3>{t("timed")}</h3><WorkList work={h.work} c={{ locale }} />
    <form className="es-form" onSubmit={(e) => { e.preventDefault(); void load({ p_writes_a_minute: Number(most) }); }}><label>{t("speed")}<input type="number" min={30} max={100000} required value={most} onChange={(e) => setMost(e.target.value)} /></label><Button type="submit" variant="outline">{t("save")}</Button></form></details> : null;
}

// ---------------------------------------------------------------- many goods at once
export function ManyTool({ rows, categories, onChanged, c }: { rows: ManagedListing[]; categories: Category[]; onChanged: () => Promise<void>; c: Commerce }) {
  const w = useInsight(c, onChanged), { t, n } = w, goods = rows.filter((l) => l.mine !== false && (l.status === "published" || l.status === "pending")), blank = { stock: "", returnDays: "", minQuantity: "", category: "", addWords: "", withdraw: false }, [picked, setPicked] = useState<string[]>([]), [f, setF] = useState(blank);
  if (goods.length < 2) return null;
  const change = { ...(f.stock ? { stock: Number(f.stock) } : {}), ...(f.returnDays ? { returnDays: Number(f.returnDays) } : {}), ...(f.minQuantity ? { minQuantity: Number(f.minQuantity) } : {}), ...(f.category ? { category: f.category.split("/") as Path } : {}), ...(f.addWords.trim() ? { addWords: f.addWords.trim() } : {}), ...(f.withdraw ? { withdraw: true } : {}) };
  const num = (k: "stock" | "returnDays" | "minQuantity", label: InsightKey) => <label>{t(label)}<input type="number" min={k === "minQuantity" ? 1 : 0} max={k === "returnDays" ? 90 : 1000000} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  return <details className="ec-tool"><summary>{t("many")}</summary><form className="es-form" onSubmit={(e) => { e.preventDefault(); void w.run("market_bulk_change", { p_installation_id: c.inst, p_listings: goods.filter((l) => picked.includes(l.listingId)).map((l) => ({ listingId: l.listingId, revision: l.revision })), p_change: change }).then((r) => { if (r) { setPicked([]); setF(blank); } }); }}><p className="es-help">{t("manyHelp")}</p><fieldset className="ec-options"><legend>{t("many")}</legend>{goods.map((l) => <label key={l.listingId}><input type="checkbox" checked={picked.includes(l.listingId)} onChange={(e) => setPicked(e.target.checked ? [...picked, l.listingId] : picked.filter((x) => x !== l.listingId))} />{l.title}</label>)}</fieldset>
    <div className="es-pair">{num("stock", "c_stock")}{num("returnDays", "c_return")}{num("minQuantity", "c_least")}<label>{c.ts("category")}<select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">{t("keepAs")}</option>{categories.filter((x) => x.path.length).map((x) => <option key={pathKey(x.path)} value={pathKey(x.path)}>{categoryName(categories, x.path, c.locale, "")}</option>)}</select></label></div><label>{t("c_words")}<textarea rows={2} maxLength={1000} value={f.addWords} onChange={(e) => setF({ ...f, addWords: e.target.value })} /></label><label className="es-check"><input type="checkbox" checked={f.withdraw} onChange={(e) => setF({ ...f, withdraw: e.target.checked })} />{t("c_out")}</label>{(f.category || f.addWords) && <p className="es-help">{t("again")}</p>}
    <Message value={w.message} /><Button type="submit" variant="primary" busy={w.busy} disabled={!picked.length || !Object.keys(change).length}>{t("change", { n: n(picked.length) })}</Button></form></details>;
}

// ---------------------------------------------------------------- small helpers of the shop
const counted = new Set<string>();
/** Counts one visit, or one look at an offer, once for each time the site is opened. No person is written down. */
export function useCounted(c: Commerce, listing?: string) { const rpc = useRpc(c); useEffect(() => { const key = `${c.inst}:${listing ?? ""}`; if (counted.has(key)) return; counted.add(key); void rpc("market_count_visit", { p_installation_id: c.inst, p_listing_id: listing ?? null }).catch(() => undefined); }, [c.inst, listing, rpc]); }
interface Heard { lang: string; interimResults: boolean; start(): void; stop(): void; onresult: ((e: { results: { transcript: string }[][] }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null }
/** Only where the browser can turn speech into words. */
export function SpeakButton({ onWords, locale }: { onWords: (words: string) => void; locale: Locale }) {
  const t = translateInsight(locale), [on, setOn] = useState(false), live = useRef<Heard>(undefined), g = window as unknown as Record<string, (new () => Heard) | undefined>, Kind = g.SpeechRecognition ?? g.webkitSpeechRecognition; useEffect(() => () => live.current?.stop(), []);
  if (!Kind) return null;
  const start = () => { if (on) { live.current?.stop(); return; } const x = new Kind(); live.current = x; x.lang = `${locale}-IN`; x.interimResults = false; x.onresult = (e) => { const said = e.results[0]?.[0]?.transcript?.trim(); if (said) onWords(said.slice(0, 100)); }; x.onend = x.onerror = () => setOn(false); try { x.start(); setOn(true); } catch { setOn(false); } };
  return <button type="button" className="ei-speak" aria-pressed={on} title={t("speakNote")} onClick={start}><Mic size={18} aria-hidden="true" /><span className="ec-sr">{t(on ? "hearing" : "speak")}</span></button>;
}
/** News on this device while a VoiceUp page is open in the background. Asked for by the person, kept on the device. */
export function useDeviceNews(unread: number | undefined, title: string, reload: () => Promise<void>, locale: Locale) {
  const t = translateInsight(locale), key = "voiceup-engine-alerts", read = () => { try { return localStorage.getItem(key) === "1" && typeof Notification !== "undefined" && Notification.permission === "granted"; } catch { return false; } }, [on, setOn] = useState(read), [no, setNo] = useState(false), last = useRef(unread);
  useEffect(() => { if (!on) return; const timer = setInterval(() => void reload(), 60000); return () => clearInterval(timer); }, [on, reload]);
  useEffect(() => { if (on && unread !== undefined && last.current !== undefined && unread > last.current && document.visibilityState === "hidden") new Notification(title, { body: t("newNews", { n: formatNumber(unread, locale) }), tag: "voiceup-engine" }); last.current = unread; }, [unread, on]);
  const toggle = async (want: boolean) => { setNo(false); if (want && (typeof Notification === "undefined" || await Notification.requestPermission() !== "granted")) { setNo(true); return; } try { localStorage.setItem(key, want ? "1" : ""); } catch { /* only for this visit */ } setOn(want); };
  return <><label className="es-check"><input type="checkbox" checked={on} onChange={(e) => void toggle(e.target.checked)} />{t("alerts")}</label>{no && <p role="alert" className="es-help">{t("alertsNo")}</p>}</>;
}
