// Every sentence that a CampaignOS screen hands to the phrase tables has its Hindi and Odia, and the tables hold no half-finished row.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { phrase, knownPhrases } from "../src/i18n/phrases.ts";

const files = [];
(function walk(dir) { for (const item of fs.readdirSync(dir, { withFileTypes: true })) { const at = path.join(dir, item.name); if (item.isDirectory()) walk(at); else if (/\.tsx?$/.test(item.name)) files.push(at); } })("src");
const known = new Set(knownPhrases);

test("every phrase used in a screen is translated", () => {
  const missing = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    if (!text.includes("i18n/phrases")) continue;
    for (const call of text.matchAll(/\b(?:say|here|fill)\(\s*([^)]*?)\)|\bphrase\(language,\s*([^)]*?)\)/g)) {
      const inside = call[1] ?? call[2];
      if (/[\u0900-\u0b7f]/.test(inside)) continue; // a panel that brings its three languages along itself
      for (const found of inside.matchAll(/"((?:[^"\\]|\\.)+)"/g)) {
      const words = JSON.parse(`"${found[1]}"`);
      if (/^[A-Z]/.test(words) && !known.has(words)) missing.push(`${file}: ${words}`);
      }
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

test("Hindi rows are written in Devanagari and Odia rows in Odia, and both keep the blanks", () => {
  const latinOnly = new Set(["1,000 SMS"]);
  for (const words of knownPhrases) {
    const hindi = phrase("hi", words), odia = phrase("or", words);
    if (!latinOnly.has(words)) { assert.match(hindi, /[\u0900-\u097f]/, words); assert.match(odia, /[\u0b00-\u0b7f]/, words); }
    assert.doesNotMatch(hindi, /[\u0b00-\u0b7f]/, `Odia letters in the Hindi of: ${words}`);
    assert.doesNotMatch(odia, /[\u0900-\u0963\u0966-\u097f]/, `Hindi letters in the Odia of: ${words}`);
    for (const blank of words.match(/\{[a-z]+\}/g) ?? []) { assert.ok(hindi.includes(blank), words); assert.ok(odia.includes(blank), words); }
  }
});

test("a message with names and numbers in it is told in the reader's language, with the same names and numbers", async () => {
  const { tell } = await import("../src/i18n/phrases.ts"); const before = globalThis.document;
  const at = (lang, text) => { globalThis.document = { documentElement: { lang } }; try { return tell(text); } finally { globalThis.document = before; } };
  assert.match(at("hi", "Uploaded 4 sheet(s), extracted 61 row(s)."), /^4 .*61 /);
  assert.match(at("or", 'Created trial campaign "Water (all of it)" in local preview mode.'), /Water \(all of it\)/);
  assert.equal(at("en", "Saved to shared campaign database."), "Saved.");
  assert.equal(at("hi", "Something nobody has written down"), "Something nobody has written down");
});
