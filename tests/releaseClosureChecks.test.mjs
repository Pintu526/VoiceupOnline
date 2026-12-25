import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("FieldCollectionRoute bounds auth and scope checks with timeout fallback", () => {
  const src = read("src/components/FieldCollectionRoute.tsx");
  assert.match(src, /const AUTH_CHECK_TIMEOUT_MS = 12_000;/);
  assert.match(src, /function withTimeout<T>/);
  assert.match(src, /withTimeout\(getCurrentSupporterIdentity\(\), "fc_identity"\)/);
  assert.match(src, /withTimeout\(resolvePublicUploadScope\(requested\.campaignSlug\), "fc_scope"\)/);
});

test("Fund and Prove CSV exports escape formula characters and delay revokeObjectURL", () => {
  for (const file of ["src/pages/app/FundModuleTab.tsx", "src/pages/app/ProveModuleTab.tsx"]) {
    const src = read(file);
    assert.match(src, /\^\[=\+\\-@\t\\r\]|\^\[=\+\\-@\\t\\r\]/);
    assert.match(src, /document\.body\.append\(/);
    assert.match(src, /window\.setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 1000\)/);
  }
  const fund = read("src/pages/app/FundModuleTab.tsx");
  assert.match(fund, /"Date", "Kind", "Category", "Description", "Party", "Mode", "Reference", "EvidenceNote", "AmountINR", "Status", "Settlement", "Revision", "VoidReason"/);
  const prove = read("src/pages/app/ProveModuleTab.tsx");
  assert.match(prove, /"Timestamp", "Source", "Action", "Summary", "CampaignId"/);
});

test("FieldCollectionPortal manual entry uses inline alert validation in EN/HI/OR", () => {
  const src = read("src/fieldCollection/FieldCollectionPortal.tsx");
  assert.match(src, /<form className="panel page-stack" noValidate onSubmit=/);
  assert.match(src, /mobileDigits\.length < 10 \|\| mobileDigits\.length > 15/);
  assert.match(src, /समर्थक का नाम/);
  assert.match(src, /ସମର୍ଥକଙ୍କ ନାମ/);
});

test("backend coordinator OTP helpers surface real JSON error messages", () => {
  const src = read("src/backend.ts");
  assert.match(src, /async function extractFunctionErrorMessage/);
  assert.match(src, /requestCoordinatorMobileOtp[\s\S]*extractFunctionErrorMessage/);
  assert.match(src, /verifyCoordinatorMobileOtp[\s\S]*extractFunctionErrorMessage/);
});

test("CoordinatorNetworkTab announces OTP failures with alert role", () => {
  const src = read("src/pages/app/CoordinatorNetworkTab.tsx");
  assert.match(src, /const isOtpError = \/not available\|failed\|could not/);
  assert.match(src, /role=\{isOtpError \? "alert" : "status"\}/);
});

test("FieldCollectionPortal honors validated URL tab query param when initialTab is omitted", () => {
  const src = read("src/fieldCollection/FieldCollectionPortal.tsx");
  assert.match(src, /new URLSearchParams\(window\.location\.search\)\.get\("tab"\)/);
  assert.match(src, /requested === "manual"/);
  assert.match(src, /requested === "review"/);
});
