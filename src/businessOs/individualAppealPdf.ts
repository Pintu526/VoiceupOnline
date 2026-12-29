import { recipientLines, type AppealRecipient } from "./individualAppeal.ts";
import { indiaDay } from "../utils/indiaDay.ts";
import type { AuthorityRule } from "../types.ts";

export interface IndividualAppealPdfInput {
  recipient: AppealRecipient;
  alsoTo?: readonly AppealRecipient[];
  copyTo?: readonly AppealRecipient[];
  alsoToLabel?: string;
  copyToLabel?: string;
  campaignTitle: string;
  appeal: string;
  includedName?: string;
  language?: "en" | "hi" | "or";
  heading: string;
  subjectPrefix: string;
  disclaimer: string;
  dateIso?: string;
}

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const SCALE = 2; // 1191 x 1684 px (~144 DPI crisp print quality with modest PDF size)
const CANVAS_W = Math.round(A4_WIDTH_PT * SCALE);
const CANVAS_H = Math.round(A4_HEIGHT_PT * SCALE);
const MARGIN_X = 52 * SCALE;
const MAX_TEXT_W = CANVAS_W - MARGIN_X * 2;
const TOP_Y = 56 * SCALE;
const FOOTER_RESERVE = 64 * SCALE;

const FONT_FAMILIES = {
  en: `"VoiceUp Noto Sans", "VoiceUp Noto Devanagari", "VoiceUp Noto Oriya", sans-serif`,
  hi: `"VoiceUp Noto Devanagari", "VoiceUp Noto Oriya", "VoiceUp Noto Sans", sans-serif`,
  or: `"VoiceUp Noto Oriya", "VoiceUp Noto Devanagari", "VoiceUp Noto Sans", sans-serif`
} as const;

let fontPromise: Promise<void> | null = null;

async function ensureAppealFonts(): Promise<void> {
  if (typeof FontFace === "undefined" || typeof document === "undefined" || !document.fonts) {
    throw new Error("appeal_pdf_font_loader_unavailable");
  }
  if (!fontPromise) {
    fontPromise = Promise.all([
      new FontFace("VoiceUp Noto Sans", "url(/fonts/NotoSans.ttf)").load(),
      new FontFace("VoiceUp Noto Devanagari", "url(/fonts/NotoSansDevanagari.ttf)").load(),
      new FontFace("VoiceUp Noto Oriya", "url(/fonts/NotoSansOriya.ttf)").load()
    ])
      .then((fonts) => {
        for (const font of fonts) {
          document.fonts.add(font);
        }
      })
      .catch((error) => {
        fontPromise = null;
        throw error;
      });
  }
  await fontPromise;
}

function resolveFontStack(language: "en" | "hi" | "or", text: string): string {
  if (language === "hi" || language === "or") return FONT_FAMILIES[language];
  if (/[\u0B00-\u0B7F]/.test(text)) return FONT_FAMILIES.or;
  if (/[\u0900-\u097F]/.test(text)) return FONT_FAMILIES.hi;
  return FONT_FAMILIES.en;
}

function splitLongToken(ctx: CanvasRenderingContext2D, token: string, maxWidth: number): string[] {
  const parts: string[] = [];
  const intlWithSegmenter = Intl as typeof Intl & {
    Segmenter?: new (locale?: string, options?: { granularity: "grapheme" }) => {
      segment(input: string): Iterable<{ segment: string }>;
    };
  };
  const units = typeof intlWithSegmenter.Segmenter === "function"
    ? Array.from(new intlWithSegmenter.Segmenter(undefined, { granularity: "grapheme" }).segment(token), (item) => item.segment)
    : Array.from(token);

  let current = "";
  for (const unit of units) {
    const candidate = current + unit;
    if (current && ctx.measureText(candidate).width > maxWidth) {
      parts.push(current);
      current = unit;
    } else {
      current = candidate;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function wrapParagraph(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = normalized.split("\n");
  const output: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      output.push("");
      continue;
    }
    const words = trimmed.split(/\s+/);
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) {
        output.push(line);
        line = "";
      }
      if (ctx.measureText(word).width <= maxWidth) {
        line = word;
      } else {
        const chunks = splitLongToken(ctx, word, maxWidth);
        output.push(...chunks.slice(0, -1));
        line = chunks[chunks.length - 1] ?? "";
      }
    }
    if (line) output.push(line);
  }
  return output;
}

interface DrawItem {
  text: string;
  font: string;
  color: string;
  lineHeight: number;
  spaceAfter?: number;
  isDivider?: boolean;
}

function createPageCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("appeal_pdf_canvas_unavailable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  // Clean institutional top bar matching VoiceUp Civic Ink palette
  ctx.fillStyle = "#123a8c";
  ctx.fillRect(0, 0, CANVAS_W, 8 * SCALE);
  ctx.textBaseline = "top";
  return { canvas, ctx };
}

function drawPageChrome(
  ctx: CanvasRenderingContext2D,
  fontStack: string,
  heading: string,
  dateIso: string,
  disclaimerLines: readonly string[],
  footerLineY: number,
  pageNumber: number,
  totalPages: number
): void {
  // Header
  ctx.fillStyle = "#123a8c";
  ctx.font = `700 ${9.5 * SCALE}px ${fontStack}`;
  ctx.textAlign = "left";
  ctx.fillText(heading, MARGIN_X, TOP_Y - 12 * SCALE, MAX_TEXT_W - 95 * SCALE);

  ctx.fillStyle = "#64748b";
  ctx.font = `400 ${9.5 * SCALE}px ${FONT_FAMILIES.en}`;
  ctx.textAlign = "right";
  ctx.fillText(dateIso, CANVAS_W - MARGIN_X, TOP_Y - 12 * SCALE);

  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = SCALE;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, TOP_Y + 8 * SCALE);
  ctx.lineTo(CANVAS_W - MARGIN_X, TOP_Y + 8 * SCALE);
  ctx.stroke();

  // Footer (dynamic height: renders every wrapped disclaimer line without truncation)
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = SCALE;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, footerLineY);
  ctx.lineTo(CANVAS_W - MARGIN_X, footerLineY);
  ctx.stroke();

  ctx.fillStyle = "#64748b";
  ctx.font = `400 ${7.2 * SCALE}px ${fontStack}`;
  ctx.textAlign = "left";
  const disclaimerMaxW = MAX_TEXT_W - 72 * SCALE;
  disclaimerLines.forEach((line, idx) => {
    ctx.fillText(line, MARGIN_X, footerLineY + 7 * SCALE + idx * 10.5 * SCALE, disclaimerMaxW);
  });

  ctx.font = `400 ${8 * SCALE}px ${FONT_FAMILIES.en}`;
  ctx.textAlign = "right";
  ctx.fillText(`${pageNumber} / ${totalPages}`, CANVAS_W - MARGIN_X, footerLineY + 7 * SCALE);

  ctx.textAlign = "left";
}

