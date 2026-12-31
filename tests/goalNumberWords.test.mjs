
import test from "node:test";
import assert from "node:assert/strict";
import {formatGoalNumberWords as f} from "../src/utils/goalNumberWords.ts";

test("Indian number grouping and English words", () => {
  assert.equal(f(1000000,"en"),"10,00,000 — Ten lakh");
  assert.equal(f(100000,"en"),"1,00,000 — One lakh");
  assert.equal(f(10000,"en"),"10,000 — Ten thousand");
  assert.equal(f(10000000,"en"),"1,00,00,000 — One crore");
  assert.equal(f(100001,"en"),"1,00,001 — One lakh one");
});

test("Hindi goal words", () => {
  assert.equal(f(1000000,"hi"),"10,00,000 — दस लाख");
  assert.equal(f(100000,"hi"),"1,00,000 — एक लाख");
  assert.equal(f(0,"hi"),"0 — शून्य");
});

test("Odia goal words", () => {
  assert.equal(f(1000000,"or"),"10,00,000 — ଦଶ ଲକ୍ଷ");
  assert.equal(f(100000,"or"),"1,00,000 — ଏକ ଲକ୍ଷ");
  assert.equal(f(0,"or"),"0 — ଶୂନ୍ୟ");
});

test("All small integers have defined words in every locale", () => {
  for (const lang of ["en","hi","or"]) {
    for (let n=0;n<100;n++) {
      const value=f(n,lang);
      assert.ok(value && !value.includes("undefined"));
    }
  }
});

test("Invalid or incomplete input has no misleading label", () => {
  for (const v of ["", " ", "-1", "1.5", -1, 1.5, NaN, null]) {
    assert.equal(f(v,"en"),null);
  }
  assert.equal(f("100000","en"),"1,00,000 — One lakh");
});
