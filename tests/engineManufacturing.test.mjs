import assert from "node:assert/strict";
import test from "node:test";
import { manufactureApplication, manufacturedExamples, manufactureFromPrompt } from "../src/engine/manufacturing.ts";
import { applicationTypes, manufacturingProfiles } from "../src/engine/manufacturingProfiles.ts";

test("manufactures ten unique industry-specific configurations through the same contract", () => {
  assert.equal(manufacturedExamples.length, 10);
  assert.equal(new Set(manufacturedExamples.map((app) => app.identity.key)).size, 10);
  for (const application of manufacturedExamples) {
    assert.equal(application.readiness, "CONFIGURED PREVIEW");
    assert.equal(application.configurationVersion, 1);
    assert.deepEqual(application.capabilities, ["catalog.preview@1.0.0"]);
    assert.deepEqual(application.blueprint.services, []);
    assert.deepEqual(application.workflows.filter((workflow) => workflow.enabled).map(({ key }) => key), ["browse"]);
    assert.equal(JSON.parse(JSON.stringify(application)).identity.key, application.blueprint.key);
  }
  const [goudhan, topicwise] = manufacturedExamples;
  assert.equal(goudhan.businessModel, "product");
  assert.equal(topicwise.businessModel, "booking");
  assert.equal(goudhan.portals.some(({ key }) => key === "manufacturer"), true);
  assert.equal(topicwise.portals.some(({ key }) => key === "manufacturer"), false);
  assert.equal(topicwise.portals.find(({ key }) => key === "provider").label, "Tutor");
  assert.notDeepEqual(goudhan.categories, topicwise.categories);
  assert.notDeepEqual(goudhan.branding, topicwise.branding);
  assert.notDeepEqual(goudhan.customFields, topicwise.customFields);
});

test("configuration edits are isolated from other compilations and leave the profile unchanged", () => {
  const profile = manufacturingProfiles[0];
  const first = manufactureApplication(profile, "profile").application;
  const second = manufactureApplication(profile, "profile").application;
  first.categories[0].examples.push("Another preview item");
  first.blueprint.pages[0].components[0].props.columns = 4;
  assert.deepEqual(second.categories[0].examples, profile.categories[0].examples);
  assert.equal(second.blueprint.pages[0].components[0].props.columns, 2);
});

test("deterministic prompt handling supports all five types and identifies configured examples", async () => {
  const known = await manufactureFromPrompt("Create a product marketplace for Goudhan");
  assert.equal(known.application.identity.name, "Goudhan");
  assert.equal(known.application.source, "profile");
  for (const applicationType of applicationTypes) {
    const result = await manufactureFromPrompt('Create an application named "Spring Field"', { applicationType });
    assert.equal(result.application.identity.key, "spring-field");
    assert.equal(result.application.businessModel, applicationType);
    assert.equal(result.application.source, "deterministic");
  }
  assert.equal((await manufactureFromPrompt("Book tutors for lessons")).application.businessModel, "booking");
  assert.equal((await manufactureFromPrompt("  x ")).ok, false);
});

test("validates provider output and safely falls back on incompatible, malformed, or unavailable output", async () => {
  const good = await manufactureFromPrompt("Build my learning marketplace", {
    provider: { generateProfile: async ({ schema }) => {
      assert.equal(schema.fields.categories.schema.type, "list");
      return manufacturingProfiles[1];
    } }
  });
  assert.equal(good.application.source, "provider");
  const fallback = await manufactureFromPrompt("Book tutors for lessons");
  for (const generateProfile of [
    async () => ({ ...manufacturingProfiles[1], accent: "var(--brand)" }),
    async () => ({ ...manufacturingProfiles[1], workflows: [{ key: "payments", enabled: true }] }),
    async () => manufacturingProfiles[0],
    async () => { throw new Error("offline"); }
  ]) {
    const result = await manufactureFromPrompt("Book tutors for lessons", {
      applicationType: "booking", provider: { generateProfile }
    });
    assert.deepEqual(result, fallback);
  }
});

test("rejects broken identity, duplicate categories and unsupported properties", () => {
  const profile = manufacturingProfiles[0];
  for (const input of [
    null, { ...profile, key: "unsafe/key" }, { ...profile, name: "   " },
    { ...profile, categories: [{ ...profile.categories[0] }, { ...profile.categories[0] }] },
    { ...profile, categories: [{ name: "Garden", subcategory: "Soil", examples: [] }] },
    { ...profile, payment: true }
  ]) assert.equal(manufactureApplication(input, "provider").ok, false);
});
