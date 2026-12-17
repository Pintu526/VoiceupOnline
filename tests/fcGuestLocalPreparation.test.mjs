import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveFieldCollectionRoute } from "../src/utils/routing.ts";
import { buildFieldCollectionEntryHref } from "../src/fieldCollection/entryLinks.ts";
import {
  savePreparation, listPreparationsForScope, removeFilesBySha256, cancelPreparation, cancelAllPreparations,
  purgeExpiredPreparations, sha256Hex, PREPARATION_TTL_MS
} from "../src/fieldCollection/guestLocalStash.ts";
import { buildCollectionGeography, geographyBatchKey } from "../src/fieldCollection/collectionGeography.ts";
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const A = { workspaceId: "wA", campaignId: "cA" }, B = { workspaceId: "wB", campaignId: "cB" };
const file = (name, bytes) => new File([new Uint8Array(bytes)], name, { type: name.endsWith(".pdf") ? "application/pdf" : "image/jpeg" });

test("route: intent and public slug are hints; malformed scope stays invalid; unknown intent ignored", () => {
  const r = resolveFieldCollectionRoute("/field-collection", "?intent=scan&campaignSlug=gau-samman-ahvaan-abhiyan");
  assert.deepEqual(r, { invalid: false, intent: "scan", campaignSlug: "gau-samman-ahvaan-abhiyan" });
  assert.equal(resolveFieldCollectionRoute("/field-collection", "?workspaceId=w&campaignId=c&intent=admin").intent, undefined);
  assert.equal(resolveFieldCollectionRoute("/field-collection", "?workspaceId=w&intent=scan").invalid, true);
  assert.equal(resolveFieldCollectionRoute("/field-collection", "?campaignSlug=BAD%20SLUG").campaignSlug, undefined);
  assert.deepEqual(resolveFieldCollectionRoute("/field-collection", ""), { invalid: false });
});

test("homepage links carry ONLY the public slug and intent (no ids, no personal data)", () => {
  const q = new URL(buildFieldCollectionEntryHref("gau-samman-ahvaan-abhiyan", "upload"), "https://x.test").searchParams;
  assert.deepEqual([...q.keys()].sort(), ["campaignSlug", "intent"]);
});

