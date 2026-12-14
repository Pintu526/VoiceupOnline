import { evaluateRoleEligibility } from "./eligibility.ts";
import { canApproveRoleApplication, evaluateRoleCapability, jurisdictionContains, jurisdictionStrictlyBroader } from "./permissions.ts";
import { requireValidRoleManagementPolicy, roleDefinition } from "./policy.ts";
import type {
  ApplicantProfileFacts,
  OperationalRoleId,
  ReferralQualificationFact,
  RoleApplication,
  RoleAssignment,
  RoleAuditEvent,
  RoleAuthorityContext,
  RoleInvitation,
  RoleEligibilityResult,
  RoleManagementPolicy,
  RoleNotificationEvent,
  RoleNotificationKind,
  RoleReportingAssignmentProposal,
  RoleReportingAssignmentProposalKind,
  RoleReportingRelationship,
  RoleScope
} from "./types.ts";

export interface RoleWorkflowState {
  invitations: RoleInvitation[];
  applications: RoleApplication[];
  assignments: RoleAssignment[];
  reportingRelationships?: RoleReportingRelationship[];
  reportingAssignmentProposals?: RoleReportingAssignmentProposal[];
  audit: RoleAuditEvent[];
  notifications: RoleNotificationEvent[];
}

const activeApplicationStatuses = new Set([
  "submitted",
  "under_review",
  "more_information_required"
]);

function parsedTime(value: string, error: string): number {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error(error);
  return parsed;
}

function addDays(value: string, days: number): string {
  return new Date(parsedTime(value, "role_workflow_time_invalid") + days * 86_400_000).toISOString();
}

function sameScope(left: RoleScope, right: RoleScope): boolean {
  return left.tenantId === right.tenantId
    && left.workspaceId === right.workspaceId
    && left.campaignId === right.campaignId
    && left.jurisdictionId === right.jurisdictionId
    && left.jurisdictionPath.length === right.jurisdictionPath.length
    && left.jurisdictionPath.every((id, index) => id === right.jurisdictionPath[index]);
}

function notification(options: {
  operationId: string;
  kind: RoleNotificationKind;
  recipientAccountId: string;
  language: "en" | "hi" | "or";
  now: string;
  applicationId?: string;
  invitationId?: string;
  assignmentId?: string;
}): RoleNotificationEvent {
  const subjectId = options.applicationId ?? options.invitationId ?? options.assignmentId;
  if (!subjectId) throw new Error("role_notification_subject_required");
  return {
    id: `${options.operationId}:notification:in_app`,
    idempotencyKey: `${options.kind}:${subjectId}:${options.recipientAccountId}:in_app`,
    kind: options.kind,
    recipientAccountId: options.recipientAccountId,
    channel: "in_app",
    language: options.language,
    createdAt: options.now,
    applicationId: options.applicationId,
    invitationId: options.invitationId,
    assignmentId: options.assignmentId
  };
}

function audit(options: {
  operationId: string;
  action: string;
  actorAccountId: string;
  scope: RoleScope;
  now: string;
  applicationId?: string;
  invitationId?: string;
  assignmentId?: string;
  metadata?: RoleAuditEvent["metadata"];
}): RoleAuditEvent {
  return {
    id: `${options.operationId}:audit`,
    action: options.action,
    actorAccountId: options.actorAccountId,
    tenantId: options.scope.tenantId,
    workspaceId: options.scope.workspaceId,
    campaignId: options.scope.campaignId,
    occurredAt: options.now,
    applicationId: options.applicationId,
    invitationId: options.invitationId,
    assignmentId: options.assignmentId,
    metadata: options.metadata ?? {}
  };
}

function appendEvents(
  state: RoleWorkflowState,
  event: RoleAuditEvent,
  roleNotification?: RoleNotificationEvent
): RoleWorkflowState {
  return {
    ...state,
    audit: [...state.audit, event],
    notifications: roleNotification
      ? [...state.notifications, roleNotification]
      : state.notifications
  };
}

export function createRoleInvitation(options: {
  state: RoleWorkflowState;
  policy: RoleManagementPolicy;
  invitationId: string;
  tokenHash: string;
  inviter: RoleAuthorityContext;
  intendedAccountId: string;
  roleId: OperationalRoleId;
  targetScope: RoleScope;
  now: string;
  expiresAt: string;
  operationId: string;
  language: "en" | "hi" | "or";
}): RoleWorkflowState {
  requireValidRoleManagementPolicy(options.policy);
  roleDefinition(options.policy, options.roleId);
  if (!options.invitationId.trim() || !options.tokenHash.trim() || !options.intendedAccountId.trim()) {
    throw new Error("role_invitation_identity_required");
  }
  if (parsedTime(options.expiresAt, "role_invitation_expiry_invalid") <= parsedTime(options.now, "role_workflow_time_invalid")) {
    throw new Error("role_invitation_expiry_invalid");
  }
  if (options.state.invitations.some((invitation) => invitation.id === options.invitationId)) {
    throw new Error("role_invitation_duplicate");
  }
  if (options.state.invitations.some((invitation) => (
    invitation.intendedAccountId === options.intendedAccountId
    && invitation.roleId === options.roleId
    && sameScope(invitation.scope, options.targetScope)
    && (invitation.status === "pending" || invitation.status === "accepted")
  ))) throw new Error("role_invitation_active_duplicate");
  const capability = roleDefinition(options.policy, options.roleId).invitationCapability;
  const permission = evaluateRoleCapability({
    policy: options.policy,
    actor: options.inviter,
    targetScope: options.targetScope,
    capability,
    requiredFeatureKey: "volunteer_management"
  });
  if (!permission.allowed) throw new Error(`role_invitation_denied:${permission.reason}`);
  const invitation: RoleInvitation = {
    id: options.invitationId,
    roleId: options.roleId,
    inviterAccountId: options.inviter.accountId,
    intendedAccountId: options.intendedAccountId,
    tokenHash: options.tokenHash,
    scope: options.targetScope,
    status: "pending",
    policyId: options.policy.policyId,
    policyVersion: options.policy.version,
    createdAt: options.now,
    expiresAt: options.expiresAt,
    version: 1
  };
  return appendEvents({ ...options.state, invitations: [...options.state.invitations, invitation] }, audit({
    operationId: options.operationId,
    action: "role.invitation.created",
    actorAccountId: options.inviter.accountId,
    scope: options.targetScope,
    now: options.now,
    invitationId: invitation.id,
    metadata: { roleId: options.roleId }
  }), notification({
    operationId: options.operationId,
    kind: "invitation",
    recipientAccountId: options.intendedAccountId,
    language: options.language,
    now: options.now,
    invitationId: invitation.id
  }));
}

