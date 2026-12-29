import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { extendedStudioConfigurationKeys, studioConfigurationFromCampaign } from "../src/campaignStudio/editor.ts";
import { withOrganiserSettings } from "../src/movement/organiserSettings.ts";

test("CODEX-CAM-01: organiserSettings never overlaps Campaign Studio revision-governed configuration keys", () => {
  const source = readFileSync(new URL("../src/movement/organiserSettings.ts", import.meta.url), "utf8");
  const match = source.match(/const\s+settings\s*=\s*\[([^\]]+)\]/);
  assert.ok(match, "settings array must be declared in src/movement/organiserSettings.ts");
  const keys = [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(keys, ["publicDirectoryVisible", "featured", "displayOrder"]);

  const overlap = keys.filter((key) => extendedStudioConfigurationKeys.includes(key));
  assert.deepEqual(overlap, [], `organiserSettings must not mutate revision-governed keys directly: ${overlap.join(", ")}`);

  const opened = {
    id: "camp-1",
    slug: "qa-cam-01",
    title: "QA CAM 01",
    description: "Description",
    appealContent: "Appeal",
    consentText: "I consent.",
    status: "Draft",
    requiredFields: ["name", "phone"],
    goal: 100,
    category: "Civic",
    startDate: "2026-12-29",
    endDate: "2027-01-31"
  };
  const edited = {
    ...opened,
    secondaryAuthorityIds: ["auth-sec-1"],
    ccAuthorityIds: ["auth-cc-1"],
    publicDirectoryVisible: true,
    featured: true,
    displayOrder: 2
  };
  const after = withOrganiserSettings(opened, opened, edited);

  // Homepage placement settings stay directly on the campaign.
  assert.equal(after.publicDirectoryVisible, true);
  assert.equal(after.featured, true);
  assert.equal(after.displayOrder, 2);

  // Authority recipient lists must NOT leak onto live campaign behind cp2_base_checksum.
  assert.equal(after.secondaryAuthorityIds, undefined);
  assert.equal(after.ccAuthorityIds, undefined);

  // studioConfigurationFromCampaign MUST remain byte-identical to pre-edit state on the live campaign.
  assert.deepEqual(studioConfigurationFromCampaign(after), studioConfigurationFromCampaign(opened));

  // Meanwhile, the revision payload sent to editor_save carries both recipient lists in order.
  const revisionPayload = studioConfigurationFromCampaign(edited);
  assert.deepEqual(revisionPayload.secondaryAuthorityIds, ["auth-sec-1"]);
  assert.deepEqual(revisionPayload.ccAuthorityIds, ["auth-cc-1"]);
});

test("CODEX-CAM-01: P0-2 SQL v5 migration keys include secondaryAuthorityIds and ccAuthorityIds and exclude portal placement keys", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261228010000_cp2_secondary_cc_authorities.sql", import.meta.url), "utf8");
  assert.match(sql, /array\['secondaryAuthorityIds',\s*'ccAuthorityIds'\]/);
  assert.doesNotMatch(sql, /publicDirectoryVisible|displayOrder/);
});

test("CODEX-CAM-01: App.tsx never bypasses revision save for secondary/CC updates and flushes pending local authorities before editor_save (CAM-06-FLUSH)", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const idx = app.indexOf("async function persistCampaignDraft(");
  assert.ok(idx >= 0);
  const block = app.slice(idx, idx + 5000);
  assert.match(block, /saveCampaignStudioEditor\(/);
  assert.match(block, /withOrganiserSettings\(/);
  assert.doesNotMatch(block, /secondaryAuthorityIds\s*:|ccAuthorityIds\s*:/);
  assert.match(block, /referencedAuthorityIds\.some\(id => !serverAuthorityIds\.has\(id\) && localAuthorityIds\.has\(id\)\)/);
  assert.match(block, /cp2Studio\.stale/);
  assert.match(block, /cp2Studio\.invalid/);
  assert.match(block, /cp2Studio\.denied/);
});

test("CODEX-CAM-01: CampaignStudioRevisionEditor preview displays configured secondary and CC recipients before publish", () => {
  const editor = readFileSync(new URL("../src/pages/app/CampaignStudioRevisionEditor.tsx", import.meta.url), "utf8");
  assert.match(editor, /preview\.configuration\.secondaryAuthorityIds\?\.length/);
  assert.match(editor, /tr\("secondaryRecipients"\)/);
  assert.match(editor, /preview\.configuration\.ccAuthorityIds\?\.length/);
  assert.match(editor, /tr\("ccRecipients"\)/);
});
