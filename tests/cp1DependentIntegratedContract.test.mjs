import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const provision = read('supabase/functions/voiceup-dependent-account/index.ts');
const password = read('supabase/functions/voiceup-account-password/index.ts');
const aliasMigration = read('supabase/migrations/20261209010000_cp1_dependent_internal_alias.sql');
const participation = read('supabase/migrations/20261209020000_cp1_dependent_canonical_participation.sql');
const canonicalGeography = read('supabase/migrations/20261209030000_cp1_fix_07b_dependent_canonical_geography.sql');
const emailHook = read('supabase/functions/voiceup-auth-email/logic.ts');
const universal = read('supabase/functions/voiceup-universal-identity/index.ts');

test('dependent provisioning is feature-gated, reservation-bound and delegates the transformed credential to Auth admin creation', () => {
  assert.match(provision, /VOICEUP_DEPENDENT_PROVISIONING_ENABLED/);
  assert.match(provision, /VOICEUP_ACCOUNT_PASSWORD_PEPPER/);
  assert.match(provision, /voiceup_reserve_dependent_provisioning/);
  assert.match(provision, /deriveDependentProviderPassword/);
  assert.match(provision, /admin\.auth\.admin\.createUser/);
  assert.doesNotMatch(provision, /signInWithPassword|access_token|refresh_token/);
  assert.match(provision, /status:\s*"activation_pending"/);
});

test('Account ID authentication keeps GoTrue as verifier and applies the keyed mode only to dependents', () => {
  assert.match(password, /grant_type=password/);
  assert.match(password, /deriveDependentProviderPassword/);
  assert.match(aliasMigration, /'passwordMode','dependent_peppered'/);
  assert.match(aliasMigration, /'passwordMode','native'/);
  assert.match(aliasMigration, /before insert or update of email,email_change,phone,phone_change,encrypted_password,raw_app_meta_data/);
});

test('internal aliases cannot enter contact delivery, recovery, linking or personal identifier storage', () => {
  assert.match(emailHook, /internal_delivery_denied/);
  assert.match(universal, /isDependentPrincipal/);
  assert.match(universal, /@cp1-auth\\\.internal\\\.invalid/);
  assert.match(aliasMigration, /voiceup:internal_contact_registry_denied/);
  assert.match(aliasMigration, /voiceup:dependent_identity_link_denied/);
  assert.match(aliasMigration, /identifier_kind='chosen_user_id'/);
});

test('only approved campaign participation creates canonical state and never fabricates contact verification', () => {
  assert.match(participation, /if p_decision='rejected' then[\s\S]*return p_decision/);
  assert.match(participation, /'verificationMethod','dependent_referrer_approval'/);
  assert.match(participation, /'otpVerified',false,'phoneOwnershipVerified',false,'emailOwnershipVerified',false/);
  assert.match(participation, /'phone','','email',''/);
  assert.match(participation, /insert into public\.voiceup_account_supporter_links/);
  assert.match(participation, /update public\.voiceup_public_campaign_index/);
  assert.match(participation, /\?\| array\['phone','email'\]/);
});

test('FIX-07B reuses canonical validation and rechecks campaign and organization scope before approval', () => {
  assert.match(canonicalGeography, /voiceup_validate_persisted_location_reference_v1/);
  assert.match(canonicalGeography, /ACTIVE_DATASET|active canonical dataset/i);
  assert.match(canonicalGeography, /locationGovernance,locationReference/);
  assert.match(canonicalGeography, /for update of i/);
  assert.match(canonicalGeography, /locationReference',v_location/);
  assert.match(canonicalGeography, /activeGeographyCoverage[\s\S]*canonical_verified/);
  assert.match(canonicalGeography, /revoke all on function public\.voiceup_submit_dependent_participation_v2/);
});
