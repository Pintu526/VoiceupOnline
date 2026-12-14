import test from 'node:test';
import assert from 'node:assert/strict';
import { grayscalePixels } from '../src/documentIntelligence/variants.ts';
const pixels = (...data) => ({width: data.length / 4, height: 1, data: Uint8ClampedArray.from(data)});
test('transparent background becomes white paper', () => {
  assert.deepEqual([...grayscalePixels(pixels(0,0,0,0,255,0,0,0))], [255,255]);
});
test('semi-transparent ink is composited on white', () => {
  assert.deepEqual([...grayscalePixels(pixels(0,0,0,128,0,0,0,255))], [127,0]);
});
test('opaque grayscale and color remain unchanged', () => {
  assert.deepEqual([...grayscalePixels(pixels(100,100,100,255,255,0,0,255))], [100,76]);
});
