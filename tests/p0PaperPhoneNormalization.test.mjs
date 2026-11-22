import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(new URL('../supabase/migrations/20261119022000_paper_phone_normalization.sql', import.meta.url), 'utf8');
const original = readFileSync(new URL('../supabase/migrations/20260720040000_field_collection_approval_insert_fix.sql', import.meta.url), 'utf8');

test('paper approval migration targets only the existing authorization-preserving RPC', () => {
  assert.match(migration, /approve_voiceup_scan_review_item\(text,text,text,integer,text,text,text,text,jsonb,jsonb,jsonb\)/);
  assert.match(migration, /pg_get_functiondef\(v_oid\)/);
  assert.match(migration, /EXECUTE v_definition/);
  assert.match(migration, /unexpected definition at phone normalization step/);
  assert.doesNotMatch(migration, /create or replace function public\.voiceup_normalize_indian_phone/i);
  assert.doesNotMatch(migration, /\b(update|delete|insert into)\s+public\./i);
  assert.match(original, /auth\.uid\(\)/);
  assert.match(original, /voiceup_can_approve_field_collection/);
  assert.match(original, /from public\.voiceup_workspaces[\s\S]*?for update/i);
  assert.match(original, /paperConsentRecorded/);
});

test('paper approval uses canonical public matching for submitted, stored and online phones', () => {
  const existingStatements = [
    "v_normalized_phone := public.voiceup_normalize_indian_phone(p_supporter_fields ->> 'phone');",
    'supporter.normalized_phone = v_normalized_phone',
    "public.voiceup_normalize_indian_phone(signer ->> 'phone') = v_normalized_phone"
  ];
  for (const statement of existingStatements) {
    assert.equal(original.split(statement).length - 1, 1, `expected exactly one original statement: ${statement}`);
  }
  assert.match(migration, /voiceup_normalize_public_phone\(p_supporter_fields ->> ''phone''\)/);
  assert.match(migration, /voiceup_normalize_public_phone\(coalesce\(nullif\(btrim\(supporter\.raw_fields ->> ''phone''\), ''''\), supporter\.normalized_phone\)\)/);
  assert.match(migration, /voiceup_normalize_public_phone\(signer ->> ''phone''\)/);
});
