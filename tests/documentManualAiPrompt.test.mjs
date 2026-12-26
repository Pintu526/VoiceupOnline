import test from 'node:test';
import assert from 'node:assert/strict';
import { manualAiExtractionPrompt } from '../src/documentIntelligence/manualAiImport.ts';
import { readFileSync } from 'node:fs';
test('prompt uses only supported fields and prohibits guessing and consent inference',()=>{for(const key of ['name','mobile','village','district','state']) assert.ok(manualAiExtractionPrompt.includes(`"${key}"`)); assert.match(manualAiExtractionPrompt,/Never guess/); assert.match(manualAiExtractionPrompt,/infer consent/); assert.match(manualAiExtractionPrompt,/multiple records/);});
test('review UI exposes a selectable read-only prompt',()=>{const ui=readFileSync(new URL('../src/pages/app/ScansTab.tsx',import.meta.url),'utf8'); assert.match(ui,/readOnly aria-label=(?:\{here\()?"AI extraction prompt"/); assert.match(ui,/value=\{manualAiExtractionPrompt\}/);});
