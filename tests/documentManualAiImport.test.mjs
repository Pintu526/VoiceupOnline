import test from 'node:test';
import assert from 'node:assert/strict';
import { parseManualAiImport } from '../src/documentIntelligence/manualAiImport.ts';
test('imports multilingual fields without inventing missing values',()=>assert.deepEqual(parseManualAiImport('{"name":" ରାମ ","mobile":"00123","state":""}'),{name:'ରାମ',mobile:'00123'}));
test('rejects extra authority and consent fields',()=>{for(const key of ['approved','consent','__proto__']) assert.throws(()=>parseManualAiImport(`{"${key}":"yes"}`));});
test('rejects malformed, oversized, empty and non-string inputs',()=>{for(const input of ['[]','null','{}','{"mobile":123}','{"name":"\\n"}','x'.repeat(8193),JSON.stringify({name:'x'.repeat(257)})]) assert.throws(()=>parseManualAiImport(input));});
