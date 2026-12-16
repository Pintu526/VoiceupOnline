import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { headerTokens, headerRegion, learnHeaderSignature, recognizeTemplate, assessHeaderSignature } from "../src/fieldCollection/formTemplateRecognition.ts";

const tpl = (name, version, header, extra = {}) => ({
  template_id: `${name}-${version}`, template_name: name, version, column_map: {}, header_defaults: {}, created_at: "2026-12-16",
  header_signature: learnHeaderSignature(header), active: true, ...extra
});
const GAU = "Gau Samman Ahvaan Abhiyan\nSignature Sheet\nSl No  Name  Mobile  Village  District  State";
const WATER = "Clean Water Petition\nSupporter Register\nSerial  Full Name  Phone  Panchayat  Block";
const HINDI = "गौ सम्मान आह्वान अभियान\nहस्ताक्षर पत्र\nक्रम  नाम  मोबाइल  गाँव  जिला  राज्य";
const ODIA = "ଗୌ ସମ୍ମାନ ଆହ୍ୱାନ ଅଭିଯାନ\nସ୍ୱାକ୍ଷର ପତ୍ର\nକ୍ରମ  ନାମ  ମୋବାଇଲ  ଗ୍ରାମ  ଜିଲ୍ଲା  ରାଜ୍ୟ";
const sheetBody = Array.from({ length: 20 }, (_, i) => `${i + 1} Ramesh Das 9437000000 Jatni Khordha Odisha`).join("\n");

test("tokens work across Latin, Devanagari and Odia and ignore digits and one-letter noise", () => {
  assert.ok(headerTokens("Sl No 12 A Name").includes("name"));
  assert.ok(!headerTokens("Sl No 12 A Name").includes("12"));
  assert.ok(!headerTokens("Sl No 12 A Name").includes("a"));
  assert.ok(headerTokens(HINDI).includes("मोबाइल"));
  assert.ok(headerTokens(ODIA).includes("ଜିଲ୍ଲା"));
});

test("only the header region influences recognition; row data below it never does", () => {
  const region = headerRegion(`${GAU}\n${sheetBody}`);
  assert.ok(region.split("\n").length <= 14);
  const sig = learnHeaderSignature(`${GAU}\n${sheetBody}`);
  assert.ok(!sig.includes("ramesh"), "signer names are not stored in a template signature");
  assert.ok(sig.length <= 60);
});

test("recognises the right blank form despite OCR noise and across two OCR passes", () => {
  const templates = [tpl("Gau", 1, GAU), tpl("Water", 1, WATER)];
  const noisy = "Gau Samman Ahvaan Abhiyan\nSignature Sheet\nSl No  Nme  Mobile  Vilage  District  State\n" + sheetBody;
  const m = recognizeTemplate([noisy], templates);
  assert.equal(m.status, "recognized");
  assert.equal(m.template.template_name, "Gau");
  assert.ok(m.score >= 0.6);
  const two = recognizeTemplate(["Sl No Name Mobile", "Village District State Gau Samman Signature"], templates);
  assert.equal(two.status, "recognized");
});

test("hindi and odia forms are recognised as their own templates", () => {
  const templates = [tpl("Gau-en", 1, GAU), tpl("Gau-hi", 1, HINDI), tpl("Gau-or", 1, ODIA)];
  assert.equal(recognizeTemplate([`${HINDI}\n${sheetBody}`], templates).template.template_name, "Gau-hi");
  assert.equal(recognizeTemplate([`${ODIA}\n${sheetBody}`], templates).template.template_name, "Gau-or");
  assert.equal(recognizeTemplate([`${GAU}\n${sheetBody}`], templates).template.template_name, "Gau-en");
});

test("an unfamiliar form is unknown, never forced onto a template", () => {
  const m = recognizeTemplate(["Municipal Tax Receipt\nPlot No  Owner  Amount  Date"], [tpl("Gau", 1, GAU), tpl("Water", 1, WATER)]);
  assert.equal(m.status, "unknown");
  assert.equal(m.template, null);
});

test("near-identical templates are ambiguous rather than guessed", () => {
  const a = tpl("Form A", 1, "Name Mobile Village District State Signature Date");
  const b = tpl("Form B", 1, "Name Mobile Village District State Signature Place");
  const m = recognizeTemplate(["Name Mobile Village District State Signature"], [a, b]);
  assert.equal(m.status, "ambiguous");
  assert.equal(m.template, null);
});

