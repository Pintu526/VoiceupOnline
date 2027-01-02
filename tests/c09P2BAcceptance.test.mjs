import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CREATIVE_FORMATS, CREATIVE_FORMAT_ORDER, coverTransform } from "../src/campaignStudio/creativeFormats.ts";
import { bannerFirstLine, bannerLines } from "../src/campaignStudio/bannerText.ts";
import { formatGoalNumberWords } from "../src/utils/goalNumberWords.ts";
import { validFile, validManifest, MAX_BYTES, DOCX } from "../src/campaignStudio/media.ts";
import { stripInlinePaperEvidence } from "../src/paperScanCapture.ts";
import { legalText } from "../src/legal/legalText.ts";

const root = new URL("../", import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, root), "utf8");

test("P2B-MEDIA-01: all 5 creative formats exist with exact dimensions and coverTransform math", () => {
  assert.deepEqual(CREATIVE_FORMAT_ORDER, ["hero", "social", "square", "portrait", "story"]);
  assert.deepEqual(
    CREATIVE_FORMAT_ORDER.map((id) => [CREATIVE_FORMATS[id].width, CREATIVE_FORMATS[id].height]),
    [[1600, 900], [1600, 838], [1200, 1200], [1200, 1500], [1080, 1920]]
  );
  for (const id of CREATIVE_FORMAT_ORDER) {
    const spec = CREATIVE_FORMATS[id];
    const t = coverTransform(1000, 1000, spec.width, spec.height, 1);
    assert.ok(t.width >= spec.width - 0.01 && t.height >= spec.height - 0.01);
  }
});

test("P2B-MEDIA-02: deterministic banner text keeps empty banners un-darkened and all lines in bounds", () => {
  assert.deepEqual(bannerLines({ title: "", subtitle: "", organizer: "", cta: "", showTitle: true, showSubtitle: true, showOrganizer: true, showCta: true }), []);
  for (const h of [838, 900, 1200, 1500, 1920]) {
    for (const pos of ["top", "center", "bottom"]) {
      const first = bannerFirstLine({ position: pos, fontSize: 72, safeMargin: 48 }, 3, h);
      const last = first + 2 * 72 * 1.12;
      assert.ok(first - 72 >= 0 && last <= h - 48 + 1, `out of bounds for h=${h} pos=${pos}`);
    }
  }
});

