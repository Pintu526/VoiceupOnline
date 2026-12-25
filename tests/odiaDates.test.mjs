import assert from "node:assert/strict";
import test from "node:test";
import { odiaParts } from "../src/i18n/odiaDates.ts";

const say = (date, options) => odiaParts(new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", ...options }).formatToParts(new Date(date))).map((p) => p.value).join("");
test("a date in Odia has Odia month and day names in Indian order", () => {
  assert.equal(say("2026-12-25T00:00Z", { day: "numeric", month: "long", year: "numeric" }), "25 ଡିସେମ୍ବର 2026");
  assert.match(say("2026-12-25T17:19Z", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }), /^ଶୁକ୍ର,? 25 ଡିସେମ୍ବର,? 5:19\sଅପରାହ୍ନ$/);
  assert.equal(say("2026-12-25T00:00Z", { weekday: "long" }), "ଶୁକ୍ରବାର");
});
test("no month or weekday of the year keeps an English name, and numbers stay as they are", () => {
  for (let day = 0; day < 365; day += 5) assert.doesNotMatch(say(Date.UTC(2026, 0, 1 + day), { weekday: "short", day: "numeric", month: "short", year: "numeric" }), /[A-Za-z]/);
  assert.equal(say("2026-12-25T00:00Z", { day: "2-digit", month: "2-digit", year: "numeric" }), "25/12/2026");
});
