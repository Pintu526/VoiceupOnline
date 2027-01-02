import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { C09_GAUMATA_FIXTURE } from "./fixtures/c09GaumataOdishaFixture.mjs";
import { formatGoalNumberWords } from "../src/utils/goalNumberWords.ts";
import { odishaOffices } from "../src/businessOs/officialOffices/odishaOffices.ts";
import { contactState, officeToAuthority, suggestOffices } from "../src/businessOs/officialOffices/officialOffices.ts";
import { resolveConstituenciesForLocation } from "../src/businessOs/electoral/electoralAuthorityResolver.ts";
import { trialOffices, trialOfficeRule } from "../src/campaignStudio/trialAuthorities.ts";
import { stripInlinePaperEvidence } from "../src/paperScanCapture.ts";
import { legalText } from "../src/legal/legalText.ts";

const briefCss = fs.readFileSync(new URL("../src/pages/campaignBrief.css", import.meta.url), "utf8");
const civicInkCss = fs.readFileSync(new URL("../src/pages/civic-ink.css", import.meta.url), "utf8");

test("C09-UI-01: progress indicator bars use visible brand colour, never surface white", () => {
  assert.doesNotMatch(
    civicInkCss,
    /\.civic-ink-onboarding\s+\.onboarding-progress::after\s*\{[^}]*background:\s*var\(--v-surface\)/
  );
  assert.doesNotMatch(
    civicInkCss,
    /\.civic-carousel-progress\s*>\s*span\s*\{[^}]*background:\s*var\(--v-surface\)/
  );
  assert.match(civicInkCss, /\.onboarding-progress::after\s*\{[^}]*background:\s*var\(--v-brand/);
  assert.match(briefCss, /\.onboarding-progress::after\s*\{[^}]*background:\s*var\(--v-brand/);
});

test("C09-UI-02: mobile Indic step badge keeps clearance for Devanagari and Odia ascenders", () => {
  assert.match(
    briefCss,
    /\.onboarding-progress\s*>\s*span\[aria-current\]\s*\{[^}]*min-height:\s*36px;[^}]*line-height:\s*1\.45;/
  );
  assert.match(
    civicInkCss,
    /\.civic-ink-onboarding\s+\.onboarding-progress\s+span\s*\{[^}]*min-height:\s*36px;[^}]*line-height:\s*1\.4;/
  );
});

