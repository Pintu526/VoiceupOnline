// Reads a bank's CSV on the device. Banks name their columns differently, so a first guess is offered and the person can correct it.
import { parseCsv } from "../commerce/csv.ts";
export interface Sheet { header: string[]; rows: string[][]; day: number; amount: number; ref: number }
/** Many banks put some lines about the account above the table: the first row with a date-like and a money-like heading is the header. */
export function readSheet(text: string): Sheet | undefined {
  const all = parseCsv(text).filter((r) => r.some((x) => x.trim())), like = (r: string[], what: RegExp) => r.findIndex((x) => what.test(x.trim().toLowerCase()));
  const at = all.findIndex((r) => like(r, /date|day|दिनांक|तारीख/) >= 0 && like(r, /credit|deposit|amount|received|paid in|जमा/) >= 0); if (at < 0 && !all.length) return undefined;
  const header = all[Math.max(at, 0)], credit = like(header, /credit|deposit|received|paid in|जमा/);
  return { header, rows: all.slice(Math.max(at, 0) + 1), day: Math.max(0, like(header, /date|day|दिनांक|तारीख/)), amount: Math.max(0, credit >= 0 ? credit : like(header, /amount/)), ref: Math.max(0, like(header, /narration|reference|description|particular|remark|details|utr/)) };
}
const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** 2026-12-25, 25/12/2026, 25-12-26 or 25 Dec 2026 as 2026-12-25; undefined when it is no real day. */
export function readDay(text: string, dayFirst = true): string | undefined {
  const x = text.trim().split(/[T ]\d{1,2}:/)[0], iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(x), other = /^(\d{1,2})[-/. ]([a-z]{3,9}|\d{1,2})[-/., ]+(\d{2}|\d{4})$/i.exec(x); let y: number, m: number, d: number;
  if (iso) [y, m, d] = iso.slice(1).map(Number); else if (other) { const word = months.indexOf(other[2].slice(0, 3).toLowerCase()) + 1; y = Number(other[3]) + (other[3].length === 2 ? 2000 : 0); [d, m] = word ? [Number(other[1]), word] : dayFirst ? [Number(other[1]), Number(other[2])] : [Number(other[2]), Number(other[1])]; } else return undefined;
  const at = new Date(Date.UTC(y, m - 1, d)); return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? at.toISOString().slice(0, 10) : undefined;
}
export function readAmount(text: string): number | undefined { const x = text.replace(/[₹,\s]|INR|Rs\.?|Cr\.?$/gi, ""); return /^\d{1,11}(\.\d{1,2})?$/.test(x) && Number(x) > 0 ? Math.round(Number(x) * 100) : undefined; }
/** Only rows with money that came in. */
export const statementRows = (s: Sheet, dayFirst: boolean) => s.rows.flatMap((r) => { const day = readDay(r[s.day] ?? "", dayFirst), amountMinor = readAmount(r[s.amount] ?? ""); return day && amountMinor ? [{ day, amountMinor, reference: (r[s.ref] ?? "").trim().slice(0, 200) }] : []; }).slice(0, 2000);
