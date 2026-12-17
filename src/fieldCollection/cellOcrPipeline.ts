// Node-only (unattended worker / benchmarks). Never imported by browser code; `sharp` is loaded dynamically and is an
// optional dependency, so a machine without it simply keeps the existing whole-page OCR path.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { ReconciledSheetConsensus, ReconciledSheetRow } from "../documentIntelligence/consensus.ts";
import { detectColumns, detectRowBands, estimateSkewDegrees, inkMap, reconcileRows, removeTableLines, type Band, type ColumnSpan, type RowReconciliation } from "./rowSegmentation.ts";

type Role = "serial" | "name" | "mobile";
export interface CellOcrOptions {
  tessdataDir?: string;
  /** Tesseract language expression for names, e.g. "ori+eng" or "hin+eng". */
  nameLanguage: string;
  expectedRowCount?: number | null;
  headerBands?: number;
  columnRoles?: Role[];
  /** Upscale Odia name cells whose text is smaller than this many pixels high (default 70). 0 disables upscaling. */
  upscaleBelowPx?: number;
  /** Upscale factor for those cells (default 2; measured: 2x helps Odia, 3x does not). */
  upscaleFactor?: number;
  /** Second independent name read at a different scale for non-Latin names (default true). */
  secondNameRead?: boolean;
}
export interface CellOcrResult extends ReconciledSheetConsensus {
  reconciliation: RowReconciliation;
  sheetExceptions: string[];
  timings: { decodeMs: number; segmentMs: number; ocrMs: number };
}

let sharpPromise: Promise<any> | null = null;
export async function loadSharp(): Promise<any | null> {
  sharpPromise ??= (async () => {
    const spec = "sharp";
    try { const m: any = await import(/* @vite-ignore */ spec); return m.default ?? m; } catch { /* try explicit dir */ }
    const dir = process.env.FC_SHARP_DIR;
    if (dir) { try { return createRequire(path.join(dir, "x.js"))("sharp"); } catch { return null; } }
    return null;
  })();
  return sharpPromise;
}

const workers = new Map<string, Promise<any>>();
async function getWorker(lang: string, mode: "text" | "digits", tessdataDir?: string) {
  const key = `${lang}|${mode}|${tessdataDir ?? ""}`;
  if (!workers.has(key)) {
    workers.set(key, (async () => {
      const { createWorker } = await import("tesseract.js");
      const w = await createWorker(lang, 1, tessdataDir && existsSync(tessdataDir) ? { langPath: tessdataDir, gzip: true, cacheMethod: "none" } : {});
      await w.setParameters(mode === "digits"
        ? { tessedit_pageseg_mode: "7" as any, tessedit_char_whitelist: "0123456789" }
        : { tessedit_pageseg_mode: "7" as any });
      return w;
    })());
  }
  return workers.get(key)!;
}
export async function closeCellOcrWorkers(): Promise<void> {
  const all = [...workers.values()]; workers.clear();
  for (const p of all) { try { await (await p).terminate(); } catch { /* ignore */ } }
}

