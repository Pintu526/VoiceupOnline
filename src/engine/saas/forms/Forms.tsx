// Fields added without code: the owner's builder with a live preview, the inputs sellers and buyers see, and the answers shown to readers.
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Redo2, Trash2, Undo2 } from "lucide-react";
import { Button } from "../../../businessOs/design/Primitives";
import { checkAnswers, checkForm, fieldTypes, keyFor, say, shown, type Answer, type Answers, type Field, type FieldType } from "../../forms/model";
import { toEngineError } from "../../platform/commands";
import { edited, redone, undone, type Edits } from "../automation/draft";
import type { Category, Path } from "../client";
import { download } from "../commerce/csv";
import { Loaded, useLoad, useRun, type Commerce } from "../commerce/parts";
import { categoryName, formatDate, formatNumber } from "../model";
import { Message, type Saas } from "../shared";
import { translateForms, type FormKey } from "./copy";

type Entity = "listing" | "request" | "application";
interface FormRow { formId: string; entity: Entity; category: Path; version: number; versions: { version: number; at: string; fields: Field[] }[] }
export async function formRpc<T>(saas: Saas, name: string, args: Record<string, unknown>): Promise<T> { const { data, error } = await saas.supabase.rpc(`voiceup_engine_market_${name}`, args); if (error) throw toEngineError(error); return data as T; }

