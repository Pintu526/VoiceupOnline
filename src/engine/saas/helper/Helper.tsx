// Suggestions from a language model: for goods, figures and searches. The answer is a draft that a person reads; nothing is saved by itself.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../businessOs/design/Primitives";
import type { HelperAnswers, HelperInputs, HelperTask, Lang, LeftOut, SearchAnswer, Words } from "../../ai/writing";
import { useDo, useRpcLoad } from "../catalogue/use";
import type { Category } from "../client";
import { Message, type Commerce } from "../commerce/parts";
import { shrinkPicture } from "../media/shrink";
import { categoryName, formatMoney, formatNumber, moneyInput, parseMoney, pathKey } from "../model";
import { helperRefusal, translateHelper, type HelperKey } from "./copy";

interface Setting { tasks: HelperTask[]; monthMinor: number; personDay: number; revision: number | null; spentMinor: number; uses: { task: HelperTask; n: number; failed: number; costMinor: number; practice: number }[] }
interface Allowed { tasks: HelperTask[]; mine: number; personDay: number | null; setting: Setting | null }
type Reply = { connected?: boolean; practice?: boolean; costMinor?: number; answer?: unknown; error?: string };
async function call(c: Commerce, body: Record<string, unknown>): Promise<Reply> {
  const { data, error } = await c.saas.supabase.functions.invoke<Reply>("voiceup-engine-helper", { body: { installationId: c.inst, ...body } });
  if (!error) return data ?? {}; const context = (error as { context?: unknown }).context;
  return context instanceof Response ? await context.json().catch(() => ({ error: "not_available" })) as Reply : { error: "not_available" };
}
/** Whether a company is connected. Successful answers are cached per installation; failures are evicted so Retry can recover. */
const asked = new Map<string, Promise<Reply>>();
const isValidStatus = (r: Reply) => !r.error && typeof r.connected === "boolean";
export const fetchHelperStatus = (
  inst: string,
  invoke: () => Promise<Reply>,
  cache: Map<string, Promise<Reply>> = asked
): Promise<Reply> => {
  const known = cache.get(inst);
  if (known) return known;
  const next = invoke()
    .then((r) => {
      if (!isValidStatus(r) && cache.get(inst) === next) cache.delete(inst);
      return r;
    })
    .catch((): Reply => {
      if (cache.get(inst) === next) cache.delete(inst);
      return { error: "not_available" };
    });
  cache.set(inst, next);
  return next;
};
const status = (c: Commerce) => fetchHelperStatus(c.inst, () => call(c, { task: "status" }));
export function useHelper(c: Commerce) {
  const data = useRpcLoad<Allowed>(c, "market_ai", { p_installation_id: c.inst }), [state, setState] = useState<Reply>(), [checking, setChecking] = useState(false), on = (data.data?.tasks.length ?? 0) > 0 || Boolean(data.data?.setting), t = translateHelper(c.locale), [busy, setBusy] = useState(false), [cost, setCost] = useState<{ minor: number; go: () => void }>(), [problem, setProblem] = useState<string>();
  useEffect(() => {
    let here = true;
    if (on) { setChecking(true); void status(c).then((r) => { if (here) { setState(r); setChecking(false); } }); }
    return () => { here = false; };
  }, [on, c]);
  const retryStatus = () => {
    asked.delete(c.inst);
    setState(undefined);
    setChecking(true);
    void status(c).then((r) => { setState(r); setChecking(false); });
  };
  /** Asks; when it costs something the person sees the most it can be and says yes first. */
  const ask = async <T extends HelperTask>(task: T, input: HelperInputs[T], done: (answer: HelperAnswers[T]) => void, agreedMinor?: number) => {
    setBusy(true); setProblem(undefined); setCost(undefined);
    const r = await call(c, { task, input, key: crypto.randomUUID(), ...(agreedMinor === undefined ? {} : { agreedMinor }) }).catch((): Reply => ({ error: "not_available" })); setBusy(false);
    if (r.costMinor) setCost({ minor: r.costMinor, go: () => void ask(task, input, done, r.costMinor) }); else if (r.answer) done(r.answer as HelperAnswers[T]); else setProblem(t(helperRefusal[r.error ?? ""] ?? "xGeneric"));
  };
  const may = (task: HelperTask) => Boolean(!state?.error && state?.connected && data.data?.tasks.includes(task));
  const asking: ReactNode = <>{cost && <div className="es-message" data-kind="ok" role="status"><p>{t("cost", { m: formatMoney(cost.minor, "INR", c.locale) })}</p><div className="es-actions"><Button variant="primary" onClick={cost.go}>{t("yes")}</Button><Button onClick={() => setCost(undefined)}>{t("no")}</Button></div></div>}<Message value={problem ? { kind: "error", text: problem } : undefined} /></>;
  return { t, data, state, checking, retryStatus, may, ask, busy, asking };
}
const Label = ({ on, c }: { on?: boolean; c: Commerce }) => on ? <span className="es-tag" data-state="pending">{translateHelper(c.locale)("practice")}</span> : null;
function Left({ left, c }: { left: LeftOut[]; c: Commerce }) { const t = translateHelper(c.locale); return left.length ? <ul className="es-help">{left.map((x, i) => <li key={i}>{t(x.why === "claim" || x.why === "number" ? `left_${x.why}` : "left_other", { l: x.language ? t(`l_${x.language}`) : "", f: x.found ?? "" })}</li>)}</ul> : null; }

