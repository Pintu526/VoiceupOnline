import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const source = readFileSync(new URL('../src/pages/PublicCampaignPage.tsx', import.meta.url), 'utf8');
test('sign-in anchor remains mounted while supporter ownership is checking', () => {
  assert.match(source, /\)\s*:\s*\(\s*<div className="gsaa-auth-popover-anchor">/);
  assert.doesNotMatch(source, /\}\s*:\s*!supporterSessionChecking\s*\?\s*\(\s*<div className="gsaa-auth-popover-anchor">/);
});
test('popover closes only after verified supporter session or explicit user action', () => {
  assert.match(source, /if \(!supporterSessionChecking && supporterSession\?\.dashboard\?\.supporter\.status === "verified"\)/);
});