test("homepage change fence: one guarded render line, no capture/PDF/upload logic on the public page", () => {
  const page = read("src/pages/PublicCampaignPage.tsx");
  assert.equal((page.match(/<GsaaFieldCollectionActions/g) ?? []).length, 1);
  assert.match(page, /premiumPresentation && campaign\.slug === GAU_SAMMAN_PREMIUM_SLUG && \(<GsaaFieldCollectionActions language=\{language\} campaignSlug=\{campaign\.slug\} \/>\)/);
  assert.doesNotMatch(read("src/components/GsaaFieldCollectionActions.tsx"), /DocumentCamera|jspdf|fetch\(|supabase|workspaceId/);
});

test("GSAA-01: a preparation is bound to one workspace+campaign; another campaign never sees it; failure is surfaced", async () => {
  await cancelAllPreparations();
  const saved = await savePreparation(A, [file("a.jpg", [1, 2, 3])]);
  assert.equal(saved.ok === false && saved.reason === "storage_unavailable", true); // Node has no IndexedDB: surfaced, not swallowed
  assert.equal((await listPreparationsForScope(A)).length, 1);   // still held in this page's memory
  assert.equal((await listPreparationsForScope(B)).length, 0);   // never offered to an unrelated campaign
  assert.equal((await listPreparationsForScope({ workspaceId: "wA", campaignId: "cB" })).length, 0);
});

test("GSAA-01: records carry id + created/expiry and are purged on expiry; cancel and discard remove them", async () => {
  await cancelAllPreparations();
  const t0 = 1_000_000;
  await savePreparation(A, [file("a.jpg", [1])], undefined, t0);
  const [rec] = await listPreparationsForScope(A, t0 + 1);
  assert.ok(rec.id && rec.createdAt === t0 && rec.expiresAt === t0 + PREPARATION_TTL_MS);
  assert.equal((await listPreparationsForScope(A, t0 + PREPARATION_TTL_MS - 1)).length, 1);
  assert.equal((await listPreparationsForScope(A, t0 + PREPARATION_TTL_MS + 1)).length, 0);
  assert.equal(await purgeExpiredPreparations(t0 + PREPARATION_TTL_MS + 1), 0);
  const s = await savePreparation(A, [file("b.jpg", [2])]); assert.ok(s.ok || s.reason);
  const [r2] = await listPreparationsForScope(A); await cancelPreparation(r2.id);
  assert.equal((await listPreparationsForScope(A)).length, 0);
});

test("GSAA-02: only confirmed-persisted documents are cleared; failed ones are retained; record removed when empty", async () => {
  await cancelAllPreparations();
  const f1 = file("one.jpg", [1, 1]), f2 = file("two.pdf", [2, 2, 2]);
  await savePreparation(A, [f1, f2]);
  const [rec] = await listPreparationsForScope(A);
  const h1 = await sha256Hex(f1);
  assert.equal(await removeFilesBySha256(rec.id, new Set([h1])), 1);
  const [after] = await listPreparationsForScope(A);
  assert.deepEqual(after.files.map((f) => f.name), ["two.pdf"]);          // retained for retry
  assert.equal(await removeFilesBySha256(rec.id, new Set(["not-a-hash"])), 0);
  assert.equal(await removeFilesBySha256(rec.id, new Set([after.files[0].sha256])), 1);
  assert.equal((await listPreparationsForScope(A)).length, 0);
});

test("GSAA-03: geography needs country/state/district/block, classifies rural/urban, unknown must be explicit, nothing invented", () => {
  const base = { state: "Odisha", district: "Khordha", block: "Bhubaneswar" };
  assert.equal(buildCollectionGeography({ ...base, district: "" }, { urbanLocalBody: false, unknownHistorical: false }), null);
  assert.equal(buildCollectionGeography({ ...base, block: "" }, { urbanLocalBody: false, unknownHistorical: false }), null);
  assert.equal(buildCollectionGeography({ state: "", district: "", block: "" }, { urbanLocalBody: false, unknownHistorical: false }), null);
  const urban = buildCollectionGeography(base, { urbanLocalBody: true, unknownHistorical: false });
  assert.equal(urban.locationClass, "urban"); assert.equal(urban.country, "India");
  assert.equal(buildCollectionGeography(base, { urbanLocalBody: false, unknownHistorical: false }).locationClass, "rural");
  const unk = buildCollectionGeography({ state: "Odisha", district: "x", block: "y" }, { urbanLocalBody: false, unknownHistorical: true });
  assert.equal(unk.locationClass, "unknown_historical"); assert.equal(unk.state, "");   // no invented location
});

test("GSAA-03: a different geography or uploader selects a different batch key; same inputs are stable", () => {
  const g = (district) => buildCollectionGeography({ state: "Odisha", district, block: "B" }, { urbanLocalBody: false, unknownHistorical: false });
  assert.equal(geographyBatchKey("u1", g("Puri")), geographyBatchKey("u1", g("Puri")));
  assert.notEqual(geographyBatchKey("u1", g("Puri")), geographyBatchKey("u1", g("Khordha")));
  assert.notEqual(geographyBatchKey("u1", g("Puri")), geographyBatchKey("u2", g("Puri")));
});

test("GSAA-02: portal no longer auto-ingests; submission is explicit; no free-text geography remains", () => {
  const portal = read("src/fieldCollection/FieldCollectionPortal.tsx");
  assert.doesNotMatch(portal, /takePreparedFiles|preparedHandedOver|updateSessionGeo/);
  assert.match(portal, /PreparedDocumentsPanel/); assert.match(portal, /SessionCollectionGeography/);
  const panel = read("src/fieldCollection/PreparedDocumentsPanel.tsx");
  assert.match(panel, /I confirm these documents are for this campaign and this account/);
  assert.match(panel, /removeFilesBySha256/);
});

test("edge download action is authorized by SQL and never exposes a path without a signed URL", () => {
  const fn = read("supabase/functions/voiceup-field-collection/index.ts");
  assert.match(fn, /voiceup_fc_authorize_document_download_v1/);
  assert.match(fn, /createSignedUrl\(String\(allowed\.path\), 120/);
  assert.doesNotMatch(read("supabase/migrations/20261217020000_fc_public_uploader_hardening.sql"), /grant execute[^;]*(voiceup_fc_join|voiceup_fc_list_documents|authorize_document)[^;]*to anon/i);
});

test("CSV export: formula-injection safe, quoted, BOM, same filters contract, walks every page and reports truncation", async () => {
  const { csvCell, documentsToCsv, collectAllPages } = await import("../src/fieldCollection/documentsCsv.ts");
  assert.equal(csvCell("=HYPERLINK(\"x\")"), "\"'=HYPERLINK(\"\"x\"\")\""); assert.equal(csvCell("+1"), "'+1"); assert.equal(csvCell("a,b"), "\"a,b\""); assert.equal(csvCell("ଓଡ଼ିଆ"), "ଓଡ଼ିଆ");
  const doc = (n, o = {}) => ({ kind: "sheet", id: `id${n}`, filename: `f${n}.jpg`, byteSize: 1, sha256: "h", pageCount: 1, batchId: "b", createdAt: "2026-12-17T00:00:00Z", isOriginal: true, mediaType: "image", ownedByMe: true, ...o });
  const csv = documentsToCsv([doc(1), doc(2, { isOriginal: false, filename: "=cmd" })]);
  assert.ok(csv.startsWith("\uFEFFdocument_id,kind,origin")); assert.match(csv, /derived_page/); assert.match(csv, /'=cmd/); assert.equal(csv.trim().split("\r\n").length, 3);
  const pages = [[doc(1), doc(2)], [doc(3), doc(4)], [doc(5)]]; let calls = 0;
  const fetchPage = async (cur) => { const i = cur ? Number(cur.id) : 0; calls += 1; return { items: pages[i], hasMore: i < 2, nextCursor: i < 2 ? { createdAt: "x", id: String(i + 1) } : null }; };
  const all = await collectAllPages(fetchPage); assert.equal(all.items.length, 5); assert.equal(all.truncated, false); assert.equal(calls, 3);
  const cut = await collectAllPages(fetchPage, 3); assert.equal(cut.items.length, 3); assert.equal(cut.truncated, true);
  assert.match(read("src/fieldCollection/DocumentArchivePanel.tsx"), /listFieldCollectionDocumentsPage\(workspaceId, campaignId, \{ limit: 200, cursor: cur, filters \}\)/);
});