export function acceptRoleInvitation(options: {
  state: RoleWorkflowState;
  invitationId: string;
  accountId: string;
  tokenHash: string;
  expectedVersion: number;
  now: string;
  operationId: string;
  language: "en" | "hi" | "or";
}): RoleWorkflowState {
  const invitation = options.state.invitations.find((item) => item.id === options.invitationId);
  if (!invitation) throw new Error("role_invitation_not_found");
  if (invitation.version !== options.expectedVersion) throw new Error("role_invitation_stale");
  if (invitation.status !== "pending") throw new Error("role_invitation_not_pending");
  if (invitation.intendedAccountId !== options.accountId || invitation.tokenHash !== options.tokenHash) {
    throw new Error("role_invitation_recipient_invalid");
  }
  if (parsedTime(options.now, "role_workflow_time_invalid") >= parsedTime(invitation.expiresAt, "role_invitation_expiry_invalid")) {
    throw new Error("role_invitation_expired");
  }
  const accepted: RoleInvitation = {
    ...invitation,
    status: "accepted",
    acceptedAt: options.now,
    version: invitation.version + 1
  };
  const state = {
    ...options.state,
    invitations: options.state.invitations.map((item) => item.id === accepted.id ? accepted : item)
  };
  return appendEvents(state, audit({
    operationId: options.operationId,
    action: "role.invitation.accepted",
    actorAccountId: options.accountId,
    scope: invitation.scope,
    now: options.now,
    invitationId: invitation.id,
    metadata: { roleId: invitation.roleId }
  }), notification({
    operationId: options.operationId,
    kind: "invitation_accepted",
    recipientAccountId: invitation.inviterAccountId,
    language: options.language,
    now: options.now,
    invitationId: invitation.id
  }));
}

export function revokeRoleInvitation(options: {
  state: RoleWorkflowState;
  policy: RoleManagementPolicy;
  invitationId: string;
  expectedVersion: number;
  actor: RoleAuthorityContext;
  reason: string;
  now: string;
  operationId: string;
  language: "en" | "hi" | "or";
}): RoleWorkflowState {
  requireValidRoleManagementPolicy(options.policy);
  const invitation = options.state.invitations.find((item) => item.id === options.invitationId);
  if (!invitation) throw new Error("role_invitation_not_found");
  if (invitation.version !== options.expectedVersion) throw new Error("role_invitation_stale");
  if (invitation.status !== "pending" && invitation.status !== "accepted") {
    throw new Error("role_invitation_not_revocable");
  }
  if (!options.reason.trim()) throw new Error("role_invitation_revocation_reason_required");
  if (options.actor.kind !== "campaign_admin") {
    throw new Error("role_invitation_revocation_denied:independent_authority_required");
  }
  const permission = evaluateRoleCapability({
    policy: options.policy,
    actor: options.actor,
    targetScope: invitation.scope,
    capability: roleDefinition(options.policy, invitation.roleId).assignmentManagementCapability,
    requiredFeatureKey: "volunteer_management"
  });
  if (!permission.allowed) throw new Error(`role_invitation_revocation_denied:${permission.reason}`);
  const revoked: RoleInvitation = {
    ...invitation,
    status: "revoked",
    version: invitation.version + 1
  };
  const state = {
    ...options.state,
    invitations: options.state.invitations.map((item) => item.id === revoked.id ? revoked : item)
  };
  return appendEvents(state, audit({
    operationId: options.operationId,
    action: "role.invitation.revoked",
    actorAccountId: options.actor.accountId,
    scope: invitation.scope,
    now: options.now,
    invitationId: invitation.id,
    metadata: { reason: options.reason.trim(), roleId: invitation.roleId }
  }), notification({
    operationId: options.operationId,
    kind: "invitation_revoked",
    recipientAccountId: invitation.intendedAccountId,
    language: options.language,
    now: options.now,
    invitationId: invitation.id
  }));
}

