// The campaign AI reads its sites and its sign-in service from the environment (C09-DEF-011).
import test from "node:test";
import assert from "node:assert/strict";
import { campaignAiHostAllowed as allowed, campaignAiUserUrl as userUrl } from "../functions/api/_campaignAiConfig.js";
import { onRequest } from "../functions/api/voiceup-campaign-text-ai.js";

test("without configuration only the staging site answers, as before", () => {
  for (const host of ["voiceup-staging.pages.dev", "abc.voiceup-staging.pages.dev"]) { assert.ok(allowed(host)); assert.equal(userUrl(host), "https://ravweavcfrpiykfgtmbf.supabase.co/auth/v1/user"); }
  for (const host of ["voiceup.live", "localhost", "evilvoiceup-staging.pages.dev", "voiceup-staging.pages.dev.evil.example"]) { assert.equal(allowed(host), false, host); assert.equal(userUrl(host), null, host); }
});
test("a configured site answers, and a pattern cannot open everything", () => {
  const env = { CAMPAIGN_AI_HOSTNAMES: " app.example.in , *.site.example.in" };
  for (const host of ["app.example.in", "APP.EXAMPLE.IN", "pr-1.site.example.in"]) assert.ok(allowed(host, env), host);
  for (const host of ["site.example.in", "evil-app.example.in", "voiceup-staging.pages.dev", "example.in"]) assert.equal(allowed(host, env), false, host);
  for (const open of ["*", "*.in", "*.pages.dev", "in", "https://app.example.in"]) assert.equal(allowed("app.example.in", { CAMPAIGN_AI_HOSTNAMES: open }) || allowed("x.pages.dev", { CAMPAIGN_AI_HOSTNAMES: open }), false, open);
});
test("a configured site never asks the Development project, and a doubtful address counts as none", () => {
  const env = { CAMPAIGN_AI_HOSTNAMES: "app.example.in" }; assert.equal(userUrl("app.example.in", env), null);
  assert.equal(userUrl("app.example.in", { ...env, CAMPAIGN_AI_AUTH_URL: "https://project.example.in" }), "https://project.example.in/auth/v1/user");
  for (const bad of ["http://project.example.in", "https://u:p@project.example.in", "https://project.example.in/other", "https://project.example.in/?a=1", "project"]) assert.equal(userUrl("app.example.in", { ...env, CAMPAIGN_AI_AUTH_URL: bad }), null, bad);
});
test("one pair of settings is enough for the banner and the text function", () => {
  const env = { BANNER_AI_ALLOWED_HOSTS: "site.example.in", BANNER_AI_AUTH_URL: "https://project.example.in/auth/v1/user" };
  assert.ok(allowed("site.example.in", env)); assert.ok(allowed("pr-1.site.example.in", env)); assert.equal(allowed("voiceup-staging.pages.dev", env), false); assert.equal(userUrl("site.example.in", env), "https://project.example.in/auth/v1/user");
  assert.equal(allowed("site.example.in", { ...env, CAMPAIGN_AI_HOSTNAMES: "other.example.in" }), false, "its own setting comes first"); assert.equal(allowed("any.example.in", { BANNER_AI_ALLOWED_HOSTS: "*" }), false, "everywhere is never meant");
});
test("the text function follows it from end to end, and a sign-in that cannot be checked is refused", async () => {
  const original = globalThis.fetch, asked = []; globalThis.fetch = async url => { asked.push(String(url)); return Response.json({ id: "user" }); };
  const env = { CAMPAIGN_AI_HOSTNAMES: "app.example.in", BANNER_AI_FREE_PLAN_CONFIRMED: "true", CAMPAIGN_BANNER_AI: { run: async () => ({ response: { title: "T", goal: "G" } }) }, CAMPAIGN_BANNER_QUOTA: { prepare: () => ({ bind: () => ({ run: async () => ({ meta: { changes: 1 } }) }) }) } };
  const ask = (more = {}, host = "app.example.in") => onRequest({ env: { ...env, ...more }, request: new Request(`https://${host}/api/voiceup-campaign-text-ai`, { method: "POST", headers: { Origin: `https://${host}`, "Content-Type": "application/json", Authorization: "Bearer s", apikey: "k" }, body: JSON.stringify({ task: "brief", language: "English", title: "Clean water" }) }) });
  try {
    assert.equal((await ask()).status, 401); assert.deepEqual(asked, [], "no other project is asked instead");
    assert.equal((await ask({ CAMPAIGN_AI_AUTH_URL: "https://project.example.in" })).status, 200); assert.deepEqual(asked, ["https://project.example.in/auth/v1/user"]);
    assert.equal((await ask({}, "voiceup-staging.pages.dev")).status, 404, "a configured deployment answers only where it is meant to");
  } finally { globalThis.fetch = original; }
});