test("C09-UI-03: alert/status banner reorders above balanced 3-column desktop accordions", () => {
  assert.match(briefCss, /\.brief-fields\s*>\s*\.onboarding-stop\s*\{[^}]*order:\s*-1;/);
  assert.match(briefCss, /\.brief-fields\s*>\s*\[role="status"\]\s*\{\s*order:\s*-1;/);
  assert.match(
    briefCss,
    /\.brief-fields:has\(>\s*\.onboarding-stop,\s*>\s*\[role="status"\]\)\s*>\s*details:not\(\[open\]\)\s*\{\s*grid-column:\s*span 2;/
  );
});

test("C09-UI-04: custom accordion chevron works with flex summary and honours reduced motion", () => {
  assert.match(briefCss, /\.brief-fields\s*>\s*details\s*>\s*summary::before\s*\{/);
  assert.match(briefCss, /@media\s*\(prefers-reduced-motion:\s*no-preference\)/);
  assert.match(briefCss, /@media\s*\(max-height:\s*420px\)/);
});

test("C09-UI-05: focus ring, invalid state, placeholder legibility, and disabled cursor are explicit", () => {
  assert.match(briefCss, /:is\(input,\s*select,\s*textarea,\s*button,\s*summary\):focus-visible/);
  assert.match(briefCss, /\[aria-invalid="true"\]\s*\{/);
  assert.match(briefCss, /::placeholder\s*\{\s*color:\s*var\(--v-muted/);
  assert.match(briefCss, /\.primary-button:disabled\s*\{[^}]*cursor:\s*not-allowed/);
});

test("C09-GAUMATA-01: Indian numbering and EN/HI/OR words match fixture targets", () => {
  for (const target of [C09_GAUMATA_FIXTURE.supporterGoal, ...C09_GAUMATA_FIXTURE.activeParticipantGoals]) {
    for (const lang of ["en", "hi", "or"]) {
      assert.equal(formatGoalNumberWords(target, lang), C09_GAUMATA_FIXTURE.expectedWords[target][lang]);
    }
  }
});

test("C09-AUTH-01: Odisha official register keeps 91 sourced offices and blocks unreviewed emails", () => {
  assert.equal(odishaOffices.length, 91);
  assert.equal(odishaOffices.filter((o) => Boolean(o.source)).length, 91);
  const suggested = suggestOffices({
    title: C09_GAUMATA_FIXTURE.campaignName,
    description: C09_GAUMATA_FIXTURE.campaignGoal,
    appealContent: "",
    state: C09_GAUMATA_FIXTURE.state,
    district: ""
  });
  const ids = new Set(suggested.map((s) => s.office.id));
  for (const requiredId of C09_GAUMATA_FIXTURE.expectedOdishaPrimaryOffices) {
    assert.ok(ids.has(requiredId), `Expected suggested office ${requiredId}`);
  }
  const now = new Date("2027-01-02T00:00:00Z");
  for (const item of suggested) {
    const rule = officeToAuthority(item.office.id, now);
    assert.ok(rule);
    assert.equal(rule.email, "", `Unreviewed office ${item.office.id} must not expose email`);
    assert.equal(rule.phone, "", `Unreviewed office ${item.office.id} must not expose phone`);
    assert.ok(["none", "toReview"].includes(contactState(rule, now)));
  }
});

test("C09-AUTH-02: trial office helper remains isolated from verified contact data", () => {
  const choices = trialOffices("India", "Odisha");
  assert.ok(choices.length >= 3);
  for (const choice of choices) {
    const rule = trialOfficeRule("India", "Odisha", choice.id);
    assert.ok(rule);
    assert.equal(rule.level, "state");
    assert.equal(rule.email, "");
    assert.equal(rule.phone, "");
    assert.equal(rule.address, "");
  }
});

test("C09-AUTH-03: split/ambiguous Odisha blocks never auto-resolve silently", () => {
  for (const entry of C09_GAUMATA_FIXTURE.ambiguousBlocks) {
    const res = resolveConstituenciesForLocation({ state: "Odisha", district: entry.district, block: entry.block });
    assert.equal(res.resolved, null, `${entry.district}/${entry.block} must not silently auto-resolve`);
    assert.ok((res.candidates?.length ?? 0) >= entry.expectedMinCandidates);
  }
  for (const entry of C09_GAUMATA_FIXTURE.singleConstituencyBlocks) {
    const res = resolveConstituenciesForLocation({ state: "Odisha", district: entry.district, block: entry.block });
    assert.ok(res.resolved, `${entry.district}/${entry.block} must auto-resolve`);
  }
});

test("C09-PAPER-01: inline base64/blob/http scan evidence is stripped before persistence", () => {
  const unsafe = {
    id: "scan-1",
    campaignId: "cmp-1",
    fileName: "sheet.jpg",
    status: "Needs review",
    fileUrl: "data:image/jpeg;base64,AAAA",
    filePath: "https://example.invalid/raw.jpg",
    parsedSigner: {
      name: "Sample Supporter",
      scanFileUrl: "blob:http://localhost/123",
      scanFilePath: "../escape.jpg"
    }
  };
  const clean = stripInlinePaperEvidence(unsafe);
  assert.equal(clean.fileUrl, undefined);
  assert.equal(clean.filePath, undefined);
  assert.equal(clean.parsedSigner.scanFileUrl, undefined);
  assert.equal(clean.parsedSigner.scanFilePath, undefined);

  const safeObjectKey = stripInlinePaperEvidence({
    ...unsafe,
    fileUrl: undefined,
    filePath: "workspaces/ws-1/scans/sheet.jpg",
    parsedSigner: {
      name: "Sample Supporter",
      scanFileUrl: undefined,
      scanFilePath: "workspaces/ws-1/scans/sheet.jpg"
    }
  });
  assert.equal(safeObjectKey.filePath, "workspaces/ws-1/scans/sheet.jpg");
  assert.equal(safeObjectKey.parsedSigner.scanFilePath, "workspaces/ws-1/scans/sheet.jpg");
});

test("C09-LEGAL-01: unapproved legal pages remain honestly empty without fabricated text", () => {
  assert.equal(Object.keys(legalText).length, 0);
});

test("C09-P2-UI-01: Brief-scoped TrialAuthorities and AuthorityManager polish stays scoped without global leakage", () => {
  assert.match(briefCss, /\.civic-ink-onboarding\s+\.brief-fields\s+>\s+\.onboarding-stop,\s*\.civic-ink-onboarding\s+\.brief-fields\s+>\s+\[role="status"\]\s*\{\s*order:\s*-1;/);
  assert.match(briefCss, /\.civic-ink-onboarding\s+\.brief-fields\s+\.vu-trial-auth\s+\.secondary-button/);
  assert.match(briefCss, /\.civic-ink-onboarding\s+\.brief-fields\s+\.vu-offices\s+\.form-grid\s*\{\s*align-items:\s*end;/);
  assert.match(briefCss, /\.civic-ink-onboarding\s+\.brief-fields\s+\.vu-trial-auth\s+\.vu-trial-chosen\s+li\s*\{\s*flex-wrap:\s*wrap;/);
});
