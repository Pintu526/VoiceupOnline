import assert from "node:assert/strict";
import test from "node:test";
import { countryChoices, deviceCountry } from "../src/onboarding/countries.ts";

test("a computer in India with an American English browser is in India", () => {
  assert.equal(deviceCountry("Asia/Kolkata", "en-US"), "India");
  assert.equal(deviceCountry("Asia/Calcutta", "en-US"), "India");
  assert.equal(deviceCountry("America/New_York", "en-IN"), "United States");
  assert.equal(deviceCountry("Asia/Kathmandu", "en-US"), "Nepal");
  assert.equal(deviceCountry("", "en-GB"), "United Kingdom");
  assert.equal(deviceCountry("", "en"), "", "unknown is left to the person");
});
test("every country can be chosen once, India first, and the saved names of before are unchanged", () => {
  for (const language of ["en", "hi", "or"]) {
    const list = countryChoices(language), values = list.map((c) => c.value);
    assert.equal(values[0], "India"); assert.equal(new Set(values).size, values.length); assert.ok(values.length > 190);
    for (const name of ["United States", "United Kingdom", "Canada", "Australia", "South Africa", "Brazil", "Indonesia", "Nigeria", "Germany", "France"]) assert.ok(values.includes(name), name);
    assert.ok(list.every((c) => c.label));
  }
  assert.equal(countryChoices("hi")[0].label, "भारत"); assert.equal(countryChoices("or")[0].label, "ଭାରତ");
});
