import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { communicationStages, engagementEvents, engagementPhrase, engagementRows, outcomes, signatureSummaryText, stageWords } from "../src/authority/engagementWords.ts";
import { createAuthorityCommunications, engagementRefusal } from "../src/businessOs/authorityCommunications.ts";
import { knownPhrases } from "../src/i18n/phrases.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), sql = read("supabase/migrations/20270102100000_authority_engagement.sql"), known = new Set([...knownPhrases, ...Object.keys(engagementRows)]);

test("every stage, event and refusal of the database has words in three languages", () => {
  const stage = /function public\.voiceup_authority_communication_stage[\s\S]*?\$\$;/.exec(sql)[0], named = [...stage.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).filter((word) => stageWords[word]);
  for (const name of communicationStages) { assert.ok(stageWords[name], name); assert.ok(known.has(stageWords[name][0])); if (!["approved", "queued", "delivered"].includes(name)) assert.ok(named.includes(name), name); }
  for (const code of new Set([...sql.matchAll(/message = '(authority_(?:communication|policy)_[a-z_]+)'/g)].map((m) => m[1]).filter((code) => !/_communication_denied/.test(code)))) { const words = engagementRefusal(new Error(code)); assert.ok(words, code); assert.ok(known.has(words), words); }
  for (const words of [...Object.values(engagementEvents), ...outcomes.map(([, name]) => name)]) assert.ok(known.has(words), words);
  assert.equal(engagementRefusal(new Error("something else")), undefined);
});
test("the feature's words are complete and in the right script, and every word a screen uses is known", () => {
  for (const [en, [hi, or]] of Object.entries(engagementRows)) { assert.match(hi, /[\u0900-\u097f]/, en); assert.match(or, /[\u0b00-\u0b7f]/, en); assert.doesNotMatch(hi, /[\u0b00-\u0b7f]/, en); assert.doesNotMatch(or, /[\u0900-\u0963\u0966-\u097f]/, en); assert.equal(engagementPhrase("en", en), en); }
  for (const file of ["src/authority/LetterSteps.tsx", "src/authority/EngagementOverview.tsx", "src/authority/LetterDrafts.tsx", "src/communication/CampaignCommunicationHub.tsx", "src/communication/AuthorityCommunicationHistory.tsx"])
    for (const [, inside] of read(file).matchAll(/\balso\(\s*([^)]*?)\)/g)) for (const [, words] of inside.matchAll(/"([A-Z][^"]+|overdue|signatures reached|checked signatures|waiting to be checked)"/g)) assert.ok(known.has(words), `${file}: ${words}`);
});
test("no two parts of the messages screen have the same name in any language", async () => {
  const { phrase } = await import("../src/i18n/phrases.ts");
  for (const language of ["en", "hi", "or"]) { const names = [engagementPhrase(language, "Contact with authorities"), ...["Write to supporters", "Share the campaign page", "Authority communication", "Communication history", "Message services"].map((name) => phrase(language, name))]; assert.equal(new Set(names).size, names.length, language + ": " + names.join(", ")); }
});
test("a summary counts people in the letter's language and names nobody", () => {
  const summary = { verified: 1000104, waiting: 5, districts: [{ name: "Cuttack", count: 60 }], districtsNotNamed: 2, on: "2027-01-02" };
  assert.match(signatureSummaryText(summary, "en"), /^By 2 January 2027, 10,00,104 people .* By district: Cuttack 60\. Districts with fewer than ten signatures, not named here: 2\.$/);
  assert.match(signatureSummaryText(summary, "hi"), /हस्ताक्षर/); assert.match(signatureSummaryText(summary, "or"), /ଦସ୍ତଖତ/);
  assert.doesNotMatch(signatureSummaryText({ ...summary, districts: [], districtsNotNamed: 3 }, "en"), /district/i);
});
test("the new calls carry workspace, campaign, revision and one request id", async () => {
  const calls = [], service = createAuthorityCommunications(async (name, args) => { calls.push([name, args]); return { data: {}, error: null }; }, "w", "c", () => "id");
  await service.advance("close", "l", 4, { outcome: "accepted" }, "r"); await service.overview(); await service.savePolicy(2, { mode: "manual" });
  assert.deepEqual(calls[0], ["voiceup_advance_authority_communication", { p_workspace_id: "w", p_campaign_id: "c", p_action: "close", p_id: "l", p_expected_revision: 4, p_request_id: "r", p_input: { outcome: "accepted" } }]);
  assert.deepEqual(calls[2][1], { p_workspace_id: "w", p_campaign_id: "c", p_expected_revision: 2, p_policy: { mode: "manual" } });
});
test("no screen of the feature sends anything or claims a delivery", () => {
  for (const file of ["LetterSteps.tsx", "EngagementOverview.tsx", "LetterDrafts.tsx", "TrialAuthorities.tsx", "keepTrialLetter.ts", "letter.ts"]) assert.doesNotMatch(read(`src/authority/${file}`), /record_authority_delivery|functions\.invoke|fetch\(|mailto:|wa\.me/, file);
  assert.match(read("src/layouts/AppShell.tsx"), /activeTab === "engagement" && hasWorkspaceFeature\("communication_hub"\)/, "the plan rule for messages stays");
  const edge = read("supabase/functions/voiceup-trial-onboarding/index.ts");
  for (const rule of ["monthlySignatureLimit: 100", "monthlyScanLimit: 10", "monthlyMessageLimit: 0", "const trialEndsAt = addDaysIso(1)", 'enabledFeatureKeys: ["public_signing", "basic_reports"]']) assert.ok(edge.includes(rule), rule);
});
