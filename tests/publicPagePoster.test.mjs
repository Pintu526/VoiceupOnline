import test from "node:test";
import assert from "node:assert/strict";
import { posterPage } from "../src/publicPage/poster.ts";
const text = { title: "Safer roads <b>now</b>", line: "One line & more", by: "A \"Forum\"", url: "https://voiceup.example/c/safer", language: "en" };
test("the poster holds the campaign's words as text, the code and the readable address", () => {
  const page = posterPage(text);
  assert.match(page, /Safer roads &lt;b&gt;now&lt;\/b&gt;/); assert.doesNotMatch(page, /<b>now/); assert.match(page, /One line &amp; more/);
  assert.match(page, /<svg[^>]*viewBox/); assert.match(page, /<b>voiceup\.example\/c\/safer<\/b>/); assert.doesNotMatch(page, /<script/i);
});
test("long titles become smaller instead of being cut, and the fixed words follow the language", () => {
  const long = "Every village needs a road ".repeat(5).trim();
  assert.ok(posterPage({ ...text, title: long }).includes(`<h1>${long}</h1>`)); assert.match(posterPage({ ...text, title: long }), /h1\{font-size:26pt/);
  assert.match(posterPage({ ...text, language: "or" }), /ସ୍କାନ୍ କରନ୍ତୁ/); assert.match(posterPage({ ...text, language: "hi" }), /स्कैन करें/);
});
