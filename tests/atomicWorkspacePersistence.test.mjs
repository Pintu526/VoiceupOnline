import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const baseMigration = readFileSync(
  new URL("../supabase/migrations/20261125040000_atomic_workspace_campaign_history.sql", import.meta.url),
  "utf8"
);
const reviewCorrection = readFileSync(
  new URL("../supabase/migrations/20261125041000_p05_independent_review_corrections.sql", import.meta.url),
  "utf8"
);
const migration = `${baseMigration}\n${reviewCorrection}`;
const shared = readFileSync(new URL("../supabase/functions/_shared/voiceup.ts", import.meta.url), "utf8");
const workspaceEdge = readFileSync(
  new URL("../supabase/functions/voiceup-workspace-state/index.ts", import.meta.url),
  "utf8"
);
const onboardingEdge = readFileSync(
  new URL("../supabase/functions/voiceup-trial-onboarding/index.ts", import.meta.url),
  "utf8"
);

function lastFunctionBody(name) {
  const pattern = new RegExp(`create or replace function public\\.${name}[\\s\\S]*?\\n\\$\\$;`, "gi");
  return Array.from(migration.matchAll(pattern)).at(-1)?.[0] ?? "";
}

test("P05-Y: workspace and public index mutations occur in one SECURITY DEFINER transaction", () => {
  const functionBody = lastFunctionBody("voiceup_commit_workspace_state_v2");
  assert.match(functionBody, /security definer\s+set search_path = pg_catalog, public/i);
  assert.match(functionBody, /update public\.voiceup_workspaces/i);
  assert.match(functionBody, /insert into public\.voiceup_public_campaign_index/i);
  assert.match(functionBody, /delete from public\.voiceup_public_campaign_index existing/i);
  assert.match(functionBody, /for update/i);
  assert.match(functionBody, /current_state is distinct from p_base_state/i);
});

test("P05: campaign IDs and normalized slugs are globally unique for published and unpublished campaigns", () => {
  assert.match(reviewCorrection, /create table if not exists public\.voiceup_campaign_identity_registry/i);
  assert.match(reviewCorrection, /campaign_id text primary key/i);
  assert.match(reviewCorrection, /normalized_slug text not null unique/i);
  assert.match(reviewCorrection, /p05_existing_campaign_slug_ambiguity/i);
  assert.match(reviewCorrection, /including Draft, Paused, and Closed campaigns/i);
  assert.match(reviewCorrection, /insert into public\.voiceup_campaign_identity_registry[\s\S]*?on conflict do nothing/i);
  assert.match(reviewCorrection, /where normalized_slug = lower\(btrim\(campaign->>'slug'\)\) for update/i);
});

test("P05: campaign history is versioned, campaign-scoped, and strips credentials/payment secrets", () => {
  assert.match(migration, /unique \(workspace_id, campaign_id, version\)/i);
  assert.match(reviewCorrection, /migration_initial_snapshot/);
  assert.match(reviewCorrection, /pre_edit_initial_snapshot/);
  assert.match(reviewCorrection, /voiceup_sanitize_campaign_history_v1/);
  assert.match(migration, /change_source text not null/);
  assert.match(migration, /targeted_campaign_recovery/);
});

test("P05: the database commit independently enforces tenant, campaign, signer, resource, and projection ownership", () => {
  const functionBody = lastFunctionBody("voiceup_commit_workspace_state_v2");
  assert.match(functionBody, /organization_identity_change_forbidden/);
  assert.match(functionBody, /foreign_campaign_forbidden/);
  assert.match(functionBody, /duplicate_signer_identity/);
  assert.match(functionBody, /signer_campaign_change_forbidden/);
  assert.match(functionBody, /resource_campaign_forbidden/);
  assert.match(functionBody, /public_projection_ownership_forbidden/);
  assert.match(functionBody, /returning data, updated_at into persisted_state, persisted_updated_at/i);
  assert.match(functionBody, /select data, updated_at into persisted_state, persisted_updated_at[\s\S]*?for update/i);
  assert.match(functionBody, /voiceup_sanitize_public_campaign_v1\(campaign\)/i);
  assert.match(functionBody, /public_metrics/i);
});

test("P05-Z: targeted recovery replaces only its campaign and recommits the complete projection atomically", () => {
  const recoveryBody = lastFunctionBody("voiceup_recover_campaign_configuration_v1");
  assert.match(recoveryBody, /case when value->>'id' = p_campaign_id then next_campaign else value end/i);
  assert.match(recoveryBody, /voiceup_commit_workspace_state_v2/i);
  assert.match(recoveryBody, /coalesce\(p_public_rows, '\[\]'::jsonb\)/i);
  assert.match(recoveryBody, /recovered_configuration[\s\S]*?\|\| protected_metadata/i);
  assert.doesNotMatch(recoveryBody, /current_campaign \|\| recovered_configuration/i);
});

test("P05: both normal saves and onboarding use the atomic RPC path with no delete-then-upsert helper", () => {
  assert.match(shared, /admin\.rpc\(\s*input\.authorization\s*\?\s*"voiceup_cp2_commit_authorized_workspace"\s*:\s*"voiceup_commit_workspace_state_v2"/);
  assert.match(shared, /p_public_rows:\s*buildPublicCampaignIndexRows/);
  assert.match(shared, /p_authorization_route:\s*input\.authorization\.route/);
  assert.match(shared, /p_expected_role:\s*input\.authorization\.role/);
  assert.match(shared, /p_customer_session_id:\s*input\.authorization\.customerSessionId/);
  assert.match(workspaceEdge, /commitWorkspaceStateAtomic\(admin,\s*\{[^}]*authorization,\s*changeSource:\s*"workspace_save"/);
  assert.match(onboardingEdge, /commitWorkspaceStateAtomic\(admin,\s*\{[\s\S]*?allowCreate:\s*true,[\s\S]*?changeSource:\s*"trial_onboarding"/);
  assert.doesNotMatch(shared, /\.from\("voiceup_public_campaign_index"\)\.delete\(\)/);
  assert.match(workspaceEdge, /commitWorkspaceStateAtomic/);
  assert.match(onboardingEdge, /commitWorkspaceStateAtomic/);
  assert.doesNotMatch(workspaceEdge, /refreshPublicCampaignIndex/);
  assert.doesNotMatch(onboardingEdge, /refreshPublicCampaignIndex|writeWorkspace/);
});
