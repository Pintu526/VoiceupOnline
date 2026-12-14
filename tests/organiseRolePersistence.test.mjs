import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createSupabaseRoleManagementService } from "../src/businessOs/roles/index.ts";

const foundation = readFileSync(new URL(
  "../supabase/migrations/20261210101300_organise_role_management_foundation.sql",
  import.meta.url
), "utf8");
const commands = readFileSync(new URL(
  "../supabase/migrations/20261210101400_organise_role_management_commands.sql",
  import.meta.url
), "utf8");

test("ORGANISE persistence follows CP2, stores every approved aggregate, and denies direct authenticated writes", () => {
  for (const table of [
    "voiceup_role_policies",
    "voiceup_role_invitations",
    "voiceup_role_eligibility_snapshots",
    "voiceup_role_applications",
    "voiceup_role_approval_decisions",
    "voiceup_role_assignments",
    "voiceup_role_reporting_relationships",
    "voiceup_role_reporting_proposals",
    "voiceup_role_audit"
  ]) assert.match(foundation, new RegExp(`create table public\\.${table}`));
  assert.match(foundation, /enable row level security/);
  assert.match(foundation, /revoke all[\s\S]+from public,anon,authenticated/);
  assert.doesNotMatch(foundation, /grant (insert|update|delete)[^;]+to authenticated/i);
  assert.match(foundation, /tenant_id=workspace_id/);
  assert.match(foundation, /where status='active'/);
});

test("server commands derive identity, reuse CP2 authority, lock decisions, and enforce Policies 16 and 17", () => {
  assert.match(commands, /voiceup_organise_current_account_id\(\)/);
  assert.match(commands, /voiceup_organise_can_review/);
  assert.match(commands, /for update/);
  assert.match(commands, /accepted_at\+make_interval\(days=>public\.voiceup_organise_policy_days\([^)]*'invitationSubmissionWindowDays'\)\)/);
  assert.match(commands, /consumed_by_application_id/);
  assert.match(commands, /organise_reporting_hierarchy_cycle/);
  assert.match(commands, /p_expected_volunteer_version/);
  assert.match(commands, /v_m\.role_id<>'coordinator'/);
  assert.doesNotMatch(commands, /version<>p_expected_/);
  assert.match(commands, /consumed_by_application_id is distinct from v_a\.application_id/);
  assert.match(commands, /v_i\.accepted_at is null/);
  assert.match(commands, /organise_reporting_independent_approval_required/);
  assert.match(commands, /voiceup_organise_apply_reporting_relationship/);
});

test("Supabase adapter sends authoritative RPC commands and propagates server failures", async () => {
  const calls = [];
  const client = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === "voiceup_get_role_management_snapshot") return { data: { policy: null, invitations: [], applications: [], assignments: [], relationships: [], proposals: [] }, error: null };
      if (name === "voiceup_submit_role_application") return { data: "application-1", error: null };
      return { data: null, error: null };
    }
  };
  const service = createSupabaseRoleManagementService(client);
  await service.loadSnapshot("workspace-1", "campaign-1");
  const applicationId = await service.submitApplication({ eligibilitySnapshotId: "snapshot-1", operationId: "operation-1" });
  assert.equal(applicationId, "application-1");
  assert.deepEqual(calls.map((call) => call.name), [
    "voiceup_get_role_management_snapshot",
    "voiceup_submit_role_application"
  ]);

  const failing = createSupabaseRoleManagementService({
    rpc: async () => ({ data: null, error: { message: "server denied" } })
  });
  await assert.rejects(() => failing.acceptInvitation({
    invitationId: "invite-1",
    tokenHash: "hash",
    expectedVersion: 1,
    operationId: "operation-2"
  }), /server denied/);
});
