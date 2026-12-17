#!/usr/bin/env node
/**
 * REAL-ENGINE OCR benchmark (tesseract.js 7 + EN/HI/OR traineddata) on PRINTED synthetic sheets.
 * It measures genuine engine throughput, memory and field recall at several worker counts on THIS machine.
 * It is NOT a handwriting accuracy result and NOT a browser measurement (Node worker threads).
 * usage: node scripts/fc-ocr-real-benchmark.mjs FIXTURE_DIR TESSDATA_DIR [concurrency list e.g. 1,2]
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createWorker } from "tesseract.js";

const [dir, tessdata, concArg = "1,2"] = process.argv.slice(2);
if (!dir || !tessdata) { console.error("usage: fc-ocr-real-benchmark.mjs FIXTURE_DIR TESSDATA_DIR [1,2]"); process.exit(2); }
const truth = JSON.parse(readFileSync(path.join(dir, "truth.json"), "utf8"));
const norm = (s) => s.normalize("NFC").replace(/\s+/g, " ");
const digits = (s) => s.replace(/[^0-9]/g, "");

async function runOnce(concurrency, sheets) {
  const t0 = Date.now(); let peakRss = process.memoryUsage().rss;
  const perLang = {}; const times = [];
  const queue = [...sheets];
  const workers = await Promise.all(Array.from({ length: concurrency }, async () => ({
    // one worker per language lazily; reuse across sheets like a real long-running worker
    byLang: new Map()
  })));
  const getWorker = async (w, lang) => {
    if (!w.byLang.has(lang)) w.byLang.set(lang, await createWorker(lang === "eng" ? "eng" : `${lang}+eng`, 1, { langPath: tessdata, gzip: false, cacheMethod: "none" }));
    return w.byLang.get(lang);
  };
  const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 200);
  await Promise.all(workers.map(async (w) => {
    for (;;) {
      const sheet = queue.shift(); if (!sheet) break;
      const worker = await getWorker(w, sheet.lang);
      const s0 = Date.now();
      const { data } = await worker.recognize(readFileSync(path.join(dir, sheet.file)));
      times.push(Date.now() - s0);
      const text = norm(data.text); const dig = digits(data.text);
      const L = (perLang[sheet.lang] ??= { rows: 0, mobileOk: 0, nameOk: 0, serialOk: 0 });
      for (const r of sheet.rows) {
        L.rows++;
        if (dig.includes(r.mobile)) L.mobileOk++;
        if (text.includes(norm(r.name))) L.nameOk++;
        if (new RegExp(`(^|\\D)${r.serial}(\\D|$)`).test(data.text)) L.serialOk++;
      }
    }
  }));
  clearInterval(sampler);
  for (const w of workers) for (const wk of w.byLang.values()) await wk.terminate();
  const wall = Date.now() - t0; times.sort((a, b) => a - b);
  return {
    concurrency, sheets: sheets.length, wallMs: wall, sheetsPerMin: +(sheets.length * 60000 / wall).toFixed(1),
    p50SheetMs: times[Math.floor(times.length / 2)], p95SheetMs: times[Math.floor(times.length * 0.95)],
    peakRssMB: Math.round(peakRss / 1048576),
    recall: Object.fromEntries(Object.entries(perLang).map(([k, v]) => [k, {
      rows: v.rows, mobilePct: +(100 * v.mobileOk / v.rows).toFixed(1), namePct: +(100 * v.nameOk / v.rows).toFixed(1), serialPct: +(100 * v.serialOk / v.rows).toFixed(1)
    }]))
  };
}
const results = [];
for (const c of concArg.split(",").map(Number)) results.push(await runOnce(c, truth));
console.log(JSON.stringify({ kind: "PRINTED-SYNTHETIC real tesseract.js engine; Node; not handwriting; not browser", cpus: (await import("node:os")).cpus().length, results }, null, 1));
