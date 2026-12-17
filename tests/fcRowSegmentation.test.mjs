import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { inkMap, removeTableLines, detectRowBands, detectColumns, reconcileRows } from "../src/fieldCollection/rowSegmentation.ts";

// Synthetic raster: white page, black text blocks, grey ruling lines.
function page({ w = 600, h = 700, rows, lines = true, cols = [[20, 40], [120, 200], [380, 440]], header = true }) {
  const d = new Uint8Array(w * h).fill(255);
  const rect = (x0, y0, x1, y1, v = 0) => { for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) d[y * w + x] = v; };
  const ys = [];
  let y = 20;
  if (header) { for (const [a, b] of cols) rect(a, y, b, y + 14); y += 40; }
  for (const r of rows) { // r = {h, skip}
    if (!r.skip) for (const [a, b] of cols) rect(a, y, b, y + r.h);
    ys.push(y); y += r.h + 20;
    if (lines) rect(0, y - 8, w, y - 6, 120);
  }
  if (lines) rect(0, 4, w, 6, 120);
  return { data: d, width: w, height: h };
}
const analyse = (img, expected, header) => {
  const { ink } = removeTableLines(inkMap(img), img.width, img.height);
  const bands = detectRowBands(ink, img.width, img.height);
  return { bands, rec: reconcileRows(bands, expected, header), cols: detectColumns(ink, img.width, bands.slice(header ?? 0)) };
};

test("20 regular rows with ruling lines: lines removed, 20 bands, 3 columns, consistent", () => {
  const img = page({ rows: Array.from({ length: 20 }, () => ({ h: 16 })), h: 20 + 40 + 20 * 36 + 30 });
  const { bands, rec, cols } = analyse(img, 20, 1);
  assert.equal(bands.length, 21);
  assert.equal(rec.dataBands, 20); assert.equal(rec.consistent, true);
  assert.equal(cols.length, 3);
});

test("a missing row (blank band) is reported as missing, never silently absorbed", () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ h: 16, skip: i === 7 }));
  const { rec } = analyse(page({ rows, h: 20 + 40 + 20 * 36 + 30 }), 20, 1);
  assert.equal(rec.dataBands, 19); assert.equal(rec.missing, 1); assert.equal(rec.consistent, false);
});

test("two rows merged into one tall band are detected and counted", () => {
  const rows = Array.from({ length: 19 }, () => ({ h: 16 }));
  rows.splice(5, 1, { h: 52 }); // one band as tall as ~2 rows
  const { rec } = analyse(page({ rows, h: 20 + 40 + 19 * 36 + 60 }), 20, 1);
  assert.deepEqual(rec.mergedBandIndexes, [5]);
  assert.equal(rec.consistent, false);
  assert.ok(rec.estimatedRows >= 20 - 1);
});

test("an extra band is reported as extra; without header info and expected=null nothing is invented", () => {
  const { rec } = analyse(page({ rows: Array.from({ length: 22 }, () => ({ h: 16 })), h: 20 + 40 + 22 * 36 + 30 }), 20, 1);
  assert.equal(rec.extra, 2); assert.equal(rec.consistent, false);
  const free = analyse(page({ rows: Array.from({ length: 5 }, () => ({ h: 16 })), h: 300 }), null, 1).rec;
  assert.equal(free.missing, 0); assert.equal(free.extra, 0);
});

test("header auto-detection only when detected bands = expected + 1", () => {
  const img = page({ rows: Array.from({ length: 20 }, () => ({ h: 16 })), h: 20 + 40 + 20 * 36 + 30 });
  const { bands } = analyse(img, 20, 1);
  assert.equal(reconcileRows(bands, 20).headerBands, 1);
  assert.equal(reconcileRows(bands, 25).headerBands, 0);
});

// Opt-in: real engine + sharp on rendered 20-row printed sheets (scripts/fc-ocr-benchmark-render.py). NOT handwriting.
const fixtureDir = process.env.FC_OCR_FIXTURE_DIR, tess = process.env.FC_TESSDATA_DIR;
const skip = fixtureDir && tess && existsSync(path.join(fixtureDir, "truth.json")) ? false : "set FC_OCR_FIXTURE_DIR and FC_TESSDATA_DIR (and FC_SHARP_DIR if sharp is not installed)";
test("real cell OCR on 20-row Hindi/Odia sheets: all rows detected, pairs by cell, wrong rows are flagged", { skip, timeout: 170000 }, async () => {
  const { ocrSheetByCells, closeCellOcrWorkers, loadSharp } = await import("../src/fieldCollection/cellOcrPipeline.ts");
  if (!(await loadSharp())) return;
  const truth = JSON.parse(readFileSync(path.join(fixtureDir, "truth.json"), "utf8")).filter((s) => s.lang !== "eng" && s.file.endsWith("000.png"));
  const nl = (v) => String(v ?? "").normalize("NFC").trim();
  try {
    for (const sheet of truth) {
      const r = await ocrSheetByCells(readFileSync(path.join(fixtureDir, sheet.file)), { tessdataDir: tess, nameLanguage: "hin+ori+eng", expectedRowCount: 20, headerBands: 1 });
      assert.ok(r, "segmentable"); assert.equal(r.rows.length, 20, "no row lost or invented");
      let silentWrong = 0, ok = 0;
      for (const row of r.rows) {
        const hit = sheet.rows.some((t) => nl(t.name) === nl(row.fields.name) && t.mobile === row.fields.mobile);
        if (hit) ok += 1; else if (!row.needsHumanReview) silentWrong += 1;
      }
      assert.equal(silentWrong, 0, `${sheet.file}: every wrong row is flagged for review`);
      assert.ok(ok >= (sheet.lang === "hin" ? 18 : 14), `${sheet.file}: ${ok}/20 correct pairs`);
    }
  } finally { await closeCellOcrWorkers(); }
});
