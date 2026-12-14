import { requireValidRoleManagementPolicy, roleDefinition } from "./policy.ts";
import { jurisdictionContains, jurisdictionStrictlyBroader } from "./permissions.ts";
import type {
  ApplicantProfileFacts,
  MandatoryProfileRequirement,
  OperationalRoleId,
  ReferralQualificationFact,
  RoleAssignment,
  RoleEligibilityResult,
  RoleManagementPolicy,
  RoleReportingRelationship,
  RoleScope
} from "./types.ts";

function sameScope(left: RoleScope, right: Pick<RoleScope, "tenantId" | "workspaceId" | "campaignId">): boolean {
  return left.tenantId === right.tenantId
    && left.workspaceId === right.workspaceId
    && left.campaignId === right.campaignId;
}

function sameExactScope(left: RoleScope, right: RoleScope): boolean {
  return sameScope(left, right)
    && left.jurisdictionId === right.jurisdictionId
    && left.jurisdictionPath.length === right.jurisdictionPath.length
    && left.jurisdictionPath.every((id, index) => id === right.jurisdictionPath[index]);
}

function requirementSatisfied(
  requirement: MandatoryProfileRequirement,
  profile: ApplicantProfileFacts,
  scope: RoleScope
): boolean {
  if (requirement === "name") return Boolean(profile.name?.trim());
  if (requirement === "activated_account") return Boolean(profile.accountActivatedAt);
  if (requirement === "verified_mobile") return Boolean(profile.verifiedMobileAt);
  if (requirement === "canonical_geography") {
    return profile.canonicalJurisdictionId === scope.jurisdictionId;
  }
  if (requirement.startsWith("consent:")) {
    return profile.consents[requirement.slice("consent:".length)] === true;
  }
  if (requirement.startsWith("field:")) {
    const value = profile.fields[requirement.slice("field:".length)];
    return value !== undefined && value !== null && (typeof value !== "string" || value.trim().length > 0);
  }
  return false;
}

function profileCompletion(options: {
  policy: RoleManagementPolicy;
  roleId: OperationalRoleId;
  profile: ApplicantProfileFacts;
  scope: RoleScope;
}) {
  const requirements = roleDefinition(options.policy, options.roleId).mandatoryProfile;
  const missing = requirements.filter((requirement) => (
    !requirementSatisfied(requirement, options.profile, options.scope)
  ));
  const completed = requirements.length - missing.length;
  return {
    completed,
    required: requirements.length,
    percentage: requirements.length === 0 ? 0 : Math.floor((completed / requirements.length) * 100),
    missing
  };
}

function qualifiedReferralEvidence(options: {
  profile: ApplicantProfileFacts;
  scope: RoleScope;
  referrals: ReferralQualificationFact[];
}): string[] {
  const identities = new Map<string, string>();
  for (const referral of options.referrals) {
    if (
      referral.tenantId !== options.scope.tenantId
      || referral.workspaceId !== options.scope.workspaceId
      || referral.campaignId !== options.scope.campaignId
      || referral.jurisdictionId !== options.scope.jurisdictionId
      || referral.referrerAccountId !== options.profile.accountId
      || referral.referredAccountId === options.profile.accountId
      || referral.referredIdentityId === options.profile.accountId
      || !referral.direct
      || !referral.accepted
      || !referral.active
      || !referral.authorized
      || referral.fraudulent
      || referral.stale
      || Boolean(referral.revokedAt)
      || identities.has(referral.referredIdentityId)
    ) continue;
    identities.set(referral.referredIdentityId, referral.id);
  }
  return [...identities.values()];
}