/** A draft in several languages, read before it is taken. The practice rules cannot translate, so nothing of theirs is taken as Hindi or Odia. */
function Draft({ got, practice, onTake, onDrop, c }: { got: { words: Words; left: LeftOut[] }; practice?: boolean; onTake: (words: Words) => void; onDrop: () => void; c: Commerce }) {
  const t = translateHelper(c.locale), box = useRef<HTMLDivElement>(null); useEffect(() => { box.current?.focus(); }, []);
  const words = practice ? { ...(got.words.en ? { en: got.words.en } : {}) } : got.words, shown = (["en", "hi", "or"] as Lang[]).filter((l) => words[l]);
  return <div className="es-panel" tabIndex={-1} ref={box} role="group" aria-label={t("draft")}><p><strong>{t("draft")}</strong> <Label on={practice} c={c} /></p>{shown.map((l) => <div key={l} lang={l}><h4>{words[l]!.title}</h4><p className="ec-text">{words[l]!.description}</p></div>)}{!shown.length && <p>{t("nothing")}</p>}<Left left={got.left} c={c} /><div className="es-actions"><Button variant="primary" disabled={!shown.length} onClick={() => onTake(words)}>{t("use")}</Button><Button onClick={onDrop}>{t("drop")}</Button></div></div>;
}
/** Beside the listing form. What is taken goes into the form; the seller still presses the button that sends it. */
export function WriteHelp({ form, category, onTake, c }: { form: { title: string; description: string }; category: string; onTake: (words: Words) => void; c: Commerce }) {
  const h = useHelper(c), { t } = h, [got, setGot] = useState<HelperAnswers["write"]>(); if (!h.may("write")) return null;
  return <div className="eh-help"><Button variant="outline" busy={h.busy} disabled={!form.title.trim()} onClick={() => void h.ask("write", { title: form.title.trim(), description: form.description.trim(), category, facts: [] }, setGot)}>{t("suggest")}</Button><p className="es-help">{t("suggestHelp")}</p>{h.asking}{got && <Draft got={got} practice={h.state?.practice} onTake={(w) => { onTake(w); setGot(undefined); }} onDrop={() => setGot(undefined)} c={c} />}</div>;
}
export function TranslateHelp({ listing, onTake, c }: { listing: { title: string; description: string }; onTake: (words: Words) => void; c: Commerce }) {
  const h = useHelper(c), { t } = h, [got, setGot] = useState<HelperAnswers["translate"]>(); if (!h.may("translate")) return null; const from: Lang = /[\u0900-\u097f]/.test(listing.title) ? "hi" : /[\u0b00-\u0b7f]/.test(listing.title) ? "or" : "en";
  return <div className="eh-help"><Button variant="outline" busy={h.busy} onClick={() => void h.ask("translate", { title: listing.title, description: listing.description, from, to: (["en", "hi", "or"] as Lang[]).filter((l) => l !== from) }, setGot)}>{t("t_translate")}</Button>{h.asking}{got && <Draft got={got} practice={h.state?.practice} onTake={(w) => { onTake(w); setGot(undefined); }} onDrop={() => setGot(undefined)} c={c} />}</div>;
}
export function FigureNote({ about, rows, c }: { about: string; rows: { name: string; value: string }[]; c: Commerce }) {
  const h = useHelper(c), { t } = h, [got, setGot] = useState<HelperAnswers["figures"]>(), key = JSON.stringify([about, rows]); useEffect(() => setGot(undefined), [key]);
  if (!h.may("figures") || !rows.length) return null;
  return <div className="eh-help"><Button variant="outline" busy={h.busy} onClick={() => void h.ask("figures", { about, rows: rows.slice(0, 60), language: c.locale }, setGot)}>{t("explain")}</Button>{h.asking}{got && <div role="status" className="es-panel"><Label on={h.state?.practice} c={c} />{got.points.length ? <ul>{got.points.map((p, i) => <li key={i}>{p}</li>)}</ul> : <p>{t("nothing")}</p>}<Left left={got.left} c={c} /></div>}</div>;
}
/** For buyers: a sentence or a picture becomes an ordinary search, which they can then change. */
export function AskShop({ categories, onSearch, keep, c }: { categories: Category[]; onSearch: (x: SearchAnswer) => void; /** What was open and written, when the page turns between phone and wide. */ keep: { open: boolean; question: string }; c: Commerce }) {
  const h = useHelper(c), { t } = h, [question, setQuestion] = useState(keep.question), [unclear, setUnclear] = useState(false), list = categories.filter((x) => x.path.length).slice(0, 200).map((x) => ({ path: pathKey(x.path), name: categoryName(categories, x.path, "en", "") }));
  const done = (x: SearchAnswer) => { const found = Boolean(x.q || x.category); setUnclear(!found); if (found) onSearch(x); };
  if (!h.may("search") && !h.may("picture")) return null;
  return <details className="es-panel ek-fold" open={keep.open || undefined} onToggle={(e) => { keep.open = e.currentTarget.open; }}><summary>{t("ask")}</summary><Label on={h.state?.practice} c={c} />{h.may("search") && <form className="ec-inline" onSubmit={(e) => { e.preventDefault(); void h.ask("search", { question: question.trim(), categories: list }, done); }}><label>{t("ask")}<input required minLength={2} maxLength={300} placeholder={t("askFor")} value={question} onChange={(e) => { keep.question = e.target.value; setQuestion(e.target.value); }} /></label><Button type="submit" variant="primary" busy={h.busy}>{t("find")}</Button></form>}
    {h.may("picture") && <div className="es-form"><label>{t("picture")}<input type="file" accept="image/*" disabled={h.busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void shrinkPicture(file).then((p) => h.ask("picture", { mime: p.mime, base64: p.small ?? p.content, categories: list }, done)).catch(() => setUnclear(true)); }} /></label><p className="es-help">{t("pictureHelp")}</p></div>}{h.asking}{unclear && <p role="status">{t("unclear")}</p>}</details>;
}