export function validateRoleInvitationBinding(options: {
  invitation: RoleInvitation | undefined;
  policy: RoleManagementPolicy;
  accountId: string;
  roleId: OperationalRoleId;
  scope: RoleScope;
  phase: "submission" | "continuation";
  applicationId?: string;
  applicationSubmittedAt?: string;
}): { valid: boolean; reason: string } {
  const invitation = options.invitation;
  if (!invitation) return { valid: false, reason: "invitation_not_found" };
  if (invitation.status !== "accepted" || !invitation.acceptedAt) {
    return { valid: false, reason: "invitation_not_accepted" };
  }
  if (
    parsedTime(invitation.acceptedAt, "role_invitation_acceptance_invalid")
      >= parsedTime(invitation.expiresAt, "role_invitation_expiry_invalid")
    || parsedTime(invitation.acceptedAt, "role_invitation_acceptance_invalid")
      < parsedTime(invitation.createdAt, "role_invitation_created_at_invalid")
  ) return { valid: false, reason: "invitation_acceptance_invalid" };
  if (invitation.intendedAccountId !== options.accountId) {
    return { valid: false, reason: "invitation_recipient_invalid" };
  }
  if (invitation.roleId !== options.roleId) return { valid: false, reason: "invitation_role_invalid" };
  if (!sameScope(invitation.scope, options.scope)) return { valid: false, reason: "invitation_scope_invalid" };
  if (
    invitation.policyId !== options.policy.policyId
    || invitation.policyVersion !== options.policy.version
  ) return { valid: false, reason: "invitation_policy_invalid" };
  if (!options.applicationSubmittedAt) {
    return { valid: false, reason: "application_submission_time_required" };
  }
  const submissionDeadline = parsedTime(
    invitation.acceptedAt,
    "role_invitation_acceptance_invalid"
  ) + options.policy.invitation.applicationSubmissionWindowDays * 86_400_000;
  if (
    parsedTime(options.applicationSubmittedAt, "role_application_submission_time_invalid")
      > submissionDeadline
  ) return { valid: false, reason: "invitation_submission_window_expired" };
  if (options.phase === "submission" && invitation.consumedByApplicationId) {
    return { valid: false, reason: "invitation_already_consumed" };
  }
  if (
    options.phase === "continuation"
    && (!options.applicationId || invitation.consumedByApplicationId !== options.applicationId)
  ) return { valid: false, reason: "invitation_application_binding_invalid" };
  return { valid: true, reason: "authoritative_invitation_binding" };
}

export function submitRoleApplication(options: {
  state: RoleWorkflowState;
  policy: RoleManagementPolicy;
  applicationId: string;
  profile: ApplicantProfileFacts;
  scope: RoleScope;
  roleId: OperationalRoleId;
  referrals: ReferralQualificationFact[];
  invitationId?: string;
  now: string;
  operationId: string;
  language: "en" | "hi" | "or";
}): RoleWorkflowState {
  requireValidRoleManagementPolicy(options.policy);
  if (options.state.applications.some((application) => application.id === options.applicationId)) {
    throw new Error("role_application_id_duplicate");
  }
  if (options.state.applications.some((application) => (
    application.applicantAccountId === options.profile.accountId
    && application.roleId === options.roleId
    && sameScope(application.scope, options.scope)
    && activeApplicationStatuses.has(application.status)
  ))) throw new Error("role_application_active_duplicate");
  const invitation = options.invitationId
    ? options.state.invitations.find((item) => item.id === options.invitationId)
    : undefined;
  if (options.invitationId) {
    const binding = validateRoleInvitationBinding({
      invitation,
      policy: options.policy,
      accountId: options.profile.accountId,
      roleId: options.roleId,
      scope: options.scope,
      phase: "submission",
      applicationSubmittedAt: options.now
    });
    if (!binding.valid) throw new Error(`role_application_invitation_invalid:${binding.reason}`);
  }
  const rejectedAt = options.state.applications
    .filter((application) => (
      application.applicantAccountId === options.profile.accountId
      && application.roleId === options.roleId
      && sameScope(application.scope, options.scope)
      && application.status === "rejected"
      && application.reviewedAt
    ))
    .map((application) => parsedTime(application.reviewedAt as string, "role_application_review_time_invalid"))
    .sort((left, right) => right - left)[0];
  if (
    rejectedAt
    && parsedTime(options.now, "role_workflow_time_invalid") < rejectedAt + options.policy.approval.rejectionCooldownDays * 86_400_000
  ) throw new Error("role_application_rejection_cooldown");
  const eligibility = evaluateRoleEligibility({
    policy: options.policy,
    roleId: options.roleId,
    profile: options.profile,
    scope: options.scope,
    referrals: options.referrals,
    assignments: options.state.assignments,
    reportingRelationships: options.state.reportingRelationships,
    acceptedInvitation: Boolean(invitation)
  });
  if (!eligibility.eligible) throw new Error(`role_application_ineligible:${eligibility.reasons.join(",")}`);
  const application: RoleApplication = {
    id: options.applicationId,
    roleId: options.roleId,
    applicantAccountId: options.profile.accountId,
    scope: options.scope,
    status: "submitted",
    policyId: options.policy.policyId,
    policyVersion: options.policy.version,
    invitationId: invitation?.id,
    inviterAccountId: invitation?.inviterAccountId,
    eligibilityEvidenceIds: eligibility.qualification.evidenceIds,
    submittedAt: options.now,
    reviewDueAt: addDays(options.now, options.policy.approval.reviewSlaDays),
    expiresAt: addDays(options.now, options.policy.approval.pendingExpiryDays),
    version: 1
  };
  const state = {
    ...options.state,
    invitations: invitation
      ? options.state.invitations.map((item) => item.id === invitation.id
        ? { ...item, consumedByApplicationId: application.id, version: item.version + 1 }
        : item)
      : options.state.invitations,
    applications: [...options.state.applications, application]
  };
  return appendEvents(state, audit({
    operationId: options.operationId,
    action: "role.application.submitted",
    actorAccountId: options.profile.accountId,
    scope: options.scope,
    now: options.now,
    applicationId: application.id,
    metadata: { roleId: options.roleId, invitation: Boolean(invitation) }
  }), notification({
    operationId: options.operationId,
    kind: "application_submitted",
    recipientAccountId: options.profile.accountId,
    language: options.language,
    now: options.now,
    applicationId: application.id
  }));
}

