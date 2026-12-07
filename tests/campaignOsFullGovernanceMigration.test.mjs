import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/migrations/20261207020000_campaignos_full_governance.sql", import.meta.url), "utf8");
const otpSource = readFileSync(new URL("../supabase/functions/voiceup-otp/index.ts", import.meta.url), "utf8");

const rpc = (name) => {
  const start = source.indexOf("function public." + name + "(");
  assert.ok(start >= 0, "Expected RPC " + name);
  const end = source.indexOf("$function$;", start);
  assert.ok(end > start, "Expected RPC body " + name);
  return source.slice(start, end);
};

test("phone claims require provider proof and retain permanent ownership on a conflict", () => {
  const claim = rpc("voiceup_finalize_supporter_phone_claim");
  assert.match(otpSource, /purpose === "supporter-phone-claim"/);
  assert.match(otpSource, /voiceup_finalize_supporter_phone_claim/);
  assert.match(claim, /purpose = 'supporter-phone-claim'[\s\S]*phone_hash = p_challenge_hash[\s\S]*for update/);
  assert.match(claim, /phone', p_normalized_phone/);
  assert.match(claim, /on conflict \(identifier_kind, normalized_value\) do nothing/);
  assert.match(claim, /v_identifier\.account_id is distinct from v_account_id[\s\S]*phone_ownership_conflict/);
  assert.doesNotMatch(claim, /\b(update|delete from|insert into)\s+public\.voiceup_(supporter_benefit_entitlements|account_supporter_links|supporter_accounts)\b/i);
  assert.doesNotMatch(claim, /set\s+(account_id|status|active)\s*=/i);
  assert.match(claim, /'supersededClaimIds', '\[\]'::jsonb, 'revokedBenefitIds', '\[\]'::jsonb/);
  assert.match(claim, /p_provider_verified is distinct from true[\s\S]*phone_ownership_conflict[\s\S]*update public\.voiceup_otp_challenges[\s\S]*insert into public\.voiceup_supporter_phone_claim_audit[\s\S]*voiceup_supporter_phone_claim_disputes/);
  assert.match(claim, /provider_challenge_id = p_challenge_id and auth_user_id = p_auth_user_id;[\s\S]*if found then[\s\S]*else[\s\S]*p_provider_verified/);
  assert.match(otpSource, /supporter-phone-claim"\) return await finalizePhoneClaim\(false\)/);
  assert.match(otpSource, /supporter-phone-claim"\) return await finalizePhoneClaim\(true\)[\s\S]*const \{ data: consumedChallenge/);
});

test("forward OTP purpose constraint retains all pre-existing purposes", () => {
  assert.match(source, /drop constraint if exists voiceup_otp_challenges_purpose_check,\s+add constraint voiceup_otp_challenges_purpose_check\s+check \(purpose in \('public-signing', 'onboarding', 'coordinator-mobile', 'supporter-phone-claim'\)\)/);
});

test("campaign permissions require the exact assignment and ORGANIZE requires canonical authority", () => {
  const role = rpc("voiceup_governance_campaign_role");
  assert.match(role, /count\(\*\) = 1[\s\S]*member\.user_id = auth\.uid\(\)/);
  assert.match(role, /member\.role <> 'campaign_admin' or 1 = \([\s\S]*assignment\.workspace_id = p_workspace_id[\s\S]*assignment\.resource_id = p_campaign_id/);
  const jurisdiction = rpc("voiceup_governance_jurisdiction_authority");
  assert.match(jurisdiction, /count\(\*\) = 1[\s\S]*assignment\.campaign_id = p_campaign_id[\s\S]*target\.path\[1:cardinality\(scope\.path\)\] = scope\.path[\s\S]*scope\.depth < target\.depth/);
  assert.match(rpc("voiceup_review_organize_application"), /v_application\.applicant_user_id = auth\.uid\(\)[\s\S]*v_application\.application_kind = 'coordinator'/);
  assert.match(rpc("voiceup_review_redemption_request"), /v_request\.auth_user_id = auth\.uid\(\)/);
  assert.equal((source.match(/revoke all on function public\.voiceup_(?:save_campaign_studio_draft|publish_campaign_studio_revision|create_organize_invitation|review_organize_application|review_redemption_request)\([^;]*\) from public, anon;/g) ?? []).length, 5);
  assert.equal((source.match(/grant execute on function public\.voiceup_(?:save_campaign_studio_draft|publish_campaign_studio_revision|create_organize_invitation|review_organize_application|review_redemption_request)\([^;]*\) to authenticated;/g) ?? []).length, 5);
});

test("Campaign Studio persistence supports immutable preview-bound publish and rollback ancestry", () => {
  assert.match(source, /voiceup_campaign_studio_revisions/);
  assert.match(source, /rollback_of_revision_id/);
  assert.match(source, /campaign_studio_preview_stale/);
  assert.match(source, /where status = 'published'/);
  const save = rpc("voiceup_save_campaign_studio_draft");
  assert.match(save, /p_checksum is null[\s\S]*p_checksum is distinct from public\.voiceup_campaign_studio_snapshot_checksum\(p_snapshot\)/);
  assert.match(save, /collectLocationAtSigning}'\) is distinct from 'boolean'/);
  for (const id of ["p_source_revision_id", "p_rollback_of_revision_id"]) {
    assert.ok(save.includes("prior.id = " + id + " and prior.workspace_id = p_workspace_id"));
  }
  assert.match(rpc("voiceup_publish_campaign_studio_revision"), /p_expected_checksum is distinct from v_revision\.checksum/);
});

test("ORGANIZE applications cannot auto-promote and coordinator review needs higher authority", () => {
  assert.match(source, /qualified_evidence_count integer not null check \(qualified_evidence_count >= 3\)/);
  assert.match(source, /status text not null default 'pending'/);
  assert.match(source, /manual_review_decision_required/);
  assert.match(source, /higher_authority_required/);
});

test("REDEEM keeps KYC references opaque and executes approved debits atomically", () => {
  assert.match(source, /provider_reference_hash/);
  assert.doesNotMatch(source, /aadhaar_number|identity_number/);
  assert.match(source, /redemption_manual_approval_required/);
  assert.match(rpc("voiceup_governance_redemption_evidence_valid"), /p_evidence ->> 'source' is distinct from 'server'[\s\S]*qualifyingEventIds[\s\S]*then false/);
  assert.match(rpc("voiceup_governance_require_redemption"), /and enabled and redeemable[\s\S]*status = 'active' and gaupoints_eligible[\s\S]*referrer_approval_status in \('not_required', 'approved'\)/);
  for (const name of ["voiceup_create_governed_redemption_request", "voiceup_execute_approved_redemption"]) {
    const redeem = rpc(name);
    assert.match(redeem, /voiceup_supporter_accounts ownership[\s\S]*voiceup_governance_require_redemption[\s\S]*voiceup_governance_redemption_evidence_valid/);
  }
  assert.match(source, /for update/);
  assert.match(source, /'redemption_debit'/);
  assert.match(source, /balance = balance - v_request\.points_requested/);
});

test("new sensitive tables use RLS and deny direct writes", () => {
  for (const table of [
    "voiceup_supporter_phone_claims",
    "voiceup_supporter_phone_claim_audit",
    "voiceup_campaign_studio_revisions",
    "voiceup_organize_applications",
    "voiceup_redeem_kyc_evidence",
    "voiceup_redeem_requests"
  ]) assert.match(source, new RegExp(`alter table public\\.${table} enable row level security`));
  assert.doesNotMatch(source, /for (insert|update|delete) to authenticated/i);
});
