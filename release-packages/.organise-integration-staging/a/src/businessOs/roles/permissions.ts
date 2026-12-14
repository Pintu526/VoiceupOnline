import { requireValidRoleManagementPolicy, roleDefinition } from "./policy.ts";
import type {
  RoleAuthorityContext,
  OperationalRoleId,
  RoleAssignment,
  RoleCapability,
  RoleManagementPolicy,
  RoleReportingRelationship,
  RoleScope
} from "./types.ts";

export interface RolePermissionDecision {
  allowed: boolean;
  reason: string;
}

function sameOperationalScope(actor: RoleScope, target: RoleScope): boolean {
  return actor.tenantId === target.tenantId
    && actor.workspaceId === target.workspaceId
    && actor.campaignId === target.campaignId;
}

function sameExactScope(left: RoleScope, right: RoleScope): boolean {
  return sameOperationalScope(left, right)
    && left.jurisdictionId === right.jurisdictionId
    && left.jurisdictionPath.length === right.jurisdictionPath.length
    && left.jurisdictionPath.every((id, index) => id === right.jurisdictionPath[index]);
}

export function jurisdictionContains(authorityPath: string[], targetPath: string[]): boolean {
  return authorityPath.length > 0
    && targetPath.length > 0
    && authorityPath.length <= targetPath.length
    && authorityPath.every((id, index) => id === targetPath[index]);
}

export function jurisdictionStrictlyBroader(authorityPath: string[], targetPath: string[]): boolean {
  return authorityPath.length < targetPath.length && jurisdictionContains(authorityPath, targetPath);
}

export function evaluateRoleCapability(options: {
  policy: RoleManagementPolicy;
  actor: RoleAuthorityContext;
  targetScope: RoleScope;
  capability: string;
  requiredFeatureKey?: string;
  targetAssignment?: RoleAssignment;
  reportingRelationships?: RoleReportingRelationship[];
}): RolePermissionDecision {
  requireValidRoleManagementPolicy(options.policy);
  if (!sameOperationalScope(options.actor.scope, options.targetScope)) {
    return { allowed: false, reason: "scope_mismatch" };
  }
  if (!jurisdictionContains(options.actor.scope.jurisdictionPath, options.targetScope.jurisdictionPath)) {
    return { allowed: false, reason: "jurisdiction_denied" };
  }
  if (
    options.requiredFeatureKey
    && !options.actor.enabledFeatureKeys.includes(options.requiredFeatureKey)
  ) return { allowed: false, reason: "feature_entitlement_required" };

  const capability = options.capability as RoleCapability;
  if (options.actor.kind === "campaign_admin") {
    const allowed = options.actor.independentlyGrantedCapabilities?.includes(capability) === true;
    return { allowed, reason: allowed ? "independent_authority" : "capability_denied" };
  }
  if (options.actor.assignmentStatus !== "active") {
    return { allowed: false, reason: "active_assignment_required" };
  }
  const definition = roleDefinition(options.policy, options.actor.kind);
  const allowed = definition.capabilities.includes(capability);
  if (!allowed) return { allowed: false, reason: "capability_denied" };
  if (options.targetAssignment) {
    if (capability === "manage_assigned_volunteers") {
      const authoritativeRelationship = options.reportingRelationships?.some((relationship) => (
        relationship.status === "active"
        && relationship.managerAccountId === options.actor.accountId
        && Boolean(options.actor.assignmentId)
        && relationship.managerAssignmentId === options.actor.assignmentId
        && relationship.volunteerAssignmentId === options.targetAssignment?.id
        && relationship.volunteerAccountId === options.targetAssignment?.accountId
        && relationship.managerAccountId !== relationship.volunteerAccountId
        && sameExactScope(relationship.scope, options.targetAssignment.scope)
      ));
      if (!authoritativeRelationship) {
        return { allowed: false, reason: "assigned_volunteer_relationship_required" };
      }
    }
  }
  return { allowed: true, reason: "role_capability" };
}

export function canApproveRoleApplication(options: {
  policy: RoleManagementPolicy;
  actor: RoleAuthorityContext;
  targetScope: RoleScope;
  requestedRole: OperationalRoleId;
  applicantAccountId: string;
  inviterAccountId?: string;
}): RolePermissionDecision {
  if (options.actor.accountId === options.applicantAccountId) {
    return { allowed: false, reason: "self_approval_denied" };
  }
  if (options.inviterAccountId && options.actor.accountId === options.inviterAccountId) {
    return { allowed: false, reason: "inviter_approver_separation_required" };
  }
  const requestedDefinition = roleDefinition(options.policy, options.requestedRole);
  const capability = requestedDefinition.approval.capability;
  const permission = evaluateRoleCapability({
    policy: options.policy,
    actor: options.actor,
    targetScope: options.targetScope,
    capability,
    requiredFeatureKey: "volunteer_management"
  });
  if (!permission.allowed) return permission;
  if (
    options.actor.kind !== "campaign_admin"
    && requestedDefinition.approval.prohibitedApproverRoleIds.includes(options.actor.kind)
  ) return { allowed: false, reason: "approver_role_prohibited" };
  if (
    options.actor.kind !== "campaign_admin"
    && requestedDefinition.approval.requiresStrictlyBroaderJurisdiction
    && !jurisdictionStrictlyBroader(
        options.actor.scope.jurisdictionPath,
        options.targetScope.jurisdictionPath
      )
  ) return { allowed: false, reason: "higher_authority_required" };
  return { allowed: true, reason: "authorized_approver" };
}
