import test from "node:test";
import assert from "node:assert/strict";
import { resolvePublicCampaignSlug } from "../src/utils/routing.ts";
import {
  getCanonicalCampaignOsUrl,
  getCanonicalEngineAppUrl,
  getPublicCampaignUrlForOrigin
} from "../src/utils/links.ts";
import { shellRoute } from "../src/engine/runtime/route.ts";
import { engineRoute } from "../src/engine/owner/routes.ts";

test("canonical CampaignOS public URLs resolve /campaignOS/{slug} without colliding with reserved routes", () => {
  assert.equal(
    resolvePublicCampaignSlug({ pathname: "/campaignOS/odisha-gau-suraksha", hostname: "voiceup.live" }),
    "odisha-gau-suraksha"
  );
  assert.equal(
    resolvePublicCampaignSlug({ pathname: "/campaignos/gau-samman-ahvaan-abhiyan/", hostname: "localhost" }),
    "gau-samman-ahvaan-abhiyan"
  );
  // Reserved CampaignOS subpaths must NEVER resolve as a campaign slug
  for (const reserved of ["admin", "dashboard", "settings", "studio", "login", "start", "campaigns", "reports"]) {
    assert.equal(
      resolvePublicCampaignSlug({ pathname: `/campaignOS/${reserved}`, hostname: "voiceup.live" }),
      "",
      `/campaignOS/${reserved} must stay reserved`
    );
  }
  assert.equal(resolvePublicCampaignSlug({ pathname: "/campaignOS", hostname: "voiceup.live" }), "");
  assert.equal(resolvePublicCampaignSlug({ pathname: "/campaignOS/", hostname: "voiceup.live" }), "");
});

test("legacy /c/{slug} campaign URLs continue resolving identically as backward-compatible aliases", () => {
  assert.equal(
    resolvePublicCampaignSlug({ pathname: "/c/gau-samman-ahvaan-abhiyan", hostname: "voiceup.live" }),
    "gau-samman-ahvaan-abhiyan"
  );
  assert.equal(
    resolvePublicCampaignSlug({ pathname: "/c/odisha-gau-suraksha/", hostname: "127.0.0.1" }),
    "odisha-gau-suraksha"
  );
  assert.equal(
    getPublicCampaignUrlForOrigin("gau-samman-ahvaan-abhiyan", { explicitOrigin: "https://voiceup.live" }),
    "https://voiceup.live/campaignOS/gau-samman-ahvaan-abhiyan" // new links use the public form (owner, 27 December); /c/ keeps opening, above
  );
});

test("canonical URL builders emit /campaignOS/{slug} and /engine/{slug} with no /saas/ segment", () => {
  const local = { runtimeOrigin: "http://localhost:5200", runtimeHostname: "localhost" };
  const prod = { explicitOrigin: "https://voiceup.live" };
  assert.equal(getCanonicalEngineAppUrl("goudhan", local), "http://localhost:5200/engine/goudhan");
  assert.equal(getCanonicalEngineAppUrl("goudhan", prod), "https://voiceup.live/engine/goudhan");
  assert.equal(getCanonicalEngineAppUrl("pandit-online", prod), "https://voiceup.live/engine/pandit-online");
  assert.equal(getCanonicalCampaignOsUrl("odisha-gau-suraksha", prod), "https://voiceup.live/campaignOS/odisha-gau-suraksha");
  assert.ok(!getCanonicalEngineAppUrl("goudhan", prod).includes("/saas/"));
  assert.ok(!getCanonicalCampaignOsUrl("odisha-gau-suraksha", prod).includes("/saas/"));
});

test("Engine runtime resolves /engine/{applicationSlug} directly while keeping internal /engine/apps/saas admin intact", () => {
  const goudhan = shellRoute({ hostname: "voiceup.live", pathname: "/engine/goudhan" });
  assert.deepEqual(goudhan, { kind: "runtime", target: { slug: "goudhan" }, area: "public", base: "/engine/goudhan" });

  const pandit = shellRoute({ hostname: "localhost", pathname: "/engine/pandit-online/account" });
  assert.deepEqual(pandit, { kind: "runtime", target: { slug: "pandit-online" }, area: "account", base: "/engine/pandit-online" });

  // Internal SaaS console route remains preserved for owners/admins only
  assert.deepEqual(shellRoute({ hostname: "voiceup.live", pathname: "/engine/apps/saas" }), { kind: "owner" });
  assert.deepEqual(engineRoute("/engine/apps/saas"), { view: "saas" });
});
