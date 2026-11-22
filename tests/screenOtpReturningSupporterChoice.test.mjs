import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const page = readFileSync(new URL("../src/pages/PublicCampaignPage.tsx", import.meta.url), "utf8");

test("screen OTP keeps anonymous precheck private and secure Sign In available", () => {
  assert.doesNotMatch(page, /supporterRoutingPrecheck\?\.supporterRoute/);
  assert.match(page, /routingToken=\{supporterRoutingPrecheck\?\.routingToken\}/);
  assert.match(page, /initialRoute=\{undefined\}/);
  assert.match(page, /applyVerificationOutcome\(outcome\)/);
  assert.match(page, /if \(outcome === "new_supporter"\) \{[\s\S]*setWizardStep\("profile"\)/);
  assert.match(page, /if \(outcome === "secure_access_required"\) \{[\s\S]*setAuthPopoverOpen\(true\)/);
  assert.match(page, /aria-controls="gsaa-header-auth-popover"[\s\S]*setAuthPopoverOpen/);
  assert.match(page, /id="gsaa-header-auth-popover"[\s\S]*<CampaignInlineAuthPanel/);
  assert.doesNotMatch(page, /Have you supported this campaign before\?/);
  assert.doesNotMatch(page, /Continue as new supporter/);
});

test("server-confirmed duplicate is explained without assuming account ownership", () => {
  const start = page.indexOf('(publicMessage === "existing_supporter_duplicate" || verificationOutcome === "secure_access_required") ? (');
  const end = page.indexOf('id="public-sign-form"', start);
  assert.ok(start >= 0 && end > start);
  const duplicatePanel = page.slice(start, end);
  assert.match(duplicatePanel, /public\.existingSupporterDuplicate/);
  assert.match(duplicatePanel, /setAuthPopoverOpen\(true\)/);
  assert.match(duplicatePanel, /handleStartNewJourney\(\)/);
});
