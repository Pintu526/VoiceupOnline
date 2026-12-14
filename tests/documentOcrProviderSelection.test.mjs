import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../src/documentIntelligence/defaultPipeline.ts', import.meta.url), 'utf8');
test('existing callers retain local Tesseract by default', () => {
  assert.match(source, /provider: OcrProvider = tesseractOcrProvider/);
});
test('explicit provider is passed through the existing variant analysis', () => {
  assert.match(source, /for \(const variant of variants\)[\s\S]*?analyzeDocument\(variant.image, \{\s*diagnosticId,\s*provider,/);
  assert.doesNotMatch(source, /provider: tesseractOcrProvider,/);
});
