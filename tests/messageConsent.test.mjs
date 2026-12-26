import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { agreedChannels, agreedTo } from "../src/communication/consent.ts";
const news = (granted) => ({ campaignCommunication: { granted, recordedAt: "", version: "1", captureSource: "public_web", campaignId: "c", supporterId: "s" } });

test("nobody is reachable without a recorded yes for that channel", () => {
  assert.deepEqual(agreedChannels({}), []);
  assert.deepEqual(agreedChannels({ smsConsent: false, whatsappConsent: false, consents: news(false) }), []);
  assert.deepEqual(agreedChannels({ whatsappConsent: true }), ["whatsapp"], "a yes for WhatsApp is not a yes for SMS");
  assert.deepEqual(agreedChannels({ smsConsent: true }), ["sms"]);
  assert.deepEqual(agreedChannels({ consents: news(true) }), ["whatsapp", "sms"]);
  assert.equal(agreedTo({ consents: news(true), communicationPreference: { sms: false } }, "sms"), false, "a channel switched off stays off");
});
test("a request for no messages wins over every earlier yes", () => {
  assert.deepEqual(agreedChannels({ noOngoingCommunications: true, smsConsent: true, whatsappConsent: true, consents: news(true) }), []);
});
test("the screen builds a link to a person's number only behind the consent rule, and no consent is ticked beforehand", () => {
  const screen = readFileSync(new URL("../src/pages/app/EngagementTab.tsx", import.meta.url), "utf8");
  const personal = [...screen.matchAll(/(whatsAppLink|smsLink)\(signer\.phone/g)];
  assert.equal(personal.length, 2);
  for (const link of personal) assert.match(screen.slice(link.index - 90, link.index), /agreedTo\(signer, "(whatsapp|sms)"\) && <a /);
  assert.match(readFileSync(new URL("../src/components/ParticipantProfileCompletion.tsx", import.meta.url), "utf8"), /useState<Consents>\(\{ sms: false, whatsapp: false, email: false \}\)/);
});
