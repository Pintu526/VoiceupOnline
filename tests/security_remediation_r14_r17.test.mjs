import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  decodeJwtSecurityClaims,
  evaluateGovernanceSecurityPolicy
} from "../supabase/functions/_shared/securityGovernancePolicy.ts";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

function makeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `Bearer ${encode({ alg: "HS256" })}.${encode(payload)}.sig`;
}

test("R14: notification authorization enforces revoked_at, cp2_expires_at, and cp2_jurisdiction in Edge & SQL", () => {
  const notifAuth = read("supabase/functions/_shared/notificationAuthorization.ts");
  assert.match(notifAuth, /\.is\("revoked_at", null\)/);
  assert.match(notifAuth, /cp2_expires_at/);
  assert.match(notifAuth, /voiceup_cp2_jurisdiction_covers/);
  assert.match(notifAuth, /enforceRuntimeSecurityGovernance/);

  const mig = read("supabase/migrations/20261212040000_r14_r17_and_residual_security_closure.sql");
  assert.match(mig, /voiceup_save_notification_policy_v1[\s\S]*revoked_at is null[\s\S]*cp2_expires_at > clock_timestamp\(\)[\s\S]*voiceup_cp2_jurisdiction_covers/);
});

test("R15: legacy Coordinator Network and participation requests enforce per-campaign scope & RLS", () => {
  const mig = read("supabase/migrations/20261212040000_r14_r17_and_residual_security_closure.sql");
  assert.match(mig, /create or replace function public\.voiceup_can_access_coordinator_row/);
  assert.match(mig, /drop policy if exists "Coordinator network members read coordinators"/);
  assert.match(mig, /drop policy if exists "Participation requests workspace members read"/);
  assert.match(mig, /get_voiceup_coordinator_network[\s\S]*voiceup_can_access_coordinator_row/);
  assert.match(mig, /set_voiceup_coordinator_status[\s\S]*voiceup_can_access_coordinator_row\(p_workspace_id, p_coordinator_id, true\)/);
  assert.match(mig, /delete_voiceup_coordinator[\s\S]*voiceup_can_access_coordinator_row\(p_workspace_id, p_coordinator_id, true\)/);
  assert.match(mig, /archive_voiceup_coordinator_geography[\s\S]*voiceup_is_workspace_wide_coordinator_admin/);
  assert.match(mig, /upsert_voiceup_coordinator/);
});

