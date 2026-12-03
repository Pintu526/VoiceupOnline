import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(
  new URL("../supabase/migrations/20261125042000_workspace_access_deny_by_default.sql", import.meta.url),
  "utf8"
);
const rollback = readFileSync(
  new URL("../supabase/rollbacks/20261125042000_workspace_access_deny_by_default.rollback.sql", import.meta.url),
  "utf8"
);
const browserBackend = readFileSync(new URL("../src/backend.ts", import.meta.url), "utf8");
const workspaceEdge = readFileSync(
  new URL("../supabase/functions/voiceup-workspace-state/index.ts", import.meta.url),
  "utf8"
);
const campaignShadowEdge = readFileSync(
  new URL("../supabase/functions/voiceup-campaign-location-shadow/index.ts", import.meta.url),
  "utf8"
);

test("P04-L/M: anon and authenticated roles lose all direct private workspace access", () => {
  assert.match(migration, /revoke all privileges on table public\.voiceup_workspaces from public, anon, authenticated/i);
  assert.doesNotMatch(migration, /grant\s+(?:select|insert|update|delete|all)[^;]*voiceup_workspaces[^;]*\b(?:anon|authenticated)\b/i);
  assert.match(migration, /grant select on table public\.voiceup_workspaces to service_role/i);
  assert.doesNotMatch(migration, /grant[^;]*(?:insert|update|delete)[^;]*voiceup_workspaces[^;]*service_role/i);
  assert.match(migration, /has_table_privilege\('anon',[\s\S]*?voiceup_workspaces/i);
  assert.match(migration, /p04_effective_browser_privilege_remains/i);
  assert.match(migration, /pg_policies[\s\S]*?policy\.roles/i);
});

test("P04: public projection is served by Edge and cannot be mutated or queried directly by browser roles", () => {
  assert.match(migration, /revoke all privileges on table public\.voiceup_public_campaign_index from public, anon, authenticated/i);
  assert.match(migration, /drop policy if exists "Anonymous reads public campaign index"/i);
  assert.match(migration, /drop policy if exists "Authenticated reads public campaign index"/i);
  assert.match(migration, /grant select on table public\.voiceup_public_campaign_index to service_role/i);
  assert.doesNotMatch(migration, /grant[^;]*(?:insert|update|delete)[^;]*voiceup_public_campaign_index[^;]*service_role/i);
});

test("P04: browser dependencies use authorized Edge transports and remaining workspace readers are service-role Edge paths", () => {
  assert.doesNotMatch(browserBackend, /\.from\("voiceup_workspaces"\)/);
  assert.match(browserBackend, /functions\.invoke[\s\S]*?voiceup-workspace-state/);
  assert.match(workspaceEdge, /createAdminClient\(\)/);
  assert.match(campaignShadowEdge, /createAdminClient\(\)/);
  assert.match(migration, /p04_required_service_role_privilege_missing/);
});

test("P04: the existing P01 containment guard is a prerequisite and is never removed", () => {
  assert.match(migration, /voiceup_p0_workspace_guard\(\)/i);
  assert.doesNotMatch(migration, /drop\s+(?:trigger|function)[^;]*voiceup_p0_workspace_guard/i);
});

test("P04 rollback never reopens private workspace JSON", () => {
  assert.doesNotMatch(rollback, /grant[^;]*voiceup_workspaces[^;]*\b(?:anon|authenticated|public)\b/i);
  assert.match(rollback, /grant select, insert, update, delete on table public\.voiceup_workspaces to service_role/i);
  assert.match(rollback, /using \(status = 'Published'\)/i);
});
