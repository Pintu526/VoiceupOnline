import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('AI import only fills empty review fields and explains preservation', () => {
  const ui = readFileSync(new URL('../src/pages/app/ScansTab.tsx', import.meta.url), 'utf8');
  assert.ok(ui.includes('shouldApplyAiField(currentReviewItem.parsedSigner[mapping[key]], fields[key]'));
  assert.ok(ui.includes('Empty fields are filled; existing values are preserved unless you confirm each replacement.'));
  assert.ok(!ui.includes('Nonempty imported fields replace current values.'));
});
