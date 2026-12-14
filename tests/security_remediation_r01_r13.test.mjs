import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  authorizeProvisioningRoleTransition,
  decideAuthUserProvisioning
} from "../supabase/functions/provision-workspace-member/logic.ts";
import {
  projectWorkspaceStateForAssignedCampaigns,
  reconstructFullWorkspaceStateFromScopedProjection
} from "../supabase/functions/_shared/workspaceOwnership.ts";
import {
  loadApplicationCapabilitiesResult,
  loadGovernanceAuditResult,
  loadGovernanceConfigurationResult,
  loadGovernanceProvidersResult
} from "../src/businessOs/governance/governanceClient.ts";
import {
  createCommandEnvironment,
  executeGrowthCommand,
  undoGrowthCommand
} from "../src/growth/commands/commandService.ts";
import {
  createExecutionStoreKey,
  purgeGrowthExecutionStorage
} from "../src/growth/commands/storage.ts";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("R11: workspace_admin cannot provision platform_owner or assign platform roles to campaigns", () => {
  const deniedEscalation = authorizeProvisioningRoleTransition({
    isPlatformAdmin: false,
    callerWorkspaceRole: "workspace_admin",
    targetRole: "platform_owner",
    applicationKey: "voiceup",
    resourceType: "workspace"
  });
  assert.equal(deniedEscalation.allowed, false);
  assert.equal(deniedEscalation.code, "platform_privilege_required");

  const deniedCampaignPlatformRole = authorizeProvisioningRoleTransition({
    isPlatformAdmin: true,
    callerWorkspaceRole: "platform_owner",
    targetRole: "platform_owner",
    applicationKey: "voiceup",
    resourceType: "campaign"
  });
  assert.equal(deniedCampaignPlatformRole.allowed, false);
  assert.equal(deniedCampaignPlatformRole.code, "platform_privilege_required");

  const allowedCampaignAdmin = authorizeProvisioningRoleTransition({
    isPlatformAdmin: false,
    callerWorkspaceRole: "workspace_admin",
    targetRole: "campaign_admin",
    applicationKey: "voiceup",
    resourceType: "campaign"
  });
  assert.equal(allowedCampaignAdmin.allowed, true);

  const allowedPlatformProvision = authorizeProvisioningRoleTransition({
    isPlatformAdmin: true,
    callerWorkspaceRole: "",
    targetRole: "platform_owner",
    applicationKey: "voiceup",
    resourceType: "platform"
  });
  assert.equal(allowedPlatformProvision.allowed, true);
});

test("R01: delegated projection filters both state & baseState and preserves unassigned server campaigns on save", () => {
  const fullState = {
    organization: {
      id: "org-1",
      name: "VoiceUp",
      ownerEmail: "owner@voiceup.live",
      billingEmail: "billing@voiceup.live",
      paymentReference: "pay_secret_123"
    },
    campaigns: [
      { id: "cmp-a", slug: "camp-a", title: "Campaign A" },
      { id: "cmp-b", slug: "camp-b", title: "Campaign B (Secret)" }
    ],
    signers: [
      { id: "sig-1", campaignId: "cmp-a", name: "Supporter A" },
      { id: "sig-2", campaignId: "cmp-b", name: "Supporter B" }
    ],
    scanItems: [
      { id: "scan-1", campaignId: "cmp-a", status: "Needs review" },
      { id: "scan-2", campaignId: "cmp-b", status: "Approved" }
    ]
  };

  const assigned = new Set(["cmp-a"]);
  const projected = projectWorkspaceStateForAssignedCampaigns(fullState, assigned);

  assert.deepEqual(projected.campaigns.map((c) => c.id), ["cmp-a"]);
  assert.deepEqual(projected.signers.map((s) => s.id), ["sig-1"]);
  assert.deepEqual(projected.scanItems.map((s) => s.id), ["scan-1"]);
  assert.equal(projected.organization.ownerEmail, "");
  assert.equal(projected.organization.billingEmail, "");
  assert.equal(projected.organization.paymentReference, "");

  // Scoped save modifies cmp-a while keeping cmp-b untouched in server state
  const modifiedScoped = structuredClone(projected);
  modifiedScoped.campaigns[0].title = "Campaign A Updated";
  const merged = reconstructFullWorkspaceStateFromScopedProjection({
    authoritativeState: fullState,
    scopedRequestedState: modifiedScoped,
    assignedCampaignIds: assigned
  });
  assert.equal(merged.campaigns.length, 2);
  assert.equal(merged.campaigns.find((c) => c.id === "cmp-b").title, "Campaign B (Secret)");
  assert.equal(merged.signers.find((s) => s.id === "sig-2").name, "Supporter B");

  // Attempt to inject or mutate unassigned cmp-b throws scope error
  const tamperedScoped = structuredClone(projected);
  tamperedScoped.signers.push({ id: "sig-x", campaignId: "cmp-b", name: "Tamper" });
  assert.throws(
    () => reconstructFullWorkspaceStateFromScopedProjection({
      authoritativeState: fullState,
      scopedRequestedState: tamperedScoped,
      assignedCampaignIds: assigned
    }),
    /campaign_admin_scope_forbidden/
  );

  const edgeSrc = read("supabase/functions/voiceup-workspace-state/index.ts");
  assert.match(edgeSrc, /projectWorkspaceStateForAssignedCampaigns\(snapshot\.state, scopedCampaignIds\)/);
  assert.match(edgeSrc, /reconstructFullWorkspaceStateFromScopedProjection/);
});

