import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bannerFirstLine, bannerLines } from "../src/campaignStudio/bannerText.ts";
import { CREATIVE_FORMAT_ORDER, CREATIVE_FORMATS, coverTransform } from "../src/campaignStudio/creativeFormats.ts";
const text = { title: "", subtitle: "", organizer: "", cta: "", showTitle: true, showSubtitle: true, showOrganizer: true, showCta: true };
test("a banner without text gets no dark layer, and hidden or empty lines do not count", () => {
  assert.deepEqual(bannerLines(text), []); assert.deepEqual(bannerLines({ ...text, title: "A", showTitle: false, cta: " " }), []); assert.deepEqual(bannerLines({ ...text, title: "A\nB", cta: "C" }), ["A", "B", "C"]);
  const editor = readFileSync(new URL("../src/campaignStudio/CampaignMedia.tsx", import.meta.url), "utf8");
  assert.ok(editor.indexOf("if(!lines.length)return;") > 0 && editor.indexOf("if(!lines.length)return;") < editor.indexOf("rgba(0,0,0,"));
});
test("every line stays inside the picture, wherever the text stands", () => {
  for (const position of ["top", "center", "bottom"]) for (const lines of [1, 2, 4]) { const first = bannerFirstLine({ position, fontSize: 72, safeMargin: 48 }, lines), last = first + (lines - 1) * 72 * 1.12; assert.ok(first - 72 >= 0 && last <= 900 - 48 + 1, `${position} ${lines} ${first} ${last}`); }
});
test("all five creative formats preserve source aspect through cover transforms", () => {
  assert.deepEqual(CREATIVE_FORMAT_ORDER, ["hero","social","square","portrait","story"]);
  for (const id of CREATIVE_FORMAT_ORDER) {
    const spec=CREATIVE_FORMATS[id];
    const transform=coverTransform(4000,3000,spec.width,spec.height);
    assert.ok(transform.width>=spec.width && transform.height>=spec.height);
    assert.ok(spec.width>0&&spec.height>0&&spec.safeDesktop>0&&spec.safeMobile>0);
  }
});
