import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(
  '.github/workflows/deploy-supabase-production.yml',
  'utf8',
);

test('production validation and deployment both check out the exact approved commit', () => {
  const checkouts = [
    ...workflow.matchAll(/^\s+ref:\s*\$\{\{\s*inputs\.release_commit\s*\}\}\s*$/gm),
  ];

  assert.equal(checkouts.length, 2);
  assert.doesNotMatch(workflow, /^\s+ref:\s*\$\{\{\s*inputs\.release_branch\s*\}\}/m);
});

test('production deployment retains manual authorization and environment protection', () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /environment:\s*production/);
  assert.match(workflow, /DEPLOY_PRODUCTION/);
  assert.match(workflow, /PRODUCTION_DEPLOYMENT_AUTHORIZED/);
  assert.match(workflow, /seseeabxmnsrhghthemd/);
});