test("versioning: the highest active version competes; retired versions do not", () => {
  const v1 = tpl("Gau", 1, "Old Header Words Name Mobile Village");
  const v2 = tpl("Gau", 2, GAU);
  const retiredV3 = tpl("Gau", 3, "Something Else Entirely Here Now", { active: false });
  const m = recognizeTemplate([GAU], [v1, v2, retiredV3]);
  assert.equal(m.status, "recognized");
  assert.equal(m.template.version, 2);
});

test("legacy templates without signatures keep legacy behaviour; tiny signatures are not trusted", () => {
  assert.equal(recognizeTemplate([GAU], [{ ...tpl("Legacy", 1, ""), header_signature: [] }]).status, "no_signatures");
  assert.equal(recognizeTemplate([GAU], [tpl("Tiny", 1, "Name")]).status, "no_signatures");
  assert.equal(recognizeTemplate([GAU], []).status, "no_signatures");
});

test("wiring: portal recognises before overriding, never guesses with signed templates; edge persists a capped signature and retires old versions", () => {
  const portal = readFileSync(new URL("../src/fieldCollection/FieldCollectionPortal.tsx", import.meta.url), "utf8");
  assert.match(portal, /recognizeTemplate\(passes\.map/);
  assert.match(portal, /match\.status === "no_signatures" \? layoutTemplates\[0\] : match\.template \?\? undefined/);
  const edge = readFileSync(new URL("../supabase/functions/voiceup-field-collection/index.ts", import.meta.url), "utf8");
  assert.match(edge, /header_signature: Array\.isArray\(body\.headerSignature\)/);
  assert.match(edge, /\.slice\(0, 60\)/);
  assert.match(edge, /\.update\(\{ active: false \}\)[\s\S]{0,200}\.lt\("version", nextVersion\)/);
  const mig = readFileSync(new URL("../supabase/migrations/20261216080000_fc_template_header_signature.sql", import.meta.url), "utf8");
  assert.match(mig, /add column if not exists header_signature text\[\]/);
  assert.doesNotMatch(mig, /drop table|delete from/i);
});

test("teaching preview: too few words, signer data and look-alike templates are flagged; new version of the same name is fine", () => {
  const existing = [tpl("Gau Samman", 1, GAU), tpl("Water", 1, WATER)];
  assert.equal(assessHeaderSignature(GAU.replace("Gau Samman Ahvaan Abhiyan", "Gau Samman Ahvaan Abhiyan Odisha"), "Gau Samman", existing).ok, true, "new version of the same template");
  assert.deepEqual(assessHeaderSignature("Name", "X", existing).problems, ["too_few_tokens"]);
  const pii = assessHeaderSignature(`${WATER}\n1 Ramesh Das 9437000000`, "New", []);
  assert.ok(pii.problems.includes("contains_personal_data"));
  assert.ok(assessHeaderSignature(`${WATER}\nemail ramesh@example.com`, "New", []).problems.includes("contains_personal_data"));
  const clash = assessHeaderSignature(GAU, "Another name", existing);
  assert.ok(clash.problems.includes("collides_with_other_template"));
  assert.equal(clash.collidesWith.templateName, "Gau Samman");
  assert.equal(assessHeaderSignature("Land Rights Charter\nVillage Council Roll\nNumber  Resident  Contact  Hamlet", "Land", existing).ok, true);
  assert.equal(assessHeaderSignature(HINDI, "Hindi form", existing).ok, true, "Devanagari header is distinct");
});

test("sheets surface their layout match; unknown/ambiguous are shown as needing review", () => {
  const src = readFileSync(new URL("../src/fieldCollection/FieldCollectionPortal.tsx", import.meta.url), "utf8");
  assert.match(src, /layoutMatch: consensus\.layoutMatch/);
  assert.match(src, /Form not recognised/);
  const ops = readFileSync(new URL("../src/fieldCollection/OperationsCommandCenter.tsx", import.meta.url), "utf8");
  assert.match(ops, /assessHeaderSignature\(headerText, templateName, layoutTemplates\)\.ok/);
});
