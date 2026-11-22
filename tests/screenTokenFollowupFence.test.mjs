import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(new URL("../supabase/migrations/20261119030000_screen_token_followup_fence.sql", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/voiceup-public-signing/index.ts", import.meta.url), "utf8");

test("screen-token fence is an explicitly coordinated, non-standalone release", () => {
  assert.match(sql, /COORDINATED RELEASE ONLY/);
  assert.match(sql, /does not neutralize the existing submit response oracle/);
  assert.match(sql, /^--[\s\S]*BEGIN;[\s\S]*COMMIT;\s*$/);
});

test("screen identification uses a verified, unexpired, campaign and phone bound challenge", () => {
  const helper = sql.slice(sql.indexOf("create function public.voiceup_p0_is_screen_challenge"), sql.indexOf("revoke all on function public.voiceup_p0_is_screen_challenge"));
  for (const clause of ["challenge.workspace_id = p_workspace_id", "challenge.verified_at is not null", "challenge.expires_at > clock_timestamp()", "challenge.phone_hash =", "verificationTokenHash", "challenge.metadata ->> 'slug' = p_campaign_slug", "p_campaign_id", "limit 1 for update"]) {
    assert.ok(helper.includes(clause), clause);
  }
  assert.match(helper, /v_method = 'screen_otp'/);
});

test("all screen follow-ups are denied independently of signer binding, while other methods delegate", () => {
  const context = sql.slice(sql.indexOf("create function public.voiceup_public_verification_context"), sql.indexOf("revoke all on function public.voiceup_public_verification_context"));
  const mutation = sql.slice(sql.indexOf("create function public.mutate_voiceup_public_participation_screen_safe"), sql.indexOf("revoke all on function public.mutate_voiceup_public_participation_screen_safe"));
  assert.match(context, /voiceup_p0_is_screen_challenge[\s\S]*screen_verification_submit_required[\s\S]*voiceup_p0_verification_context_legacy/);
  assert.match(mutation, /p_action is distinct from 'submit_support'[\s\S]*voiceup_p0_is_screen_challenge[\s\S]*screen_verification_submit_required[\s\S]*voiceup_p0_screen_mutation_legacy/);
  assert.doesNotMatch(context + mutation, /supporterId|v_bound_supporter_id/);
  assert.match(sql, /voiceup_p0_screen_mutation_legacy[\s\S]*from public, anon, authenticated, service_role/);
});

test("photo attachment resolves the owning supporter before querying storage", () => {
  const start = edge.indexOf('if (rawAction === "attach_supporter_photo")');
  const end = edge.indexOf('if (!isPublicParticipationAction(action))', start);
  const attach = edge.slice(start, end);
  assert.match(attach, /"resume_verified_supporter"[\s\S]*resume\.data\.signer\.id !== supporterId[\s\S]*\.list\(/);
  assert.match(attach, /idempotencyKey: createId\("photo-authorize"\)/);
});
