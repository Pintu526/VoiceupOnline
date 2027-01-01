import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { newsText } from "../src/engine/saas/commerce/news.ts";
import { translateCommerce } from "../src/engine/saas/commerce/copy.ts";
import { helperCopy, translateHelper } from "../src/engine/saas/helper/copy.ts";
import { messageWords } from "../src/engine/messages/text.ts";

const marketplaceTsx = fs.readFileSync("src/engine/saas/MarketplaceAreas.tsx", "utf8");
const helperTsx = fs.readFileSync("src/engine/saas/helper/Helper.tsx", "utf8");
const liveAppsTsx = fs.readFileSync("src/engine/owner/LiveApplications.tsx", "utf8");
const saasConsoleTsx = fs.readFileSync("src/engine/saas/SaasConsole.tsx", "utf8");
const partsTsx = fs.readFileSync("src/engine/saas/commerce/parts.tsx", "utf8");

test("ENG-F13: MarketplaceAdmin wires onOrder/onOpen/openLabel to MyWork and Orders", () => {
  assert.match(
    marketplaceTsx,
    /<MyWork version=\{order\.version\} onOrder=\{order\.open\} c=\{c\} \/><Tabs/
  );
  assert.match(
    marketplaceTsx,
    /<Orders saas=\{saas\} installationId=\{installationId\} side="admin" locale=\{locale\} t=\{t\} onOpen=\{order\.open\} version=\{order\.version\} openLabel=\{c\.t\("open"\)\} \/>/
  );
  assert.doesNotMatch(marketplaceTsx, /side="admin"[^>]*openLabel=""/);
});

test("ENG-F22: Helper status cache evicts failures, retries gracefully, and never pretends AI is active", () => {
  assert.match(helperTsx, /const isValidStatus = \(r: Reply\) => !r\.error && typeof r\.connected === "boolean";/);
  assert.match(helperTsx, /if \(!isValidStatus\(r\) && cache\.get\(inst\) === next\) cache\.delete\(inst\);/);
  assert.match(helperTsx, /const may = \(task: HelperTask\) => Boolean\(!state\?\.error && state\?\.connected && data\.data\?\.tasks\.includes\(task\)\);/);
  assert.match(helperTsx, /onClick=\{h\.retryStatus\}>\{t\("retry"\)\}/);
  assert.match(helperTsx, /statusFailed/);
  for (const key of ["statusFailed", "retry"]) {
    const row = helperCopy[key];
    assert.equal(row.length, 3, key);
    row.forEach((v) => assert.ok(v.trim(), key));
    assert.match(row[1], /[\u0900-\u097f]/, key);
    assert.match(row[2], /[\u0b00-\u0b7f]/, key);
  }
  assert.equal(translateHelper("en")("retry"), "Try again");
  assert.equal(translateHelper("hi")("retry"), "फिर कोशिश करें");
  assert.equal(translateHelper("or")("retry"), "ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ");
});

test("ENG-F18: LiveApplications propagates members.error instead of masking as empty workspace", () => {
  assert.match(
    liveAppsTsx,
    /from\("voiceup_workspace_members"\)[\s\S]{0,200}?if \(members\.error\) throw members\.error;/
  );
});

test("ENG-F19: SaasConsole Business load wraps errors with plainFault", () => {
  const businessIdx = saasConsoleTsx.indexOf("function Business(");
  assert.ok(businessIdx > 0);
  const businessChunk = saasConsoleTsx.slice(businessIdx, businessIdx + 1000);
  assert.match(businessChunk, /catch \(error\) \{ setFailed\(toEngineError\(plainFault\(error, navigator\.onLine\)\)\.code\); \}/);
});

test("ENG-F29: Unknown notification kind falls back to generic EN/HI/OR nNotice, not nQuotation", () => {
  for (const locale of ["en", "hi", "or"]) {
    const t = translateCommerce(locale);
    assert.equal(newsText("future_unknown_event", locale), t("nNotice"), locale);
    assert.notEqual(newsText("future_unknown_event", locale), t("nQuotation"), locale);
    assert.equal(newsText("quotation_submitted", locale), t("nQuotation"), locale);
  }
  assert.match(newsText("future_unknown_event", "hi"), /[\u0900-\u097f]/);
  assert.match(newsText("future_unknown_event", "or"), /[\u0b00-\u0b7f]/);
  const msg = messageWords({
    messageId: "m-unknown",
    channel: "email",
    address: "qa@example.invalid",
    language: "hi",
    kind: "orders",
    noticeKind: "future_unknown_event",
    title: "Item",
    code: null,
    marketplace: "Demo",
    slug: "demo",
    template: null
  }, "https://voiceup.invalid/");
  assert.equal(msg.lines[0], translateCommerce("hi")("nNotice"));
  assert.notEqual(msg.lines[0], translateCommerce("hi")("nQuotation"));
});

test("ENG-F27: Tabs exposes aria-orientation and supports vertical ArrowUp/ArrowDown/Home/End while preserving horizontal", () => {
  assert.match(partsTsx, /aria-orientation=\{vertical \? "vertical" : "horizontal"\}/);
  assert.match(partsTsx, /getComputedStyle\(root\.current\)\.flexDirection === "column"/);
  assert.match(partsTsx, /e\.key === "Home"/);
  assert.match(partsTsx, /e\.key === "End"/);
  assert.match(partsTsx, /isVert && \(e\.key === "ArrowDown" \|\| e\.key === "ArrowUp"\)/);
  assert.match(partsTsx, /!isVert && \(e\.key === "ArrowRight" \|\| e\.key === "ArrowLeft"\)/);
  assert.match(partsTsx, /e\.preventDefault\(\);/);
});
