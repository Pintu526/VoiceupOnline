import test from "node:test";
import assert from "node:assert/strict";
import { buildProfessionalAppealText } from "../src/businessOs/individualAppeal.ts";

test("professional appeal text includes subject background specific appeal evidence documents date signature", () => {
  const text = buildProfessionalAppealText({
    subject: "Professional subject",
    background: "Campaign background",
    specificAppeal: "Specific appeal",
    supportingEvidence: "Evidence one",
    originalDocuments: "Document one",
    dateIso: "2027-01-01",
    signatureName: "Supporter Name"
  });
  assert.match(text, /SUBJECT: Professional subject/);
  assert.match(text, /CAMPAIGN BACKGROUND\nCampaign background/);
  assert.match(text, /SPECIFIC APPEAL\nSpecific appeal/);
  assert.match(text, /SUPPORTING EVIDENCE\nEvidence one/);
  assert.match(text, /ORIGINAL LEGISLATIVE DOCUMENTS\nDocument one/);
  assert.match(text, /DATE\n2027-01-01/);
  assert.match(text, /SIGNATURE\nSupporter Name/);
});

test("professional appeal text keeps optional evidence and documents absent", () => {
  const text = buildProfessionalAppealText({
    subject: "Subject",
    background: "Background",
    specificAppeal: "Appeal",
    dateIso: "2027-01-01"
  });
  assert.doesNotMatch(text, /SUPPORTING EVIDENCE/);
  assert.doesNotMatch(text, /ORIGINAL LEGISLATIVE DOCUMENTS/);
  assert.match(text, /SIGNATURE\n_{20}/);
});

test("the headings follow the language of the letter and empty parts leave no heading", () => {
  const input = { subject: "S", background: "B", specificAppeal: "", dateIso: "", signatureName: "" };
  for (const [language, script] of [["hi", /\p{Script=Devanagari}/u], ["or", /\p{Script=Oriya}/u]]) {
    const text = buildProfessionalAppealText({ ...input, specificAppeal: "A", dateIso: "2027-01-01", supportingEvidence: "E", originalDocuments: "D", language });
    assert.match(text, script);
    assert.doesNotMatch(text, /SUBJECT|BACKGROUND|APPEAL|EVIDENCE|DOCUMENTS|DATE|SIGNATURE/);
  }
  const short = buildProfessionalAppealText(input);
  assert.doesNotMatch(short, /SPECIFIC APPEAL|DATE/);
});