function qualifiedReportingAssignmentEvidence(options: {
  profile: ApplicantProfileFacts;
  scope: RoleScope;
  assignments: RoleAssignment[];
  reportingRelationships: RoleReportingRelationship[];
  qualifyingRoleId: OperationalRoleId;
}): string[] {
  const volunteers = new Map<string, string>();
  for (const assignment of options.assignments) {
    const relationship = options.reportingRelationships.find((candidate) => (
      candidate.status === "active"
      && candidate.managerAccountId === options.profile.accountId
      && candidate.volunteerAssignmentId === assignment.id
      && candidate.volunteerAccountId === assignment.accountId
      && candidate.managerAccountId !== candidate.volunteerAccountId
      && sameExactScope(candidate.scope, assignment.scope)
    ));
    const managerAssignment = relationship
      ? options.assignments.find((candidate) => (
          candidate.id === relationship.managerAssignmentId
          && candidate.accountId === options.profile.accountId
          && candidate.status === "active"
        ))
      : undefined;
    if (
      assignment.roleId !== options.qualifyingRoleId
      || assignment.status !== "active"
      || assignment.accountId === options.profile.accountId
      || !sameScope(assignment.scope, options.scope)
      || !jurisdictionContains(options.scope.jurisdictionPath, assignment.scope.jurisdictionPath)
      || assignment.reportsToAccountId !== options.profile.accountId
      || !relationship
      || !managerAssignment
      || volunteers.has(assignment.accountId)
    ) continue;
    volunteers.set(assignment.accountId, relationship.id);
  }
  return [...volunteers.values()];
}

export function hasActiveRoleAssignment(options: {
  assignments: RoleAssignment[];
  accountId: string;
  roleId: OperationalRoleId;
  scope: RoleScope;
}): boolean {
  return options.assignments.some((assignment) => (
    assignment.accountId === options.accountId
    && assignment.roleId === options.roleId
    && assignment.status === "active"
    && sameScope(assignment.scope, options.scope)
    && assignment.scope.jurisdictionId === options.scope.jurisdictionId
  ));
}

export function evaluateRoleEligibility(options: {
  policy: RoleManagementPolicy;
  roleId: OperationalRoleId;
  profile: ApplicantProfileFacts;
  scope: RoleScope;
  referrals: ReferralQualificationFact[];
  assignments: RoleAssignment[];
  reportingRelationships?: RoleReportingRelationship[];
  acceptedInvitation?: boolean;
}): RoleEligibilityResult {
  requireValidRoleManagementPolicy(options.policy);
  const definition = roleDefinition(options.policy, options.roleId);
  const completion = profileCompletion(options);
  const invitationBypass = options.acceptedInvitation === true
    && definition.invitationMayBypassQualificationThreshold;
  const evidenceIds = definition.qualification.kind === "qualified_referrals"
    ? qualifiedReferralEvidence(options)
    : qualifiedReportingAssignmentEvidence({
        ...options,
        reportingRelationships: options.reportingRelationships ?? [],
        qualifyingRoleId: definition.qualification.qualifyingRoleId
      });
  const required = definition.qualification.threshold;
  const reasons: string[] = [];
  if (completion.missing.length) reasons.push("mandatory_profile_incomplete");
  if (!invitationBypass && evidenceIds.length < required) {
    reasons.push(definition.qualification.kind === "qualified_referrals"
      ? "qualified_referrals_required"
      : "qualified_volunteers_required");
  }
  const reportingQualification = definition.qualification.kind === "qualified_reporting_assignments"
    ? definition.qualification
    : undefined;
  if (
    reportingQualification
    && !options.assignments.some((assignment) => (
      assignment.accountId === options.profile.accountId
      && assignment.roleId === reportingQualification.prerequisiteActiveRoleId
      && assignment.status === "active"
      && sameScope(assignment.scope, options.scope)
      && (reportingQualification.prerequisiteJurisdiction !== "strictly_narrower" || jurisdictionStrictlyBroader(
        options.scope.jurisdictionPath,
        assignment.scope.jurisdictionPath
      ))
    ))
  ) reasons.push("active_volunteer_assignment_required");
  if (options.scope.jurisdictionPath.length === 0 || options.scope.jurisdictionPath.some((id) => !id.trim())) {
    reasons.push("canonical_jurisdiction_invalid");
  }
  return {
    eligible: reasons.length === 0,
    roleId: options.roleId,
    profileCompletion: completion,
    qualification: {
      count: evidenceIds.length,
      required,
      bypassedByInvitation: invitationBypass,
      evidenceIds
    },
    reasons: [...new Set(reasons)],
    policyId: options.policy.policyId,
    policyVersion: options.policy.version
  };
}
