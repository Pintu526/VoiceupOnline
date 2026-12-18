import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registrationQuality, storageOutcome } from '../src/fieldCollection/storageLifecycle.ts';
const stored = { confirmed: true, sheetId: 's', ocrStatus: 'stored', ocrScheduled: false, retryAfterSeconds: 30 };
test('confirmed storage without OCR is saved', () => assert.equal(storageOutcome(stored, 's', false), 'saved'));
test('missing or mismatched storage confirmation fails', () => { assert.throws(() => storageOutcome({ confirmed: false }, 's', true)); assert.throws(() => storageOutcome({ ...stored, sheetId: 'other' }, 's', true)); });
test('admitted OCR is distinguished from deferred OCR', () => { assert.equal(storageOutcome({ ...stored, ocrStatus: 'queued', ocrScheduled: true }, 's', true), 'admitted'); assert.equal(storageOutcome(stored, 's', true), 'deferred'); assert.equal(stored.retryAfterSeconds, 30); });
test('retry can be admitted without another binary upload', () => { assert.equal(storageOutcome(stored, 's', true), 'deferred'); assert.equal(storageOutcome({ ...stored, ocrStatus: 'queued', ocrScheduled: true }, 's', true), 'admitted'); const archive = readFileSync('src/fieldCollection/DocumentArchivePanel.tsx', 'utf8'); assert.match(archive, /confirmStoredSheet\(workspaceId, campaignId, d.id, true\)/); });
test('migration protects duplicate jobs and authorized jurisdiction', () => { const sql = readFileSync('supabase/migrations/20261218010000_fc_document_storage_lifecycle.sql', 'utf8'); assert.match(sql, /fc_duplicate_sheet_image/); assert.match(sql, /j\.sheet_id = p_sheet_id[\s\S]*j\.job_kind = 'ocr_extract'/); assert.match(sql, /pg_advisory_xact_lock/); assert.match(sql, /voiceup_organise_path_contains/); assert.match(sql, /fc_sheet_not_authorized/); assert.match(sql, /storage\.objects/); });

test('capture quality is mapped to accepted storage statuses without losing measurements', () => {
  for (const status of ['document_not_detected', 'poor', 'almost_ready']) assert.deepEqual(registrationQuality({status, overallScore: 12}), {status:'pending', captureStatus:status, overallScore:12});
  assert.equal(registrationQuality({status:'ready'}).status, 'acceptable');
  assert.equal(registrationQuality({status:'warn_glare'}).status, 'warn_glare');
});