export function decideRoleApplication(options: {
  state: RoleWorkflowState;
  policy: RoleManagementPolicy;
  applicationId: string;
  expectedVersion: number;
  reviewer: RoleAuthorityContext;
  decision: "under_review" | "more_information_required" | "approved" | "rejected";
  reason: string;
  authoritativeProfile?: ApplicantProfileFacts;
  authoritativeReferrals?: ReferralQualificationFact[];
  assignmentId?: string;
  now: string;
  operationId: string;
  language: "en" | "hi" | "or";
}): RoleWorkflowState {
  requireValidRoleManagementPolicy(options.policy);
  const application = options.state.applications.find((item) => item.id === options.applicationId);
  if (!application) throw new Error("role_application_not_found");
  if (application.version !== options.expectedVersion) throw new Error("role_application_stale");
  if (!activeApplicationStatuses.has(application.status)) throw new Error("role_application_not_active");
  if (!options.reason.trim()) throw new Error("role_application_decision_reason_required");
  if (application.policyId !== options.policy.policyId || application.policyVersion !== options.policy.version) {
    throw new Error("role_application_policy_stale");
  }
  if (parsedTime(options.now, "role_workflow_time_invalid") >= parsedTime(application.expiresAt, "role_application_expiry_invalid")) {
    throw new Error("role_application_expired");
  }
  const authority = canApproveRoleApplication({
    policy: options.policy,
    actor: options.reviewer,
    targetScope: application.scope,
    requestedRole: application.roleId,
    applicantAccountId: application.applicantAccountId,
    inviterAccountId: application.inviterAccountId
  });
  if (!authority.allowed) throw new Error(`role_application_decision_denied:${authority.reason}`);

  let assignment: RoleAssignment | undefined;
  if (options.decision === "approved") {
    if (!options.authoritativeProfile || !options.authoritativeReferrals) {
      throw new Error("role_application_decision_facts_required");
    }
    if (options.authoritativeProfile.accountId !== application.applicantAccountId) {
      throw new Error("role_application_decision_identity_mismatch");
    }
    const invitation = application.invitationId
      ? options.state.invitations.find((item) => item.id === application.invitationId)
      : undefined;
    const currentEligibility = revalidateEligibility({
      policy: options.policy,
      application,
      profile: options.authoritativeProfile,
      referrals: options.authoritativeReferrals,
      assignments: options.state.assignments,
      reportingRelationships: options.state.reportingRelationships,
      invitation
    });
    if (
      !currentEligibility.eligible
      || currentEligibility.roleId !== application.roleId
      || currentEligibility.policyId !== options.policy.policyId
      || currentEligibility.policyVersion !== options.policy.version
    ) throw new Error("role_application_decision_eligibility_invalid");
    if (!options.assignmentId?.trim()) throw new Error("role_assignment_id_required");
    if (options.state.assignments.some((item) => (
      item.accountId === application.applicantAccountId
      && item.roleId === application.roleId
      && item.status === "active"
      && sameScope(item.scope, application.scope)
    ))) throw new Error("role_assignment_active_duplicate");
    assignment = {
      id: options.assignmentId,
      roleId: application.roleId,
      accountId: application.applicantAccountId,
      scope: application.scope,
      status: "active",
      origin: application.invitationId ? "invitation" : "application",
      applicationId: application.id,
      approvedAt: options.now,
      approvedBy: options.reviewer.accountId,
      version: 1
    };
  }
  const decided: RoleApplication = {
    ...application,
    status: options.decision,
    version: application.version + 1,
    reviewedBy: options.reviewer.accountId,
    reviewedAt: options.now,
    decisionReason: options.reason.trim()
  };
  let state: RoleWorkflowState = {
    ...options.state,
    applications: options.state.applications.map((item) => item.id === decided.id ? decided : item),
    assignments: assignment ? [...options.state.assignments, assignment] : options.state.assignments
  };
  const kind: RoleNotificationKind = options.decision === "under_review"
    ? "review_started"
    : options.decision;
  state = appendEvents(state, audit({
    operationId: options.operationId,
    action: `role.application.${options.decision}`,
    actorAccountId: options.reviewer.accountId,
    scope: application.scope,
    now: options.now,
    applicationId: application.id,
    assignmentId: assignment?.id,
    metadata: { roleId: application.roleId, reason: options.reason.trim() }
  }), notification({
    operationId: options.operationId,
    kind,
    recipientAccountId: application.applicantAccountId,
    language: options.language,
    now: options.now,
    applicationId: application.id,
    assignmentId: assignment?.id
  }));
  return state;
}

export function withdrawRoleApplication(options: {
  state: RoleWorkflowState;
  applicationId: string;
  applicantAccountId: string;
  expectedVersion: number;
  reason: string;
  now: string;
  operationId: string;
  language: "en" | "hi" | "or";
}): RoleWorkflowState {
  const application = options.state.applications.find((item) => item.id === options.applicationId);
  if (!application) throw new Error("role_application_not_found");
  if (application.applicantAccountId !== options.applicantAccountId) throw new Error("role_application_owner_required");
  if (application.version !== options.expectedVersion) throw new Error("role_application_stale");
  if (!activeApplicationStatuses.has(application.status)) throw new Error("role_application_not_active");
  if (!options.reason.trim()) throw new Error("role_application_withdrawal_reason_required");
  const withdrawn: RoleApplication = {
    ...application,
    status: "withdrawn",
    version: application.version + 1,
    reviewedAt: options.now,
    decisionReason: options.reason.trim()
  };
  const state = {
    ...options.state,
    applications: options.state.applications.map((item) => item.id === withdrawn.id ? withdrawn : item)
  };
  return appendEvents(state, audit({
    operationId: options.operationId,
    action: "role.application.withdrawn",
    actorAccountId: options.applicantAccountId,
    scope: application.scope,
    now: options.now,
    applicationId: application.id,
    metadata: { reason: options.reason.trim() }
  }), notification({
    operationId: options.operationId,
    kind: "withdrawn",
    recipientAccountId: options.applicantAccountId,
    language: options.language,
    now: options.now,
    applicationId: application.id
  }));
}

