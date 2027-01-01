import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const briefCss = fs.readFileSync("src/pages/campaignBrief.css", "utf8");
const mediaTsx = fs.readFileSync("src/campaignStudio/CampaignMedia.tsx", "utf8");
const aiUploadCss = fs.readFileSync("src/components/campaignAIUpload.css", "utf8");
const wizardTsx = fs.readFileSync("src/pages/OnboardingWizard.tsx", "utf8");
const siteFrameTsx = fs.readFileSync("src/pages/site/SiteFrame.tsx", "utf8");
const siteCss = fs.readFileSync("src/pages/site/site.css", "utf8");

test("DEF-001: Campaign Goal textarea avoids lightningcss :is() specificity collapse to grid-column auto", () => {
  assert.doesNotMatch(
    briefCss,
    /\.field:has\(#onboarding-campaign-name\),\s*\.civic-ink-onboarding\s+\.brief-fields\s*>\s*\.field:has\(textarea\)\s*\{\s*grid-column:\s*auto;/,
    "Combined #id + textarea selector must not set grid-column: auto (lightningcss wraps in :is() raising specificity to 1,3,1)"
  );
  assert.match(briefCss, /label\.field:has\(textarea\)\s*>\s*textarea\s*\{[^}]*width:\s*100%/);
});

test("DEF-003: /start modal dialog uses non-banner topbar and SiteHeader nav has unique accessible name", () => {
  assert.doesNotMatch(wizardTsx, /<header\s+className="onboarding-topbar">/);
  assert.match(wizardTsx, /<div\s+className="onboarding-topbar">/);
  assert.match(siteFrameTsx, /id="st-links"\s+className="st-links"\s+aria-label=\{`\$\{name\} navigation`\}/);
});

test("DEF-004: Mobile Back button remains visible below 760px", () => {
  assert.doesNotMatch(
    briefCss,
    /\.onboarding-topbar\s*>\s*button:first-child\s*\{\s*display:\s*none;/
  );
  assert.match(briefCss, /\.onboarding-topbar\s*>\s*button:first-child\s*\{[^}]*display:\s*inline-flex;/);
});

test("DEF-006: Orphan grid-column !important rules removed for balanced details layout", () => {
  assert.doesNotMatch(briefCss, /grid-column:\s*span\s+[23]\s*!important/);
  assert.match(briefCss, /\.brief-fields:has\(>\s*\.onboarding-stop,\s*>\s*\[role="status"\]\)[\s\S]*?>\s*details:not\(\[open\]\)/);
});

test("DEF-007: CampaignMedia keeps <details> expanded state under user control", () => {
  assert.doesNotMatch(mediaTsx, /<details[^>]*open=\{!!image\s*\|\|\s*undefined\}/);
  assert.match(mediaTsx, /open=\{expanded\}\s+onToggle=\{e=>setExpanded\(e\.currentTarget\.open\)\}/);
});

test("DEF-008: Disabled Use crop button provides localized alt-text guidance", () => {
  assert.match(mediaTsx, /Add a short banner description to enable Use crop\./);
  assert.match(mediaTsx, /कटे चित्र का उपयोग करने के लिए संक्षिप्त विवरण लिखें।/);
  assert.match(mediaTsx, /କଟା ଛବି ରଖିବାକୁ ସଂକ୍ଷିପ୍ତ ବିବରଣୀ ଲେଖନ୍ତୁ।/);
  assert.match(mediaTsx, /aria-describedby=\{altMissing\?altHintId:undefined\}/);
});

test("DEF-009: Unified document attachment rows and clean upload dropzone", () => {
  assert.match(mediaTsx, /className="vu-doc-row"/);
  assert.match(mediaTsx, /className="vu-doc-actions"/);
  assert.match(aiUploadCss, /\.vu-doc-row\{/);
  assert.match(aiUploadCss, /\.vu-doc-actions\{/);
  assert.match(aiUploadCss, /\.vu-banner-actions/);
});

test("DEF-010: Existing clearBrief confirmation contract preserved for onboardingLifecycle regression suite", () => {
  assert.match(wizardTsx, /function clearBrief\(\)/);
  assert.match(wizardTsx, /onClick=\{clearBrief\}/);
});

test("DEF-011: Crop sliders expose explicit id/htmlFor, aria-label, and aria-valuetext", () => {
  assert.match(mediaTsx, /htmlFor=\{sid\}/);
  assert.match(mediaTsx, /aria-label=\{labelText\}/);
  assert.match(mediaTsx, /aria-valuetext=\{valText\}/);
});

test("DEF-012: Brand link meets minimum touch target height", () => {
  assert.match(siteCss, /\.st-brand\s*\{[^}]*min-block-size:\s*36px;/);
});