test("R02: private evidence, Field Collection and worker assignment enforce revocation, expiry and jurisdiction", () => {
  const sql = read("supabase/migrations/20261212030000_security_and_governance_remediation.sql");
  assert.match(sql, /assignment\.revoked_at is null[\s\S]*cp2_expires_at > clock_timestamp\(\)/);
  assert.match(sql, /voiceup_authorize_private_scan_evidence[\s\S]*voiceup_cp2_jurisdiction_covers/);

  const worker = read("supabase/functions/voiceup-notification-worker/index.ts");
  assert.match(worker, /\.is\("revoked_at",null\)/);
  assert.match(worker, /cp2_expires_at/);
  assert.match(worker, /voiceup_cp2_jurisdiction_covers/);
  assert.match(worker, /voiceup_admin_provisioned_unverified===true/);
});

test("R03 & R04: governance provider readiness & effective configuration connect directly to runtime admission", () => {
  const sql = read("supabase/migrations/20261212030000_security_and_governance_remediation.sql");
  assert.match(sql, /from public\.voiceup_governance_provider_readiness[\s\S]*not v_readiness\.declared or not v_readiness\.operational[\s\S]*governance_provider_disabled/);
  assert.match(sql, /governance_configuration_disabled/);
  assert.match(sql, /voiceup_governance_runtime_policy/);
  assert.match(sql, /'security\.mfa_required', 'advisory_native_auth_managed'/);
});

test("R05 & R12: internal .invalid aliases rejected & admin provisioning never sets email_confirm: true", () => {
  const conflict = decideAuthUserProvisioning({
    existingUserId: null,
    existingUserIsPlatformOwnerElsewhere: false,
    email: "dep-123@cp1-auth.internal.invalid"
  });
  assert.equal(conflict.action, "conflict");

  const provIdx = read("supabase/functions/provision-workspace-member/index.ts");
  assert.doesNotMatch(provIdx, /email_confirm:\s*true/);
  assert.match(provIdx, /inviteUserByEmail/);
  assert.match(provIdx, /voiceup_admin_provisioned_unverified:\s*true/);

  const fc10 = read("supabase/migrations/20261211160000_fc10_communications_and_supporter_activation.sql");
  assert.match(fc10, /!~ '\\\.invalid\$'/);
  const remSql = read("supabase/migrations/20261212030000_security_and_governance_remediation.sql");
  assert.match(remSql, /voiceup_is_excluded_personal_email/);
});

test("R06: Organise live qualification, withdrawal and revocation contracts wired", () => {
  const roleSvc = read("src/businessOs/roles/supabaseRoleService.ts");
  assert.match(roleSvc, /voiceup_compute_role_eligibility_snapshot/);
  assert.match(roleSvc, /voiceup_withdraw_role_application/);
  assert.match(roleSvc, /voiceup_revoke_role_assignment/);

  const orgTab = read("src/pages/app/CoordinatorNetworkTab.tsx");
  assert.match(orgTab, /OrganiseRoleGovernancePanel/);
  assert.match(orgTab, /RoleApplicantStatus/);
  assert.match(orgTab, /RoleReviewerDecision/);
});

