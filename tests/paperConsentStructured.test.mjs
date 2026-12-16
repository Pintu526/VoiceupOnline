import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const review = readFileSync(new URL("../src/fieldCollection/MobileEvidenceReview.tsx", import.meta.url), "utf8");
const portal = readFileSync(new URL("../src/fieldCollection/FieldCollectionPortal.tsx", import.meta.url), "utf8");
const i18n = readFileSync(new URL("../src/fieldCollection/i18n.ts", import.meta.url), "utf8");

test("paper consent is never pre-ticked in review", () => {
  assert.match(review, /\[paperConsentConfirmed, setPaperConsentConfirmed\] = useState\(false\)/);
  assert.doesNotMatch(review, /setPaperConsentConfirmed\] = useState\(true\)/);
});

test("per-channel consent defaults off and opt-out overrides channels", () => {
  assert.match(review, /\[smsConsent, setSmsConsent\] = useState\(false\)/);
  assert.match(review, /\[whatsappConsent, setWhatsappConsent\] = useState\(false\)/);
  assert.match(review, /smsConsent: !noOngoing && smsConsent/);
  assert.match(review, /whatsappConsent: !noOngoing && whatsappConsent/);
});

test("portal forwards channel consent to single and batch approval", () => {
  assert.equal((portal.match(/\.\.\.\(channels \?\? \{\}\)/g) ?? []).length, 2);
});

test("channel consent copy exists in English, Hindi and Odia", () => {
  assert.equal((i18n.match(/smsConsentLabel:/g) ?? []).length, 4); // interface + 3 locales
  assert.equal((i18n.match(/noCommunicationsLabel:/g) ?? []).length, 4);
});
