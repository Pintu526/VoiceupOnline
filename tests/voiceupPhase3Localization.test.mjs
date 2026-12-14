import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const locales = Object.fromEntries(["en", "hi", "or"].map(lang => [lang, JSON.parse(fs.readFileSync(new URL(`../src/i18n/locales/${lang}.json`, import.meta.url), "utf8"))]));
const onboarding = fs.readFileSync(new URL("../src/pages/OnboardingWizard.tsx", import.meta.url), "utf8");
const auth = fs.readFileSync(new URL("../src/components/CampaignInlineAuthPanel.tsx", import.meta.url), "utf8");
const enrollment = fs.readFileSync(new URL("../src/components/SupporterEnrollmentForm.tsx", import.meta.url), "utf8");
const publicCampaign = fs.readFileSync(new URL("../src/pages/PublicCampaignPage.tsx", import.meta.url), "utf8");
test("phase 3 keys complete and nonempty in all three languages", () => {
 const expected = Object.keys(locales.en.phase3).sort();
 assert.ok(expected.length >= 60);
 for (const lang of ["en", "hi", "or"]) {
  assert.deepEqual(Object.keys(locales[lang].phase3).sort(), expected);
  for (const key of expected) assert.ok(locales[lang].phase3[key].trim(), `${lang}:${key}`);
 }
});
test("onboarding and supporter auth use shared translation provider without changing OTP mechanics", () => {
 assert.match(onboarding, /const \{ t \} = useTranslation\(\)/);
 assert.match(onboarding, /t\(`phase3\.step\$\{index\}`\)/);
 assert.match(auth, /<SupporterEnrollmentForm returnPath=\{returnPath\}/);
 assert.match(enrollment, /verifySupporterIdentifierOtp\(primary, code\)/);
 assert.match(auth, /loadVoiceupAccessManifest/);
 assert.match(auth, /currentIdentity\.id !== principal\.id \|\| value\.user\.id !== principal\.id/);
 assert.match(onboarding, /!isOnboardingOtpInputComplete\(otpInput, otpInputPolicy\)/);
});

test("shared account enrollment labels are available in English, Hindi and Odia", () => {
 const expected = Object.keys(locales.en.account.enrollment).sort();
 assert.ok(expected.length >= 18);
 for (const lang of ["en", "hi", "or"]) {
  assert.deepEqual(Object.keys(locales[lang].account.enrollment).sort(), expected);
  for (const key of expected) assert.ok(locales[lang].account.enrollment[key].trim(), `${lang}:${key}`);
 }
});

test("campaigns with both verification methods use all three translated choice labels", () => {
 for (const key of ["chooseVerification", "screenCodeLabel", "smsCodeLabel", "googleOrGuest"]) {
  const labels = [...publicCampaign.matchAll(new RegExp("\\b" + key + ': "([^"]+)"', "g"))].map(match => match[1]);
  assert.equal(new Set(labels).size, 3, key);
  assert.match(publicCampaign, new RegExp("\\{copy\\." + key + "\\}"));
 }
 assert.doesNotMatch(publicCampaign, /ÃƒÂ/);
});

test("the account review screen has activation and campaign labels in all three languages", () => {
 const review = fs.readFileSync(new URL("../src/components/AccountDependentReviews.tsx", import.meta.url), "utf8");
 const keys = new Set([...review.matchAll(/account\.dependentReviews\.(\w+)/g)].map(match => match[1]));
 assert.ok(keys.has("activations") && keys.has("participations"));
 for (const lang of ["en", "hi", "or"]) {
  for (const key of keys) assert.ok(locales[lang].account.dependentReviews[key].trim(), lang + ":" + key);
 }
});

test("account recovery uses complete English, Hindi and Odia translation contracts", () => {
 const recovery = fs.readFileSync(new URL("../src/components/EmailCodePasswordRecovery.tsx", import.meta.url), "utf8");
 const expected = Object.keys(locales.en.account.recovery).sort();
 assert.equal(expected.length, 8);
 for (const lang of ["en", "hi", "or"]) {
  assert.deepEqual(Object.keys(locales[lang].account.recovery).sort(), expected);
  for (const key of expected) assert.ok(locales[lang].account.recovery[key].trim());
 }
 assert.match(recovery, /const \{ t \} = useTranslation\(\)/);
 assert.match(recovery, /t\(busy \? "account\.login\.working" : "account\.recovery\.verify"\)/);
 assert.match(recovery, /inFlight\.current/);
});

test("every Phase 1 account label resolves in every supported language", () => {
 const sources = ["SupporterEnrollmentForm.tsx", "AccountLoginIdentifiers.tsx", "EmailCodePasswordRecovery.tsx", "CampaignInlineAuthPanel.tsx"]
  .map(name => fs.readFileSync(new URL(`../src/components/${name}`, import.meta.url), "utf8"));
 sources.push(fs.readFileSync(new URL("../src/pages/VoiceupLoginPage.tsx", import.meta.url), "utf8"));
 sources.push(fs.readFileSync(new URL("../src/pages/PublicCampaignPage.tsx", import.meta.url), "utf8"));
 const keys = new Set(sources.flatMap(source => [...source.matchAll(/["'](account\.(?:enrollment|recovery|login|integrated)\.[a-zA-Z]+)["']/g)].map(match => match[1])));
 for (const lang of ["en", "hi", "or"]) for (const key of keys) {
  const value = key.split(".").reduce((current, segment) => current?.[segment], locales[lang]);
  assert.ok(typeof value === "string" && value.trim(), `${lang}:${key}`);
 }
});

test("integrated participation enrollment has complete non-English activation and retry copy", () => {
 const expected = Object.keys(locales.en.account.integrated).sort();
 assert.ok(expected.length >= 25);
 for (const lang of ["hi", "or"]) {
  assert.deepEqual(Object.keys(locales[lang].account.integrated).sort(), expected);
  for (const key of expected) {
   assert.ok(locales[lang].account.integrated[key].trim(), `${lang}:${key}`);
   assert.notEqual(locales[lang].account.integrated[key], locales.en.account.integrated[key], `${lang}:${key}`);
  }
 }
});
