// The marketplace owner's automations: a list, an editor that only offers what the kernel allows, a trial run and the history.
import { useMemo, useState, type FormEvent } from "react";
import { Redo2, Trash2, Undo2 } from "lucide-react";
import { Button } from "../../../businessOs/design/Primitives";
import { actionFits, actions, events, roleFits, roles, simulate, validateWorkflow, type ActionKey, type EventKey, type Facts, type Role, type Step, type Value, type Workflow } from "../../workflow/kernel";
import { workflowTemplates } from "../../workflow/templates";
import { formatMoment, Loaded, useLoad, useRun, type Commerce } from "../commerce/parts";
import { download } from "../commerce/csv";
import { formatNumber, moneyInput, parseMoney } from "../model";
import { Message } from "../shared";
import { createAutomationClient, type RunRow, type WorkflowRow } from "./client";
import { templateNames, translateAutomation, type AutomationKey, type AutomationTranslate } from "./copy";
import { addStep, blankTest, edited, readChecks, redone, removeStep, statuses, undone, writeChecks, type Edits, type Test } from "./draft";

const keysOf = <K extends string>(o: Record<K, unknown>) => Object.keys(o) as K[];
const fieldsOf = (event: EventKey) => Object.keys(events[event]);
const isMoney = (field: string) => field.endsWith("Minor");
function useAutomation(c: Commerce) { return useMemo(() => ({ api: createAutomationClient(c.saas.supabase, c.inst), t: translateAutomation(c.locale) }), [c]); }

export function AutomationTool({ c }: { c: Commerce }) {
  const { api, t } = useAutomation(c), { locale } = c;
  const list = useLoad(() => api.list(), [api]);
  const [open, setOpen] = useState<{ draft: Workflow; row?: WorkflowRow }>();
  const [seen, setSeen] = useState<WorkflowRow>();
  const [template, setTemplate] = useState("");
  const action = useRun(c.t);
  const [note, setNote] = useState<string>();
  if (open) return <Editor key={open.row?.workflowId ?? open.draft.key} start={open.draft} t={t} c={c} onClose={() => setOpen(undefined)} onSave={async (w) => { await api.save(w, open.row?.revision ?? null); setOpen(undefined); setNote(t("saved")); await list.reload(); }} />;
  if (seen) return <Activity row={seen} c={c} onClose={() => { setSeen(undefined); void list.reload(); }} />;
  const free = (key: string) => { const used = new Set(list.data?.map((w) => w.key)); if (!used.has(key)) return key; let n = 2; while (used.has(`${key}-${n}`)) n += 1; return `${key}-${n}`; };
  async function openFile(file?: File) {
    try { const w: unknown = JSON.parse(file && file.size < 2e5 ? await file.text() : ""); if (validateWorkflow(w).length) throw new Error("invalid"); setOpen({ draft: { ...(w as Workflow), key: free((w as Workflow).key) } }); }
    catch { action.say({ kind: "error", text: t("badFile") }); }
  }
  return <section><h2>{t("tab")}</h2><p>{t("intro")}</p>{note && <p className="es-message" data-kind="ok" role="status">{note}</p>}<Message value={action.message} />
    <Loaded value={list} c={c}>{(rows) => rows.length ? <ul className="es-rows">{rows.map((w) => <li key={w.workflowId}><div><strong>{w.name}</strong><small>{t(`e_${w.definition.trigger.event}`)} · {t("version", { n: formatNumber(w.latestVersion, locale) })}{(w.runs.failed ?? 0) > 0 && ` · ${t("q_failed")}: ${formatNumber(w.runs.failed!, locale)}`}</small></div>
      <span className="es-tag" data-state={w.liveVersion ? "active" : undefined}>{w.liveVersion ? t("on", { n: formatNumber(w.liveVersion, locale) }) : t("off")}</span>
      {w.liveVersion !== w.latestVersion && <Button variant="primary" busy={action.busy} aria-label={`${t("turnOn", { n: formatNumber(w.latestVersion, locale) })}: ${w.name}`} onClick={() => void action.run(async () => { await api.set(w, w.latestVersion); await list.reload(); }, "saved", () => void list.reload())}>{t("turnOn", { n: formatNumber(w.latestVersion, locale) })}</Button>}
      {w.liveVersion !== null && <Button variant="outline" busy={action.busy} aria-label={`${t("turnOff")}: ${w.name}`} onClick={() => void action.run(async () => { await api.set(w, null); await list.reload(); }, "saved", () => void list.reload())}>{t("turnOff")}</Button>}
      <Button variant="outline" aria-label={`${t("edit")}: ${w.name}`} onClick={() => { setNote(undefined); setOpen({ draft: w.definition, row: w }); }}>{t("edit")}</Button><Button aria-label={`${t("activity")}: ${w.name}`} onClick={() => setSeen(w)}>{t("activity")}</Button>
      {w.versions.length > 1 && <details className="ec-tool"><summary>{t("older")}</summary><div className="es-actions">{w.versions.slice(1, 11).map((v) => <Button key={v.version} variant="outline" onClick={() => void action.run(async () => setOpen({ draft: await api.version(w.workflowId, v.version), row: w }))}>{t("version", { n: formatNumber(v.version, locale) })}</Button>)}</div></details>}</li>)}</ul> : <p className="er-notice">{t("none")}</p>}</Loaded>
    <form className="es-form es-panel" onSubmit={(e: FormEvent) => { e.preventDefault(); const w = workflowTemplates.find((x) => x.key === template); if (w) { setNote(undefined); setOpen({ draft: { ...structuredClone(w), key: free(w.key), name: t(templateNames[w.key]) } }); } }}>
      <div className="es-pair"><label>{t("start")}<select required value={template} onChange={(e) => setTemplate(e.target.value)}><option value="">{t("choose")}</option>{workflowTemplates.map((w) => <option key={w.key} value={w.key}>{t(templateNames[w.key])}</option>)}</select></label><Button type="submit" variant="primary" disabled={!template}>{t("open")}</Button></div>
      <label>{t("importFile")}<input type="file" accept=".json,application/json" onChange={(e) => void openFile(e.target.files?.[0])} /></label></form></section>;
}

