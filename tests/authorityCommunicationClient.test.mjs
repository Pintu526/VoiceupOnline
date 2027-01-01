import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { communicationsCsv, createAuthorityCommunications, markDeviceRecordsTaken, readDeviceRecords, refusalWords } from "../src/businessOs/authorityCommunications.ts";
import { channelWords, contactWords, eventWords, statusWords } from "../src/communication/words.ts";
import { knownPhrases } from "../src/i18n/phrases.ts";

const store = (values = {}) => ({ values, getItem: (k) => values[k] ?? null, setItem(k, v) { values[k] = v; } });
const entry = (id, status, createdAt, more = {}) => ({ id, campaignId: "c", channel: "official_email", status, subject: "S", body: "B", recipient: "a@gov.in", fingerprint: "f", createdAt, updatedAt: createdAt, ...more });

test("device records become one letter each, with what was reported and never a delivery", () => {
  const s = store({ "voiceup-campaign-communication:c": JSON.stringify([entry("4", "delivered", "2026-12-04T00:00:00Z"), entry("3", "official_acknowledgment", "2026-12-03T00:00:00Z"), entry("2", "self_reported_submission", "2026-12-02T00:00:00Z"), entry("1", "approved", "2026-12-01T00:00:00Z"), entry("9", "approved", "2026-12-01T00:00:00Z", { body: "Other" }), { broken: true }, null, entry("8", "approved", "no date")]) });
  const records = readDeviceRecords("c", s); assert.equal(records.length, 2);
  assert.deepEqual(records[0], { id: "1", channel: "official_email", recipient: "a@gov.in", subject: "S", body: "B", at: "2026-12-01T00:00:00Z", reportedSent: true, sentAt: "2026-12-02T00:00:00Z", reportedReply: true, replyAt: "2026-12-03T00:00:00Z" });
  assert.equal(JSON.stringify(records).includes("delivered"), false);
  markDeviceRecordsTaken("c", ["1"], s); assert.deepEqual(readDeviceRecords("c", s).map((r) => r.id), ["9"]);
  assert.equal(JSON.parse(s.values["voiceup-campaign-communication:c"]).length, 8, "the device's own copy stays");
  assert.deepEqual(readDeviceRecords("c", store({ "voiceup-campaign-communication:c": "{broken" })), []);
});

test("every call names workspace, campaign, revision and one request id, and errors are not swallowed", async () => {
  const calls = [], service = createAuthorityCommunications(async (name, args) => { calls.push([name, args]); return name.includes("manage") && args.p_id === "bad" ? { data: null, error: { message: "authority_communication_duplicate" } } : { data: { ok: 1 }, error: null }; }, "w", "c", () => "new-id");
  await service.act("approve", "l", 3, { subject: "S" }, "request-1"); await service.list({ status: "draft" }); await service.export({ search: "x" });
  assert.deepEqual(calls[0][1], { p_workspace_id: "w", p_campaign_id: "c", p_action: "approve", p_id: "l", p_expected_revision: 3, p_request_id: "request-1", p_input: { subject: "S" } });
  assert.deepEqual(calls[2][1].p_filters, { search: "x", export: true });
  await assert.rejects(service.act("approve", "bad", 0), (e) => refusalWords(e) === "The same letter was already approved within the last 24 hours.");
});

test("every refusal of the database has words, and each screen word has Hindi and Odia", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20270101010000_authority_communication_history.sql", import.meta.url), "utf8"), known = new Set(knownPhrases);
  const codes = new Set([...sql.matchAll(/message = '(authority_communication_[a-z_]+)'/g)].map((m) => m[1]).filter((code) => !/denied|permanent/.test(code))); assert.ok(codes.size >= 15);
  for (const code of codes) { const words = refusalWords(new Error(code)); assert.ok(words, code); assert.ok(known.has(words), words); }
  assert.match(refusalWords(new Error("authority_communication_contact_changed")), /address has changed/); assert.match(refusalWords(new Error("authority_communication_changed")), /Somebody changed/);
  const brands = new Set(["WhatsApp", "SMS", "Facebook", "Instagram", "X", "Telegram"]);
  for (const words of [...Object.values(channelWords), ...Object.values(contactWords), ...Object.values(eventWords), ...Object.values(statusWords).map(([w]) => w)]) assert.ok(brands.has(words) || known.has(words), words);
});

test("an exported cell cannot run as a formula", () => {
  const text = communicationsCsv([["=HYPERLINK(1)", "+91", "@x", " -1", 'say "yes"', "ଓଡ଼ିଆ\nline"]]);
  assert.equal(text, '\ufeff"\'=HYPERLINK(1)","\'+91","\'@x","\' -1","say ""yes""","ଓଡ଼ିଆ\nline"\r\n');
});

test("no browser code can write a queued, handed-over or delivered state", () => {
  for (const file of ["CampaignCommunicationHub.tsx", "AuthorityCommunicationHistory.tsx", "useAuthorityCommunications.ts"]) assert.doesNotMatch(readFileSync(new URL(`../src/communication/${file}`, import.meta.url), "utf8"), /voiceup_record_authority_delivery|setItem\(/);
});
