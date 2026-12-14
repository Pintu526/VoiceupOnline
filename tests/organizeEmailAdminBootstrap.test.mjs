import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const root = new URL('./', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const edge = read('../supabase/functions/voiceup-trial-onboarding/index.ts');
const backend = read('../src/backend.ts');
const wizard = read('../src/pages/OnboardingWizard.tsx');
test('email onboarding requires server-verified Supabase email identity', () => {
  assert.match(edge, /const caller = await getUser\(req\)/);
  assert.match(edge, /caller\.email_confirmed_at/);
  assert.match(edge, /email_mismatch/);
  assert.match(edge, /channel === "email"/);
});

test('email onboarding consumes a fresh purpose-bound proof instead of trusting confirmation age', () => {
  assert.match(edge, /Fresh email verification is required/);
  assert.match(edge, /email_verification_invalid/);
  assert.match(edge, /voiceup_consume_onboarding_email_proof/);
  assert.match(edge, /p_verification_token_hash: await sha256Hex\(verificationToken\)/);
});
test('initial admin role uses canonical workspace membership and Auth user', () => {
  assert.match(edge, /from\("voiceup_workspace_members"\)\.upsert\(/);
  assert.match(edge, /role: "workspace_admin"/);
  assert.match(edge, /user_id: caller\.id/);
  assert.match(edge, /buildState\(\s*payload,\s*workspaceId,[\s\S]*caller\.id\s*\)/);
});
test('first-workspace creation is retryable and checks unpublished slug ownership', () => {
  assert.match(edge, /workspace-onboarding-/);
  assert.match(edge, /sha256Hex\(`voiceup-onboarding:\$\{caller\.id\}`\)/);
  assert.match(edge, /restorationWorkspaceIds\.add\(bootstrapWorkspaceId\)/);
  assert.match(edge, /from\("voiceup_campaign_identity_registry"\)/);
  assert.match(edge, /select\("normalized_slug"\)/);
  assert.match(edge, /onConflict: "workspace_id,user_id"/);
  assert.match(edge, /onConflict: "channel,identifier_hash,workspace_id"/);
  assert.doesNotMatch(edge, /from\("voiceup_public_campaign_index"\)\s*\.select\("slug"\)/);
});
test('workspace restoration requires active membership or a provider-verified identity binding', () => {
  assert.match(edge, /\.eq\("user_id", caller\.id\)/);
  assert.match(edge, /\.eq\("active", true\)/);
  assert.doesNotMatch(edge, /previousSessions/);
  assert.match(edge, /voiceup_otp_identity_bindings/);
});
test('browser does not create guest workspace or bypass server authorization', () => {
  const create = backend.split('export async function createTrialWorkspace(')[1].split('export async function submitPublicSignatureSecure')[0];
  assert.match(create, /functions\.invoke/);
  assert.match(create, /otpChannel === "email"/);
  assert.doesNotMatch(create, /saveWorkspaceState\(/);
  assert.doesNotMatch(create, /createId\("guest"\)/);
});
test('onboarding preserves email and SMS adapters without sequential verification', () => {
  assert.match(wizard, /requestSupporterEmailOtp\(/);
  assert.match(wizard, /verifySupporterEmailOtp\(/);
  assert.match(wizard, /requestCommunicationOtp\(\{/);
  assert.match(wizard, /verifyCommunicationOtp\(\{/);
  assert.match(wizard, /MSG91 SMS verification/);
  assert.doesNotMatch(wizard, /setEmailAuthenticated/);
});