function Editor({ start, t, c, onSave, onClose }: { start: Workflow; t: AutomationTranslate; c: Commerce; onSave: (w: Workflow) => Promise<void>; onClose: () => void }) {
  const [edits, setEdits] = useState<Edits<Workflow>>({ past: [], now: start, future: [] });
  const w = edits.now, set = (next: Partial<Workflow>) => setEdits(edited(edits, { ...w, ...next }));
  const [kind, setKind] = useState<Step["type"]>("do");
  const action = useRun(c.t);
  const event = w.trigger.event, issues = validateWorkflow(w), number = (id: string) => w.steps.findIndex((s) => s.id === id) + 1;
  const change = (id: string, next: Step) => set({ steps: w.steps.map((s) => s.id === id ? next : s) });
  const label = (s: Step) => `${formatNumber(number(s.id), c.locale)}. ${t(`s_${s.type}`)}${s.type === "do" ? `: ${t(`a_${s.action}`)}` : ""}`;
  const goTo = (from: Step, value: string, onChange: (id: string) => void, text: AutomationKey, stop = false) => <label>{t(text)}<select value={value} onChange={(e) => onChange(e.target.value)}>{stop && <option value="">{t("stopThere")}</option>}{w.steps.filter((s) => s.id !== from.id).map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}</select></label>;
  const where = (path: string) => { const byIndex = /^\$\.steps\[(\d+)\]/.exec(path), byId = /^\$\.steps\.([a-z0-9-]+)/.exec(path); const s = byIndex ? w.steps[Number(byIndex[1])] : w.steps.find((x) => x.id === byId?.[1]); return s ? label(s) : t("when"); };
  return <form className="es-form ea-editor" onSubmit={(e) => { e.preventDefault(); if (!issues.length) void action.run(() => onSave(w)); }}>
    <div className="es-actions"><Button variant="outline" disabled={!edits.past.length} onClick={() => setEdits(undone(edits))}><Undo2 size={16} aria-hidden="true" />{t("undo")}</Button><Button variant="outline" disabled={!edits.future.length} onClick={() => setEdits(redone(edits))}><Redo2 size={16} aria-hidden="true" />{t("redo")}</Button><Button onClick={() => download(`${w.key}.json`, JSON.stringify(w, null, 2), "application/json")}>{t("download")}</Button></div>
    <label>{t("name")}<input required maxLength={80} value={w.name} onChange={(e) => set({ name: e.target.value })} /></label>
    <div className="es-pair"><label>{t("when")}<select value={event} onChange={(e) => set({ trigger: { ...w.trigger, event: e.target.value as EventKey } })}>{keysOf(events).map((k) => <option key={k} value={k}>{t(`e_${k}`)}</option>)}</select></label>
      <label>{t("by")}<select value={w.trigger.type} onChange={(e) => set({ trigger: e.target.value === "schedule" ? { type: "schedule", event, everyMinutes: 1440 } : { type: e.target.value as "event" | "manual", event } })}>{(["event", "schedule", "manual"] as const).map((k) => <option key={k} value={k}>{t(`by_${k}`)}</option>)}</select></label>
      {w.trigger.type === "schedule" && <Whole label={t("every")} value={w.trigger.everyMinutes} onChange={(everyMinutes) => set({ trigger: { type: "schedule", event, everyMinutes } })} />}</div>
    <h3>{t("steps")}</h3><label>{t("firstStep")}<select value={w.start} onChange={(e) => set({ start: e.target.value })}>{w.steps.map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}</select></label>
    <ol className="ea-steps">{w.steps.map((s) => <li key={s.id} className="es-panel"><header><h4>{label(s)}</h4>{w.steps.length > 1 && <Button aria-label={`${t("removeStep")}: ${label(s)}`} onClick={() => setEdits(edited(edits, removeStep(w, s.id)))}><Trash2 size={16} aria-hidden="true" /></Button>}</header>
      {s.type === "if" && <><ChecksEditor s={s} event={event} t={t} onChange={(when) => change(s.id, { ...s, when })} /><div className="es-pair">{goTo(s, s.yes, (yes) => change(s.id, { ...s, yes }), "yesTo")}{goTo(s, s.no, (no) => change(s.id, { ...s, no }), "noTo")}</div></>}
      {s.type === "wait" && <div className="es-pair"><Hours label={t("waitFor")} minutes={s.minutes} onChange={(minutes) => change(s.id, { ...s, minutes })} />{goTo(s, s.next, (next) => change(s.id, { ...s, next }), "nextTo")}</div>}
      {s.type === "ask" && <><div className="es-pair"><RoleSelect label={t("who")} value={s.who} event={event} t={t} onChange={(who) => change(s.id, { ...s, who })} /><Hours label={t("answerIn")} minutes={s.minutes} onChange={(minutes) => change(s.id, { ...s, minutes })} /></div>
        <label>{t("question")}<input required maxLength={300} value={s.question} onChange={(e) => change(s.id, { ...s, question: e.target.value })} /></label><div className="es-pair">{goTo(s, s.yes, (yes) => change(s.id, { ...s, yes }), "yesTo")}{goTo(s, s.no, (no) => change(s.id, { ...s, no }), "noTo")}{goTo(s, s.late, (late) => change(s.id, { ...s, late }), "lateTo")}</div></>}
      {s.type === "do" && <><div className="es-pair"><label>{t("action")}<select value={s.action} onChange={(e) => { const a = e.target.value as ActionKey; change(s.id, { ...s, action: a, with: Object.fromEntries(Object.entries(actions[a].input).map(([k, spec]) => [k, spec.type === "role" ? "marketplace-owner" : spec.type === "choice" ? spec.values[0] : ""])) }); }}>{keysOf(actions).filter((a) => a === s.action || actionFits(event, a)).map((a) => <option key={a} value={a}>{t(`a_${a}`)}</option>)}</select></label>
        {Object.entries(actions[s.action].input).map(([k, spec]) => { const put = (v: string) => change(s.id, { ...s, with: { ...s.with, [k]: v } }), text = t(`i_${k}` as AutomationKey); return spec.type === "role" ? <RoleSelect key={k} label={text} value={s.with[k] as Role} event={event} t={t} onChange={put} />
          : spec.type === "choice" ? <label key={k}>{text}<select value={s.with[k]} onChange={(e) => put(e.target.value)}>{spec.values.map((v: string) => <option key={v} value={v}>{t(`m_${v}` as AutomationKey)}</option>)}</select></label> : <label key={k}>{text}<input required maxLength={spec.max} value={s.with[k] ?? ""} onChange={(e) => put(e.target.value)} /></label>; })}</div>
        <label className="es-check"><input type="checkbox" checked={Boolean(s.retry)} onChange={(e) => { const { retry: _, ...rest } = s; void _; change(s.id, e.target.checked ? { ...rest, retry: { times: 3, minutes: 10, doubling: true } } : rest); }} />{t("retry")}</label>
        <div className="es-pair">{goTo(s, s.next, (next) => change(s.id, { ...s, next }), "nextTo")}{goTo(s, s.failed ?? "", (failed) => { const { failed: _, ...rest } = s; void _; change(s.id, failed ? { ...rest, failed } : rest); }, "failTo", true)}</div></>}
      {s.type === "end" && <label>{t("result")}<select value={s.result} onChange={(e) => change(s.id, { ...s, result: e.target.value as "done" | "stopped" })}><option value="done">{t("r_done")}</option><option value="stopped">{t("r_stopped")}</option></select></label>}</li>)}</ol>
    <p className="es-help">{t("canUse", { words: fieldsOf(event).map((k) => `{${k}}`).join(", ") })}</p>
    <div className="es-pair"><label>{t("kind")}<select value={kind} onChange={(e) => setKind(e.target.value as Step["type"])}>{(["do", "if", "wait", "ask", "end"] as const).map((k) => <option key={k} value={k}>{t(`s_${k}`)}</option>)}</select></label><Button variant="outline" onClick={() => setEdits(edited(edits, addStep(w, kind, event)))}>{t("addStep")}</Button></div>
    {issues.length > 0 && <div className="es-message" data-kind="error" role="status"><p>{t("problems")}</p><ul>{[...new Set(issues.map((i) => `${where(i.path)}: ${t(`x_${i.code}`)}`))].slice(0, 8).map((x) => <li key={x}>{x}</li>)}</ul></div>}
    {!issues.length && <Trial key={event} w={w} t={t} c={c} />}
    <Message value={action.message} /><div className="es-actions"><Button type="submit" variant="primary" busy={action.busy} disabled={issues.length > 0}>{t("save")}</Button><Button onClick={onClose}>{t("cancel")}</Button></div></form>;
}

