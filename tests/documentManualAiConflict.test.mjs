import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldApplyAiField } from '../src/documentIntelligence/manualAiImport.ts';
test('empty fields fill without confirmation; identical and missing values do not change', () => {
  const unexpected = () => { throw Error('unexpected confirmation'); };
  assert.equal(shouldApplyAiField('', 'new', unexpected), true);
  assert.equal(shouldApplyAiField('same', 'same', unexpected), false);
  assert.equal(shouldApplyAiField('old', undefined, unexpected), false);
});
test('conflicting values require explicit confirmation', () => {
  assert.equal(shouldApplyAiField('old', 'new', () => false), false);
  assert.equal(shouldApplyAiField('old', 'new', (a,b) => a === 'old' && b === 'new'), true);
});
