// The public addresses: /campaignOS/{campaign} and /engine/{application}. Every earlier address keeps opening the same page.
import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import { campaignSlugInPath, isCreateCampaignPath, resolvePublicCampaignSlug } from "../src/utils/routing.ts";
import { campaignPath, getPublicCampaignUrlForOrigin } from "../src/utils/links.ts";
import { engineRoute } from "../src/engine/owner/routes.ts";
import { PLATFORM, formerCampaign, portalPlace } from "../src/movement/portalHost.ts";
const on = (origin, slug = "any-campaign") => getPublicCampaignUrlForOrigin(slug, { runtimeOrigin: origin, runtimeHostname: new URL(origin).hostname, production: true });

test("a campaign opens under /campaignOS/ and under the earlier /c/, without a redirect", () => {
  for (const path of ["/campaignOS/any-campaign", "/campaignos/any-campaign/", "/CampaignOS/any-campaign", "/c/any-campaign", "/c/any-campaign/"]) assert.equal(campaignSlugInPath(path), "any-campaign", path);
  for (const path of ["/campaignOS", "/campaignOS/", "/campaignOS/admin", "/campaignos/Admin/", "/campaignOS/a/b", "/campaigns", "/c/"]) assert.equal(campaignSlugInPath(path), "", path);
  assert.equal(resolvePublicCampaignSlug({ hostname: "voiceup.live", pathname: "/campaignOS/any-campaign" }), "any-campaign");
  assert.equal(portalPlace({ hostname: "example.org", pathname: "/campaignOS/any-campaign" }).place, "campaign");
  assert.equal(portalPlace({ hostname: "example.org", pathname: "/campaignOS/admin" }), null);
});

test("new links use the new form on VoiceUp's addresses; a customer's own address keeps the form of its printed codes", () => {
  assert.equal(on("https://voiceup.live"), "https://voiceup.live/campaignOS/any-campaign");
  assert.equal(on("http://127.0.0.1:5200"), "http://127.0.0.1:5200/campaignOS/any-campaign");
  assert.equal(on("https://voiceup-development.vercel.app"), "https://voiceup-development.vercel.app/campaignOS/any-campaign");
  assert.equal(on("https://example.org"), "https://example.org/c/any-campaign");
  assert.equal(campaignPath("ଗାଁ", "voiceup.live"), `/campaignOS/${encodeURIComponent("ଗାଁ")}`);
  // A campaign that happens to be called like the administration stays reachable.
  assert.equal(campaignSlugInPath(campaignPath("admin", "voiceup.live")), "admin");
  for (const slug of ["any-campaign", "admin", "a"]) for (const host of ["voiceup.live", "example.org"]) assert.equal(campaignSlugInPath(campaignPath(slug, host)), slug);
});

test("an application needs no /saas/ in its address, and the earlier address of the owner's businesses stays valid", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  for (const word of ["business", "saas"]) assert.deepEqual([engineRoute(`/engine/apps/${word}`), engineRoute(`/engine/apps/${word}/${id}`)], [{ view: "saas" }, { view: "saas", id }]);
  assert.match(readFileSync("src/engine/saas/SaasConsole.tsx", "utf8"), /\{publicOrigin\(\)\}\/engine\/\{done\.slug\}/);
  for (const file of ["src/pages/site/HomePage.tsx", "src/pages/site/DirectoryPage.tsx", "src/engine/home/mount.ts", "src/engine/saas/SaasConsole.tsx", "src/engine/owner/OwnerApplication.tsx"]) assert.doesNotMatch(readFileSync(file, "utf8"), /["'`]\/engine[^"'`]*\/saas/, file);
});

test("a new campaign starts at /campaignOS/create and at the earlier /start; neither is ever a campaign's name", () => {
  for (const path of ["/campaignOS/create", "/campaignos/create/", "/start", "/start/"]) { assert.equal(isCreateCampaignPath(path), true, path); assert.equal(campaignSlugInPath(path), ""); }
  for (const path of ["/campaignOS", "/campaignOS/created", "/campaignOS/create/x", "/started", "/c/create"]) assert.equal(isCreateCampaignPath(path), false, path);
  assert.equal(campaignSlugInPath(campaignPath("create", "voiceup.live")), "create");
});

test("VoiceUp's own list of campaigns is at /campaignOS/campaigns; a customer's address shows the customer's list there", () => {
  for (const hostname of ["localhost", "127.0.0.1", "voiceup.live", "voiceup-development.vercel.app"]) assert.deepEqual(portalPlace({ hostname, pathname: "/campaignOS/campaigns" }), { domain: PLATFORM, place: "campaigns" }, hostname);
  assert.deepEqual(portalPlace({ hostname: "example.org", pathname: "/campaignos/campaigns/" }), { domain: "example.org", place: "campaigns" });
  for (const pathname of ["/", "/campaignOS", "/campaigns", "/campaignOS/any-campaign", "/campaignOS/create"]) assert.equal(portalPlace({ hostname: "localhost", pathname }), null, pathname);
  assert.notEqual(formerCampaign(PLATFORM), ""); assert.equal(formerCampaign("example.org"), "");
});