export function resubmitRoleApplication(options: {
  state: RoleWorkflowState;
  policy: RoleManagementPolicy;
  applicationId: string;
  applicantAccountId: string;
  expectedVersion: number;
  authoritativeProfile: ApplicantProfileFacts;
  authoritativeReferrals: ReferralQualificationFact[];
  now: string;
  operationId: string;
  language: "en" | "hi" | "or";
}): RoleWorkflowState {
  const application = options.state.applications.find((item) => item.id === options.applicationId);
  if (!application) throw new Error("role_application_not_found");
  if (application.applicantAccountId !== options.applicantAccountId) throw new Error("role_application_owner_required");
  if (application.version !== options.expectedVersion) throw new Error("role_application_stale");
  if (application.status !== "more_information_required") {
    throw new Error("role_application_more_information_not_requested");
  }
  if (parsedTime(options.now, "role_workflow_time_invalid") >= parsedTime(application.expiresAt, "role_application_expiry_invalid")) {
    throw new Error("role_application_expired");
  }
  if (options.authoritativeProfile.accountId !== application.applicantAccountId) {
    throw new Error("role_application_decision_identity_mismatch");
  }
  const invitation = application.invitationId
    ? options.state.invitations.find((item) => item.id === application.invitationId)
    : undefined;
  const eligibility = revalidateEligibility({
    policy: options.policy,
    application,
    profile: options.authoritativeProfile,
    referrals: options.authoritativeReferrals,
    assignments: options.state.assignments,
    reportingRelationships: options.state.reportingRelationships,
    invitation
  });
  if (!eligibility.eligible) throw new Error(`role_application_ineligible:${eligibility.reasons.join(",")}`);
  const proposedReviewDueAt = addDays(options.now, options.policy.approval.reviewSlaDays);
  const resubmitted: RoleApplication = {
    ...application,
    status: "submitted",
    eligibilityEvidenceIds: eligibility.qualification.evidenceIds,
    reviewDueAt: Date.parse(proposedReviewDueAt) < Date.parse(application.expiresAt)
      ? proposedReviewDueAt
      : application.expiresAt,
    version: application.version + 1,
    reviewedBy: undefined,
    reviewedAt: undefined,
    decisionReason: undefined
  };
  const state = {
    ...options.state,
    applications: options.state.applications.map((item) => item.id === resubmitted.id ? resubmitted : item)
  };
  return appendEvents(state, audit({
    operationId: options.operationId,
    action: "role.application.resubmitted",
    actorAccountId: options.applicantAccountId,
    scope: application.scope,
    now: options.now,
    applicationId: application.id
  }), application.reviewedBy ? notification({
    operationId: options.operationId,
    kind: "application_resubmitted",
    recipientAccountId: application.reviewedBy,
    language: options.language,
    now: options.now,
    applicationId: application.id
  }) : undefined);
}

export function expireRoleApplication(options: {
  state: RoleWorkflowState;
  applicationId: string;
  expectedVersion: number;
  now: string;
  operationId: string;
  language: "en" | "hi" | "or";
}): RoleWorkflowState {
  const application = options.state.applications.find((item) => item.id === options.applicationId);
  if (!application) throw new Error("role_application_not_found");
  if (application.version !== options.expectedVersion) throw new Error("role_application_stale");
  if (!activeApplicationStatuses.has(application.status)) throw new Error("role_application_not_active");
  if (parsedTime(options.now, "role_workflow_time_invalid") < parsedTime(application.expiresAt, "role_application_expiry_invalid")) {
    throw new Error("role_application_not_expired");
  }
  const expired: RoleApplication = {
    ...application,
    status: "expired",
    version: application.version + 1,
    reviewedAt: options.now,
    decisionReason: "pending_request_expired"
  };
  const state = {
    ...options.state,
    applications: options.state.applications.map((item) => item.id === expired.id ? expired : item)
  };
  return appendEvents(state, audit({
    operationId: options.operationId,
    action: "role.application.expired",
    actorAccountId: "system",
    scope: application.scope,
    now: options.now,
    applicationId: application.id
  }), notification({
    operationId: options.operationId,
    kind: "expired",
    recipientAccountId: application.applicantAccountId,
    language: options.language,
    now: options.now,
    applicationId: application.id
  }));
}

