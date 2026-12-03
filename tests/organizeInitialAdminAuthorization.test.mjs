import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const provisioning = readFileSync(new URL('../supabase/functions/provision-workspace-member/logic.ts', import.meta.url), 'utf8');
const onboarding = readFileSync(new URL('../supabase/functions/voiceup-trial-onboarding/index.ts', import.meta.url), 'utf8');
const membershipSchema = readFileSync(new URL('../supabase/migrations/20260716_campaign_admin_secure_storage_auth_pilot.sql', import.meta.url), 'utf8');

test('existing provisioning requires an authorized caller; never use it for bootstrap without separate server verification', () => {
  assert.match(provisioning, /callerWorkspaceRole === "workspace_admin"/);
  assert.match(provisioning, /input\.isPlatformAdmin/);
});

test('workspace_admin is a valid workspace membership role', () => {
  assert.match(membershipSchema, /'workspace_admin'/);
});

test('non-email onboarding requires an atomically redeemed proof bound to the authenticated session', () => {
  assert.match(onboarding, /voiceup_consume_onboarding_otp_v2/);
  assert.match(onboarding, /p_user_id: caller\.id/);
  assert.match(onboarding, /p_identifier_hash: proofHash/);
  assert.match(onboarding, /\$\{channel\}_verification_invalid/);
});
