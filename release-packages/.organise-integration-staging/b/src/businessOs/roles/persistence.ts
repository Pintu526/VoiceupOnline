import type { RoleAtomicMutation } from "./adapters.ts";

export const ROLE_PERSISTENCE_DESIGN = {
  rowLevelSecurity: [
    "tenant_id = authoritative_actor.tenant_id",
    "workspace_id = authoritative_actor.workspace_id",
    "campaign_id is authorized independently of request payload",
    "jurisdiction_path is contained by authoritative actor scope"
  ],
  uniqueConstraints: [
    "active application: applicant_account_id + role_id + tenant_id + workspace_id + campaign_id + jurisdiction_id",
    "active assignment: account_id + role_id + tenant_id + workspace_id + campaign_id + jurisdiction_id",
    "active reporting relationship: volunteer_assignment_id",
    "pending reporting proposal: proposal id plus optimistic version",
    "invitation token hash",
    "notification outbox idempotency key",
    "operation id"
  ],
  atomicBoundary: [
    "decision and assignment",
    "reporting relationship and reports_to_account_id",
    "reporting proposal decision and reporting relationship change",
    "revocation and reporting relationship revocation",
    "domain audit and notification outbox"
  ]
} as const;

export function validateRoleAtomicMutation(mutation: RoleAtomicMutation): string[] {
  const errors: string[] = [];
  if (!mutation.operationId.trim()) errors.push("operation_id_required");
  if (
    !mutation.scope.tenantId.trim()
    || !mutation.scope.workspaceId.trim()
    || !mutation.scope.campaignId.trim()
    || !mutation.scope.jurisdictionId.trim()
    || mutation.scope.jurisdictionPath.length === 0
  ) errors.push("authoritative_scope_required");
  const versionKeys = new Set<string>();
  for (const expected of mutation.expectedVersions) {
    const key = `${expected.entity}:${expected.id}`;
    if (!expected.id.trim() || !Number.isSafeInteger(expected.version) || expected.version < 1) {
      errors.push("expected_version_invalid");
    }
    if (versionKeys.has(key)) errors.push("expected_version_duplicate");
    versionKeys.add(key);
  }
  if (!mutation.nextState.audit.some((event) => event.id.startsWith(`${mutation.operationId}:`))) {
    errors.push("atomic_audit_event_required");
  }
  for (const event of mutation.nextState.notifications) {
    if (!event.idempotencyKey.trim()) errors.push("outbox_idempotency_key_required");
  }
  return [...new Set(errors)];
}
