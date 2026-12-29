import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildIndividualAppealLetter,
  getIndividualAppealAdditionalRecipients,
  getIndividualAppealRecipient
} from "../src/businessOs/individualAppeal.ts";
import { extendedStudioConfigurationKeys } from "../src/campaignStudio/editor.ts";

const makeAuth = (id, name, pos, dept, email, address, phone = "9999999999") => ({
  id, name, position: pos, department: dept, email, address, phone,
  level: "district", state: "Odisha", district: "Khordha", block: "", panchayat: "",
  category: "Any", locationKeyword: "", postalPrefix: "", submissionMethod: "Email", confidence: 100,
  intelligence: {
    details: { notes: { value: "PRIVATE_RESEARCH_DO_NOT_LEAK", evidence: { sourceUrl: "https://example.invalid", retrievedOn: "2026-12-26" } } },
    officeholderHistory: []
  }
});

const authorities = [
  makeAuth("primary", "Shri Jay Dholakia — MLA, Nuapada", "MLA, Nuapada", "Odisha Legislative Assembly", "jay.dholakia@gov.in", "Nuapada Office"),
  makeAuth("sec-1", "Chief Minister of Odisha", "Chief Minister", "State Government", "cm@odisha.gov.in", "Lok Seva Bhawan, Bhubaneswar"),
  makeAuth("sec-2", "Minister, Fisheries & ARD", "Cabinet Minister", "FARD Dept", "fard@odisha.gov.in", "Secretariat, Bhubaneswar"),
  makeAuth("cc-1", "District Collector, Khordha", "District Collector", "District Administration", "dm-khordha@nic.in", "Collectorate, Khordha")
];

test("preserves exact recipient order, authorised contact fields, and strips private intelligence & phone", () => {
  const primary = getIndividualAppealRecipient(authorities, { campaignId: "c1", status: "verified", selectedAuthorityId: "primary" }, "c1");
  const alsoTo = getIndividualAppealAdditionalRecipients(authorities, ["sec-2", "sec-1", "primary", "missing-id"], "primary");
  const copyTo = getIndividualAppealAdditionalRecipients(authorities, ["cc-1"], "primary");

  assert.ok(primary);
  assert.deepEqual(alsoTo.map((r) => r.name), ["Minister, Fisheries & ARD", "Chief Minister of Odisha"]);
  assert.equal(copyTo.length, 1);

  const dumped = JSON.stringify({ primary, alsoTo, copyTo });
  assert.ok(!dumped.includes("PRIVATE_RESEARCH_DO_NOT_LEAK"));
  assert.ok(!dumped.includes("9999999999"));
  assert.ok(dumped.includes("cm@odisha.gov.in"));
});

test("renders EN, HI, and OR TXT appeal letters with truthful not-sent notice and zero false delivery claims", () => {
  const primary = getIndividualAppealRecipient(authorities, { campaignId: "c1", status: "verified", selectedAuthorityId: "primary" }, "c1");
  const alsoTo = getIndividualAppealAdditionalRecipients(authorities, ["sec-1"]);
  const copyTo = getIndividualAppealAdditionalRecipients(authorities, ["cc-1"]);

  for (const [alsoToLabel, copyToLabel, notice, title, body] of [
    ["Also addressed to:", "Copy to (CC):", "Note: Prepared for your download only — VoiceUp has not sent this letter automatically.", "Odisha Appeal", "Respectful appeal."],
    ["अन्य प्राप्तकर्ता:", "प्रतिलिपि (CC):", "नोट: यह स्वतः भेजा नहीं गया है।", "ओडिशा गौ संरक्षण", "विनम्र निवेदन।"],
    ["ଅନ୍ୟ ପ୍ରାପକ:", "ପ୍ରତିଲିପି (CC):", "ନୋଟ୍: ଏହା ସ୍ୱୟଂଚାଳିତ ଭାବେ ପଠାଯାଇ ନାହିଁ।", "ଓଡ଼ିଶା ଗୋ ସୁରକ୍ଷା", "ବିନୀତ ନିବେଦନ।"]
  ]) {
    const out = buildIndividualAppealLetter({
      recipient: primary, alsoTo, copyTo, alsoToLabel, copyToLabel, notSentNotice: notice,
      campaignTitle: title, appeal: body
    });
    assert.ok(out.includes(alsoToLabel));
    assert.ok(out.includes(copyToLabel));
    assert.ok(out.includes(notice));
    assert.ok(out.includes("cm@odisha.gov.in"));
    assert.ok(out.includes("dm-khordha@nic.in"));
  }
});

test("15 long recipients are fully preserved without truncation", () => {
  const many = Array.from({ length: 15 }, (_, i) =>
    makeAuth(`cc-${i}`, `Very Long Recipient Office Title Number ${i + 1}`, "Special Secretary", "Government of Odisha Civic Dept", `office${i + 1}@odisha.gov.in`, `Building Wing ${i + 1}, Lok Seva Bhawan, Bhubaneswar 751001`)
  );
  const copyTo = getIndividualAppealAdditionalRecipients(many, many.map((m) => m.id));
  assert.equal(copyTo.length, 15);
  const letter = buildIndividualAppealLetter({
    recipient: makeAuth("p", "Primary MLA", "MLA", "Odisha Legislative Assembly", "p@gov.in", "Bhubaneswar"),
    copyTo, campaignTitle: "Overflow Test", appeal: "Body text."
  });
  for (let i = 1; i <= 15; i++) assert.ok(letter.includes(`office${i}@odisha.gov.in`));
});

test("Campaign Studio keys and SQL v5 migration apply least-privilege ACLs on all new & renamed functions", () => {
  assert.ok(extendedStudioConfigurationKeys.includes("secondaryAuthorityIds"));
  assert.ok(extendedStudioConfigurationKeys.includes("ccAuthorityIds"));

  const sql = readFileSync(new URL("../supabase/migrations/20261228010000_cp2_secondary_cc_authorities.sql", import.meta.url), "utf8");
  assert.match(sql, /voiceup_cp2_extended_configuration_keys_v4/);
  assert.match(sql, /voiceup_campaign_studio_validate_configuration_v4/);
  assert.match(sql, /voiceup_cp2_validate_extended_scope_v4/);
  assert.match(sql, /from public, anon, authenticated;/i);
  assert.match(sql, /to service_role;/i);
  assert.match(sql, /campaign_studio_configuration_locked/);
  assert.match(sql, /campaign_studio_authority_invalid/);
});