test("P2B-MEDIA-03: campaignAIUpload.css meets 44px touch targets and uses theme tokens", () => {
  const css = read("src/components/campaignAIUpload.css");
  assert.match(css, /\.vu-ai-generate\{[^}]*min-height:44px/);
  assert.match(css, /\.vu-doc-actions button,\.vu-banner-actions button\{[^}]*min-height:44px/);
  assert.match(css, /\.vu-btn-remove\{[^}]*var\(--v-surface/);
});

test("P2B-DOC-01: validManifest enforces 1 JPEG + 4 PDF/DOCX <= 2 MB and SHA-256 unique IDs", () => {
  const id = (n) => n.toString(16).padStart(64, "0");
  const files = [
    { id: id(1), name: "banner.jpg", mime: "image/jpeg", size: 1024, alt: "Gau Mata Odisha" },
    { id: id(2), name: "appeal-en.pdf", mime: "application/pdf", size: MAX_BYTES, alt: "" },
    { id: id(3), name: "appeal-hi.docx", mime: DOCX, size: 4096, alt: "" },
    { id: id(4), name: "appeal-or.pdf", mime: "application/pdf", size: 2048, alt: "" },
    { id: id(5), name: "annexure.docx", mime: DOCX, size: 2048, alt: "" }
  ];
  assert.equal(validManifest(files), true);
  assert.equal(validFile({ ...files[1], size: MAX_BYTES + 1 }), false);
  assert.equal(validManifest([...files, { id: id(6), name: "extra.pdf", mime: "application/pdf", size: 512, alt: "" }]), false);
  assert.equal(validManifest([files[1], { ...files[1], name: "dup.pdf" }]), false);
});

test("P2B-CLOSURE-01: C09-DEF-014 DocumentFields now includes block, panchayat, and languagePreference", () => {
  const types = read("src/documentIntelligence/types.ts");
  assert.match(types, /block\??:\s*string/);
  assert.match(types, /panchayat\??:\s*string/);
  assert.match(types, /languagePreference\??:/);
});

test("P2B-CLOSURE-02: C09-DEF-011 AI functions read sites & auth URL from env (note divergent var names P2B-NEW-002)", () => {
  const textAi = read("functions/api/voiceup-campaign-text-ai.js");
  const bannerAi = read("functions/api/voiceup-campaign-banner-ai.js");
  assert.match(textAi, /_campaignAiConfig/);
  assert.match(bannerAi, /BANNER_AI_ALLOWED_HOSTS/);
  assert.match(bannerAi, /BANNER_AI_AUTH_URL/);
  assert.doesNotMatch(textAi, /const DEVELOPMENT_AUTH = "https:\/\/ravweavcfrpiykfgtmbf/);
  assert.doesNotMatch(bannerAi, /h!=="voiceup-staging\.pages\.dev"/);
});

test("P2B-CLOSURE-03: C09-DEF-008 OnboardingWizard preserves explicit 0 supporter and participant goals", () => {
  const wiz = read("src/pages/OnboardingWizard.tsx");
  assert.match(wiz, /draft\.activeParticipantGoal \?\? ""/);
  assert.match(wiz, /value=\{shownGoal\}/);
});

test("P2B-FIXED-002: paged communication export migration 20270102130000 exists with export RPC", () => {
  const sql = read("supabase/migrations/20270102130000_authority_authorization_and_export.sql");
  assert.match(sql, /create or replace function public\.voiceup_export_authority_communications/);
  assert.match(sql, /voiceup_authority_policy_changes/);
});

test("P2B-FIXED-003: CampaignCommunicationHub no longer silently truncates appended text via slice(0, 12000)", () => {
  const hub = read("src/communication/CampaignCommunicationHub.tsx");
  assert.doesNotMatch(hub, /\.slice\(0,\s*12000\)/);
});

test("P2B-FIXED-005: batch draft preparation no longer copies government_portal URL from base contact", () => {
  const hub = read("src/communication/CampaignCommunicationHub.tsx");
  assert.doesNotMatch(hub, /channel === "government_portal" \? base\.contact : ""/);
});

test("P2B-FIXED-006: EngagementTab keys Messages by workspace and campaign scope", () => {
  const tab = read("src/pages/app/EngagementTab.tsx");
  assert.match(tab, /return <Messages key=\{JSON\.stringify\(\[getCurrentWorkspaceId\(\), id,/);
});

test("P2B-FIXED-008: migration 20270102130000 installs permanent policy audit and step guard", () => {
  const sql = read("supabase/migrations/20270102130000_authority_authorization_and_export.sql");
  assert.match(sql, /voiceup_authority_step_guard/);
  assert.match(sql, /voiceup_authority_policy_change_guard/);
});

test("P2B-REPRO-009: document tracked tsconfig.tsbuildinfo artifact for central cleanup", () => {
  const tracked = execFileSync("git", ["ls-files", "--", "tsconfig.tsbuildinfo"], { cwd: fileURLToPath(root), encoding: "utf8" }).trim();
  assert.equal(tracked, "tsconfig.tsbuildinfo");
});

test("P2B-GAUMATA-01: Indian numbering words remain exact in EN, HI, and OR", () => {
  assert.equal(formatGoalNumberWords(1000000, "en"), "10,00,000 — Ten lakh");
  assert.equal(formatGoalNumberWords(1000000, "hi"), "10,00,000 — दस लाख");
  assert.equal(formatGoalNumberWords(1000000, "or"), "10,00,000 — ଦଶ ଲକ୍ଷ");
  assert.equal(formatGoalNumberWords(100000, "en"), "1,00,000 — One lakh");
});

test("P2B-PAPER-01 & LEGAL-01: inline base64 stripped and legal pages remain honestly unpublished", () => {
  const cleaned = stripInlinePaperEvidence({
    id: "s1", campaignId: "c1", fileName: "f.jpg", status: "Needs review",
    fileUrl: "data:image/jpeg;base64,ABC", filePath: "../x.jpg",
    parsedSigner: { name: "Test", scanFileUrl: "blob:x", scanFilePath: "https://x.invalid" }
  });
  assert.equal(cleaned.fileUrl, undefined);
  assert.equal(cleaned.filePath, undefined);
  assert.equal(Object.keys(legalText).length, 0);
});