export function FieldInputs({ fields, answers, onChange, locale, wrong }: { fields: readonly Field[]; answers: Answers; onChange: (a: Answers) => void; locale: string; wrong?: string }) {
  const t = translateForms(locale);
  const put = (key: string, v: Answer | undefined) => { const { [key]: _, ...rest } = answers; void _; onChange(v === undefined || v === "" ? rest : { ...rest, [key]: v }); };
  return <>{shown(fields, answers).map((f) => { const a = answers[f.key], label = say(f.label, locale), bad = wrong === f.key || undefined, help = f.help && <small className="es-help">{say(f.help, locale)}</small>, mark = f.required ? " *" : "";
    if (f.type === "choices") return <fieldset key={f.key} className="ec-options"><legend>{label}{mark}</legend>{f.options!.map((o) => <label key={o.value}><input type="checkbox" aria-invalid={bad} checked={Array.isArray(a) && a.includes(o.value)} onChange={(e) => { const now = Array.isArray(a) ? a : [], next = f.options!.map((x) => x.value).filter((v) => v === o.value ? e.target.checked : now.includes(v)); put(f.key, next.length ? next : undefined); }} />{say(o.label, locale)}</label>)}{help}</fieldset>;
    return <label key={f.key}>{label}{f.unit && ` (${f.unit})`}{mark}{f.type === "yesno" || f.type === "choice" ? <select required={f.required} aria-invalid={bad} value={a === undefined ? "" : String(a)} onChange={(e) => put(f.key, e.target.value === "" ? undefined : f.type === "yesno" ? e.target.value === "yes" || e.target.value === "true" : e.target.value)}><option value="">–</option>{f.type === "yesno" ? <><option value="true">{t("yes")}</option><option value="false">{t("no")}</option></> : f.options!.map((o) => <option key={o.value} value={o.value}>{say(o.label, locale)}</option>)}</select>
      : f.type === "number" ? <input type="number" step={f.whole ? 1 : "any"} min={f.min} max={f.max} required={f.required} aria-invalid={bad} value={typeof a === "number" ? a : ""} onChange={(e) => put(f.key, Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : undefined)} />
      : f.type === "date" ? <input type="date" required={f.required} aria-invalid={bad} value={typeof a === "string" ? a : ""} onChange={(e) => put(f.key, e.target.value)} />
      : <input required={f.required} aria-invalid={bad} maxLength={f.max ?? 200} value={typeof a === "string" ? a : ""} onChange={(e) => put(f.key, e.target.value)} />}{help}</label>; })}</>;
}
export const showAnswer = (f: Field, a: Answer, locale: "en" | "hi" | "or"): string => { const t = translateForms(locale), option = (v: string) => { const o = f.options?.find((x) => x.value === v); return o ? say(o.label, locale) : v; }; return typeof a === "boolean" ? t(a ? "yes" : "no") : typeof a === "number" ? `${formatNumber(a, locale)}${f.unit ? ` ${f.unit}` : ""}` : Array.isArray(a) ? a.map(option).join(", ") : f.type === "date" ? formatDate(`${a}T12:00:00`, locale) : option(a); };
/** The answers someone else gave, as a list of facts. Nothing is shown when there are none. */
export function AnswerList({ saas, id, locale }: { saas: Saas; id: string; locale: "en" | "hi" | "or" }) {
  const [rows, setRows] = useState<{ field: Field; answer: Answer }[]>([]);
  useEffect(() => { let now = true; void formRpc<typeof rows>(saas, "answers", { p_subject_id: id }).then((r) => { if (now) setRows(r); }).catch(() => undefined); return () => { now = false; }; }, [saas, id]);
  return rows.length ? <dl className="ec-specs">{rows.map(({ field, answer }) => <div key={field.key}><dt>{say(field.label, locale)}</dt><dd>{showAnswer(field, answer, locale)}</dd></div>)}</dl> : null;
}
/** The fields that apply where the person is; empty while loading or when there are none. */
export function useFields(saas: Saas, inst: string, entity: Entity, category: Path): Field[] {
  const [fields, setFields] = useState<Field[]>([]), key = category.join("/");
  useEffect(() => { let now = true; if (!key && entity !== "application") { setFields([]); return; } void formRpc<Field[]>(saas, "fields", { p_installation_id: inst, p_entity: entity, p_category: category }).then((r) => { if (now) setFields(r); }).catch(() => { if (now) setFields([]); }); return () => { now = false; }; }, [saas, inst, entity, key]);
  return fields;
}
export function ListingAnswers({ listing, onSaved, c }: { listing: { listingId: string; revision: number; category: Path }; onSaved: () => Promise<void>; c: Commerce }) {
  const { saas, locale, inst } = c, t = translateForms(locale), fields = useFields(saas, inst, "listing", listing.category), action = useRun(c.t);
  const [answers, setAnswers] = useState<Answers>({}), [saved, setSaved] = useState<Answers>(), [wrong, setWrong] = useState<string>();
  useEffect(() => { let now = true; void formRpc<{ field: Field; answer: Answer }[]>(saas, "answers", { p_subject_id: listing.listingId }).then((r) => { if (now) { const v = Object.fromEntries(r.map((x) => [x.field.key, x.answer])); setAnswers(v); setSaved(v); } }).catch(() => undefined); return () => { now = false; }; }, [saas, listing.listingId, listing.revision]);
  if (!fields.length || !saved) return null;
  // Open while something is missing in what was saved, and stays open while the seller is typing.
  const r = checkAnswers(fields, answers), missing = !checkAnswers(fields, saved).ok;
  return <details className="ec-tool" open={missing || answers !== saved || undefined}><summary>{t("more")}{missing && <span className="es-tag" data-state="pending">!</span>}</summary><form className="es-form" noValidate onSubmit={(e) => { e.preventDefault(); if (!r.ok) { setWrong(r.field); const f = fields.find((x) => x.key === r.field); action.say({ kind: "error", text: t("needed", { n: f ? say(f.label, locale) : r.field }) }); return; } setWrong(undefined); void action.run(async () => { await formRpc(saas, "answer_listing", { p_listing_id: listing.listingId, p_expected_revision: listing.revision, p_answers: r.answers }); await onSaved(); }, "saved", () => void onSaved()); }}>
    <p className="es-help">{t("again")}</p><FieldInputs fields={fields} answers={answers} onChange={setAnswers} locale={locale} wrong={wrong} /><Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy}>{t("saveAnswers")}</Button></form></details>;
}