export function requestVolunteerReportingAssignment(options: {
  state: RoleWorkflowState;
  policy: RoleManagementPolicy;
  proposalId: string;
  volunteerAssignmentId: string;
  proposedManagerAssignmentId: string;
  requester: RoleAuthorityContext;
  reason: string;
  now: string;
  operationId: string;
}): RoleWorkflowState {
  requireValidRoleManagementPolicy(options.policy);
  if (!options.proposalId.trim() || !options.reason.trim()) {
    throw new Error("role_reporting_proposal_details_required");
  }
  if ((options.state.reportingAssignmentProposals ?? []).some((item) => item.id === options.proposalId)) {
    throw new Error("role_reporting_proposal_duplicate");
  }
  if (!options.requester.assignmentId || options.requester.assignmentStatus !== "active") {
    throw new Error("role_reporting_proposal_active_requester_required");
  }
  const requesterAssignment = options.state.assignments.find((item) => (
    item.id === options.requester.assignmentId
    && item.accountId === options.requester.accountId
    && item.status === "active"
    && sameScope(item.scope, options.requester.scope)
  ));
  const volunteer = options.state.assignments.find((item) => item.id === options.volunteerAssignmentId);
  const manager = options.state.assignments.find((item) => item.id === options.proposedManagerAssignmentId);
  if (!requesterAssignment || !volunteer || !manager) {
    throw new Error("role_reporting_proposal_assignment_not_found");
  }
  if (volunteer.status !== "active" || manager.status !== "active") {
    throw new Error("role_reporting_proposal_active_assignment_required");
  }
  const volunteerDefinitionExists = options.policy.roles.some((definition) => (
    definition.enabled
    && definition.qualification.kind === "qualified_reporting_assignments"
    && definition.qualification.qualifyingRoleId === volunteer.roleId
  ));
  if (!volunteerDefinitionExists) throw new Error("role_reporting_volunteer_role_invalid");
  const managerDefinition = roleDefinition(options.policy, manager.roleId);
  const volunteerDefinition = roleDefinition(options.policy, volunteer.roleId);
  if (volunteer.id === manager.id || volunteer.accountId === manager.accountId) {
    throw new Error("role_reporting_self_reference_denied");
  }
  if (!managerDefinition.capabilities.includes(volunteerDefinition.assignmentManagementCapability)) {
    throw new Error("role_reporting_manager_capability_required");
  }
  if (
    volunteer.scope.tenantId !== manager.scope.tenantId
    || volunteer.scope.workspaceId !== manager.scope.workspaceId
    || volunteer.scope.campaignId !== manager.scope.campaignId
    || options.requester.scope.tenantId !== volunteer.scope.tenantId
    || options.requester.scope.workspaceId !== volunteer.scope.workspaceId
    || options.requester.scope.campaignId !== volunteer.scope.campaignId
    || !jurisdictionContains(manager.scope.jurisdictionPath, volunteer.scope.jurisdictionPath)
    || !jurisdictionContains(options.requester.scope.jurisdictionPath, volunteer.scope.jurisdictionPath)
  ) throw new Error("role_reporting_scope_invalid");

  let kind: RoleReportingAssignmentProposalKind;
  if (options.requester.kind === "coordinator") {
    if (requesterAssignment.roleId !== "coordinator") {
      throw new Error("role_reporting_proposal_requester_role_invalid");
    }
    if (manager.id === requesterAssignment.id) {
      kind = "coordinator_assignment_request";
    } else {
      if (!jurisdictionStrictlyBroader(
        options.requester.scope.jurisdictionPath,
        manager.scope.jurisdictionPath
      )) throw new Error("role_reporting_higher_coordinator_required");
      kind = "higher_coordinator_proposal";
    }
  } else if (options.requester.kind === "volunteer") {
    if (requesterAssignment.id !== volunteer.id) {
      throw new Error("role_reporting_volunteer_request_owner_required");
    }
    if (!(options.state.reportingRelationships ?? []).some((relationship) => (
      relationship.status === "active"
      && relationship.volunteerAssignmentId === volunteer.id
    ))) throw new Error("role_reporting_reassignment_existing_relationship_required");
    kind = "volunteer_reassignment_request";
  } else {
    throw new Error("role_reporting_proposal_requester_not_authorized");
  }
  const proposal: RoleReportingAssignmentProposal = {
    id: options.proposalId,
    kind,
    volunteerAssignmentId: volunteer.id,
    proposedManagerAssignmentId: manager.id,
    requesterAccountId: options.requester.accountId,
    requesterAssignmentId: requesterAssignment.id,
    scope: volunteer.scope,
    status: "pending",
    reason: options.reason.trim(),
    createdAt: options.now,
    version: 1
  };
  return appendEvents({
    ...options.state,
    reportingAssignmentProposals: [...(options.state.reportingAssignmentProposals ?? []), proposal]
  }, audit({
    operationId: options.operationId,
    action: "role.reporting_assignment.proposed",
    actorAccountId: options.requester.accountId,
    scope: volunteer.scope,
    now: options.now,
    assignmentId: volunteer.id,
    metadata: {
      proposalId: proposal.id,
      proposalKind: proposal.kind,
      proposedManagerAssignmentId: manager.id,
      reason: proposal.reason
    }
  }));
}

export function decideVolunteerReportingAssignment(options: {
  state: RoleWorkflowState;
  policy: RoleManagementPolicy;
  proposalId: string;
  expectedProposalVersion: number;
  expectedVolunteerVersion: number;
  expectedManagerVersion: number;
  relationshipId?: string;
  reviewer: RoleAuthorityContext;
  decision: "approved" | "rejected";
  reason: string;
  now: string;
  operationId: string;
}): RoleWorkflowState {
  requireValidRoleManagementPolicy(options.policy);
  const proposal = (options.state.reportingAssignmentProposals ?? []).find((item) => item.id === options.proposalId);
  if (!proposal) throw new Error("role_reporting_proposal_not_found");
  if (proposal.version !== options.expectedProposalVersion) throw new Error("role_reporting_proposal_stale");
  if (proposal.status !== "pending") throw new Error("role_reporting_proposal_not_pending");
  if (!options.reason.trim()) throw new Error("role_reporting_proposal_decision_reason_required");
  if (options.reviewer.kind !== "campaign_admin") {
    throw new Error("role_reporting_proposal_independent_approval_required");
  }
  if (options.reviewer.accountId === proposal.requesterAccountId) {
    throw new Error("role_reporting_proposal_requester_approval_denied");
  }
  const volunteer = options.state.assignments.find((item) => item.id === proposal.volunteerAssignmentId);
  if (!volunteer) throw new Error("role_reporting_assignment_not_found");
  const permission = evaluateRoleCapability({
    policy: options.policy,
    actor: options.reviewer,
    targetScope: proposal.scope,
    capability: roleDefinition(options.policy, volunteer.roleId).assignmentManagementCapability,
    requiredFeatureKey: "volunteer_management"
  });
  if (!permission.allowed) throw new Error(`role_reporting_proposal_decision_denied:${permission.reason}`);

  let state = options.state;
  if (options.decision === "approved") {
    if (!options.relationshipId?.trim()) throw new Error("role_reporting_relationship_id_required");
    state = assignVolunteerReportingManager({
      state,
      policy: options.policy,
      relationshipId: options.relationshipId,
      volunteerAssignmentId: proposal.volunteerAssignmentId,
      expectedVolunteerVersion: options.expectedVolunteerVersion,
      managerAssignmentId: proposal.proposedManagerAssignmentId,
      expectedManagerVersion: options.expectedManagerVersion,
      actor: options.reviewer,
      reason: options.reason,
      now: options.now,
      operationId: `${options.operationId}:relationship`
    });
  }
  const decided: RoleReportingAssignmentProposal = {
    ...proposal,
    status: options.decision,
    version: proposal.version + 1,
    decidedAt: options.now,
    decidedBy: options.reviewer.accountId,
    decisionReason: options.reason.trim(),
    relationshipId: options.decision === "approved" ? options.relationshipId : undefined
  };
  state = {
    ...state,
    reportingAssignmentProposals: (state.reportingAssignmentProposals ?? []).map((item) => (
      item.id === decided.id ? decided : item
    ))
  };
  return appendEvents(state, audit({
    operationId: options.operationId,
    action: `role.reporting_assignment.${options.decision}`,
    actorAccountId: options.reviewer.accountId,
    scope: proposal.scope,
    now: options.now,
    assignmentId: proposal.volunteerAssignmentId,
    metadata: {
      proposalId: proposal.id,
      relationshipId: options.relationshipId ?? "",
      reason: options.reason.trim()
    }
  }));
}