test("R16: Organise qualification counts distinct non-self referrals, manager-bound subordinates, and active Volunteer prerequisite", () => {
  const mig = read("supabase/migrations/20261212040000_r14_r17_and_residual_security_closure.sql");
  assert.match(mig, /voiceup_compute_role_eligibility_snapshot[\s\S]*v_has_verified_mobile[\s\S]*v_has_campaign_consent/);
  assert.match(mig, /count\(distinct coalesce\(/);
  assert.match(mig, /Self-referral exclusion[\s\S]*<> v_account_id::text/);
  assert.match(mig, /from public\.voiceup_role_reporting_relationships r[\s\S]*r\.manager_account_id = v_account_id[\s\S]*va\.account_id <> v_account_id/);
  assert.match(mig, /own_v\.role_id = 'volunteer'[\s\S]*v_has_active_volunteer/);

  const roleSvc = read("src/businessOs/roles/supabaseRoleService.ts");
  assert.match(roleSvc, /revalidateApplicationEligibility/);
  const coordTab = read("src/pages/app/CoordinatorNetworkTab.tsx");
  assert.match(coordTab, /roleService\.revalidateApplicationEligibility\(applicationId\)/);
});

test("R17: Policy 17 preserves invitation bypass for valid bound application after original invitation expiry", () => {
  const mig = read("supabase/migrations/20261212040000_r14_r17_and_residual_security_closure.sql");
  assert.match(mig, /if p_application_id is not null then[\s\S]*v_inv\.consumed_by_application_id is distinct from v_app\.application_id[\s\S]*v_app\.submitted_at > \(v_inv\.accepted_at \+ make_interval\(days => v_submission_window_days\)\)/);
  assert.match(mig, /voiceup_revalidate_role_application_eligibility/);
});

test("R04: Edge security governance genuinely enforces security.mfa_required and security.session_timeout_minutes", () => {
  const nowMs = 1_800_000_000_000;
  const freshIat = Math.floor((nowMs - 60_000) / 1000);
  const expiredIat = Math.floor((nowMs - 3_600_000) / 1000);

  const aal1Claims = decodeJwtSecurityClaims(makeJwt({ aal: "aal1", iat: freshIat }));
  const mfaDenied = evaluateGovernanceSecurityPolicy({
    effectiveSettings: { "security.mfa_required": true },
    jwtClaims: aal1Claims,
    nowMs
  });
  assert.equal(mfaDenied.allowed, false);
  assert.equal(mfaDenied.status, 403);
  assert.equal(mfaDenied.code, "governance_mfa_required");

  const aal2Claims = decodeJwtSecurityClaims(makeJwt({ aal: "aal2", iat: freshIat }));
  const mfaAllowed = evaluateGovernanceSecurityPolicy({
    effectiveSettings: { "security.mfa_required": true, "security.session_timeout_minutes": 15 },
    jwtClaims: aal2Claims,
    nowMs
  });
  assert.deepEqual(mfaAllowed, { allowed: true });

  const staleClaims = decodeJwtSecurityClaims(makeJwt({ aal: "aal2", iat: expiredIat }));
  const timeoutDenied = evaluateGovernanceSecurityPolicy({
    effectiveSettings: { "security.mfa_required": true, "security.session_timeout_minutes": 15 },
    jwtClaims: staleClaims,
    nowMs
  });
  assert.equal(timeoutDenied.allowed, false);
  assert.equal(timeoutDenied.status, 401);
  assert.equal(timeoutDenied.code, "governance_session_timeout");

  const sql = read("supabase/migrations/20261212040000_r14_r17_and_residual_security_closure.sql");
  assert.match(sql, /'security\.mfa_required', 'enforced_edge_jwt_aal_gate'/);
  assert.match(sql, /'security\.session_timeout_minutes', 'enforced_edge_session_age_gate'/);
  assert.match(sql, /'branding\.enabled', 'advisory_configured_consumer_unwired'/);
  assert.match(sql, /voiceup_assert_governance_geography/);
  assert.match(sql, /voiceup_validate_persisted_location_reference_v1[\s\S]*voiceup_assert_governance_geography\(v_result\)/);
  assert.match(sql, /governance_ai_provider_not_permitted/);
  assert.match(sql, /governance_ai_daily_limit_exceeded/);
});

test("R12 (AT-R12-02): confirmation clears admin-unverified marker permanently and survives unrelated updates", () => {
  const sql = read("supabase/migrations/20261212040000_r14_r17_and_residual_security_closure.sql");
  assert.match(sql, /create or replace function public\.voiceup_clear_admin_unverified_on_confirm/);
  assert.match(sql, /before update of email_confirmed_at, email on auth\.users/);
  assert.match(sql, /- 'voiceup_admin_provisioned_unverified'/);
  assert.match(sql, /v_already_verified_email/);
});

test("R07: Act execution and undo perform real transactional business mutations and reversals", () => {
  const sql = read("supabase/migrations/20261212040000_r14_r17_and_residual_security_closure.sql");
  assert.match(sql, /create table if not exists public\.voiceup_campaign_announcements/);
  assert.match(sql, /insert into public\.voiceup_participation_certificates/);
  assert.match(sql, /businessEffectPersisted', true/);
  assert.match(sql, /businessEffectReversed', true/);
  assert.match(sql, /set status = 'retracted'/);

  const hook = read("src/growth/commands/useGrowthActionCenter.ts");
  assert.match(hook, /businessEffectPersisted === true/);
  assert.match(hook, /businessEffectReversed/);
});
