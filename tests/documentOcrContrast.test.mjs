import test from 'node:test';
import assert from 'node:assert/strict';
import { contrastEnhanced } from '../src/documentIntelligence/variants.ts';
test('isolated extreme pixels do not suppress useful ink contrast', () => {
  const pixels = new Uint8ClampedArray(1000).fill(180);
  pixels.fill(110, 0, 100); pixels[0] = 0; pixels[999] = 255;
  const result = contrastEnhanced(pixels);
  assert.equal(result[1], 0); assert.equal(result[500], 255);
  assert.equal(pixels[1], 110);
});
test('uniform and near-uniform pages are not amplified', () => {
  for (const pixels of [new Uint8ClampedArray(100).fill(180), Uint8ClampedArray.of(180, 181, 185), new Uint8ClampedArray()]) {
    assert.deepEqual(contrastEnhanced(pixels), pixels);
  }
});
test('sparse ink on uniform paper is retained', () => {
  const pixels = new Uint8ClampedArray(1000).fill(220); pixels[20] = 50;
  assert.equal(contrastEnhanced(pixels)[20], 50);
});
