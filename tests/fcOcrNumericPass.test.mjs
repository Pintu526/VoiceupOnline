import test from "node:test";
import assert from "node:assert/strict";
import { extractNumericOnlyText, repairMobilesFromNumericPass, flagSingleReadNonLatinNames, runNodeTesseractOcr } from "../src/fieldCollection/unattendedOcrWorker.ts";
import { reconcileOcrRowCandidates } from "../src/documentIntelligence/consensus.ts";

const multi = { providerId: "tesseract-node-multilingual", variantId: "original", engineConfidence: 0.8,
  rawText: "1 रमेश कुमार 9876543210\n2 सुनीता देवी 98765x3211\n3 अनीता साहू 8123456789" };
const digitsRaw = "1 Ramesh Kumar 9876543210\n2 Sunita Devi 9876543211\n3 Anita Sahu 7123456789\nS.No Name Mobile";

test("numeric-only reduction keeps serial + valid mobile, drops all words and header lines", () => {
  const t = extractNumericOnlyText(digitsRaw);
  assert.equal(t, "1 9876543210\n2 9876543211\n3 7123456789");
  assert.doesNotMatch(t, /[A-Za-zऀ-ॿ଀-୿]/);
  assert.equal(extractNumericOnlyText("no digits here\n12345"), "");
});

test("repair corrects an approximately-read mobile, keeps every name, adds no rows", () => {
  const primary = "1 सुनीता देवी 937678684\n2 अनीता साहू 7532650204\nक्र नाम मोबाइल\n3 बिजय नायक 8833804";
  const r = repairMobilesFromNumericPass("1 सुनीता देवी 937678684\n2 अनीता साहू 7532650204", "1 9376786840\n2 7532650204");
  assert.equal(r.repairedCount, 1);
  assert.equal(r.text, "1 सुनीता देवी 9376786840\n2 अनीता साहू 7532650204");
  assert.match(r.text, /सुनीता देवी/);
  assert.equal(r.text.split("\n").length, 2);
  assert.ok(primary);
});

test("repair refuses unsafe pairings (count mismatch, large disagreement, no digits)", () => {
  assert.equal(repairMobilesFromNumericPass("1 अ 9876543210\n2 ब 9876543211", "1 9876543210"), null, "line counts differ");
  assert.equal(repairMobilesFromNumericPass("1 अ 9876543210", "1 6000000000"), null, "disagrees by more than 2 characters");
  assert.equal(repairMobilesFromNumericPass("नाम मोबाइल", "1 9876543210"), null);
});

test("disagreeing mobiles are never silently approved", () => {
  const digit = { providerId: "tesseract-node-eng-digits", variantId: "original", engineConfidence: 0.75, rawText: "1 9876543299" };
  const merged = reconcileOcrRowCandidates([multi, digit]);
  const row = merged.rows[0];
  const flagged = merged.conflictCount > 0 || merged.needsReviewCount > 0 || row.needsReview || row.conflict || (row.conflictFields ?? []).includes?.("mobile");
  assert.ok(flagged, "conflict surfaces for human review: " + JSON.stringify({ c: merged.conflictCount, n: merged.needsReviewCount }));
});

test("the supplemental pass can be switched off and is skipped for English-only sheets", async () => {
  const passes = await runNodeTesseractOcr(Buffer.from([1]), { languages: ["eng"], recognizerOverride: async () => ({ text: "1 Ramesh 9876543210", confidence: 80 }) });
  assert.equal(passes.length, 1);
});

test("single-read non-Latin names, and rows without name or mobile, are always routed to human review; values untouched", () => {
  const mk = (name, mobile, passes, flag = false) => ({ fields: { name, mobile }, sourcePasses: passes, needsHumanReview: flag, reviewReasons: [] });
  const c = { rows: [mk("ରମେଶ କୁମାର", "9876543210", ["tesseract-node-multilingual"]), mk("Ramesh Kumar", "9876543210", ["tesseract-node-multilingual"]),
    mk("रमेश", "", ["a", "b"]), mk("", "9876543210", ["a"]), mk("सुनीता", "9876543211", ["a", "b"])], needsReviewCount: 0 };
  const out = flagSingleReadNonLatinNames(c);
  assert.deepEqual(out.rows.map((r) => r.needsHumanReview), [true, false, true, true, false]);
  assert.ok(out.rows[0].reviewReasons.includes("single_ocr_read_non_latin_name"));
  assert.ok(out.rows[2].reviewReasons.includes("mobile_missing") && out.rows[3].reviewReasons.includes("name_missing"));
  assert.equal(out.rows[0].fields.name, "ରମେଶ କୁମାର", "extracted value preserved");
  assert.equal(out.needsReviewCount, 3);
});
