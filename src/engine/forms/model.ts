// Fields an owner adds without code. The database holds the same rules (20261224163000) and decides; this copy serves the screens.
export type Words = { en: string; hi?: string; or?: string };
export type FieldType = "text" | "number" | "choice" | "choices" | "yesno" | "date";
export const fieldTypes: readonly FieldType[] = ["text", "number", "choice", "choices", "yesno", "date"];
export type Answer = string | number | boolean | string[];
export type Answers = Record<string, Answer>;
export interface Field { key: string; type: FieldType; label: Words; help?: Words; required?: boolean; max?: number; min?: number; unit?: string; whole?: boolean; options?: { value: string; label: Words }[]; showWhen?: { field: string; is: "=" | "!="; value: string | boolean } }
export interface FormIssue { index: number; what: "type" | "unknown" | "key" | "duplicate" | "label" | "help" | "required" | "max" | "number" | "range" | "options" | "showWhen" | "fields" }

const plain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const chars = (s: string) => [...s].length;
const words = (v: unknown, max: number) => plain(v) && typeof v.en === "string" && /\S/.test(v.en) && Object.entries(v).every(([k, x]) => ["en", "hi", "or"].includes(k) && typeof x === "string" && chars(x) <= max);
const own: Record<FieldType, readonly string[]> = { text: ["max"], number: ["min", "max", "unit", "whole"], choice: ["options"], choices: ["options"], yesno: [], date: [] };
export function checkForm(input: unknown): FormIssue[] {
  if (!Array.isArray(input) || input.length > 40) return [{ index: -1, what: "fields" }];
  const issues: FormIssue[] = [], seen = new Map<string, Field>();
  input.forEach((f: unknown, index) => {
    const bad = (what: FormIssue["what"]) => { issues.push({ index, what }); };
    if (!plain(f) || !fieldTypes.includes(f.type as FieldType)) return bad("type");
    const type = f.type as FieldType;
    if (Object.keys(f).some((k) => !["key", "type", "label", "help", "required", "showWhen", ...own[type]].includes(k))) bad("unknown");
    if (typeof f.key !== "string" || !/^[a-z][a-z0-9_]{0,39}$/.test(f.key)) return bad("key");
    if (seen.has(f.key)) return bad("duplicate");
    if (!words(f.label, 80)) bad("label");
    if ("help" in f && !words(f.help, 200)) bad("help");
    if ("required" in f && typeof f.required !== "boolean") bad("required");
    if (type === "text" && "max" in f && !(Number.isInteger(f.max) && (f.max as number) >= 1 && (f.max as number) <= 2000)) bad("max");
    if (type === "number") {
      if (("min" in f && typeof f.min !== "number") || ("max" in f && typeof f.max !== "number") || ("whole" in f && typeof f.whole !== "boolean") || ("unit" in f && (typeof f.unit !== "string" || chars(f.unit) > 12))) bad("number");
      else { const lo = (f.min ?? -1e12) as number, hi = (f.max ?? 1e12) as number; if (lo > hi || Math.abs(lo) > 1e12 || Math.abs(hi) > 1e12) bad("range"); }
    }
    if (type === "choice" || type === "choices") {
      const o = f.options, values = Array.isArray(o) ? o.map((x) => plain(x) ? x.value : undefined) : [];
      if (!Array.isArray(o) || o.length < 1 || o.length > 50 || o.some((x) => !plain(x) || Object.keys(x).sort().join() !== "label,value" || typeof x.value !== "string" || !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(x.value) || !words(x.label, 80)) || new Set(values).size !== values.length) bad("options");
    }
    if ("showWhen" in f) {
      const w = f.showWhen, above = plain(w) && typeof w.field === "string" ? seen.get(w.field) : undefined;
      if (!plain(w) || Object.keys(w).sort().join() !== "field,is,value" || !above || (w.is !== "=" && w.is !== "!=") || !(above.type === "yesno" ? typeof w.value === "boolean" : above.type === "choice" && Array.isArray(above.options) && above.options.some((o) => o.value === w.value))) bad("showWhen");
    }
    seen.set(f.key, f as unknown as Field);
  });
  return issues;
}
const blank = (a: unknown) => a === undefined || a === null || a === "" || (Array.isArray(a) && a.length === 0);
export function shown(fields: readonly Field[], answers: Readonly<Answers>): Field[] {
  const kept: Answers = {};
  return fields.filter((f) => { const w = f.showWhen; if (w && (kept[w.field] === w.value) !== (w.is === "=")) return false; if (!blank(answers[f.key])) kept[f.key] = answers[f.key]; return true; });
}
const isDate = (s: string) => { const d = new Date(`${s}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !s.startsWith("0000") && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };
function fits(f: Field, a: unknown): boolean {
  if (f.type === "text") return typeof a === "string" && /\S/.test(a) && chars(a) <= (f.max ?? 200);
  if (f.type === "number") return typeof a === "number" && Number.isFinite(a) && a >= (f.min ?? -1e12) && a <= (f.max ?? 1e12) && (!f.whole || Number.isInteger(a));
  if (f.type === "yesno") return typeof a === "boolean";
  if (f.type === "date") return typeof a === "string" && isDate(a);
  if (f.type === "choice") return typeof a === "string" && f.options!.some((o) => o.value === a);
  return Array.isArray(a) && a.every((x) => f.options!.some((o) => o.value === x)) && new Set(a).size === a.length;
}
/** Keeps the answers to questions that are shown, or names the first field that needs attention. */
export function checkAnswers(fields: readonly Field[], input: unknown): { ok: true; answers: Answers } | { ok: false; field: string } {
  if (!plain(input)) return { ok: false, field: "" };
  const stray = Object.keys(input).filter((k) => !fields.some((f) => f.key === k)).sort()[0];
  if (stray !== undefined) return { ok: false, field: stray };
  const answers: Answers = {};
  for (const f of fields) {
    const w = f.showWhen, a = input[f.key];
    if (w && (answers[w.field] === w.value) !== (w.is === "=")) continue;
    if (blank(a)) { if (f.required) return { ok: false, field: f.key }; continue; }
    if (!fits(f, a)) return { ok: false, field: f.key };
    answers[f.key] = a as Answer;
  }
  return { ok: true, answers };
}
export const say = (w: Words, locale: string) => (locale === "hi" && w.hi) || (locale === "or" && w.or) || w.en;
/** A key from a label; labels without Latin letters get a numbered one. */
export function keyFor(label: string, used: readonly string[]): string {
  const base = label.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 30).replace(/_+$/, "") || "field"; let key = base, n = 2;
  while (used.includes(key)) { key = `${base}_${n}`; n += 1; } return key;
}
