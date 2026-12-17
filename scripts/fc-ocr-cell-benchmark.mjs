import { readFileSync } from "node:fs";
import path from "node:path";
import { ocrSheetByCells, closeCellOcrWorkers } from "../src/fieldCollection/cellOcrPipeline.ts";
const [dir, tess, optsArg = "{}"] = process.argv.slice(2);
const extra = JSON.parse(optsArg);
const truth = JSON.parse(readFileSync(path.join(dir, "truth.json"), "utf8"));
const stat = {}; const t0 = Date.now(); let peak = 0; const sm = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 200);
const nl = (v) => String(v ?? "").normalize("NFC").trim();
for (const sheet of truth) {
  const r = await ocrSheetByCells(readFileSync(path.join(dir, sheet.file)), { tessdataDir: tess, nameLanguage: sheet.lang === "eng" ? "eng" : `${sheet.lang}+eng`, expectedRowCount: sheet.rows.length, headerBands: 1, ...extra });
  const L = (stat[sheet.lang] ??= { truth: 0, out: 0, nameOk: 0, mobOk: 0, pairOk: 0, wrongAssoc: 0, silent: 0, flagged: 0, needFix: 0, sheetsInconsistent: 0, missing: 0, extra: 0 });
  if (!r) { L.truth += sheet.rows.length; L.needFix += sheet.rows.length; L.missing += sheet.rows.length; continue; }
  if (r.sheetExceptions.length) L.sheetsInconsistent++;
  L.out += r.rows.length;
  // by-serial truth: serial s is truth row s; association is correct when the extracted row's own serial matches AND name+mobile belong to the same truth row
  const used = new Set();
  const exc = r.sheetExceptions.length ? r.sheetExceptions : null; if (exc && process.env.FC_BENCH_VERBOSE) console.error(sheet.file, JSON.stringify(exc), JSON.stringify(r.reconciliation));
  for (const row of r.rows) {
    // a pair is correct when name AND mobile come from the SAME truth row (strict association by content)
    const t = sheet.rows.find((x) => !used.has(x.serial) && nl(x.name) === nl(row.fields.name) && x.mobile === row.fields.mobile);
    if (t) { used.add(t.serial); L.pairOk++; }
    else {
      const nameRow = sheet.rows.find((x) => nl(x.name) === nl(row.fields.name)), mobRow = sheet.rows.find((x) => x.mobile === row.fields.mobile);
      if (nameRow && mobRow && nameRow !== mobRow) L.wrongAssoc++;
      if (!row.needsHumanReview) L.silent++;
    }
    if (row.needsHumanReview) L.flagged++;
  }
  for (const t of sheet.rows) {
    L.truth++;
    if (r.rows.some((x) => nl(x.fields.name) === nl(t.name))) L.nameOk++;
    if (r.rows.some((x) => x.fields.mobile === t.mobile)) L.mobOk++;
  }
  L.missing += Math.max(0, sheet.rows.length - r.rows.length); L.extra += Math.max(0, r.rows.length - sheet.rows.length);
  // human workload (rows a reviewer must open = every flagged row + missing rows) = rows a reviewer must touch: wrong rows + correct-but-flagged rows + missing rows
  L.needFix += r.rows.filter((x) => x.needsHumanReview).length + Math.max(0, sheet.rows.length - r.rows.length);
}
clearInterval(sm); await closeCellOcrWorkers();
const wall = Date.now() - t0; let pairs = 0, tr = 0;
const per = Object.fromEntries(Object.entries(stat).map(([k, v]) => { pairs += v.pairOk; tr += v.truth; return [k, { truthRows: v.truth, extractedRows: v.out, missingRows: v.missing, extraRows: v.extra, namePct: +(100 * v.nameOk / v.truth).toFixed(1), mobilePct: +(100 * v.mobOk / v.truth).toFixed(1), pairPct: +(100 * v.pairOk / v.truth).toFixed(1), wrongAssociations: v.wrongAssoc, wrongOrUnmatchedWithoutFlag: v.silent, rowsFlagged: v.flagged, sheetsWithRowException: v.sheetsInconsistent, reviewerTouchPer20Rows: +(20 * v.needFix / v.truth).toFixed(1) }]; }));
console.log(JSON.stringify({ opts: extra, wallMs: wall, sheets: truth.length, peakRssMB: Math.round(peak / 1048576), correctPairsPerHour: Math.round(pairs * 3600000 / wall), per }, null, 1));