const tasks: HelperTask[] = ["write", "translate", "figures", "search", "picture"];
export function HelperTool({ c }: { c: Commerce }) {
  const h = useHelper(c), { t } = h, s = h.data.data?.setting, w = useDo(c, { done: t("done"), refused: (code) => t(helperRefusal[code] ?? "xGeneric"), reload: h.data.reload }), [f, setF] = useState<{ tasks: HelperTask[]; month: string; day: string }>(); if (!s) return null;
  const v = f ?? { tasks: s.tasks, month: moneyInput(s.monthMinor, "INR"), day: String(s.personDay) }, n = (x: number) => formatNumber(x, c.locale);
  return <section className="es-panel"><h2>{t("help")}</h2><p>{t("helpIntro")}</p>{h.state?.error ? <div className="es-message" data-kind="error" role="alert"><p>{t("statusFailed")}</p><div className="es-actions"><Button variant="outline" busy={h.checking} onClick={h.retryStatus}>{t("retry")}</Button></div></div> : h.state && !h.state.connected && <p className="er-notice">{t("off")}</p>}<Label on={h.state?.practice} c={c} /><form className="es-form" onSubmit={(e) => { e.preventDefault(); const monthMinor = parseMoney(v.month || "0", "INR"); void w.run("market_save_ai", { p_installation_id: c.inst, p_input: { tasks: v.tasks, monthMinor: monthMinor ?? -1, personDay: Number(v.day) }, p_expected_revision: s.revision }).then((r) => { if (r) setF(undefined); }); }}>
    {tasks.map((x) => <label key={x} className="es-check"><input type="checkbox" checked={v.tasks.includes(x)} onChange={(e) => setF({ ...v, tasks: e.target.checked ? [...v.tasks, x] : v.tasks.filter((y) => y !== x) })} />{t(`t_${x}`)}</label>)}<div className="es-pair"><label>{t("month")}<input inputMode="decimal" value={v.month} onChange={(e) => setF({ ...v, month: e.target.value })} /></label><label>{t("perDay")}<input inputMode="numeric" required value={v.day} onChange={(e) => setF({ ...v, day: e.target.value })} /></label></div><Message value={w.message} /><Button type="submit" variant="primary" busy={w.busy}>{t("save")}</Button></form>
    <p className="es-help">{t("spent", { m: formatMoney(s.spentMinor, "INR", c.locale) })}</p>{s.uses.length > 0 && <ul className="es-rows">{s.uses.map((u) => <li key={u.task}><div><strong>{t(`t_${u.task}` as HelperKey)}</strong><small>{t("uses", { n: n(u.n), f: n(u.failed) })}</small></div><span>{formatMoney(u.costMinor, "INR", c.locale)}</span></li>)}</ul>}</section>;
}
