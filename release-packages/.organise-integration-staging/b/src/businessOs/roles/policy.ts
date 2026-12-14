import {
  campaignOsOperationalRoleIds,
  roleCapabilities,
  type OperationalRoleId,
  type RoleManagementPolicy
} from "./types.ts";

const reservedAdministrativeRoleIds = new Set([
  "platform_owner",
  "workspace_admin",
  "campaign_admin"
]);

const protectedAdministrativeCapabilities = new Set([
  "campaign_configuration",
  "campaign_publish_pause",
  "commercial_administration",
  "platform_administration"
]);

const mandatoryCoreProfileRequirements = [
  "name",
  "activated_account",
  "verified_mobile",
  "canonical_geography"
] as const;

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

export const CAMPAIGN_OS_ROLE_POLICY: RoleManagementPolicy = {
  schemaVersion: 1,
  policyId: "campaignos-organise",
  version: 1,
  effectiveFrom: "2026-12-10T00:00:00.000Z",
  roles: [
    {
      id: "volunteer",
      category: "operational",
      enabled: true,
      mandatoryProfile: [
        "name",
        "activated_account",
        "verified_mobile",
        "canonical_geography",
        "consent:organise_participation"
      ],
      capabilities: [
        "own_profile",
        "own_dashboard",
        "own_referral_tracking",
        "assigned_campaign_activities",
        "own_activity_performance"
      ],
      qualification: {
        kind: "qualified_referrals",
        threshold: 3
      },
      invitationMayBypassQualificationThreshold: true,
      invitationCapability: "invite_volunteers",
      approval: {
        capability: "approve_volunteer_applications",
        requiresStrictlyBroaderJurisdiction: false,
        prohibitedApproverRoleIds: []
      },
      assignmentManagementCapability: "manage_assigned_volunteers"
    },
    {
      id: "coordinator",
      category: "operational",
      enabled: true,
      mandatoryProfile: [
        "name",
        "activated_account",
        "verified_mobile",
        "canonical_geography",
        "consent:organise_participation"
      ],
      capabilities: [
        "own_profile",
        "own_dashboard",
        "own_referral_tracking",
        "assigned_campaign_activities",
        "own_activity_performance",
        "manage_assigned_volunteers",
        "assigned_jurisdiction_performance",
        "invite_volunteers",
        "approve_volunteer_applications",
        "approve_coordinator_applications"
      ],
      qualification: {
        kind: "qualified_reporting_assignments",
        threshold: 3,
        qualifyingRoleId: "volunteer",
        prerequisiteActiveRoleId: "volunteer",
        prerequisiteJurisdiction: "strictly_narrower"
      },
      invitationMayBypassQualificationThreshold: true,
      invitationCapability: "manage_coordinator_assignments",
      approval: {
        capability: "approve_coordinator_applications",
        requiresStrictlyBroaderJurisdiction: true,
        prohibitedApproverRoleIds: ["volunteer"]
      },
      assignmentManagementCapability: "manage_coordinator_assignments"
    }
  ],
  approval: {
    requiredApprovals: 1,
    reviewSlaDays: 7,
    pendingExpiryDays: 30,
    rejectionCooldownDays: 7
  },
  invitation: {
    applicationSubmissionWindowDays: 30
  },
  notifications: {
    inAppRequired: true,
    enabledChannels: ["in_app"],
    paidChannelsEnabled: false
  },
  privacy: {
    automatedDeletionEnabled: false
  }
};

