import assert from "node:assert/strict";
import test from "node:test";
import {
  isStudioConfigurationReady,
  sameStudioConfiguration,
  studioAuthorityMatches,
  setStudioVerificationMode,
  studioVerificationMode
} from "../src/campaignStudio/editor.ts";
import {
  DEFAULT_CAMPAIGN_STUDIO_POLICY,
  inheritCampaignStudioPolicy
} from "../src/campaignStudio/policy.ts";
import { campaignStudioEditorTranslations } from "../src/i18n/campaignStudioEditorTranslations.ts";
import { resolveCampaignVerificationPolicy } from "../src/universalIdentity.ts";

const legacy = {
  title: "Odisha campaign",
  description: "Existing description",
  appealContent: "An appeal",
  consentText: "Consent version 1",
  screenOtpEnabled: null,
  smsOtpEnabled: false
};

test("studio recomputes legacy authority choices when the edited geography or category changes", () => {
  const authority = { id: "a", name: "District office", level: "district", category: "Civic", state: "Odisha", district: "Fixture" };
  const configuration = { ...legacy, authorityTargetLevel: "district", category: "Civic", state: "Odisha", district: "Fixture" };
  assert.equal(studioAuthorityMatches(configuration, authority), true);
  assert.equal(studioAuthorityMatches({ ...configuration, state: "Other state" }, authority), false);
  assert.equal(studioAuthorityMatches({ ...configuration, district: null }, authority), false);
  assert.equal(studioAuthorityMatches({ ...configuration, category: "Education" }, authority), false);
});

test("studio checks canonical lineage and dataset rather than matching location labels", () => {
  const scope = { verificationState: "canonical_verified", authority: "LGD", sourceDataset: "india-lgd", datasetVersion: "v1", canonicalNodeId: "district-a" };
  const authority = { id: "a", name: "District office", level: "district", category: "Any", jurisdictionLocationReference: scope };
  const locationReference = { ...scope, canonicalNodeId: "block-a", lineageSnapshot: [scope] };
  const configuration = { ...legacy, locationReference };
  assert.equal(studioAuthorityMatches(configuration, authority), true);
  assert.equal(studioAuthorityMatches({ ...configuration, locationReference: { ...locationReference, lineageSnapshot: [{ ...scope, canonicalNodeId: "district-b" }] } }, authority), false);
  assert.equal(studioAuthorityMatches({ ...configuration, locationReference: { ...locationReference, datasetVersion: "v2" } }, authority), false);
  assert.equal(studioAuthorityMatches({ ...configuration, locationReference: null }, authority), false);
});

test("the four explicit modes map to the flags used by public signing", () => {
  const cases = [
    ["screen", ["screen_otp"], false],
    ["sms", ["phone_otp"], false],
    ["both", ["screen_otp", "phone_otp"], false],
    ["direct", [], true]
  ];
  for (const [mode, methods, direct] of cases) {
    const configuration = setStudioVerificationMode(legacy, mode, legacy);
    assert.equal(studioVerificationMode(configuration), mode);
    const runtime = resolveCampaignVerificationPolicy(configuration);
    assert.deepEqual(runtime.selectableMethods, methods);
    assert.equal(runtime.direct, direct);
    assert.equal(configuration.consentText, legacy.consentText);
  }
});

test("keeping a legacy policy restores its exact unset flags", () => {
  const updated = setStudioVerificationMode(legacy, "both", legacy);
  assert.equal(studioVerificationMode(legacy), "existing");
  assert.deepEqual(setStudioVerificationMode(updated, "existing", legacy), legacy);
});

test("publish readiness checks meaningful title and consent separately from draft equality", () => {
  assert.equal(isStudioConfigurationReady(legacy), true);
  assert.equal(isStudioConfigurationReady({ ...legacy, consentText: "  " }), false);
  assert.equal(isStudioConfigurationReady({ ...legacy, title: "" }), false);
  assert.equal(sameStudioConfiguration({ ...legacy }, legacy), true);
  assert.equal(sameStudioConfiguration({ ...legacy, screenOtpEnabled: false }, legacy), false);
});

test("English, Hindi and Odia cover all saved-revision labels", () => {
  const { en, hi, or } = campaignStudioEditorTranslations;
  assert.deepEqual(Object.keys(hi).sort(), Object.keys(en).sort());
  assert.deepEqual(Object.keys(or).sort(), Object.keys(en).sort());
  for (const key of Object.keys(en)) {
    assert.ok(en[key].trim() && hi[key].trim() && or[key].trim());
  }
});

test("revision comparison detects translated copy edits without replacing the base copy", () => {
  const base = { title: "Campaign", description: "", appealContent: "", consentText: "Terms", screenOtpEnabled: true, smsOtpEnabled: false };
  assert.equal(sameStudioConfiguration(base, { ...base, localizedContent: null }), true);
  assert.equal(sameStudioConfiguration(base, { ...base, localizedContent: { or: { title: "ଅଭିଯାନ" } } }), false);
  assert.equal(sameStudioConfiguration(base, { ...base, donationCaption: "Support" }), false);
});

test("partial legacy policies inherit approved defaults and reject unsafe overrides", () => {
  const inherited = inheritCampaignStudioPolicy({
    signing: { collectLocationAtSigning: true },
    organize: { volunteer: { qualifiedDirectReferrals: 5 } }
  });
  assert.deepEqual(inherited.signing.requiredFields, ["name", "mobile"]);
  assert.equal(inherited.signing.collectLocationAtSigning, true);
  assert.equal(inherited.organize.volunteer.qualifiedDirectReferrals, 5);
  assert.equal(inherited.growth.referralLevels, DEFAULT_CAMPAIGN_STUDIO_POLICY.growth.referralLevels);
  assert.throws(
    () => inheritCampaignStudioPolicy({ account: { activation: "password" } }),
    /campaign_studio_policy_invalid/
  );
});
