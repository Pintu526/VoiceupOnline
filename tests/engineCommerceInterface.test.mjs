// The commerce screens' parts that need no database: wording in three languages, file import and export, and what they may claim.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { commerceCopyKeys, explainCommerce, translateCommerce } from "../src/engine/saas/commerce/copy.ts";
import { parseCsv, readListings, toCsv } from "../src/engine/saas/commerce/csv.ts";
import { parseMoney } from "../src/engine/saas/model.ts";
const categories = [{ path: ["furniture"], labels: { en: "Furniture", hi: "फ़र्नीचर" } }, { path: ["furniture", "sofas"], labels: { en: "Sofas" } }];
const read = (text, kind = "product") => readListings(text, categories, kind, (x) => parseMoney(x, "INR"));

test("every commerce text exists in English, Hindi and Odia with the same blanks", () => {
  const [en, hi, or] = ["en", "hi", "or"].map(translateCommerce), blanks = Object.fromEntries("abcdefghijklmnopqrstuvwxyz".split("").map((k) => [k, `<${k}>`]));
  assert.ok(commerceCopyKeys.length > 200);
  for (const key of commerceCopyKeys) {
    const rows = [en, hi, or].map((t) => t(key, blanks)); rows.forEach((x) => assert.ok(x?.trim(), key));
    assert.equal(new Set(rows.map((x) => (x.match(/<\w>/g) ?? []).sort().join())).size, 1, key);
    if (/[a-z]{4}/i.test(rows[0].replace(/CSV|<\w>/g, ""))) { assert.match(rows[1], /[\u0900-\u097f]/, `${key} hi`); assert.match(rows[2], /[\u0b00-\u0b7f]/, `${key} or`); }
  }
});
test("an unknown refusal is explained without showing its code", () => {
  assert.doesNotMatch(explainCommerce({ code: "some_internal_code" }, translateCommerce("en")), /internal/);
});
test("CSV reading copes with quotes, line breaks and Windows files", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, ""y""","line 1\nline 2"\r\n'), [["a", "b"], ['x, "y"', "line 1\nline 2"]]);
});
test("an import reads good rows and names every problem by row and field; nothing is guessed", () => {
  const { listings, issues } = read("title,description,category,price,stock\nSofa,,Sofas,\"1,200.50\",3\n,,Nothing,-5,many\nChair,,फ़र्नीचर,10,0\n");
  assert.deepEqual(listings.map((l) => [l.row, l.title, l.category, l.priceMinor, l.stock]), [[2, "Sofa", ["furniture", "sofas"], 120050, 3], [4, "Chair", ["furniture"], 1000, 0]]);
  assert.deepEqual(issues.map((i) => i.field).sort(), ["category", "price", "stock", "title"]); assert.ok(issues.every((i) => i.row === 3));
  assert.deepEqual(read("name,cost\nx,1\n").issues, [{ row: 1, field: "header" }]);
  assert.equal(read("title,category,price\nFitting,furniture,500\n", "service").listings[0].stock, null);
});
test("an exported cell can never start a formula in a spreadsheet, and exports read back", () => {
  for (const evil of ["=1+1", "+A1", "-A1", "@SUM(A1)", "\t=1"]) assert.doesNotMatch(parseCsv(toCsv([[evil]]))[0][0], /^[=+\-@\t]/, evil);
  assert.deepEqual(parseCsv(toCsv([["a,b", 'q"q', 12]])), [["a,b", 'q"q', "12"]]);
});
test("the screens say that no money is taken, and use no unsafe HTML or code", () => {
  assert.match(translateCommerce("en")("payDirect"), /No money is taken/);
  for (const f of ["saas/commerce/Shop.tsx", "saas/commerce/Tools.tsx", "saas/commerce/OrderView.tsx", "saas/describe/Describe.tsx", "workflow/kernel.ts"]) assert.doesNotMatch(readFileSync(new URL(`../src/engine/${f}`, import.meta.url), "utf8"), /dangerouslySetInnerHTML|innerHTML|\beval\(|new Function/);
});