export function validateRoleManagementPolicy(policy: RoleManagementPolicy): string[] {
  const errors: string[] = [];
  if (policy.schemaVersion !== 1) errors.push("role_policy_schema_unsupported");
  if (!policy.policyId.trim()) errors.push("role_policy_id_required");
  if (!positiveInteger(policy.version)) errors.push("role_policy_version_invalid");
  if (!Number.isFinite(Date.parse(policy.effectiveFrom))) errors.push("role_policy_effective_date_invalid");
  if (policy.approval.requiredApprovals !== 1) errors.push("multi_approval_not_implemented");
  if (!positiveInteger(policy.approval.reviewSlaDays)) errors.push("review_sla_invalid");
  if (!positiveInteger(policy.approval.pendingExpiryDays)) errors.push("pending_expiry_invalid");
  if (!positiveInteger(policy.approval.rejectionCooldownDays)) errors.push("rejection_cooldown_invalid");
  if (policy.approval.reviewSlaDays > policy.approval.pendingExpiryDays) {
    errors.push("review_sla_exceeds_expiry");
  }
  if (!positiveInteger(policy.invitation.applicationSubmissionWindowDays)) {
    errors.push("invitation_submission_window_invalid");
  }
  if (!policy.notifications.inAppRequired || !policy.notifications.enabledChannels.includes("in_app")) {
    errors.push("in_app_notification_required");
  }
  if (policy.privacy.automatedDeletionEnabled !== false) errors.push("retention_schedule_unapproved");

  const roleIds = new Set<OperationalRoleId>();
  if (policy.roles.length === 0) errors.push("role_definition_required");
  for (const role of policy.roles) {
    if (!role.id.trim() || reservedAdministrativeRoleIds.has(role.id)) {
      errors.push("administrative_role_definition_forbidden");
    }
    if (roleIds.has(role.id)) errors.push("duplicate_role_definition");
    roleIds.add(role.id);
    if (role.category !== "operational") errors.push("administrative_role_definition_forbidden");
    if (role.mandatoryProfile.length === 0) errors.push("mandatory_profile_required");
    if (mandatoryCoreProfileRequirements.some((requirement) => !role.mandatoryProfile.includes(requirement))) {
      errors.push("mandatory_core_profile_requirement_missing");
    }
    if (!role.mandatoryProfile.some((requirement) => requirement.startsWith("consent:"))) {
      errors.push("mandatory_consent_requirement_missing");
    }
    if (new Set(role.mandatoryProfile).size !== role.mandatoryProfile.length) {
      errors.push("duplicate_mandatory_profile_requirement");
    }
    if (new Set(role.capabilities).size !== role.capabilities.length) {
      errors.push("duplicate_role_capability");
    }
    if (!positiveInteger(role.qualification.threshold)) errors.push("role_qualification_threshold_invalid");
    if (!roleCapabilities.includes(role.invitationCapability)) errors.push("unknown_invitation_capability");
    if (!roleCapabilities.includes(role.approval.capability)) errors.push("unknown_approval_capability");
    if (!roleCapabilities.includes(role.assignmentManagementCapability)) {
      errors.push("unknown_assignment_management_capability");
    }
    for (const capability of role.capabilities) {
      if (!roleCapabilities.includes(capability)) errors.push("unknown_role_capability");
      if (protectedAdministrativeCapabilities.has(capability)) {
        errors.push("operational_role_administrative_capability_forbidden");
      }
    }
  }
  for (const role of policy.roles) {
    if (
      role.qualification.kind === "qualified_reporting_assignments"
      && (
        !roleIds.has(role.qualification.qualifyingRoleId)
        || !roleIds.has(role.qualification.prerequisiteActiveRoleId)
      )
    ) errors.push("role_qualification_reference_invalid");
  }
  return [...new Set(errors)];
}

export function validateCampaignOsRolePolicy(policy: RoleManagementPolicy): string[] {
  const errors = validateRoleManagementPolicy(policy);
  const enabledRoleIds = new Set(policy.roles.filter((role) => role.enabled).map((role) => role.id));
  for (const roleId of campaignOsOperationalRoleIds) {
    if (!enabledRoleIds.has(roleId)) errors.push(`campaignos_role_definition_missing:${roleId}`);
  }
  return [...new Set(errors)];
}

export function requireValidRoleManagementPolicy(policy: RoleManagementPolicy): void {
  const errors = validateRoleManagementPolicy(policy);
  if (errors.length) throw new Error(`role_policy_invalid:${errors.join(",")}`);
}

export function roleDefinition(policy: RoleManagementPolicy, roleId: string) {
  requireValidRoleManagementPolicy(policy);
  const definition = policy.roles.find((role) => role.id === roleId && role.enabled);
  if (!definition) throw new Error("role_unknown_or_disabled");
  return definition;
}
