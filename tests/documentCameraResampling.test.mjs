import test from 'node:test';
import assert from 'node:assert/strict';
import { perspectiveCorrectImageData, captureCorrectedDocumentFrame } from '../src/documentCamera/capture.ts';
globalThis.ImageData = class { constructor(width,height) { this.width=width; this.height=height; this.data=new Uint8ClampedArray(width*height*4); } };
const corners = {topLeft:{x:0,y:0},topRight:{x:1,y:0},bottomLeft:{x:0,y:1},bottomRight:{x:1,y:1}};
function image(w,h) { const i=new ImageData(w,h); i.data.fill(255); return i; }
test('capture retains resolution up to 2400 pixels',()=>{const result=perspectiveCorrectImageData(image(2200,20),corners); assert.equal(result.width,2200);});
test('large capture remains bounded',()=>{const result=perspectiveCorrectImageData(image(3000,20),corners); assert.equal(result.width,2400);});
test('fractional sampling retains intermediate ink intensity',()=>{const i=image(4,4); for(let y=0;y<4;y++) for(let c=0;c<3;c++) i.data[(y*4+1)*4+c]=0; const r=perspectiveCorrectImageData(i,corners); assert.ok(r.data[4]>0 && r.data[4]<200); assert.equal(r.data[7],255);});
test('missing output canvas fails rather than returning blank scan',async()=>{let count=0; globalThis.document={createElement(){return {getContext(){return ++count===1?{drawImage(){},getImageData(){return image(4,4);}}:null;}};}}; try {await assert.rejects(captureCorrectedDocumentFrame({videoWidth:4,videoHeight:4},corners),/Corrected document canvas/);} finally {delete globalThis.document;}});
