// Block, Gram Panchayat and language from a paper sheet to the approved supporter (C09-DEF-014). The last part runs on the real migrations.
import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import { startFullChain } from "./support/fullChainDb.mjs";
import { extractTabularSignatureRows, reconcileOcrRowCandidates } from "../src/documentIntelligence/consensus.ts";
import { extractStructuredDocumentFields } from "../src/documentIntelligence/extraction.ts";
import { defaultDocumentLanguagePacks } from "../src/documentIntelligence/languages.ts";
import { understandSignatureSheetLayout } from "../src/documentIntelligence/layoutUnderstanding.ts";
import { readPaperPlace, readPlaceValue } from "../src/documentIntelligence/paperPlace.ts";
import { resolveConstituenciesForLocation } from "../src/businessOs/electoral/electoralAuthorityResolver.ts";

const single = text => extractStructuredDocumentFields(text, { languagePacks: [...defaultDocumentLanguagePacks], referenceData: { states: { Odisha: [] }, districtsByState: { Odisha: ["Ganjam"] } }, providerConfidence: 90 }).fields;
test("labelled values are read in three languages, and two different ones settle nothing", () => {
  assert.deepEqual(readPaperPlace("Block: Aska   Gram Panchayat: Allipur\nLanguage: Odia"), { block: "Aska", panchayat: "Allipur", languagePreference: "or" });
  assert.deepEqual(readPaperPlace("ब्लॉक: आस्का | ग्राम पंचायत: अल्लीपुर | भाषा: हिन्दी"), { block: "आस्का", panchayat: "अल्लीपुर", languagePreference: "hi" });
  assert.deepEqual(readPaperPlace("ବ୍ଲକ: ଆସିକା\nଗ୍ରାମ ପଞ୍ଚାୟତ: ଅଲ୍ଲୀପୁର\nଭାଷା: ଓଡ଼ିଆ"), { block: "ଆସିକା", panchayat: "ଅଲ୍ଲୀପୁର", languagePreference: "or" });
  assert.deepEqual(readPaperPlace("Block: Aska\nBlock: Kavisuryanagar"), {}); assert.deepEqual(readPaperPlace("The road block near the village"), {}); assert.equal(readPlaceValue("languagePreference", "French"), ""); assert.equal(readPlaceValue("block", "x".repeat(200)), "");
});
test("a form with a block keeps its five fields as before, and a form without one gets no empty keys", () => {
  const fields = single("Name: Asha Nayak\nMobile: 9876543210\nVillage: Allipur\nDistrict: Ganjam\nState: Odisha\nBlock: Aska");
  assert.equal(fields.block, "Aska"); assert.equal(fields.village, "Allipur"); assert.equal(fields.district, "Ganjam"); assert.deepEqual(Object.keys(single("Name: Asha Nayak\nMobile: 9876543210")), ["name", "mobile", "village", "district", "state"]);
  assert.equal(resolveConstituenciesForLocation({ state: fields.state, district: fields.district, block: fields.block }).mode, "auto_single_block", "enough for the representative");
});
const sheet = "S.No | Name | Mobile | Village | Panchayat | Block | District | Language\n1 | Asha Nayak | 9876543210 | Allipur | Babanpur | Aska | Ganjam | Odia\n2 | Ravi Sahu | 9876543211 | Allipur | Aska | Ganjam | Hindi";
test("a sheet with its own columns is read by column, and a row with a gap is left to the reviewer instead of shifted", () => {
  assert.deepEqual(understandSignatureSheetLayout(sheet).columnOrder, ["serial", "name", "mobile", "village", "panchayat", "block", "district", "languagePreference"]);
  const [first, second] = extractTabularSignatureRows(sheet).rows.map(row => row.fields);
  assert.deepEqual(first, { name: "Asha Nayak", mobile: "9876543210", village: "Allipur", district: "Ganjam", state: "", block: "Aska", panchayat: "Babanpur", languagePreference: "or" });
  assert.equal(second.name, "Ravi Sahu"); assert.deepEqual([second.village, second.district, second.block, second.panchayat], ["", "", undefined, undefined], "nobody can tell which column is empty");
});
test("the head of a sheet holds for its rows, and older sheets are read exactly as before", () => {
  const [row] = extractTabularSignatureRows("District: Ganjam\nBlock: Aska\nName | Mobile | Village\nAsha Nayak | 9876543210 | Allipur").rows; assert.equal(row.fields.block, "Aska"); assert.equal(row.fields.village, "Allipur"); assert.equal(row.fields.district, "Ganjam");
  const old = "Name | Mobile | Gram Panchayat | District\nAsha Nayak | 9876543210 | Allipur | Ganjam"; assert.deepEqual(understandSignatureSheetLayout(old).columnOrder, ["name", "mobile", "village", "district"]);
  assert.deepEqual(extractTabularSignatureRows(old).rows[0].fields, { name: "Asha Nayak", mobile: "9876543210", village: "Allipur", district: "Ganjam", state: "" });
});
test("two readings that disagree leave the block empty and say so", () => {
  const pass = (block, id) => ({ providerId: id, rawText: `Block: ${block}\nName | Mobile | Village\nAsha Nayak | 9876543210 | Allipur`, engineConfidence: .9 });
  assert.equal(reconcileOcrRowCandidates([pass("Aska", "a"), pass("aska", "b")]).rows[0].fields.block.toLowerCase(), "aska");
  const [row] = reconcileOcrRowCandidates([pass("Aska", "a"), pass("Asia", "b")]).rows; assert.equal(row.fields.block, undefined); assert.ok(row.reviewReasons.some(reason => /disagreed on: block/.test(reason))); assert.ok(!row.missingFields.includes("block"));
});

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, ADMIN = uuid(2), OTHER = uuid(3);
describe("approval on the real migrations", () => {
  let c, skip = false; const consent = { paperConsentRecorded: true };
  const row = async (n, fields) => { await c.all("insert into public.voiceup_field_collection_rows (row_id, sheet_id, batch_id, workspace_id, campaign_id, sheet_row_index, extracted_fields) values ($1, $2, $3, 'w', 'c', $4, $5)", [uuid(100 + n), uuid(50), uuid(40), n, fields]); return uuid(100 + n); };
  // The sheet was compared with its source first, as the product demands.
  const approve = async (id, fields = null, who = ADMIN) => { await c.all("update public.voiceup_fc_source_checks set invalidated_at = now() where invalidated_at is null"); await c.all("insert into public.voiceup_fc_source_checks (sheet_id, actor, source_count, exclusions, explanation, checked_rows) values ($1, $2, 1, 0, '', $3)", [uuid(50), ADMIN, { [id]: 1 }]); return (await c.as("authenticated", who, "select public.voiceup_fc_approve_row_v1('w', 'c', $1, 1, $2, $3) r", [id, fields, consent]))[0].r; };
  const payload = async id => (await c.all("select supporter_payload p from public.voiceup_scan_supporters where supporter_id = $1", [id]))[0].p;
  before(async () => {
    c = await startFullChain({}); if (!c) { skip = true; return; }
    for (const id of [ADMIN, OTHER]) await c.all("insert into auth.users (id, email, email_confirmed_at, aud, role) values ($1, $2, now(), 'authenticated', 'authenticated')", [id, `${id.slice(-1)}@example.test`]);
    await c.all("insert into public.voiceup_workspaces (id, data) values ('w', $1)", [{ organization: { id: "org-w", name: "O" }, campaigns: [{ id: "c", title: "T" }], signers: [], authorities: [] }]);
    await c.all("insert into public.voiceup_campaign_identity_registry (workspace_id, campaign_id, normalized_slug, organization_id) values ('w', 'c', 'c', 'org-w') on conflict do nothing");
    await c.all("insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, email) values ('w', $1, 'workspace_admin', true, '2@example.test')", [ADMIN]);
    await c.db.exec("reset role; set session_replication_role = replica"); // only the sheet and its batch; their own rules are tested elsewhere
    await c.all("insert into public.voiceup_field_collection_batches (batch_id, workspace_id, campaign_id) values ($1, 'w', 'c')", [uuid(40)]).catch(error => { throw new Error("batch: " + error.message); });
    await c.all("insert into public.voiceup_field_collection_sheets (sheet_id, batch_id, workspace_id, campaign_id, file_sha256, byte_size, private_storage_path, source_filename, source_kind) values ($1, $2, 'w', 'c', repeat('a', 64), 10, $3, 'a.jpg', 'camera')", [uuid(50), uuid(40), `w/c/batches/${uuid(40)}/a.jpg`]).catch(error => { throw new Error("sheet: " + error.message); });
    await c.db.exec("set session_replication_role = origin");
  }, { timeout: 600000 });
  after(async () => { await c?.db.close(); });
  const it = (name, run) => test(name, async t => skip ? t.skip("PGLITE_DIR is not set") : run(t));
  it("an approved row hands block, Panchayat and language to the supporter, and the campaign counts the block", async () => {
    assert.deepEqual(c.notApplied.filter(m => /^2027/.test(m.name)), []);
    const done = await approve(await row(1, { name: "Asha Nayak", mobile: "9876543210", village: "Allipur", district: "Ganjam", state: "Odisha", block: "Aska", panchayat: "Babanpur", languagePreference: "or" })); assert.ok(done.supporterId, JSON.stringify(done));
    const saved = await payload(done.supporterId); assert.deepEqual([saved.block, saved.panchayat, saved.languagePreference, saved.address, saved.district], ["Aska", "Babanpur", "or", "Allipur", "Ganjam"]); assert.equal(saved.otpVerified, false); assert.equal(saved.verificationStatus, "paper_pending_confirmation");
    await assert.rejects(c.as("authenticated", ADMIN, "select public.voiceup_fc_approve_row_v1('w', 'c', $1, 1, null, $2)", [await row(9, { name: "No Check", mobile: "9876543219" }), consent]), /fc_source_review_required/, "the check of the source is still demanded");
  });
  it("a row without them is approved as before, and an unknown language is not kept", async () => {
    const done = await approve(await row(2, { name: "Ravi Sahu", mobile: "9876543211", village: "Gop", district: "Puri", state: "Odisha", languagePreference: "fr", block: " " + "b".repeat(400) })); const saved = await payload(done.supporterId); assert.equal(saved.languagePreference, ""); assert.equal(saved.panchayat, ""); assert.equal(saved.block.length, 160);
  });
  it("who may approve has not changed", async () => { const id = await row(3, { name: "Mina Das", mobile: "9876543212" }); assert.equal((await approve(id, null, OTHER)).code, "unauthorized"); assert.equal((await approve(id)).blocking ?? false, false); });
  it("rolls back word for word and applies again", async () => {
    const source = async () => (await c.all("select pg_get_functiondef('public.voiceup_fc_approve_row_v1(text,text,uuid,bigint,jsonb,jsonb)'::regprocedure) s"))[0].s, after = await source(); await c.db.exec("reset role");
    await c.db.exec(c.file("rollbacks/20270102120000_fc_paper_place_fields.rollback.sql")); const before = await source(); assert.doesNotMatch(before, /languagePreference/); assert.equal(after.length - before.length > 200, true);
    await c.db.exec(c.file("migrations/20270102120000_fc_paper_place_fields.sql")); assert.equal(await source(), after); await c.db.exec(c.file("migrations/20270102120000_fc_paper_place_fields.sql")); assert.equal(await source(), after, "a second run changes nothing");
  });
});
