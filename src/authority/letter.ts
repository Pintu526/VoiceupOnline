// A letter that is written before a workspace exists, and the printed page of any letter. Nothing here sends anything.
import { buildProfessionalAppealText } from "../businessOs/individualAppeal.ts";

export type LetterLocale = "en" | "hi" | "or";
/** `id` and `request` stay the same for one letter, so that keeping it twice keeps it once. */
export interface TrialLetter { id: string; request: string; locale: LetterLocale; subject: string; body: string }

export function letterFromCampaign(input: { title: string; goal: string; organisation: string }, locale: LetterLocale): Pick<TrialLetter, "subject" | "body"> {
  const body = buildProfessionalAppealText({ language: locale, subject: input.title, background: input.goal, specificAppeal: "", signatureName: input.organisation });
  return { subject: input.title.trim().slice(0, 500), body: body.replace(/^[^\n]*\n\n/, "").slice(0, 12000) }; // the subject has its own line
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function readTrialLetter(value: unknown): TrialLetter | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { id, request, locale, subject, body } = value as Record<string, unknown>;
  return typeof id === "string" && uuid.test(id) && typeof request === "string" && uuid.test(request) && (locale === "en" || locale === "hi" || locale === "or")
    && typeof subject === "string" && subject.length <= 500 && typeof body === "string" && body.length <= 12000 ? { id, request, locale, subject, body } : undefined;
}

const words = { en: ["To", "Copy to", "Subject", "Date"], hi: ["सेवा में", "प्रतिलिपि", "विषय", "दिनांक"], or: ["ପ୍ରାପକ", "ପ୍ରତିଲିପି", "ବିଷୟ", "ତାରିଖ"] } as const;
const escape = (text: string) => text.replace(/[&<>"']/g, mark => `&#${mark.charCodeAt(0)};`);
export interface PrintedLetter {
  locale: LetterLocale; date: string; subject: string; body: string; organisation: string;
  to: string[]; also?: string[]; copies: string[]; documents?: string[]; documentsTitle?: string; summary?: string;
}
/** One A4 page after another. The browser writes Hindi and Odia correctly, which the PDF library does not, and saves it as PDF. */
export function letterPage(letter: PrintedLetter): string {
  const [to, copies, subject, date] = words[letter.locale], lines = (items: string[]) => items.filter(Boolean).map(escape).join("<br>");
  return `<!doctype html><html lang="${letter.locale}"><head><meta charset="utf-8"><title>${escape(letter.subject)}</title><style>
@page{size:A4;margin:22mm 20mm}body{font:12pt/1.6 "Noto Sans","Noto Sans Devanagari","Noto Sans Oriya",system-ui,sans-serif;color:#111;margin:0;overflow-wrap:anywhere}
p{margin:0 0 1em}h1{font-size:12pt;margin:0 0 1em}.body{white-space:pre-wrap}.end{break-inside:avoid;border-top:1px solid #999;padding-top:.7em;margin-top:1.5em;font-size:11pt}
</style></head><body><p><strong>${escape(letter.organisation)}</strong><br>${date}: ${escape(letter.date)}</p>
<p>${to}<br>${lines(letter.to)}</p>${letter.also?.length ? `<p>${lines(letter.also)}</p>` : ""}
<h1>${subject}: ${escape(letter.subject)}</h1><div class="body">${escape(letter.body)}</div>${letter.summary ? `<div class="end body">${escape(letter.summary)}</div>` : ""}
${letter.documents?.length ? `<p class="end">${escape(letter.documentsTitle ?? "")}<br>${lines(letter.documents)}</p>` : ""}${letter.copies.length ? `<p class="end">${copies}<br>${lines(letter.copies)}</p>` : ""}</body></html>`;
}
/** Opens the browser's own print window for the letter alone. */
export function printLetter(letter: PrintedLetter): void {
  const frame = document.createElement("iframe");
  frame.title = letter.subject; frame.style.cssText = "position:fixed;inline-size:0;block-size:0;border:0;inset-block-end:0";
  frame.onload = () => { const page = frame.contentWindow; if (!page) return; page.onafterprint = () => frame.remove(); page.focus(); page.print(); };
  frame.srcdoc = letterPage(letter);
  document.body.append(frame);
}
