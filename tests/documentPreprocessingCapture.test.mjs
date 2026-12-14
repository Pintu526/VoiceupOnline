import assert from 'node:assert/strict';
import test from 'node:test';
import { compressScanImage } from '../src/mobileScanCapture.ts';

function browser(width, height, options = {}) {
  const calls = [];
  const canvas = { getContext: () => options.noContext ? null : {
    fillRect: (...args) => calls.push(['fill', ...args]),
    translate: () => {}, rotate: (angle) => calls.push(['rotate', angle]),
    drawImage: () => calls.push(['draw'])
  }, toBlob: (callback) => callback(options.noBlob ? null : new Blob(['jpeg'], {type:'image/jpeg'})) };
  globalThis.document = {createElement: () => canvas};
  globalThis.createImageBitmap = async () => ({width, height, close: () => calls.push(['close'])});
  return {canvas, calls, cleanup() { delete globalThis.document; delete globalThis.createImageBitmap; }};
}
const file = (type = 'image/jpeg') => new File(['original'], 'paper.jpg', {type, lastModified: 123});

test('small JPEG and PNG preserve original bytes and avoid re-encoding', async () => {
  const b = browser(1800, 1200);
  try { for (const type of ['image/jpeg','image/png']) { const input = file(type); assert.equal(await compressScanImage(input), input); } assert.deepEqual(b.calls, [['close'], ['close']]); } finally { b.cleanup(); }
});
test('large rotated capture scales, swaps dimensions and paints white before drawing', async () => {
  const b = browser(4000, 3000);
  try { const result = await compressScanImage(file(), 90); assert.equal(b.canvas.width, 1800); assert.equal(b.canvas.height, 2400); assert.deepEqual(b.calls, [['fill',0,0,1800,2400],['rotate',Math.PI/2],['draw'],['close']]); assert.equal(result.type,'image/jpeg'); assert.equal(result.lastModified,123); } finally { b.cleanup(); }
});
test('missing canvas or failed encoding rejects rather than silently ignoring rotation', async () => {
  for (const options of [{noContext:true},{noBlob:true}]) { const b = browser(1000,800,options); try { await assert.rejects(compressScanImage(file(),90)); assert.deepEqual(b.calls.at(-1),['close']); } finally { b.cleanup(); } }
});
test('invalid rotation rejects', async () => { for (const angle of [NaN, Infinity, 45]) await assert.rejects(compressScanImage(file(),angle), /rotation/); });
