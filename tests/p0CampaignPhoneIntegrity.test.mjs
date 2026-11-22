import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/20261119040000_campaign_phone_integrity.sql", import.meta.url), "utf8");

test("a pre-existing draft can be submitted only by its proven original challenge", () => {
  const start = migration.indexOf("if p_action = 'submit_support' and v_signer is not null");
  const end = migration.indexOf("if p_action = 'resume_verified_supporter'", start);
  assert.ok(start >= 0 && end > start);
  const guard = migration.slice(start, end);
  assert.match(guard, /v_support_already_complete/);
  assert.match(guard, /v_signer ->> 'source' = 'scan'/);
  assert.match(guard, /not exists/);
  assert.match(guard, /proof\.workspace_id = p_workspace_id/);
  assert.match(guard, /proof\.campaign_id = p_campaign_id/);
  assert.match(guard, /proof\.supporter_id = v_supporter_id/);
  assert.match(guard, /proof\.challenge_token_hash = encode\(digest\(p_verification_token, 'sha256'\), 'hex'\)/);
  assert.match(guard, /proof\.completed_signing_hash is null/);
  assert.match(guard, /voiceup:campaign_phone_duplicate/);
});

test("a cached submit cannot report success without the current signer and protected attempt proof", () => {
  const start = migration.indexOf("if p_action = 'submit_support' and (");
  const end = migration.indexOf("return v_existing_idempotency -> 'result';", start);
  assert.ok(start >= 0 && end > start);
  const guard = migration.slice(start, end);
  assert.match(guard, /v_signer is null/);
  assert.match(guard, /\{result,signer,id\}/);
  assert.match(guard, /v_existing_idempotency ->> 'supporterId'/);
  assert.match(guard, /supportSubmittedAt/);
  assert.match(guard, /proof\.challenge_token_hash/);
  assert.match(guard, /proof\.completed_signing_hash/);
  assert.match(guard, /voiceup:idempotency_conflict/);
});