export function assignVolunteerReportingManager(options: {
  state: RoleWorkflowState;
  policy: RoleManagementPolicy;
  relationshipId: string;
  volunteerAssignmentId: string;
  expectedVolunteerVersion: number;
  managerAssignmentId: string;
  expectedManagerVersion: number;
  actor: RoleAuthorityContext;
  reason: string;
  now: string;
  operationId: string;
}): RoleWorkflowState {
  requireValidRoleManagementPolicy(options.policy);
  if (options.actor.kind !== "campaign_admin") {
    throw new Error("role_reporting_manager_selection_policy_required");
  }
  if (!options.relationshipId.trim() || !options.reason.trim()) {
    throw new Error("role_reporting_relationship_details_required");
  }
  if ((options.state.reportingRelationships ?? []).some((item) => item.id === options.relationshipId)) {
    throw new Error("role_reporting_relationship_duplicate");
  }
  const volunteer = options.state.assignments.find((item) => item.id === options.volunteerAssignmentId);
  const manager = options.state.assignments.find((item) => item.id === options.managerAssignmentId);
  if (!volunteer || !manager) throw new Error("role_reporting_assignment_not_found");
  if (volunteer.version !== options.expectedVolunteerVersion || manager.version !== options.expectedManagerVersion) {
    throw new Error("role_reporting_assignment_stale");
  }
  if (volunteer.status !== "active" || manager.status !== "active") {
    throw new Error("role_reporting_assignment_active_required");
  }
  const reportingQualification = options.policy.roles.find((definition) => (
    definition.enabled
    && definition.qualification.kind === "qualified_reporting_assignments"
    && definition.qualification.qualifyingRoleId === volunteer.roleId
  ));
  if (!reportingQualification) throw new Error("role_reporting_volunteer_role_invalid");
  const managerDefinition = roleDefinition(options.policy, manager.roleId);
  const volunteerDefinition = roleDefinition(options.policy, volunteer.roleId);
  if (
    volunteer.id === manager.id
    || volunteer.accountId === manager.accountId
  ) throw new Error("role_reporting_self_reference_denied");
  if (
    !managerDefinition.capabilities.includes(volunteerDefinition.assignmentManagementCapability)
    && !(managerDefinition.enabled && manager.roleId === volunteer.roleId)
  ) {
    throw new Error("role_reporting_manager_capability_required");
  }
  if (
    volunteer.scope.tenantId !== manager.scope.tenantId
    || volunteer.scope.workspaceId !== manager.scope.workspaceId
    || volunteer.scope.campaignId !== manager.scope.campaignId
    || !jurisdictionContains(manager.scope.jurisdictionPath, volunteer.scope.jurisdictionPath)
  ) throw new Error("role_reporting_scope_invalid");
  const permission = evaluateRoleCapability({
    policy: options.policy,
    actor: options.actor,
    targetScope: volunteer.scope,
    capability: roleDefinition(options.policy, volunteer.roleId).assignmentManagementCapability,
    requiredFeatureKey: "volunteer_management"
  });
  if (!permission.allowed) throw new Error(`role_reporting_assignment_denied:${permission.reason}`);
  const activeRelationships = options.state.reportingRelationships ?? [];
  const existingRelationship = activeRelationships.find((relationship) => (
    relationship.status === "active"
    && relationship.volunteerAssignmentId === volunteer.id
  ));
  if (existingRelationship?.managerAssignmentId === manager.id) {
    throw new Error("role_reporting_volunteer_already_assigned");
  }
  const hierarchyRelationships = activeRelationships.filter((relationship) => (
    relationship.id !== existingRelationship?.id
  ));
  let currentAccountId = manager.accountId;
  const visited = new Set<string>();
  while (currentAccountId) {
    if (currentAccountId === volunteer.accountId) throw new Error("role_reporting_hierarchy_cycle");
    if (visited.has(currentAccountId)) throw new Error("role_reporting_hierarchy_cycle");
    visited.add(currentAccountId);
    const parent = hierarchyRelationships.find((relationship) => (
      relationship.status === "active"
      && relationship.volunteerAccountId === currentAccountId
    ));
    if (!parent) break;
    if (parent.managerAccountId === parent.volunteerAccountId) {
      throw new Error("role_reporting_self_reference_denied");
    }
    currentAccountId = parent.managerAccountId;
  }
  const relationship: RoleReportingRelationship = {
    id: options.relationshipId,
    managerAssignmentId: manager.id,
    managerAccountId: manager.accountId,
    volunteerAssignmentId: volunteer.id,
    volunteerAccountId: volunteer.accountId,
    scope: volunteer.scope,
    status: "active",
    createdAt: options.now,
    createdBy: options.actor.accountId,
    version: 1
  };
  const updatedVolunteer: RoleAssignment = {
    ...volunteer,
    reportsToAccountId: manager.accountId,
    version: volunteer.version + 1
  };
  return appendEvents({
    ...options.state,
    assignments: options.state.assignments.map((item) => item.id === volunteer.id ? updatedVolunteer : item),
    reportingRelationships: [
      ...activeRelationships.map((item) => item.id === existingRelationship?.id
        ? {
            ...item,
            status: "revoked" as const,
            version: item.version + 1,
            revokedAt: options.now,
            revokedBy: options.actor.accountId
          }
        : item),
      relationship
    ]
  }, audit({
    operationId: options.operationId,
    action: existingRelationship
      ? "role.reporting_relationship.changed"
      : "role.reporting_relationship.created",
    actorAccountId: options.actor.accountId,
    scope: volunteer.scope,
    now: options.now,
    assignmentId: volunteer.id,
    metadata: {
      relationshipId: relationship.id,
      managerAssignmentId: manager.id,
      managerAccountId: manager.accountId,
      previousRelationshipId: existingRelationship?.id ?? "",
      reason: options.reason.trim()
    }
  }));
}