function Whole({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) { return <label>{label}<input type="number" min={15} step={1} required value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(e.target.valueAsNumber)} /></label>; }
function Hours({ label, minutes, onChange }: { label: string; minutes: number; onChange: (minutes: number) => void }) {
  return <label>{label}<input type="number" min={0.25} max={2160} step={0.25} required value={Number.isFinite(minutes) ? minutes / 60 : ""} onChange={(e) => onChange(Math.round(e.target.valueAsNumber * 60))} /></label>;
}
function RoleSelect({ label, value, event, t, onChange }: { label: string; value: Role; event: EventKey; t: AutomationTranslate; onChange: (r: Role) => void }) {
  return <label>{label}<select value={value} onChange={(e) => onChange(e.target.value as Role)}>{roles.filter((r) => r === value || roleFits(event, r)).map((r) => <option key={r} value={r}>{t(`p_${r}`)}</option>)}</select></label>;
}
/** One value of a field: money is typed in rupees, a yes or no is chosen, and the rest is text or a number. */
function ValueInput({ field, event, value, label, t, onChange }: { field: string; event: EventKey; value: Value; label: string; t: AutomationTranslate; onChange: (v: Value) => void }) {
  const type = (events[event] as Record<string, string>)[field];
  const [text, setText] = useState(typeof value === "number" ? isMoney(field) ? moneyInput(value, "INR") : String(value) : String(value ?? ""));
  if (field === "status") return <label>{label}<select value={String(value)} onChange={(e) => onChange(e.target.value)}>{!statuses[event].includes(String(value)) && <option value={String(value)}>{String(value)}</option>}{statuses[event].map((v) => <option key={v} value={v}>{t(`v_${v}` as AutomationKey)}</option>)}</select></label>;
  if (type === "boolean") return <label>{label}<select value={String(value)} onChange={(e) => onChange(e.target.value === "true")}><option value="true">{t("yes")}</option><option value="false">{t("no")}</option></select></label>;
  return <label>{label}{isMoney(field) && " (INR)"}<input required inputMode={type === "number" ? "decimal" : undefined} maxLength={80} value={text} onChange={(e) => { setText(e.target.value); onChange(type !== "number" ? e.target.value : isMoney(field) ? parseMoney(e.target.value, "INR") ?? null : /^-?\d+$/.test(e.target.value.trim()) ? Number(e.target.value) : null); }} /></label>;
}
function ChecksEditor({ s, event, t, onChange }: { s: Extract<Step, { type: "if" }>; event: EventKey; t: AutomationTranslate; onChange: (c: typeof s.when) => void }) {
  const checks = readChecks(s.when);
  if (!checks) return <p className="es-help">{t("nested")}</p>;
  const put = (tests: Test[], mode = checks.mode) => onChange(writeChecks({ mode, tests }));
  return <>{checks.tests.length > 1 && <label>{t("match")}<select value={checks.mode} onChange={(e) => put(checks.tests, e.target.value as "all" | "any")}><option value="all">{t("allOf")}</option><option value="any">{t("anyOf")}</option></select></label>}
    {checks.tests.map((x, i) => { const set = (next: Test) => put(checks.tests.map((y, n) => n === i ? next : y)), number = (events[event] as Record<string, string>)[x.field] === "number"; return <div key={`${i}-${x.field}-${event}`} className="ec-line"><label>{t("field")}<select value={x.field} onChange={(e) => set(blankTest(event, e.target.value))}>{!(x.field in events[event]) && <option value={x.field}>{x.field}</option>}{fieldsOf(event).filter((k) => !k.endsWith("Id")).map((k) => <option key={k} value={k}>{t(`f_${k}` as AutomationKey)}</option>)}</select></label>
      <label>{t("compare")}<select value={x.is} onChange={(e) => set({ ...x, is: e.target.value as Test["is"] })}>{(["=", "!=", ...(number ? [">", ">=", "<", "<="] : [])] as Test["is"][]).map((k) => <option key={k} value={k}>{{ "=": "=", "!=": "≠", ">": ">", ">=": "≥", "<": "<", "<=": "≤" }[k]}</option>)}</select></label>
      <ValueInput field={x.field} event={event} value={x.value} label={t("value")} t={t} onChange={(value) => set({ ...x, value })} />{checks.tests.length > 1 && <Button aria-label={`${t("removeStep")}: ${t(`f_${x.field}` as AutomationKey)}`} onClick={() => put(checks.tests.filter((_, n) => n !== i))}><Trash2 size={16} aria-hidden="true" /></Button>}</div>; })}
    {checks.tests.length < 10 && <Button variant="outline" onClick={() => put([...checks.tests, blankTest(event)])}>{t("addCheck")}</Button>}</>;
}
const examples: Record<string, Value> = { status: "placed", amountMinor: 6000000, currency: "INR", buyerOrders: 0, hoursUntilStart: 20, partySize: 2, quantity: 1, priceMinor: 100000, sellerVerified: false, stock: 2, quotations: 0, budgetMinor: 500000 };
const firstStatus: Partial<Record<EventKey, string>> = { "order.delivered": "fulfilled", "return.requested": "requested", "case.opened": "open", "listing.sent": "pending", "stock.changed": "published", "request.posted": "open", "task.created": "open" };
function Trial({ w, t, c }: { w: Workflow; t: AutomationTranslate; c: Commerce }) {
  const event = w.trigger.event, fields = fieldsOf(event);
  const [facts, setFacts] = useState<Facts>(() => Object.fromEntries(fields.map((k) => [k, k === "status" ? firstStatus[event] ?? "placed" : k.endsWith("Id") ? "0001" : examples[k] ?? null])));
  const [yes, setYes] = useState(true);
  const [result, setResult] = useState<Awaited<ReturnType<typeof simulate>>>();
  return <details className="ec-tool"><summary>{t("test")}</summary><p className="es-help">{t("testHelp")}</p><div className="es-pair">{fields.filter((k) => !k.endsWith("Id")).map((k) => <ValueInput key={k} field={k} event={event} value={facts[k]} label={t(`f_${k}` as AutomationKey)} t={t} onChange={(v) => setFacts((f) => ({ ...f, [k]: v }))} />)}</div>
    {w.steps.some((s) => s.type === "ask") && <label className="es-check"><input type="checkbox" checked={yes} onChange={(e) => setYes(e.target.checked)} />{t("answerYes")}</label>}
    <Button variant="outline" onClick={() => void simulate(w, facts, Object.fromEntries(w.steps.filter((s) => s.type === "ask").map((s) => [s.id, yes]))).then(setResult)}>{t("tryIt")}</Button>
    <div role="status">{result && (result.would.length ? <><p>{t("wouldDo")}:</p><ol>{result.would.map((x, i) => <li key={i}>{t(`a_${x.action}`)}{x.after > 0 && ` ${t("afterHours", { n: formatNumber(Math.round(x.after / 6) / 10, c.locale) })}`}: {Object.entries(x.input).map(([k, v]) => { const spec = (actions[x.action].input as Record<string, { type: string }>)[k]; return spec.type === "role" ? t(`p_${v as Role}`) : spec.type === "choice" ? t(`m_${v}` as AutomationKey) : v; }).join(" · ")}</li>)}</ol></> : <p>{t("wouldNothing")}</p>)}</div></details>;
}