export async function renderIndividualAppealPdfBlob(input: IndividualAppealPdfInput): Promise<Blob> {
  await ensureAppealFonts();
  const { jsPDF } = await import("jspdf");

  const language = input.language ?? "en";
  const dateIso = input.dateIso ?? indiaDay();
  const headingLines = recipientLines(input.recipient);
  const combinedSample = [
    input.heading,
    input.subjectPrefix,
    input.campaignTitle,
    input.appeal,
    input.includedName ?? "",
    input.disclaimer,
    ...headingLines,
    ...(input.alsoTo ?? []).flatMap(recipientLines),
    ...(input.copyTo ?? []).flatMap(recipientLines)
  ].join(" ");
  const fontStack = resolveFontStack(language, combinedSample);

  const measureCanvas = document.createElement("canvas");
  const mctx = measureCanvas.getContext("2d");
  if (!mctx) throw new Error("appeal_pdf_canvas_unavailable");

  const queue: DrawItem[] = [];

  // Recipient block
  const recipientFont = `700 ${11 * SCALE}px ${fontStack}`;
  mctx.font = recipientFont;
  for (const line of headingLines) {
    for (const wrapped of wrapParagraph(mctx, line, MAX_TEXT_W)) {
      queue.push({ text: wrapped, font: recipientFont, color: "#0f172a", lineHeight: 16 * SCALE });
    }
  }
  if (headingLines.length > 0) {
    queue.push({ text: "", font: recipientFont, color: "#0f172a", lineHeight: 10 * SCALE });
  }

  const appendRecipientList = (label: string, items: readonly AppealRecipient[] | undefined) => {
    if (!items || items.length === 0) return;
    const labelFont = `700 ${9.5 * SCALE}px ${fontStack}`;
    const entryFont = `400 ${9.5 * SCALE}px ${fontStack}`;
    mctx.font = labelFont;
    for (const wrapped of wrapParagraph(mctx, label, MAX_TEXT_W)) {
      queue.push({ text: wrapped, font: labelFont, color: "#0f172a", lineHeight: 14 * SCALE });
    }
    mctx.font = entryFont;
    for (const entry of items) {
      const textLine = `- ${recipientLines(entry).join(" | ")}`;
      for (const wrapped of wrapParagraph(mctx, textLine, MAX_TEXT_W)) {
        queue.push({ text: wrapped, font: entryFont, color: "#334155", lineHeight: 13.5 * SCALE });
      }
    }
    queue.push({ text: "", font: entryFont, color: "#334155", lineHeight: 8 * SCALE });
  };
  appendRecipientList(input.alsoToLabel ?? "Also addressed to:", input.alsoTo);
  appendRecipientList(input.copyToLabel ?? "Copy to (CC):", input.copyTo);

  // Subject
  const subjectFont = `700 ${12 * SCALE}px ${fontStack}`;
  mctx.font = subjectFont;
  const subjectLine = `${input.subjectPrefix} ${input.campaignTitle.trim()}`.trim();
  for (const wrapped of wrapParagraph(mctx, subjectLine, MAX_TEXT_W)) {
    queue.push({ text: wrapped, font: subjectFont, color: "#0f172a", lineHeight: 18 * SCALE });
  }
  queue.push({ text: "", font: subjectFont, color: "#0f172a", lineHeight: 6 * SCALE, isDivider: true });
  queue.push({ text: "", font: subjectFont, color: "#0f172a", lineHeight: 10 * SCALE });

  // Body
  const bodyFont = `400 ${11 * SCALE}px ${fontStack}`;
  mctx.font = bodyFont;
  for (const wrapped of wrapParagraph(mctx, input.appeal.trim(), MAX_TEXT_W)) {
    queue.push({
      text: wrapped,
      font: bodyFont,
      color: "#1e293b",
      lineHeight: wrapped === "" ? 11 * SCALE : 18 * SCALE
    });
  }

  // Optional supporter name
  const included = input.includedName?.trim();
  if (included) {
    queue.push({ text: "", font: bodyFont, color: "#0f172a", lineHeight: 18 * SCALE });
    const sigFont = `700 ${11 * SCALE}px ${fontStack}`;
    mctx.font = sigFont;
    for (const wrapped of wrapParagraph(mctx, included, MAX_TEXT_W)) {
      queue.push({ text: wrapped, font: sigFont, color: "#0f172a", lineHeight: 18 * SCALE });
    }
  }

  const disclaimerMaxW = MAX_TEXT_W - 72 * SCALE;
  mctx.font = `400 ${7.2 * SCALE}px ${fontStack}`;
  const disclaimerLines = wrapParagraph(mctx, input.disclaimer, disclaimerMaxW);
  const footerContentHeight = Math.max(1, disclaimerLines.length) * 10.5 * SCALE + 24 * SCALE;
  const footerReserve = Math.max(FOOTER_RESERVE, footerContentHeight + 16 * SCALE);
  const footerLineY = CANVAS_H - Math.max(56 * SCALE, footerContentHeight);
  const contentStartY = TOP_Y + 26 * SCALE;
  const contentEndY = CANVAS_H - footerReserve;

  // Paginate onto high-DPI canvases using native browser Indic shaping
  const pages: Array<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> = [];
  let current = createPageCanvas();
  pages.push(current);
  let y = contentStartY;

  for (const item of queue) {
    if (y + item.lineHeight > contentEndY) {
      current = createPageCanvas();
      pages.push(current);
      y = contentStartY;
    }
    if (item.isDivider) {
      current.ctx.strokeStyle = "#e2e8f0";
      current.ctx.lineWidth = SCALE;
      current.ctx.beginPath();
      current.ctx.moveTo(MARGIN_X, y + 2 * SCALE);
      current.ctx.lineTo(CANVAS_W - MARGIN_X, y + 2 * SCALE);
      current.ctx.stroke();
    } else if (item.text) {
      current.ctx.font = item.font;
      current.ctx.fillStyle = item.color;
      current.ctx.textAlign = "left";
      current.ctx.fillText(item.text, MARGIN_X, y, MAX_TEXT_W);
    }
    y += item.lineHeight + (item.spaceAfter ?? 0);
  }

  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });
  pages.forEach((page, index) => {
    drawPageChrome(
      page.ctx,
      fontStack,
      input.heading,
      dateIso,
      disclaimerLines,
      footerLineY,
      index + 1,
      pages.length
    );
    if (index > 0) doc.addPage();
    doc.addImage(page.canvas.toDataURL("image/jpeg", 0.94), "JPEG", 0, 0, A4_WIDTH_PT, A4_HEIGHT_PT, undefined, "FAST");
  });

  return doc.output("blob");
}

export async function downloadIndividualAppealPdf(input: IndividualAppealPdfInput): Promise<void> {
  const blob = await renderIndividualAppealPdfBlob(input);
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = "voiceup-individual-appeal.pdf";
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
    }
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