const clean = (s: string) => s.normalize("NFC").replace(/[|_\[\]{}<>~`^]+/g, " ").replace(/\s+/g, " ").replace(/^[\s.,:;\-–—'"]+|[\s.,:;\-–—'"]+$/g, "");
const NON_LATIN = /[ऀ-ॿ଀-୿]/;

function assignColumns(cols: ColumnSpan[], roles: Role[]): Map<Role, ColumnSpan> | null {
  if (cols.length < roles.length) return null;
  const out = new Map<Role, ColumnSpan>();
  if (cols.length === roles.length) { roles.forEach((r, i) => out.set(r, cols[i])); return out; }
  // More ink columns than roles (word gaps inside a name): serial = leftmost, mobile = rightmost, name = everything between.
  const middle = cols.slice(1, -1);
  if (!middle.length) return null;
  out.set("serial", cols[0]);
  out.set("name", { x0: middle[0].x0, x1: middle[middle.length - 1].x1 });
  out.set("mobile", cols[cols.length - 1]);
  return out;
}

/** Segment the sheet into row bands/columns and OCR name, mobile and serial cells independently. Returns null when the sheet cannot be segmented (caller falls back to whole-page OCR). */
export async function ocrSheetByCells(image: Buffer, opts: CellOcrOptions): Promise<CellOcrResult | null> {
  const sharp = await loadSharp();
  if (!sharp) return null;
  const t0 = performance.now();
  // greyscale + light speckle removal (median 3); the original scan bytes are never modified or discarded
  let full = await sharp(image, { failOn: "none" }).rotate().greyscale().median(3).raw().toBuffer({ resolveWithObject: true });
  const analyse = async (raw: { data: Buffer; info: { width: number; height: number } }) => {
    const w = raw.info.width, h = raw.info.height, f = Math.min(1, 1800 / w);
    if (f >= 1) return { img: { data: new Uint8Array(raw.data), width: w, height: h }, f };
    const small = await sharp(raw.data, { raw: { width: w, height: h, channels: 1 } }).resize({ width: Math.round(w * f) }).raw().toBuffer({ resolveWithObject: true });
    return { img: { data: new Uint8Array(small.data), width: small.info.width, height: small.info.height }, f };
  };
  let { img: analysis, f } = await analyse(full);
  // deskew when the page is measurably rotated (scans are rarely perfectly square)
  const skew = estimateSkewDegrees(removeTableLines(inkMap(analysis), analysis.width, analysis.height).ink, analysis.width, analysis.height);
  if (Math.abs(skew) >= 0.15) {
    full = await sharp(full.data, { raw: { width: full.info.width, height: full.info.height, channels: 1 } }).rotate(-skew, { background: "#ffffff" }).flatten({ background: "#ffffff" }).greyscale().raw().toBuffer({ resolveWithObject: true });
    ({ img: analysis, f } = await analyse(full));
  }
  const W = full.info.width, H = full.info.height;
  const t1 = performance.now();
  const ink0 = inkMap(analysis);
  const { ink } = removeTableLines(ink0, analysis.width, analysis.height);
  const bands = detectRowBands(ink, analysis.width, analysis.height);
  const rec = reconcileRows(bands, opts.expectedRowCount ?? null, opts.headerBands);
  const dataBands: Band[] = bands.slice(rec.headerBands);
  const roles = opts.columnRoles ?? ["serial", "name", "mobile"];
  const cols = detectColumns(ink, analysis.width, dataBands);
  const assigned = assignColumns(cols, roles);
  const t2 = performance.now();
  if (!dataBands.length || !assigned) return null;

  const upscaleBelow = opts.upscaleBelowPx ?? 70;
  const secondRead = opts.secondNameRead !== false;
  const inv = 1 / f;
  const crop = async (b: Band, c: ColumnSpan, scale: number): Promise<Buffer> => {
    const padY = Math.max(2, Math.round((b.y1 - b.y0) * 0.15 * inv)), padX = 4;
    const left = Math.max(0, Math.floor(c.x0 * inv) - padX), top = Math.max(0, Math.floor(b.y0 * inv) - padY);
    const width = Math.min(W - left, Math.ceil((c.x1 - c.x0) * inv) + 2 * padX), height = Math.min(H - top, Math.ceil((b.y1 - b.y0) * inv) + 2 * padY);
    let s = sharp(full.data, { raw: { width: W, height: H, channels: 1 } }).extract({ left, top, width, height });
    if (scale !== 1) s = s.resize({ width: Math.round(width * scale), kernel: "lanczos3" });
    return s.extend({ top: 8, bottom: 8, left: 12, right: 12, background: "#ffffff" }).withMetadata({ density: 300 }).png().toBuffer();
  };

  const nameW = await getWorker(opts.nameLanguage, "text", opts.tessdataDir);
  const digitW = await getWorker("eng", "digits", opts.tessdataDir);
  const nonLatinSheet = /ori|hin/.test(opts.nameLanguage);
  const isOdia = /ori/.test(opts.nameLanguage);
  const sheetExceptions: string[] = [];
  if (!rec.consistent) sheetExceptions.push(`row_count_inconsistent(expected=${rec.expected ?? "unknown"},estimated=${rec.estimatedRows},merged=${rec.mergedBandIndexes.length},split=${rec.splitBandIndexes.length})`);

  const rows: ReconciledSheetRow[] = [];
  const serials: number[] = [];
  for (let i = 0; i < dataBands.length; i += 1) {
    const b = dataBands[i];
    const textPx = Math.round((b.y1 - b.y0) * inv);
    const up = opts.upscaleFactor ?? 2;
    const scaleA = isOdia && upscaleBelow > 0 && textPx < upscaleBelow ? up : 1;
    const reasons: string[] = [];
    if (rec.mergedBandIndexes.includes(i)) reasons.push("merged_rows_suspected");
    if (rec.splitBandIndexes.includes(i)) reasons.push("split_row_suspected");
    if (sheetExceptions.length) reasons.push("sheet_row_count_inconsistent");

    const nameCell = assigned.get("name")!, mobCell = assigned.get("mobile")!, serCell = assigned.get("serial");
    const readA = await nameW.recognize(await crop(b, nameCell, scaleA));
    const nameA = clean(String(readA.data.text ?? ""));
    let name = nameA, nameConf = (readA.data.confidence ?? 0) / 100;
    const passes = ["cell-name-a"];
    if (nonLatinSheet && secondRead) {
      const readB = await nameW.recognize(await crop(b, nameCell, scaleA === 1 ? (isOdia && upscaleBelow > 0 ? up : 1) : 1));
      const nameB = clean(String(readB.data.text ?? ""));
      passes.push("cell-name-b");
      if (nameB !== nameA) reasons.push("name_reads_disagree");
    }
    const readM = await digitW.recognize(await crop(b, mobCell, 1));
    let mobile = String(readM.data.text ?? "").replace(/\D/g, "");
    if (mobile.length === 12 && mobile.startsWith("91")) mobile = mobile.slice(2);
    if (mobile.length === 11 && mobile.startsWith("0")) mobile = mobile.slice(1);
    const mobConf = (readM.data.confidence ?? 0) / 100;
    passes.push("cell-mobile");
    let serial: number | null = null;
    if (serCell) {
      const readS = await digitW.recognize(await crop(b, serCell, 1));
      const d = String(readS.data.text ?? "").replace(/\D/g, "");
      if (d && Number(d) > 0 && Number(d) <= 500) serial = Number(d);
    }
    if (serial != null) serials.push(serial);

    const invalid: ("mobile")[] = [];
    if (!name) reasons.push("name_missing"); else if (nameConf < (NON_LATIN.test(name) ? 0.9 : 0.7)) reasons.push("name_low_confidence"); // printed-sheet calibration: correct Odia names >=0.95, wrong <=0.87; handwriting needs its own calibration
    if (!mobile) reasons.push("mobile_missing");
    else if (!/^[6-9]\d{9}$/.test(mobile)) { reasons.push("mobile_invalid_format"); invalid.push("mobile"); }
    else if (mobConf < 0.8) reasons.push("mobile_low_confidence");
    if (serial == null) reasons.push("serial_unreadable");
    if (NON_LATIN.test(name) && passes.length < 3) reasons.push("single_ocr_read_non_latin_name");

    rows.push({
      sheetRowIndex: i, reportedSerialNumber: serial, missingBeforeRow: false,
      fields: { name, mobile, village: "", district: "", state: "" },
      candidateValues: { name: [nameA], mobile: [mobile] },
      fieldConfidence: { name: nameConf, mobile: mobConf, village: 0, district: 0, state: 0 },
      conflictingFields: reasons.includes("name_reads_disagree") ? ["name"] : [],
      missingFields: [...(!name ? ["name" as const] : []), ...(!mobile ? ["mobile" as const] : [])],
      invalidFields: invalid, consensusConfidence: Math.min(nameConf || 0, mobConf || 0),
      evidenceBbox: { x: nameCell.x0 / analysis.width, y: b.y0 / analysis.height, width: (mobCell.x1 - nameCell.x0) / analysis.width, height: (b.y1 - b.y0) / analysis.height, lineStart: i, lineEnd: i },
      sourcePasses: passes, needsHumanReview: reasons.length > 0, reviewReasons: reasons
    });
  }
  const missingSerialNumbers: number[] = [];
  if (serials.length) { const set = new Set(serials); for (let n = 1; n <= Math.max(...serials); n += 1) if (!set.has(n)) missingSerialNumbers.push(n); }
  if (missingSerialNumbers.length) sheetExceptions.push(`serials_missing:${missingSerialNumbers.join(",")}`);
  const t3 = performance.now();
  return {
    rows, missingSerialNumbers, conflictCount: rows.filter((r) => r.conflictingFields.length).length,
    needsReviewCount: rows.filter((r) => r.needsHumanReview).length,
    averageConfidence: rows.length ? rows.reduce((a, r) => a + r.consensusConfidence, 0) / rows.length : 0,
    providerIdsUsed: ["tesseract-cells"], reconciliation: rec, sheetExceptions,
    timings: { decodeMs: Math.round(t1 - t0), segmentMs: Math.round(t2 - t1), ocrMs: Math.round(t3 - t2) }
  } as CellOcrResult;
}