export function revokeRoleAssignment(options: {
  state: RoleWorkflowState;
  policy: RoleManagementPolicy;
  assignmentId: string;
  expectedVersion: number;
  actor: RoleAuthorityContext;
  reason: string;
  now: string;
  operationId: string;
  language: "en" | "hi" | "or";
}): RoleWorkflowState {
  const assignment = options.state.assignments.find((item) => item.id === options.assignmentId);
  if (!assignment) throw new Error("role_assignment_not_found");
  if (assignment.version !== options.expectedVersion) throw new Error("role_assignment_stale");
  if (assignment.status !== "active") throw new Error("role_assignment_not_active");
  if (assignment.accountId === options.actor.accountId) throw new Error("role_assignment_self_revocation_denied");
  if (!options.reason.trim()) throw new Error("role_assignment_revocation_reason_required");
  const capability = roleDefinition(options.policy, assignment.roleId).assignmentManagementCapability;
  const permission = evaluateRoleCapability({
    policy: options.policy,
    actor: options.actor,
    targetScope: assignment.scope,
    capability,
    requiredFeatureKey: "volunteer_management",
    targetAssignment: assignment,
    reportingRelationships: options.state.reportingRelationships
  });
  if (!permission.allowed) throw new Error(`role_assignment_revocation_denied:${permission.reason}`);
  if (
    assignment.roleId === "coordinator"
    && options.actor.kind === "coordinator"
    && !jurisdictionStrictlyBroader(options.actor.scope.jurisdictionPath, assignment.scope.jurisdictionPath)
  ) throw new Error("role_assignment_revocation_denied:higher_authority_required");
  const revoked: RoleAssignment = {
    ...assignment,
    status: "revoked",
    version: assignment.version + 1,
    revokedAt: options.now,
    revokedBy: options.actor.accountId,
    revocationReason: options.reason.trim()
  };
  const state = {
    ...options.state,
    assignments: options.state.assignments.map((item) => item.id === revoked.id ? revoked : item),
    reportingRelationships: (options.state.reportingRelationships ?? []).map((relationship) => (
      relationship.status === "active"
      && (
        relationship.volunteerAssignmentId === revoked.id
        || relationship.managerAssignmentId === revoked.id
      )
        ? {
            ...relationship,
            status: "revoked" as const,
            version: relationship.version + 1,
            revokedAt: options.now,
            revokedBy: options.actor.accountId
          }
        : relationship
    ))
  };
  return appendEvents(state, audit({
    operationId: options.operationId,
    action: "role.assignment.revoked",
    actorAccountId: options.actor.accountId,
    scope: assignment.scope,
    now: options.now,
    assignmentId: assignment.id,
    metadata: { roleId: assignment.roleId, reason: options.reason.trim() }
  }), notification({
    operationId: options.operationId,
    kind: "revoked",
    recipientAccountId: assignment.accountId,
    language: options.language,
    now: options.now,
    assignmentId: assignment.id
  }));
}

export function revalidateEligibility(options: {
  policy: RoleManagementPolicy;
  application: RoleApplication;
  profile: ApplicantProfileFacts;
  referrals: ReferralQualificationFact[];
  assignments: RoleAssignment[];
  reportingRelationships?: RoleReportingRelationship[];
  invitation?: RoleInvitation;
}): RoleEligibilityResult {
  let acceptedInvitation = false;
  let invitationBindingInvalid = false;
  if (options.application.invitationId) {
    const binding = validateRoleInvitationBinding({
      invitation: options.invitation,
      policy: options.policy,
      accountId: options.application.applicantAccountId,
      roleId: options.application.roleId,
      scope: options.application.scope,
      phase: "continuation",
      applicationId: options.application.id,
      applicationSubmittedAt: options.application.submittedAt
    });
    acceptedInvitation = binding.valid;
    invitationBindingInvalid = !binding.valid;
  }
  const result = evaluateRoleEligibility({
    policy: options.policy,
    roleId: options.application.roleId,
    profile: options.profile,
    scope: options.application.scope,
    referrals: options.referrals,
    assignments: options.assignments,
    reportingRelationships: options.reportingRelationships,
    acceptedInvitation
  });
  return invitationBindingInvalid
    ? { ...result, eligible: false, reasons: [...new Set([...result.reasons, "invitation_binding_invalid"])] }
    : result;
}
