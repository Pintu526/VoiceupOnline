// A letter that is written before a workspace exists, and the printed page of any letter. Nothing here sends anything.
import { buildProfessionalAppealText } from "../businessOs/individualAppeal.ts";
export { letterFits } from "./letterLimits.ts";

export type LetterLocale = "en" | "hi" | "or";
/** `id` and `request` stay the same for one letter, so that keeping it twice keeps it once. */
export interface TrialLetter { id: string; request: string; locale: LetterLocale; subject: string; body: string }

export function letterFromCampaign(input: { title: string; goal: string; organisation: string }, locale: LetterLocale): Pick<TrialLetter, "subject" | "body"> {
  const body = buildProfessionalAppealText({ language: locale, subject: input.title, background: input.goal, specificAppeal: "", signatureName: input.organisation });
  return { subject: input.title.trim(), body: body.replace(/^[^\n]*\n\n/, "") }; // the subject has its own line; what does not fit is said on the screen, never cut
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** A letter that is too long to send is still somebody's work and stays on the device. Only the absurd is left out. */
const mostKept = 200000;
export function readTrialLetter(value: unknown): TrialLetter | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { id, request, locale, subject, body } = value as Record<string, unknown>;
  return typeof id === "string" && uuid.test(id) && typeof request === "string" && uuid.test(request) && (locale === "en" || locale === "hi" || locale === "or")
    && typeof subject === "string" && subject.length <= mostKept && typeof body === "string" && body.length <= mostKept ? { id, request, locale, subject, body } : undefined;
}

const words = { en: ["To", "Copy to", "Subject", "Date"], hi: ["सेवा में", "प्रतिलिपि", "विषय", "दिनांक"], or: ["ପ୍ରାପକ", "ପ୍ରତିଲିପି", "ବିଷୟ", "ତାରିଖ"] } as const;
const escape = (text: string) => text.replace(/[&<>"']/g, mark => `&#${mark.charCodeAt(0)};`);
export interface PrintedLetter {
  locale: LetterLocale; date: string; subject: string; body: string; organisation: string;
  to: string[]; also?: string[]; copies: string[]; documents?: string[]; documentsTitle?: string; summary?: string;
  /** What happened with the letter, one line for each step. */
  history?: { title: string; lines: string[] };
}
/** One A4 page after another. The browser writes Hindi and Odia correctly, which the PDF library does not, and saves it as PDF. */
export function letterPage(letter: PrintedLetter): string {
  const [to, copies, subject, date] = words[letter.locale], lines = (items: string[]) => items.filter(Boolean).map(escape).join("<br>");
  return `<!doctype html><html lang="${letter.locale}"><head><meta charset="utf-8"><title>${escape(letter.subject)}</title><style>
@page{size:A4;margin:22mm 20mm}body{font:12pt/1.6 "Noto Sans","Noto Sans Devanagari","Noto Sans Oriya",system-ui,sans-serif;color:#111;margin:0;overflow-wrap:anywhere}
p{margin:0 0 1em}h1{font-size:12pt;margin:0 0 1em}.body{white-space:pre-wrap}.end{break-inside:avoid;border-top:1px solid #999;padding-top:.7em;margin-top:1.5em;font-size:11pt}.steps{break-before:page;font-size:11pt}.steps li{margin-bottom:.4em;break-inside:avoid}
</style></head><body><p><strong>${escape(letter.organisation)}</strong><br>${date}: ${escape(letter.date)}</p>
<p>${to}<br>${lines(letter.to)}</p>${letter.also?.length ? `<p>${lines(letter.also)}</p>` : ""}
<h1>${subject}: ${escape(letter.subject)}</h1><div class="body">${escape(letter.body)}</div>${letter.summary ? `<div class="end body">${escape(letter.summary)}</div>` : ""}
${letter.documents?.length ? `<p class="end">${escape(letter.documentsTitle ?? "")}<br>${lines(letter.documents)}</p>` : ""}${letter.copies.length ? `<p class="end">${copies}<br>${lines(letter.copies)}</p>` : ""}${letter.history?.lines.length ? `<section class="steps"><h1>${escape(letter.history.title)}</h1><ol>${letter.history.lines.map(line => `<li>${escape(line)}</li>`).join("")}</ol></section>` : ""}</body></html>`;
}
export interface PrintedList { language: string; title: string; organisation: string; note: string; head: string[]; rows: string[][] }
/** The history as a table on A4 pages, sideways, with its head on each page. */
export function listPage(list: PrintedList): string {
  const cells = (items: string[], tag: "th" | "td") => `<tr>${items.map(item => `<${tag}>${escape(item)}</${tag}>`).join("")}</tr>`;
  return `<!doctype html><html lang="${escape(list.language)}"><head><meta charset="utf-8"><title>${escape(list.title)}</title><style>
@page{size:A4 landscape;margin:14mm}body{font:10pt/1.45 "Noto Sans","Noto Sans Devanagari","Noto Sans Oriya",system-ui,sans-serif;color:#111;margin:0}
h1{font-size:14pt;margin:0 0 .2em}p{margin:0 0 .8em}table{border-collapse:collapse;width:100%}thead{display:table-header-group}tr{break-inside:avoid}th,td{border:1px solid #999;padding:.35em .5em;text-align:start;vertical-align:top;overflow-wrap:break-word}td:last-child{overflow-wrap:anywhere;max-width:38mm}
</style></head><body><h1>${escape(list.title)}</h1><p>${escape(list.organisation)}<br>${escape(list.note)}</p><table><thead>${cells(list.head, "th")}</thead><tbody>${list.rows.map(row => cells(row, "td")).join("")}</tbody></table></body></html>`;
}
/** Opens the browser's own print window for the letter alone. */
export const printLetter = (letter: PrintedLetter) => printPage(letter.subject, letterPage(letter));
export function printPage(title: string, html: string): void {
  const frame = document.createElement("iframe");
  frame.title = title; frame.style.cssText = "position:fixed;inline-size:0;block-size:0;border:0;inset-block-end:0";
  frame.onload = () => { const page = frame.contentWindow; if (!page) return; page.onafterprint = () => frame.remove(); page.focus(); page.print(); };
  frame.srcdoc = html;
  document.body.append(frame);
}
