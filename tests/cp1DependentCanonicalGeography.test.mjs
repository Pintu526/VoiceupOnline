import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  dependentCampaignRequiresCanonicalLocation,
  isDependentGeographyField
} from "../src/dependentGeography.ts";

const read = relative => readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");
const participationUi = read("src/components/DependentCampaignParticipation.tsx");
const publicPicker = read("src/businessOs/location/ui/PublicCampaignCanonicalLocationPicker.tsx");
const api = read("src/dependentAccounts.ts");
const migration = read("supabase/migrations/20261209030000_cp1_fix_07b_dependent_canonical_geography.sql");

const campaign = overrides => ({
  requiredFields: ["name"],
  signerLocationRestrictionLevel: "none",
  geographyMode: "india_detailed",
  campaignScope: "local",
  country: "India",
  ...overrides
});

test("dependent UI requires canonical selection for geography fields, restrictions and locked global countries", () => {
  assert.equal(dependentCampaignRequiresCanonicalLocation(campaign({ requiredFields: ["name", "district"] })), true);
  assert.equal(dependentCampaignRequiresCanonicalLocation(campaign({ signerLocationRestrictionLevel: "state" })), true);
  assert.equal(dependentCampaignRequiresCanonicalLocation(campaign({ geographyMode: "global", country: "Nepal" })), true);
  assert.equal(dependentCampaignRequiresCanonicalLocation(campaign({ campaignScope: "global", country: "" })), false);
  assert.equal(isDependentGeographyField("district"), true);
  assert.equal(isDependentGeographyField("address"), false);
});

test("dependent participation renders the shared canonical picker and never renders geography as free text", () => {
  assert.match(participationUi, /PublicCampaignCanonicalLocationPicker/u);
  assert.match(participationUi, /transport=\{invokePublicCampaignLocationCatalog\}/u);
  assert.match(participationUi, /required\.filter\(field => !isDependentGeographyField\(field\)\)/u);
  assert.match(participationUi, /canonicalLocationRequired && !locationReference/u);
  assert.match(participationUi, /<div className="form-stack" aria-busy=\{busy\}>/u);
  assert.doesNotMatch(participationUi, /<form className="form-stack"/u);
  assert.doesNotMatch(participationUi, /\{required\.map\(field => <label/u);
  assert.match(publicPicker, /new LocationBrowserCatalogClient/u);
  assert.match(publicPicker, /access:\s*\{ type: "public_campaign", campaignSlug \}/u);
  assert.match(publicPicker, /createIndiaLgdCatalogReader/u);
  assert.match(publicPicker, /createCanonicalLocationReferenceClaim/u);
  assert.match(publicPicker, /allowCustomLocation=\{false\}/u);
});

test("dependent RPC submits a canonical reference to the FIX-07B endpoint", () => {
  assert.match(api, /voiceup_submit_dependent_participation_v3/u);
  assert.match(api, /p_location_reference:\s*input\.locationReference \?\? null/u);
  assert.match(migration, /voiceup_validate_persisted_location_reference_v1\(p_candidate\)/u);
  assert.match(migration, /voiceup_cp1_enforce_dependent_geography\(v_campaign,v_workspace,p_location_reference\)/u);
  assert.match(migration, /voiceup_cp1_enforce_dependent_geography\(v_campaign,v_workspace,v_part\.location_reference\)/u);
  assert.match(migration, /location_reference-'validation'/u);
  assert.match(migration, /verificationState\}'='canonical_verified'/u);
  assert.doesNotMatch(migration, /dependent_geography_requires_canonical_flow/u);
});