test("R07: Act commands never simulate success for unsupported actions or without server confirmation", async () => {
  const baseEnv = createCommandEnvironment({ workspaceId: "ws-1", campaignId: "cmp-1" });
  const unsupported = await executeGrowthCommand({
    commandId: "send_reminder",
    context: { campaignId: "cmp-1", actor: "user-1", trigger: "manual", dedupeKey: "cmp-1:rem:1" },
    env: baseEnv
  });
  assert.equal(unsupported.log.status, "failed");
  assert.equal(unsupported.log.progress, 0);

  const noServer = await executeGrowthCommand({
    commandId: "create_announcement",
    context: { campaignId: "cmp-1", actor: "user-1", trigger: "manual", dedupeKey: "cmp-1:ann:1" },
    env: baseEnv
  });
  assert.equal(noServer.log.status, "failed");
  assert.match(noServer.log.message, /server execution backend/i);

  // Inject server failure
  const failingEnv = createCommandEnvironment({
    workspaceId: "ws-1",
    campaignId: "cmp-1",
    persistence: {
      async execute() { return { confirmed: false, message: "db_timeout", retryable: true }; },
      async undo() { return { confirmed: false, message: "undo_denied", retryable: false }; }
    }
  });
  const failedPersist = await executeGrowthCommand({
    commandId: "create_announcement",
    context: { campaignId: "cmp-1", actor: "user-1", trigger: "manual", dedupeKey: "cmp-1:ann:2" },
    env: failingEnv
  });
  assert.equal(failedPersist.log.status, "failed");
  assert.match(failedPersist.log.message, /db_timeout/);

  // Confirmed server execution + confirmed undo + failing undo check
  const liveEnv = createCommandEnvironment({
    workspaceId: "ws-1",
    campaignId: "cmp-1",
    persistence: {
      async execute() { return { confirmed: true, executionId: "exec-uuid-1" }; },
      async undo() { return { confirmed: true }; }
    }
  });
  const ok = await executeGrowthCommand({
    commandId: "create_announcement",
    context: { campaignId: "cmp-1", actor: "user-1", trigger: "manual", dedupeKey: "cmp-1:ann:3" },
    env: liveEnv
  });
  assert.equal(ok.log.status, "success");
  assert.equal(ok.log.undoToken, "exec-uuid-1");

  const undone = await undoGrowthCommand({
    commandId: "create_announcement",
    context: { campaignId: "cmp-1", actor: "user-1", trigger: "manual", dedupeKey: "cmp-1:ann:3" },
    env: { ...liveEnv, store: ok.store }
  });
  assert.equal(undone.log.status, "success");

  const undoWithoutExec = await undoGrowthCommand({
    commandId: "create_announcement",
    context: { campaignId: "cmp-1", actor: "user-1", trigger: "manual", dedupeKey: "cmp-1:ann:missing" },
    env: liveEnv
  });
  assert.equal(undoWithoutExec.log.status, "failed");
});

test("R08: governance client distinguishes empty results, authorization errors and transport failures", async () => {
  const deniedRpc = async () => ({ data: null, error: { code: "42501", message: "governance_read_forbidden" } });
  const cfgDenied = await loadGovernanceConfigurationResult(deniedRpc, "campaignos");
  assert.equal(cfgDenied.ok, false);
  assert.equal(cfgDenied.kind, "unauthorized");

  const throwRpc = async () => { throw new Error("network down"); };
  const provErr = await loadGovernanceProvidersResult(throwRpc, "campaignos");
  assert.equal(provErr.ok, false);
  assert.equal(provErr.kind, "transport");

  const emptyRpc = async () => ({ data: [], error: null });
  const capOk = await loadApplicationCapabilitiesResult(emptyRpc, "campaignos");
  assert.deepEqual(capOk, { ok: true, data: [] });

  const auditDenied = await loadGovernanceAuditResult(deniedRpc, "campaignos");
  assert.equal(auditDenied.ok, false);
});

test("R10: growth execution store keys isolate account+workspace+campaign and purge cleanly on logout", () => {
  const k1 = createExecutionStoreKey("cmp-1", "acct-a", "ws-1");
  const k2 = createExecutionStoreKey("cmp-1", "acct-b", "ws-1");
  const k3 = createExecutionStoreKey("cmp-1", "acct-a", "ws-2");
  assert.notEqual(k1, k2);
  assert.notEqual(k1, k3);

  const map = new Map([[k1, "{}"], [k2, "{}"], ["unrelated-key", "keep"]]);
  const mockStorage = {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    removeItem(k) { map.delete(k); }
  };
  const removed = purgeGrowthExecutionStorage(mockStorage);
  assert.equal(removed, 2);
  assert.equal(map.has("unrelated-key"), true);
});

test("R13: provision-workspace-member uses single atomic locked transaction RPC", () => {
  const provIdx = read("supabase/functions/provision-workspace-member/index.ts");
  assert.match(provIdx, /voiceup_provision_workspace_member_atomic/);
  const sql = read("supabase/migrations/20261212030000_security_and_governance_remediation.sql");
  assert.match(sql, /pg_advisory_xact_lock[\s\S]*update public\.workspace_resource_members[\s\S]*insert into public\.workspace_resource_members/);
});

test("Operational Navigation & Performance: AppShell separates Plan/Act operational hubs from Config Wizard/Public Page & backend coalesces reads", () => {
  const shell = read("src/layouts/AppShell.tsx");
  assert.match(shell, /tab="plan"/);
  assert.match(shell, /tab="act"/);
  assert.match(shell, /<PlanHubTab/);
  assert.match(shell, /<ActHubTab/);

  const backend = read("src/backend.ts");
  assert.match(backend, /coalesceBackendRead/);
  assert.match(backend, /purgeGrowthExecutionStorage\(\)/);
});
