import { createStandaloneQrSvg } from "../utils/qr.ts";
import type { Language } from "../i18n";
import { phrase } from "../i18n/phrases.ts";

const safe = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export interface PosterText { title: string; line: string; by: string; url: string; language: Language }

/** One A4 page with the campaign's own words and a large code. Long titles become smaller instead of being cut. */
export function posterPage({ title, line, by, url, language }: PosterText, origin = ""): string {
  const say = (english: string) => phrase(language, english), size = title.length > 90 ? 26 : title.length > 55 ? 33 : title.length > 28 ? 42 : 54;
  const font = (file: string, range: string) => `@font-face{font-family:Anek;src:url("${safe(origin)}/fonts/anek-${file}.woff2") format("woff2");font-weight:100 800;unicode-range:${range}}`;
  return `<!doctype html><html lang="${language}"><meta charset="utf-8"><title>${safe(title)}</title><style>${font("latin", "U+0000-00FF,U+2000-206F,U+20B9")}${font("devanagari", "U+0900-097F,U+200C-200D,U+25CC")}${font("odia", "U+0B00-0B7F,U+200C-200D,U+25CC")}
@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Anek,"Noto Sans",sans-serif;color:#14233b;print-color-adjust:exact;-webkit-print-color-adjust:exact}
main{inline-size:210mm;block-size:297mm;padding:17mm 17mm 13mm;display:flex;flex-direction:column;overflow:hidden}
h1{font-size:${size}pt;line-height:${language === "en" ? 1.04 : 1.22};font-weight:750;margin:0;text-wrap:balance;overflow-wrap:anywhere}.line{font-size:17pt;line-height:1.35;margin:7mm 0 0;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.code{margin:auto 0;display:flex;align-items:center;gap:9mm;border-block:1.2mm solid #14233b;padding-block:8mm}.code svg{inline-size:88mm;block-size:88mm;flex:none;margin:-5mm}.code strong{font-size:34pt;line-height:1.1;display:block}.code span{font-size:15pt;line-height:1.35;display:block;margin-block-start:4mm}
footer{display:flex;justify-content:space-between;align-items:end;gap:8mm;font-size:13pt}footer b{overflow-wrap:anywhere;font-size:15pt}</style>
<main><h1>${safe(title)}</h1><p class="line">${safe(line)}</p><div class="code">${createStandaloneQrSvg(url)}<div><strong>${say("Scan and sign")}</strong><span>${say("Point the camera of your phone at this code. It takes about a minute.")}</span></div></div><footer><span>${safe(by)}</span><b>${safe(url.replace(/^https?:\/\//, ""))}</b></footer></main></html>`;
}

/** The browser's own print window; from there it can also be saved as a PDF. */
export function printPoster(text: PosterText): Promise<void> {
  return new Promise((done) => {
    const frame = document.createElement("iframe"); frame.title = text.title; frame.style.cssText = "position:fixed;inline-size:0;block-size:0;border:0;inset-block-end:0";
    frame.onload = () => { const view = frame.contentWindow; if (!view || !frame.contentDocument) return done(); view.onafterprint = () => setTimeout(() => frame.remove(), 500); void Promise.race([frame.contentDocument.fonts.ready, new Promise((go) => setTimeout(go, 1500))]).then(() => { view.focus(); view.print(); done(); }); };
    frame.srcdoc = posterPage(text, location.origin); document.body.append(frame);
  });
}
