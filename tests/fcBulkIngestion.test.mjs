import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createIngestTracker, markIngestChunk, ingestChunksToRun, summarizeIngestProgress, collectIngestableFiles, chunkForIngestion, compareNaturally, MAX_SHEET_BYTES, BULK_INGEST_CHUNK_SIZE } from "../src/fieldCollection/ingest.ts";

const f = (name, size = 1000, type = "", rel) => Object.assign({ name, size, type }, rel ? { webkitRelativePath: rel } : {});

test("folder selection keeps scans in physical natural order and accounts for every skipped file", () => {
  const files = [
    f("page10.jpg", 5, "image/jpeg", "Khordha/Jatni/page10.jpg"),
    f("page2.jpg", 5, "image/jpeg", "Khordha/Jatni/page2.jpg"),
    f("page1.png", 5, "image/png", "Khordha/Jatni/page1.png"),
    f("book.pdf", 5, "application/pdf", "Khordha/book.pdf"),
    f("notes.txt", 5, "text/plain", "Khordha/notes.txt"),
    f(".DS_Store", 5, "", "Khordha/.DS_Store"),
    f("Thumbs.db", 5, "", "Khordha/Thumbs.db"),
    f("empty.jpg", 0, "image/jpeg", "Khordha/empty.jpg"),
    f("huge.pdf", MAX_SHEET_BYTES + 1, "application/pdf", "Khordha/huge.pdf"),
    f("junk.jpg", 5, "image/jpeg", "__MACOSX/Khordha/junk.jpg"),
    f("scan.HEIC", 5, "", "Puri/scan.HEIC")
  ];
  const { accepted, skipped } = collectIngestableFiles(files);
  assert.deepEqual(accepted.map((a) => a.name), ["book.pdf", "page1.png", "page2.jpg", "page10.jpg", "scan.HEIC"]);
  assert.equal(accepted.length + skipped.length, files.length, "nothing disappears silently");
  const reasons = Object.fromEntries(skipped.map((s) => [s.name.split("/").pop(), s.reason]));
  assert.equal(reasons["notes.txt"], "unsupported_type");
  assert.equal(reasons[".DS_Store"], "hidden_or_system");
  assert.equal(reasons["Thumbs.db"], "hidden_or_system");
  assert.equal(reasons["junk.jpg"], "hidden_or_system");
  assert.equal(reasons["empty.jpg"], "empty");
  assert.equal(reasons["huge.pdf"], "too_large");
});

test("chunking is bounded and lossless for a large inventory", () => {
  const items = Array.from({ length: 2503 }, (_, i) => i);
  const chunks = chunkForIngestion(items);
  assert.ok(chunks.every((c) => c.length <= BULK_INGEST_CHUNK_SIZE));
  assert.deepEqual(chunks.flat(), items);
  assert.deepEqual(chunkForIngestion([], 10), []);
  assert.equal(chunkForIngestion([1, 2, 3], 0).length, 3, "invalid size falls back to 1");
  assert.ok(compareNaturally("a2", "a10") < 0);
});

test("portal exposes folder ingestion through the existing ingestion path with a visible skipped list", () => {
  const portal = readFileSync(new URL("../src/fieldCollection/FieldCollectionPortal.tsx", import.meta.url), "utf8");
  assert.equal(portal.match(/type="file"\s+disabled=\{!canSelectFiles\}/g)?.length, 2);
  assert.equal(portal.match(/if \(!canSelectFiles\) return;/g)?.length, 2);
  assert.match(portal, /canSelectFiles = !busy && !!selectedScope && authorization\?\.authorized === true &&\s+authorization\.canCapture && authorization\.workspaceId === selectedScope\.workspaceId &&\s+authorization\.campaignId === selectedScope\.campaignId/);
  assert.match(portal, /webkitdirectory/);
  assert.match(portal, /handleBulkIngest\(accepted\)/);
  assert.match(portal, /await handleIngestFiles\(chunk\.items\.map/);
  assert.match(portal, /file\(s\) were not ingested/);
});

test("ingestion tracker: a failed chunk never loses the others, is retried alone, and progress adds up", () => {
  const files = Array.from({ length: 95 }, (_, i) => `f${i}.jpg`);
  let t = createIngestTracker(files, 40);
  assert.equal(t.length, 3);
  assert.deepEqual(summarizeIngestProgress(t), { totalChunks: 3, done: 0, failed: 0, pending: 3, totalItems: 95, itemsDone: 0, itemsFailed: 0, finished: false });
  t = markIngestChunk(t, 0, { ok: true });
  t = markIngestChunk(t, 1, { ok: false, error: "network down ".repeat(80) });
  t = markIngestChunk(t, 2, { ok: true });
  const p = summarizeIngestProgress(t);
  assert.deepEqual([p.done, p.failed, p.itemsDone, p.itemsFailed, p.totalItems, p.finished], [2, 1, 55, 40, 95, false]);
  assert.ok(t[1].error.length <= 300, "error text is bounded");
  const retry = ingestChunksToRun(t);
  assert.deepEqual(retry.map((c) => c.index), [1], "only the failed chunk runs again");
  assert.deepEqual(retry[0].items, files.slice(40, 80), "same files, original order");
  t = markIngestChunk(t, 1, { ok: true });
  assert.equal(t[1].attempts, 2);
  assert.equal(t[1].error, undefined);
  assert.equal(summarizeIngestProgress(t).finished, true);
  assert.deepEqual(ingestChunksToRun(t), []);
  assert.deepEqual(summarizeIngestProgress(createIngestTracker([])), { totalChunks: 0, done: 0, failed: 0, pending: 0, totalItems: 0, itemsDone: 0, itemsFailed: 0, finished: true });
});

test("portal wires the tracker: no stale-state overwrite between chunks, retry button, duplicate hashes include staged sheets", () => {
  const src = readFileSync(new URL("../src/fieldCollection/FieldCollectionPortal.tsx", import.meta.url), "utf8");
  assert.match(src, /stagedSheetsRef\.current = updated/);
  assert.match(src, /\.\.\.stagedSheetsRef\.current\.map\(\(x\) => x\.fileSha256\)/);
  assert.match(src, /Retry failed chunks/);
  assert.match(src, /return \{ ok: false, error \}/);
});
