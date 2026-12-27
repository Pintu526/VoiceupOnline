import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { voiceUpProducts } from "../src/pages/voiceUpProducts.ts";
import { marketingApplicationDefinitions } from "../src/pages/marketingApplications.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const home = read("src/pages/MarketingHomePage.tsx");
const sections = read("src/pages/BusinessOsLandingSections.tsx");
const app = read("src/App.tsx");
const locales = Object.fromEntries(["en", "hi", "or"].map((lang) => [lang, JSON.parse(read(`src/i18n/locales/${lang}.json`))]));
const at = (object, path) => path.split(".").reduce((value, key) => value?.[key], object);

test("header, hero and product sections read the shared product catalogue", () => {
  assert.match(home, /links=\{voiceUpProducts\.map\(/);
  assert.match(home, /voiceUpProducts\.filter\(\(product\) => product\.featured\)/);
  assert.doesNotMatch(home, /href="\/CampaignOS"|href=\{`\/engine|>VoiceUp Engine</, "no product is hard-coded in the page");
  assert.equal(new Set(voiceUpProducts.map(({ key }) => key)).size, voiceUpProducts.length);
  for (const product of voiceUpProducts) {
    for (const lang of ["en", "hi", "or"]) {
      assert.match(product.href(lang), /^\/[A-Za-z]/, "internal destination");
      assert.ok(product.openLabel[lang].trim());
      for (const key of [product.summaryKey, product.start?.labelKey].filter(Boolean)) assert.ok(at(locales[lang], key), `${lang} ${key}`);
    }
  }
});

test("a new campaign is offered as CampaignOS onboarding only", () => {
  assert.deepEqual(voiceUpProducts.filter(({ start }) => start?.href === "/campaignOS/create").map(({ key }) => key), ["campaignos"]);
});

test("customers use one sign-in and Platform Admin appears only in the sign-in menu", () => {
  assert.match(home, /key: "account", href: "\/login"/);
  assert.doesNotMatch(home, /href: "\/app"/);
  assert.equal(home.match(/"\/admin"/g).length, 1);
  assert.doesNotMatch(sections, /"\/admin"/);
});

test("direct /app shows the unified sign-in in place, and never redirects", () => {
  const branch = app.slice(app.indexOf("if (isAppRoute && !canAccessCustomerWorkspace) {"));
  const body = branch.slice(0, branch.indexOf("\n  }\n"));
  assert.match(body, /if \(isBackendConfigured\) \{\s*return <VoiceupLoginPage /);
  assert.match(body, /return workspaceRestoreHome;/, "local mode without a backend is unchanged");
  assert.doesNotMatch(body, /location\.(assign|replace)/);
  assert.ok(app.indexOf("(backendLoading || authContextLoading || campaignOsAdmissionPending)") < app.indexOf("if (isAppRoute && !canAccessCustomerWorkspace)"),
    "session validation finishes before the sign-in decision");
});

test("applications without a public page show a status and no link, and no demo is exposed", () => {
  const topicwise = marketingApplicationDefinitions.find(({ key }) => key === "topicwise");
  assert.equal(topicwise.status, "COMING SOON");
  assert.equal(topicwise.hasDetailPage, false);
  for (const lang of ["en", "hi", "or"]) assert.ok(at(locales[lang], topicwise.directoryCopy.descriptionKey));
  assert.doesNotMatch(home + sections, /\/topicwise/);
});

test("capability labels use real items and existing translated statuses", () => {
  const block = sections.slice(sections.indexOf("const capabilityStatus"), sections.indexOf("function CapabilityStatus"));
  const entries = [...block.matchAll(/"(\w+)\.(\w+)": "([A-Z ]+)"/g)];
  assert.ok(entries.length > 0);
  for (const [, group, item, status] of entries) {
    for (const lang of ["en", "hi", "or"]) {
      const { services, lifecycle } = locales[lang].landing.businessOs;
      assert.ok(group === "services" ? services.items[item] : lifecycle.stages[group].items[item], `${lang} ${group}.${item}`);
      assert.ok(locales[lang].landing.saas.status[status]);
    }
  }
});

test("brand name is identical in every language and the default page title", () => {
  for (const lang of ["en", "hi", "or"]) assert.equal(locales[lang].landing.businessOs.hero.title, "VoiceUp Business OS");
  assert.match(read("index.html"), /<title>VoiceUp Business OS<\/title>/);
});
