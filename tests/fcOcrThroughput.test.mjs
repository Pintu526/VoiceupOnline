// Browser OCR pipeline throughput: registration stays sequential and ordered; OCR + persistence overlap in a bounded pool.
// Timings are real wall-clock measurements of the real pool with simulated per-sheet latencies (upload 20 ms, OCR 80 ms).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createBoundedTaskPool, resolveOcrConcurrency, OCR_CONCURRENCY_KEY } from "../src/fieldCollection/ingest.ts";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(concurrency, sheets = 30) {
  const pool = createBoundedTaskPool(concurrency);
  const registered = [], finished = [];
  let peak = 0, live = 0;
  const t = Date.now();
  for (let i = 0; i < sheets; i++) {
    await sleep(20); registered.push(i);                 // sequential upload + registration
    await pool.run(async () => { live++; peak = Math.max(peak, live); await sleep(80); live--; finished.push(i); });
  }
  await pool.drain();
  return { ms: Date.now() - t, registered, finished, peak };
}

test("pool: ordered registration, bounded parallelism, everything finishes, measured speed-up", async () => {
  const seq = await run(1), two = await run(2), three = await run(3);
  console.log(`  [ocr-sim] 30 sheets: sequential ${seq.ms} ms (${(30000 / seq.ms).toFixed(1)} sheets/s) | pool 2: ${two.ms} ms (${(30000 / two.ms).toFixed(1)}/s) | pool 3: ${three.ms} ms (${(30000 / three.ms).toFixed(1)}/s)`);
  for (const r of [seq, two, three]) {
    assert.deepEqual(r.registered, Array.from({ length: 30 }, (_, i) => i), "physical order of registration preserved");
    assert.equal(r.finished.length, 30, "no sheet lost");
  }
  assert.equal(seq.peak, 1);
  assert.ok(two.peak <= 2 && three.peak <= 3, "never exceeds the limit");
  assert.ok(two.ms < seq.ms * 0.7, `pool of 2 is clearly faster (${two.ms} vs ${seq.ms})`);
  assert.ok(three.ms <= two.ms * 1.05, "more slots never slower");
});

test("a failing task never stops the pool; drain waits for the slow ones", async () => {
  const pool = createBoundedTaskPool(2);
  const done = [];
  await pool.run(async () => { throw new Error("boom"); });
  await pool.run(async () => { await sleep(30); done.push("a"); });
  await pool.run(async () => { await sleep(10); done.push("b"); });
  await pool.drain();
  assert.deepEqual(done.sort(), ["a", "b"]);
  assert.equal(pool.inFlight, 0);
});

test("concurrency setting: default 2, bounded 1-4, bad or unavailable storage falls back", () => {
  const st = (v) => ({ getItem: (k) => (k === OCR_CONCURRENCY_KEY ? v : null) });
  assert.equal(resolveOcrConcurrency(null), 2);
  assert.equal(resolveOcrConcurrency(st("1")), 1);
  assert.equal(resolveOcrConcurrency(st("4")), 4);
  assert.equal(resolveOcrConcurrency(st("9")), 2);
  assert.equal(resolveOcrConcurrency(st("abc")), 2);
  assert.equal(resolveOcrConcurrency({ getItem() { throw new Error("blocked"); } }), 2);
  assert.equal(createBoundedTaskPool(99).max, 8);
  assert.equal(createBoundedTaskPool(0).max, 1);
});

test("portal: registration loop stays sequential, OCR goes through the pool and is drained before the summary", () => {
  const src = readFileSync(new URL("../src/fieldCollection/FieldCollectionPortal.tsx", import.meta.url), "utf8");
  assert.match(src, /const ocrPool = createBoundedTaskPool\(resolveOcrConcurrency/);
  assert.match(src, /await ocrPool\.run\(async \(\) => \{[\s\S]{0,200}runConsensusOcrOnSheet\(ocrBlob/);
  const normalized = src.replace(/\r\n/g, "\n");
  const drainAt = normalized.indexOf("await ocrPool.drain();");
  const summaryAt = normalized.indexOf("setStatusMessage(\n        uploaded === 0");
  assert.ok(drainAt > 0 && summaryAt > drainAt, "OCR pool must drain before the upload summary");
  assert.match(normalized.slice(drainAt, summaryAt), /if \(failures\)[\s\S]*loadAuthorizedPortal\(\)/, "partial failure refresh must run before returning");
  assert.match(src, /for \(const sheet of queued\) \{/);
});
