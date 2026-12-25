import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const edge = read("../supabase/functions/voiceup-supporter-routing/index.ts");
const client = read("../src/supporterRouting.ts");
const page = read("../src/pages/PublicCampaignPage.tsx");
const auth = read("../src/components/CampaignInlineAuthPanel.tsx");
const app = read("../src/App.tsx");
test("anonymous precheck never exposes existing account or signature status", () => {
  const precheck = edge.split('if (action === "precheck")')[1].split('if (action === "resolve")')[0];
  assert.doesNotMatch(precheck, /supporterRoute:|matched_supporter_id|accountId:|claimGrant:/);
  assert.doesNotMatch(client.split('export async function precheckPublicSupporterRouting')[1].split('export async function resolveAuthenticatedSupporterRouting')[0], /supporterRoute: data/);
  assert.doesNotMatch(page, /precheck\.supporterRoute/);
});
test("screen OTP cannot establish ownership and existing signers can choose all supported account methods", () => {
  assert.match(app, /result\.verificationMethod === "screen_otp"[\s\S]*return "new_supporter"/);
  assert.match(page, /Already signed this campaign\?/);
  assert.match(page, /Sign in to your existing account/);
  assert.match(auth, /provider: "google"/);
  assert.match(auth, /type SignInMethod = "password" \| "email_otp"/);
});
test("guest signing keeps account and communications optional and uses campaign-specific return guidance", () => {
  assert.match(page, /\[enrollAccount, setEnrollAccount\] = useState\(false\)/);
  assert.match(page, /\[communicationConsent, setCommunicationConsent\] = useState\(false\)/);
  assert.match(page, /checked=\{enrollAccount\} onChange=\{\(event\) => setEnrollAccount\(event.target.checked\)/);
  assert.match(page, /verificationMethod === "phone_otp" && verificationPolicy.smsEnabled\s*\? t\("public.success.returnLater"\)\s*: copy.existingHelp/);
  assert.match(page, /\{copy.welcomeBack\} — \{campaign.title\}/);
  for (const key of ["existingTitle", "existingAction", "existingHelp", "welcomeBack"]) {
    assert.equal(page.split(key + ": ").length - 1, 3);
  }
});
test("authenticated account routing finishes before notifying parent", () => {
  const flow = auth.split('async function finishAuthenticatedRouting')[1].split('useEffect(() =>')[0];
  assert.doesNotMatch(flow, /resolveAuthenticatedSupporterRouting/);
  assert.doesNotMatch(flow, /claimHistoricalSupporterRoutingGrant/);
  assert.match(flow, /setCanContinueSigning\(!resolveCampaignSupporterDestination\(value, context\)\)/);
  assert.ok(flow.indexOf('resolveManifest(value)') < flow.lastIndexOf('onAuthenticated?.(principal)'));
  assert.match(flow, /currentIdentity\.id !== principal\.id \|\| value\.user\.id !== principal\.id/);
  assert.doesNotMatch(auth, /onAuthenticated\?\.\(verifiedIdentity\);[\s\S]{0,100}await finishAuthenticatedRouting/);
});
test("authenticated continue signing must restart canonical phone step", () => {
  const callback = page.split('onContinueSigning={() => {')[1].split('}}')[0];
  assert.match(callback, /setWizardStep\("phone"\)/);
  assert.doesNotMatch(callback, /setWizardStep\("profile"\)/);
});
