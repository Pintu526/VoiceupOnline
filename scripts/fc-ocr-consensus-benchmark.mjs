#!/usr/bin/env node
/** Real tesseract output -> real consensus. Measures end-to-end mobile/name recall of the unattended worker's OCR path
 * (PRINTED synthetic sheets; not handwriting). usage: node scripts/fc-ocr-consensus-benchmark.mjs FIXTURE_DIR TESSDATA_DIR */
import { readFileSync } from "node:fs";
import path from "node:path";
import { runNodeTesseractOcr } from "../src/fieldCollection/unattendedOcrWorker.ts";
import { reconcileOcrRowCandidates } from "../src/documentIntelligence/consensus.ts";
const [dir, tessdata] = process.argv.slice(2);
const truth = JSON.parse(readFileSync(path.join(dir, "truth.json"), "utf8"));
const out = {};
for (const variant of [false, true]) {
  const stat = {}; const t0 = Date.now(); let peakRss = process.memoryUsage().rss;
  const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 200);
  for (const sheet of truth) {
    const passes = await runNodeTesseractOcr(readFileSync(path.join(dir, sheet.file)), { languages: sheet.lang === "eng" ? ["eng"] : [sheet.lang, "eng"], tessdataDir: tessdata, supplementalDigitPass: variant });
    const c = reconcileOcrRowCandidates(passes);
    const L = (stat[sheet.lang] ??= { truthRows: 0, detected: 0, nameOk: 0, mobileOk: 0, pairOk: 0, pairOkFlagged: 0, silentWrong: 0, flaggedRows: 0, rowsNeedingFix: 0 });
    const norm = (v) => String(v ?? "").normalize("NFC").trim();
    const digits = (v) => String(v ?? "").replace(/\D/g, "");
    const usedRows = new Set();
    for (const r of sheet.rows) {
      L.truthRows++;
      // strict association: the SAME consensus row must carry this person's name AND mobile
      const hit = c.rows.findIndex((x, i) => !usedRows.has(i) && norm(x.fields?.name) === r.name.normalize("NFC") && digits(x.fields?.mobile) === r.mobile);
      const nameAny = c.rows.some((x) => norm(x.fields?.name) === r.name.normalize("NFC"));
      const mobAny = c.rows.some((x) => digits(x.fields?.mobile) === r.mobile);
      if (nameAny) L.nameOk++; if (mobAny) L.mobileOk++;
      if (hit >= 0) { usedRows.add(hit); L.pairOk++; if (c.rows[hit].needsHumanReview) L.pairOkFlagged++; } else L.rowsNeedingFix++;
    }
    L.detected += c.rows.length;
    for (const x of c.rows) {
      if (x.needsHumanReview) L.flaggedRows++;
    }
    // silent error: an output row that matches no true pair but is NOT flagged for review
    c.rows.forEach((x, i) => { if (!usedRows.has(i) && !x.needsHumanReview && (x.fields?.name || x.fields?.mobile)) L.silentWrong++; });
  }
  clearInterval(sampler);
  const wall = Date.now() - t0;
  const total = Object.values(stat).reduce((a, v) => ({ rows: a.rows + v.truthRows, pair: a.pair + v.pairOk }), { rows: 0, pair: 0 });
  out[variant ? "withNumericRepair" : "multilingualOnly"] = {
    wallMs: wall, peakRssMB: Math.round(peakRss / 1048576), sheets: truth.length,
    correctPairsPerHourSingleWorker: Math.round(total.pair * 3600000 / wall),
    perLanguage: Object.fromEntries(Object.entries(stat).map(([k, v]) => [k, {
      rows: v.truthRows, rowDetectionPct: +(100 * v.detected / v.truthRows).toFixed(1), namePct: +(100 * v.nameOk / v.truthRows).toFixed(1),
      mobilePct: +(100 * v.mobileOk / v.truthRows).toFixed(1), pairPct: +(100 * v.pairOk / v.truthRows).toFixed(1),
      humanFixRowsPer20: +(20 * v.rowsNeedingFix / v.truthRows).toFixed(1), silentWrongRows: v.silentWrong, flaggedRows: v.flaggedRows
    }]))
  };
}
console.log(JSON.stringify({ kind: "PRINTED-SYNTHETIC; real tesseract + real consensus; not handwriting", rowsPerSheet: truth[0].rows.length, ...out }, null, 1));
