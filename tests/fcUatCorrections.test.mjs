import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { parseSignerFromText } from "../src/lib.ts";

test("FC-UAT-005: blank multi-line scan template never captures next field label as value", () => {
  const blankTemplate = [
    "Name:",
    "Email:",
    "Phone:",
    "Country:",
    "State:",
    "District:",
    "Block:",
    "PIN Code:",
    "Village:"
  ].join("\n");
  const parsed = parseSignerFromText(blankTemplate);
  assert.equal(parsed.name, "");
  assert.equal(parsed.email, "");
  assert.equal(parsed.phone, "");
  assert.equal(parsed.country, "");
  assert.equal(parsed.state, "");
  assert.equal(parsed.district, "");
  assert.equal(parsed.block, "");
  assert.equal(parsed.address, "");
  assert.equal(parsed.postalCode, "");
});

test("FC-UAT-005: populated multi-line scan template maps every field accurately", () => {
  const filled = [
    "Name: Ramesh Kumar Mohanty",
    "Email: ramesh@example.org",
    "Phone: 9876543210",
    "Country: India",
    "State: Odisha",
    "District: Khordha",
    "Block: Balianta",
    "PIN Code: 752101",
    "Village: Balakati"
  ].join("\n");
  const parsed = parseSignerFromText(filled);
  assert.equal(parsed.name, "Ramesh Kumar Mohanty");
  assert.equal(parsed.email, "ramesh@example.org");
  assert.equal(parsed.phone, "9876543210");
  assert.equal(parsed.country, "India");
  assert.equal(parsed.state, "Odisha");
  assert.equal(parsed.district, "Khordha");
  assert.equal(parsed.block, "Balianta");
  assert.equal(parsed.postalCode, "752101");
  assert.equal(parsed.address, "Balakati");
});

test("CC-UAT-001: Command Center target labels explicitly specify lifetime scope in EN/HI/OR", () => {
  const copy = readFileSync(new URL("../src/pages/app/executiveIntelligenceCopy.ts", import.meta.url), "utf8");
  assert.match(copy, /Campaign target \(lifetime\)/);
  assert.match(copy, /Remaining to target \(lifetime\)/);
  assert.match(copy, /अभियान लक्ष्य \(कुल\)/);
  assert.match(copy, /ଅଭିଯାନ ଲକ୍ଷ୍ୟ \(ମୋଟ\)/);
});

test("FC-UAT-001/002: outdated setup-required strings removed from EN/HI/OR locales", () => {
  for (const lang of ["en", "hi", "or"]) {
    const loc = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${lang}.json`, import.meta.url), "utf8"));
    assert.doesNotMatch(loc.scans.import.documentSetup, /Available after document import setup/i);
    assert.doesNotMatch(loc.scans.import.spreadsheetSetup, /Available after spreadsheet import setup/i);
    assert.ok(loc.scans.import.documentSetup.trim().length > 10);
    assert.ok(loc.scans.import.spreadsheetSetup.trim().length > 10);
  }
});