const words: Record<string, AutomationKey> = { did: "s_do", yes: "yes", no: "no", approved: "yes", refused: "no", waiting: "q_waiting", asked: "s_ask", failed: "q_failed", done: "q_done", stopped: "q_stopped", paused: "q_paused", resumed: "resume", cancelled: "q_cancelled", started: "by", "will try again": "again", "tried again by hand": "again", waited: "s_wait", "no answer in time": "lateTo" };
function Activity({ row, c, onClose }: { row: WorkflowRow; c: Commerce; onClose: () => void }) {
  const { api, t } = useAutomation(c), { locale } = c;
  const runs = useLoad(() => api.runs(row.workflowId), [api, row.workflowId]);
  const action = useRun(c.t);
  const act = (r: RunRow, what: Parameters<typeof api.control>[1]) => void action.run(async () => { await api.control(r, what); await runs.reload(); }, "saved", () => void runs.reload());
  return <section><Button onClick={onClose}>← {t("tab")}</Button><h2>{t("runs")}: {row.name}</h2><Message value={action.message} /><Loaded value={runs} c={c}>{(rows) => rows.length ? <ul className="es-rows">{rows.map((r) => <li key={r.runId}><div><strong>{formatMoment(r.createdAt, locale)}</strong><small>{t("version", { n: formatNumber(r.version, locale) })}{r.wakeAt && (r.status === "waiting" || r.status === "asking") && ` · ${t("nextAt", { d: formatMoment(r.wakeAt, locale) })}`}</small></div>
    <span className="es-tag" data-state={r.status === "failed" ? "suspended" : r.status === "done" ? "active" : "pending"}>{t(`q_${r.status}`)}</span>
    {["running", "waiting", "asking"].includes(r.status) && <Button variant="outline" busy={action.busy} onClick={() => act(r, "pause")}>{t("pause")}</Button>}{r.status === "paused" && <Button variant="primary" busy={action.busy} onClick={() => act(r, "resume")}>{t("resume")}</Button>}{r.status === "failed" && <Button variant="primary" busy={action.busy} onClick={() => act(r, "retry")}>{t("again")}</Button>}
    {!["done", "stopped", "cancelled"].includes(r.status) && <Button busy={action.busy} onClick={() => act(r, "cancel")}>{t("stop")}</Button>}
    <details className="ec-tool"><summary>{t("activity")}</summary><ol>{r.history.map((h, i) => <li key={i}>{formatMoment(h.at, locale)} · {words[h.what] ? t(words[h.what]) : h.what}{h.what === "did" && h.detail && h.detail in actions ? `: ${t(`a_${h.detail as ActionKey}`)}` : h.what === "asked" && h.detail ? `: ${t(`p_${h.detail as Role}`)}` : ""}</li>)}</ol></details></li>)}</ul> : <p className="er-notice">{t("noRuns")}</p>}</Loaded></section>;
}