export function FormTool({ categories, c }: { categories: Category[]; c: Commerce }) {
  const { saas, locale, inst } = c, t = useMemo(() => translateForms(locale), [locale]);
  const [entity, setEntity] = useState<Entity>("listing"), [category, setCategory] = useState(""), [note, setNote] = useState<string>();
  const forms = useLoad(() => formRpc<FormRow[]>(saas, "forms", { p_installation_id: inst }), [saas, inst]);
  return <section><h2>{t("tab")}</h2><p>{t("intro")}</p>{note && <p className="es-message" data-kind="ok" role="status">{note}</p>}<div className="es-form"><div className="es-pair"><label>{t("for")}<select value={entity} onChange={(e) => { setNote(undefined); setEntity(e.target.value as Entity); if (e.target.value === "application") setCategory(""); }}><option value="listing">{t("listing")}</option><option value="request">{t("request")}</option><option value="application">{t("application")}</option></select></label>
    {entity !== "application" && <label>{t("category")}<select value={category} onChange={(e) => { setNote(undefined); setCategory(e.target.value); }}><option value="">{t("everything")}</option>{categories.map((x) => <option key={x.path.join("/")} value={x.path.join("/")}>{categoryName(categories, x.path, locale, "")}</option>)}</select></label>}</div></div>
    <Loaded value={forms} c={c}>{(rows) => { const row = rows.find((r) => r.entity === entity && r.category.join("/") === category); return <Builder key={`${entity}:${category}:${row?.version ?? 0}`} row={row} t={t} c={c} onSave={async (fields) => { await formRpc(saas, "save_form", { p_installation_id: inst, p_entity: entity, p_category: category ? category.split("/") : [], p_fields: fields, p_expected_version: row?.version ?? 0 }); await forms.reload(); setNote(t("saved")); }} />; }}</Loaded></section>;
}
/** The same builder inside another form: the parent keeps and saves the fields. */
export function FieldBuilder({ fields, onFields, c }: { fields: Field[]; onFields: (fields: Field[]) => void; c: Commerce }) { const t = useMemo(() => translateForms(c.locale), [c.locale]); return <Builder first={fields} onFields={onFields} t={t} c={c} />; }
function Builder({ row, first, onFields, t, c, onSave }: { row?: FormRow; first?: Field[]; onFields?: (fields: Field[]) => void; t: ReturnType<typeof translateForms>; c: Commerce; onSave?: (fields: Field[]) => Promise<void> }) {
  const [edits, setEdits] = useState<Edits<Field[]>>({ past: [], now: first ?? row?.versions[0]?.fields ?? [], future: [] });
  const [answers, setAnswers] = useState<Answers>({}), [phone, setPhone] = useState(true), action = useRun(c.t), { locale } = c, added = useRef(0);
  const fields = edits.now, issues = checkForm(fields), n = (x: number) => formatNumber(x, locale), step = (next: Edits<Field[]>) => { setEdits(next); onFields?.(next.now); }, set = (next: Field[]) => step(edited(edits, next));
  const change = (i: number, next: Field) => set(fields.map((f, k) => k === i ? next : f));
  const move = (i: number, by: number) => { const next = [...fields]; [next[i], next[i + by]] = [next[i + by], next[i]]; set(next); };
  const retype = (f: Field, type: FieldType): Field => ({ key: f.key, type, label: f.label, ...(f.required ? { required: true } : {}), ...(f.showWhen ? { showWhen: f.showWhen } : {}), ...(type === "choice" || type === "choices" ? { options: f.options ?? [{ value: "one", label: { en: "One" } }, { value: "two", label: { en: "Two" } }] } : {}) });
  const save = (next: Field[]) => void action.run(async () => { await onSave?.(next); }).then(() => undefined);
  const say2 = (f: Field, l: "hi" | "or", v: string) => { const label = { ...f.label }; if (v) label[l] = v; else delete label[l]; return label; };
  return <div className="ea-builder"><form className="es-form" noValidate onSubmit={(e) => { e.preventDefault(); if (!issues.length) save(fields); }}>
    <div className="es-actions"><Button variant="outline" disabled={!edits.past.length} onClick={() => step(undone(edits))}><Undo2 size={16} aria-hidden="true" />{t("undo")}</Button><Button variant="outline" disabled={!edits.future.length} onClick={() => step(redone(edits))}><Redo2 size={16} aria-hidden="true" />{t("redo")}</Button>{fields.length > 0 && <Button onClick={() => download("form.json", JSON.stringify({ schema: "engine.form/v1", fields }, null, 2), "application/json")}>{t("download")}</Button>}</div>
    {!fields.length && <p className="er-notice">{t("none")}</p>}
    <ol className="ea-steps">{fields.map((f, i) => { const name = say(f.label, locale) || n(i + 1), above = fields.slice(0, i).filter((x) => x.type === "yesno" || x.type === "choice"), w = f.showWhen, parent = w && above.find((x) => x.key === w.field); return <li key={f.key} className="es-panel"><header><h3>{n(i + 1)}. {name}</h3><div className="es-actions">{i > 0 && <Button aria-label={`${t("up")}: ${name}`} onClick={() => move(i, -1)}><ArrowUp size={16} aria-hidden="true" /></Button>}{i < fields.length - 1 && <Button aria-label={`${t("down")}: ${name}`} onClick={() => move(i, 1)}><ArrowDown size={16} aria-hidden="true" /></Button>}<Button aria-label={`${t("remove")}: ${name}`} onClick={() => set(fields.filter((x) => x !== f))}><Trash2 size={16} aria-hidden="true" /></Button></div></header>
      <div className="es-pair"><label>{t("labelEn")}<input required maxLength={80} value={f.label.en} onChange={(e) => change(i, { ...f, label: { ...f.label, en: e.target.value } })} /></label><label>{t("labelHi")}<input lang="hi" maxLength={80} value={f.label.hi ?? ""} onChange={(e) => change(i, { ...f, label: say2(f, "hi", e.target.value) })} /></label><label>{t("labelOr")}<input lang="or" maxLength={80} value={f.label.or ?? ""} onChange={(e) => change(i, { ...f, label: say2(f, "or", e.target.value) })} /></label></div>
      <div className="es-pair"><label>{t("kind")}<select value={f.type} onChange={(e) => change(i, retype(f, e.target.value as FieldType))}>{fieldTypes.map((k) => <option key={k} value={k}>{t(`t_${k}` as FormKey)}</option>)}</select></label>
        {f.type === "number" && (["min", "max"] as const).map((k) => <label key={k}>{t(k)}<input type="number" step="any" value={f[k] ?? ""} onChange={(e) => { const { [k]: _, ...rest } = f; void _; change(i, Number.isFinite(e.target.valueAsNumber) ? { ...rest, [k]: e.target.valueAsNumber } : rest); }} /></label>)}{f.type === "number" && <label>{t("unit")}<input maxLength={12} value={f.unit ?? ""} onChange={(e) => { const { unit: _, ...rest } = f; void _; change(i, e.target.value ? { ...rest, unit: e.target.value } : rest); }} /></label>}
        {f.type === "text" && <label>{t("length")}<input type="number" min={1} max={2000} value={f.max ?? 200} onChange={(e) => change(i, { ...f, max: e.target.valueAsNumber })} /></label>}</div>
      {f.options && <OptionLines key={`${f.key}-${edits.past.length === 0}`} f={f} t={t} onChange={(options) => change(i, { ...f, options })} />}
      <label className="es-check"><input type="checkbox" checked={Boolean(f.required)} onChange={(e) => { const { required: _, ...rest } = f; void _; change(i, e.target.checked ? { ...rest, required: true } : rest); }} />{t("required")}</label>
      {above.length > 0 && <div className="es-pair"><label>{t("showWhen")}<select value={w?.field ?? ""} onChange={(e) => { const p = above.find((x) => x.key === e.target.value), { showWhen: _, ...rest } = f; void _; change(i, p ? { ...rest, showWhen: { field: p.key, is: "=", value: p.type === "yesno" ? true : p.options![0].value } } : rest); }}><option value="">{t("always")}</option>{above.map((x) => <option key={x.key} value={x.key}>{say(x.label, locale)}</option>)}</select></label>
        {w && parent && <label>{t("is")}<select value={String(w.value)} onChange={(e) => change(i, { ...f, showWhen: { ...w, value: parent.type === "yesno" ? e.target.value === "true" : e.target.value } })}>{parent.type === "yesno" ? <><option value="true">{t("yes")}</option><option value="false">{t("no")}</option></> : parent.options!.map((o) => <option key={o.value} value={o.value}>{say(o.label, locale)}</option>)}</select></label>}</div>}</li>; })}</ol>
    <Button variant="outline" disabled={fields.length >= 40} onClick={() => { added.current += 1; set([...fields, { key: `field_${Date.now().toString(36)}_${added.current}`, type: "text", label: { en: "" } }]); }}>{t("add")}</Button>
    <label>{t("open")}<input type="file" accept=".json,application/json" onChange={(e) => { const file = e.target.files?.[0]; if (file) void file.text().then((x) => { const v = JSON.parse(x); if (v?.schema !== "engine.form/v1" || checkForm(v.fields).length) throw new Error("form"); set(v.fields); }).catch(() => action.say({ kind: "error", text: t("badFile") })); }} /></label>
    {issues.length > 0 && <div className="es-message" data-kind="error" role="status"><ul>{[...new Set(issues.map((x) => x.index))].map((i) => <li key={i}>{t("fix", { n: n(i + 1) })}</li>)}</ul></div>}<Message value={action.message} />
    {onSave && <Button type="submit" variant="primary" busy={action.busy} disabled={issues.length > 0 || (!edits.past.length)}>{t("save")}</Button>}
    {(row?.versions.length ?? 0) > 1 && <details className="ec-tool"><summary>{t("versions")}</summary><div className="es-actions">{row!.versions.slice(1).map((v) => <Button key={v.version} variant="outline" onClick={() => set(v.fields)}>{t("putBack", { n: n(v.version) })}</Button>)}</div></details>}</form>
    {fields.length > 0 && !issues.length && <aside className="es-panel ea-preview" aria-label={t("preview")}><header><h3>{t("preview")}</h3><div className="es-actions"><Button variant={phone ? "primary" : "outline"} aria-pressed={phone} onClick={() => setPhone(true)}>{t("phone")}</Button><Button variant={phone ? "outline" : "primary"} aria-pressed={!phone} onClick={() => setPhone(false)}>{t("wide")}</Button></div></header><div className="es-form" data-phone={phone || undefined}><FieldInputs fields={fields} answers={answers} onChange={setAnswers} locale={locale} /></div></aside>}</div>;
}
/** One choice on each line. A choice keeps its hidden value when its words are corrected, so earlier answers stay right. */
function OptionLines({ f, t, onChange }: { f: Field; t: ReturnType<typeof translateForms>; onChange: (o: NonNullable<Field["options"]>) => void }) {
  const [text, setText] = useState(f.options!.map((o) => o.label.en).join("\n"));
  return <label>{t("options")}<textarea rows={4} value={text} onChange={(e) => { setText(e.target.value); const lines = e.target.value.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 50), old = f.options!, same = lines.length === old.length, used: string[] = [];
    onChange(lines.map((line, i) => { const keep = old.find((o) => o.label.en === line && !used.includes(o.value)) ?? (same && !used.includes(old[i].value) ? old[i] : undefined), value = keep?.value ?? keyFor(line, [...used, ...old.map((o) => o.value)]); used.push(value); return { value, label: { ...(keep?.label ?? {}), en: line.slice(0, 80) } }; })); }} /></label>;
}
