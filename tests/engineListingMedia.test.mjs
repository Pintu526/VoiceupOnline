// Pictures, a film, papers and other languages on a listing, on real PostgreSQL.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeSkip } from "./support/nativePg.mjs";
import { startCommerce } from "./support/engineCommerce.mjs";
import { fitted, kindOf } from "../src/engine/saas/media/shrink.ts";

const flat = (x) => x.replace(/\n/g, ""), jpeg = (n, size = 900) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, n]), Buffer.alloc(size, n)]).toString("base64"), pdf = (n) => Buffer.from(`%PDF-1.4 paper ${n}`).toString("base64");
test("a picture is never drawn larger than it was, and its kind is read from its bytes", () => { assert.deepEqual([fitted(4000, 3000, 1400), fitted(300, 200, 1400), fitted(1, 9000, 420)], [[1400, 1050], [300, 200], [1, 420]]); assert.equal(kindOf(jpeg(1)), "image/jpeg"); });
test("pictures, papers and languages", { skip: nativeSkip, timeout: 170000 }, async (t) => {
  const s = await startCommerce(), { a, asha, bina, buyer, admin } = s, owner = a.owner, M = (who, f, x) => who.rpc(`voiceup_engine_market_${f}`, x), anon = await s.as("anon"), pub = async (f, ...x) => (await anon.query(`SELECT public.voiceup_engine_market_${f}(${x.map((_, i) => `$${i + 1}`).join()}) r`, x)).rows[0].r;
  const no = (p, status, code) => assert.rejects(p, (e) => { assert.equal(e.code, `EN${status}`, e.message); if (code) assert.equal(e.message, code); return true; }), add = (who, id, x) => M(who, "add_media", { p_listing_id: id, p_input: x }), pic = (n, x = {}) => ({ kind: "picture", mime: "image/jpeg", content: jpeg(n), small: jpeg(n, 90), alt: `Side ${n}`, ...x });
  try {
    const save = async () => (await M(asha, "save_listing", { ...a.inst, p_listing_id: null, p_input: { kind: "product", title: "Cow ghee", description: "Slow made", category: ["furniture"], territory: ["in", "in-state-odisha"], priceMinor: 100, currency: "INR", stock: 5 }, p_expected_revision: null }));
    const l = await save(), id = l.listingId;
    await t.test("pictures wait with the listing and appear with it; false files, strangers and too many are refused", async () => {
      await no(add(asha, id, pic(1, { mime: "image/png" })), 400, "invalid_file"); await no(add(asha, id, { kind: "picture", mime: "text/html", content: Buffer.from("<script>").toString("base64") }), 400); await no(add(asha, id, pic(1, { content: jpeg(1, 600000) })), 400); await no(add(bina, id, pic(1)), 404);
      const [p, q] = [await add(asha, id, pic(1)), await add(asha, id, pic(2))]; await no(add(asha, id, pic(1)), 409, "file_there_already"); await no(pub("gallery", id), 404); assert.equal(await pub("media", p.mediaId, false), null); assert.equal((await M(asha, "gallery", { p_listing_id: id })).files.length, 2);
      await M(owner, "review_listing", { p_listing_id: id, p_expected_revision: l.revision, p_publish: true, p_note: null }); const seen = await pub("gallery", id); assert.deepEqual(seen.files.map((f) => [f.alt, f.status]), [["Side 1", undefined], ["Side 2", undefined]]); assert.equal(flat((await pub("media", p.mediaId, false)).content), jpeg(1)); assert.equal(flat((await pub("cards", [id], "en"))[0].picture), jpeg(1, 90));
      await M(asha, "media_step", { p_media_id: q.mediaId, p_step: "first" }); assert.equal((await pub("cards", [id], "en"))[0].alt, "Side 2"); await no(M(bina, "media_step", { p_media_id: q.mediaId, p_step: "remove" }), 404); await no(M(owner, "media_step", { p_media_id: q.mediaId, p_step: "remove" }), 400);
      for (const n of [3, 4, 5, 6, 7, 8]) await add(asha, id, pic(n)); await no(add(asha, id, pic(9)), 429, "too_many_files"); assert.equal((await pub("gallery", id)).files.length, 2, "later pictures wait");
    });
    await t.test("the marketplace shows or refuses later ones; a refusal needs a reason and reaches the seller", async () => {
      const waiting = await M(owner, "media_waiting", a.inst); assert.equal(waiting.length, 6); await no(M(asha, "media_waiting", a.inst), 404); await no(M(owner, "media_step", { p_media_id: waiting[0].mediaId, p_step: "refuse" }), 400, "reason_required"); await M(owner, "media_step", { p_media_id: waiting[0].mediaId, p_step: "refuse", p_note: "Too dark" }); await M(owner, "media_step", { p_media_id: waiting[1].mediaId, p_step: "show" });
      assert.equal((await pub("gallery", id)).files.length, 3); assert.equal((await M(asha, "gallery", { p_listing_id: id })).files.find((f) => f.status === "refused").note, "Too dark"); assert.ok((await M(asha, "notices", { ...a.inst, p_read_up_to: null })).notices.some((n) => n.kind === "media_refused"));
    });
    await t.test("a paper shows only after a look and before its last day, and can be filtered for", async () => {
      await no(add(asha, id, { kind: "paper", mime: "application/pdf", content: pdf(1) }), 400); await no(add(asha, id, { kind: "paper", mime: "application/pdf", content: pdf(1), title: "Lab report", validUntil: "2020-01-01" }), 422, "paper_out_of_date");
      const p = await add(asha, id, { kind: "paper", mime: "application/pdf", content: pdf(1), title: "Lab report", number: "L-77", issuer: "State laboratory", validUntil: "2099-01-01" }), found = async () => (await pub("browse", a.slug, JSON.stringify({ certified: "true" }))).total; assert.equal(await found(), 0); assert.ok(!(await pub("gallery", id)).files.some((f) => f.kind === "paper"));
      await M(owner, "media_step", { p_media_id: p.mediaId, p_step: "show" }); assert.equal(await found(), 1); assert.equal((await pub("cards", [id], "en"))[0].checked, true); await admin.query("UPDATE engine.listing_media SET valid_until = current_date - 1 WHERE kind = 'paper'"); assert.equal(await found(), 0); assert.equal(await pub("media", p.mediaId, false), null);
    });
    await t.test("other languages wait, then show and are searched in their own letters; a new seller's listing brings its own along", async () => {
      await no(M(asha, "save_words", { p_listing_id: id, p_words: { hi: { description: "x" } } }), 400); await no(M(asha, "save_words", { p_listing_id: id, p_words: { fr: { title: "x" } } }), 400); await M(asha, "save_words", { p_listing_id: id, p_words: { hi: { title: "गाय का घी", description: "धीमी आँच" }, or: { title: "ଗାଈ ଘିଅ" } } });
      const find = async (q) => (await pub("browse", a.slug, JSON.stringify({ q, exact: "true" }))).total; assert.equal(await find("घी"), 0); await no(M(asha, "words_step", { p_listing_id: id, p_show: true }), 404); assert.equal((await M(owner, "media_waiting", a.inst)).filter((x) => x.kind === "words").length, 1); await M(owner, "words_step", { p_listing_id: id, p_show: true });
      assert.deepEqual([await find("घी"), await find("ଘିଅ"), await find("ghee")], [1, 1, 1]); assert.equal((await pub("cards", [id], "hi"))[0].title, "गाय का घी"); assert.equal((await pub("cards", [id], "en"))[0].title, undefined);
      const e = await M(asha, "export", { ...a.inst, p_scope: "seller" }); assert.deepEqual([e.counts.listingFiles, e.counts.listingWords], [9, 1]);
      await assert.rejects(admin.query(readFileSync(new URL("../supabase/rollbacks/20261224175000_engine_listing_media.rollback.sql", import.meta.url), "utf8")), /rollback refused/); await admin.query("ROLLBACK"); await admin.query("DELETE FROM engine.listing_media; DELETE FROM engine.listing_words"); await admin.query(readFileSync(new URL("../supabase/rollbacks/20261224175000_engine_listing_media.rollback.sql", import.meta.url), "utf8")); assert.equal((await pub("browse", a.slug, "{}")).total, 1);
    });
  } finally { await s.stop(); }
});