/** Questions and tasks for the person looking, whatever their role. Shows nothing when there is nothing. */
export function MyWork({ c, version, onOrder }: { c: Commerce; version?: number; onOrder?: (orderId: string) => void }) {
  const { api, t } = useAutomation(c), { locale } = c;
  const mine = useLoad(() => api.mine(), [api, version]);
  const action = useRun(c.t);
  if (!mine.data || mine.data.questions.length + mine.data.tasks.length === 0) return action.message ? <Message value={action.message} /> : null;
  const run = (work: () => Promise<unknown>) => void action.run(async () => { await work(); await mine.reload(); }, "saved", () => void mine.reload());
  return <section className="es-panel"><h2>{t("forYou")}</h2><Message value={action.message} /><ul className="es-rows">
    {mine.data.questions.map((q) => <li key={q.runId}><div><strong>{q.question}</strong><small>{t("answerBy", { d: formatMoment(q.dueAt, locale) })}</small></div>{q.orderId && onOrder && <Button onClick={() => onOrder(q.orderId!)}>{t("openOrder")}</Button>}<Button variant="primary" busy={action.busy} aria-label={`${t("yes")}: ${q.question}`} onClick={() => run(() => api.answer(q.runId, q.step, true))}>{t("yes")}</Button><Button variant="outline" busy={action.busy} aria-label={`${t("no")}: ${q.question}`} onClick={() => run(() => api.answer(q.runId, q.step, false))}>{t("no")}</Button></li>)}
    {mine.data.tasks.map((k) => <li key={k.taskId}><div><strong>{k.title}</strong><small>{formatMoment(k.createdAt, locale)}</small></div>{k.orderId && onOrder && <Button onClick={() => onOrder(k.orderId!)}>{t("openOrder")}</Button>}<Button variant="outline" busy={action.busy} aria-label={`${t("markDone")}: ${k.title}`} onClick={() => run(() => api.finish(k.taskId))}>{t("markDone")}</Button></li>)}</ul></section>;
}
