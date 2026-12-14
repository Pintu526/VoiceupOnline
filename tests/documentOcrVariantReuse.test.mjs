import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOcrImageVariants } from '../src/documentIntelligence/variants.ts';

test('all OCR variants retain independent output and reuse one grayscale conversion', async () => {
  const original = new Blob(['original']);
  const raw = Uint8ClampedArray.from([0,0,0,255, 100,100,100,255, 200,200,200,255, 255,255,255,255]);
  let reads = 0;
  const source = {width:2,height:2,get data(){ reads++; return raw; }};
  const outputs = [];
  globalThis.ImageData = class { constructor(data,width,height){Object.assign(this,{data,width,height});} };
  globalThis.createImageBitmap = async () => ({width:2,height:2,close(){}});
  globalThis.document = {createElement(){let data;return {getContext(){return {fillRect(){},drawImage(){},getImageData(){return source;},putImageData(image){data=image.data;outputs.push(data);}};},toBlob(cb){cb(new Blob([data]));}};}};
  try {
    const variants = await generateOcrImageVariants(original,{brightness:80});
    assert.equal(variants.length,6);
    assert.equal(variants[0].image,original);
    assert.equal(new Set(outputs).size,5);
    assert.deepEqual([...outputs[0]],[...raw]);
    assert.deepEqual([...raw],[0,0,0,255,100,100,100,255,200,200,200,255,255,255,255,255]);
    // Five copies plus a single grayscale pass (four channel reads per pixel).
    assert.equal(reads,21);
  } finally { delete globalThis.document; delete globalThis.createImageBitmap; delete globalThis.ImageData; }
});
