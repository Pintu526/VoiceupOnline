import assert from "node:assert/strict";
import test from "node:test";
import {
  CAMPAIGN_OS_ROLE_POLICY,
  acceptRoleInvitation,
  assignVolunteerReportingManager,
  canApproveRoleApplication,
  createRoleInvitation,
  decideRoleApplication,
  evaluateRoleCapability,
  evaluateRoleEligibility,
  expireRoleApplication,
  revalidateEligibility,
  revokeRoleAssignment,
  submitRoleApplication,
  validateRoleManagementPolicy,
  withdrawRoleApplication
} from "../src/businessOs/roles/index.ts";

const now = "2026-12-10T10:00:00.000Z";

function scope(overrides = {}) {
  return {
    tenantId: "tenant-1",
    workspaceId: "workspace-1",
    campaignId: "campaign-1",
    jurisdictionId: "district-khordha",
    jurisdictionPath: ["india", "state-odisha", "district-khordha"],
    ...overrides
  };
}

function profile(accountId = "applicant", overrides = {}) {
  return {
    accountId,
    name: "Asha Das",
    accountActivatedAt: "2026-12-01T00:00:00.000Z",
    verifiedMobileAt: "2026-12-01T00:01:00.000Z",
    canonicalJurisdictionId: "district-khordha",
    consents: { organise_participation: true },
    fields: {},
    ...overrides
  };
}

function referral(id, referredIdentityId, overrides = {}) {
  return {
    id,
    tenantId: "tenant-1",
    workspaceId: "workspace-1",
    campaignId: "campaign-1",
    jurisdictionId: "district-khordha",
    referrerAccountId: "applicant",
    referredAccountId: `account-${referredIdentityId}`,
    referredIdentityId,
    direct: true,
    accepted: true,
    active: true,
    authorized: true,
    fraudulent: false,
    stale: false,
    ...overrides
  };
}

function assignment(id, roleId, accountId, assignmentScope = scope(), overrides = {}) {
  return {
    id,
    roleId,
    accountId,
    scope: assignmentScope,
    status: "active",
    origin: "application",
    approvedAt: "2026-12-01T00:00:00.000Z",
    approvedBy: "admin-1",
    version: 1,
    ...overrides
  };
}

function authority(accountId, kind, authorityScope = scope(), overrides = {}) {
  return {
    accountId,
    kind,
    scope: authorityScope,
    assignmentStatus: kind === "campaign_admin" ? undefined : "active",
    independentlyGrantedCapabilities: [],
    enabledFeatureKeys: ["volunteer_management"],
    ...overrides
  };
}

function emptyState(overrides = {}) {
  return {
    invitations: [],
    applications: [],
    assignments: [],
    reportingRelationships: [],
    audit: [],
    notifications: [],
    ...overrides
  };
}

function qualifiedReferrals() {
  return [referral("ref-1", "identity-1"), referral("ref-2", "identity-2"), referral("ref-3", "identity-3")];
}

test("CampaignOS role policy is valid, versioned, fail-closed, and cannot mint administrative capability", () => {
  assert.deepEqual(validateRoleManagementPolicy(CAMPAIGN_OS_ROLE_POLICY), []);
  const unsafe = structuredClone(CAMPAIGN_OS_ROLE_POLICY);
  unsafe.roles[0].capabilities.push("platform_administration");
  assert.ok(validateRoleManagementPolicy(unsafe).includes("operational_role_administrative_capability_forbidden"));
  const unknown = structuredClone(CAMPAIGN_OS_ROLE_POLICY);
  unknown.roles[0].id = "platform_owner";
  assert.ok(validateRoleManagementPolicy(unknown).includes("administrative_role_definition_forbidden"));
});

test("Volunteer eligibility requires complete authoritative profile and three unique qualified referrals", () => {
  const noisyReferrals = [
    referral("ref-1", "identity-1"),
    referral("ref-duplicate", "identity-1"),
    referral("ref-self", "applicant", { referredAccountId: "applicant" }),
    referral("ref-revoked", "identity-2", { revokedAt: now }),
    referral("ref-fraud", "identity-3", { fraudulent: true }),
    referral("ref-cross-campaign", "identity-4", { campaignId: "campaign-2" })
  ];
  const ineligible = evaluateRoleEligibility({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    roleId: "volunteer",
    profile: profile("applicant", { verifiedMobileAt: undefined }),
    scope: scope(),
    referrals: noisyReferrals,
    assignments: []
  });
  assert.equal(ineligible.eligible, false);
  assert.equal(ineligible.profileCompletion.percentage, 80);
  assert.equal(ineligible.qualification.count, 1);
  assert.deepEqual(ineligible.reasons, ["mandatory_profile_incomplete", "qualified_referrals_required"]);

  const eligible = evaluateRoleEligibility({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    roleId: "volunteer",
    profile: profile(),
    scope: scope(),
    referrals: qualifiedReferrals(),
    assignments: []
  });
  assert.equal(eligible.eligible, true);
  assert.equal(eligible.profileCompletion.percentage, 100);
  assert.deepEqual(eligible.qualification.evidenceIds, ["ref-1", "ref-2", "ref-3"]);
});

test("Invitation bypasses only the numerical threshold", () => {
  const missingIdentity = evaluateRoleEligibility({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    roleId: "volunteer",
    profile: profile("applicant", { verifiedMobileAt: undefined }),
    scope: scope(),
    referrals: [],
    assignments: [],
    acceptedInvitation: true
  });
  assert.equal(missingIdentity.qualification.bypassedByInvitation, true);
  assert.equal(missingIdentity.eligible, false);
  assert.ok(missingIdentity.reasons.includes("mandatory_profile_incomplete"));

  const coordinatorWithoutVolunteer = evaluateRoleEligibility({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    roleId: "coordinator",
    profile: profile("applicant", {
      canonicalJurisdictionId: "state-odisha"
    }),
    scope: scope({
      jurisdictionId: "state-odisha",
      jurisdictionPath: ["india", "state-odisha"]
    }),
    referrals: [],
    assignments: [],
    acceptedInvitation: true
  });
  assert.equal(coordinatorWithoutVolunteer.eligible, false);
  assert.ok(coordinatorWithoutVolunteer.reasons.includes("active_volunteer_assignment_required"));
});

test("Permissions deny unknown, cross-scope, inactive, and non-entitled authority", () => {
  const coordinator = authority("coordinator-1", "coordinator", scope({
    jurisdictionId: "state-odisha",
    jurisdictionPath: ["india", "state-odisha"]
  }));
  assert.equal(evaluateRoleCapability({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    actor: coordinator,
    targetScope: scope(),
    capability: "invite_volunteers",
    requiredFeatureKey: "volunteer_management"
  }).allowed, true);
  assert.equal(evaluateRoleCapability({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    actor: coordinator,
    targetScope: scope({ campaignId: "campaign-2" }),
    capability: "invite_volunteers"
  }).reason, "scope_mismatch");
  assert.equal(evaluateRoleCapability({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    actor: { ...coordinator, assignmentStatus: "revoked" },
    targetScope: scope(),
    capability: "invite_volunteers"
  }).reason, "active_assignment_required");
  assert.equal(evaluateRoleCapability({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    actor: coordinator,
    targetScope: scope(),
    capability: "unknown_capability"
  }).allowed, false);
});

test("Approval enforces self, inviter, Volunteer, and higher-authority separation", () => {
  const target = scope();
  assert.equal(canApproveRoleApplication({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    actor: authority("applicant", "coordinator"),
    targetScope: target,
    requestedRole: "volunteer",
    applicantAccountId: "applicant"
  }).reason, "self_approval_denied");
  assert.equal(canApproveRoleApplication({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    actor: authority("inviter", "coordinator"),
    targetScope: target,
    requestedRole: "volunteer",
    applicantAccountId: "applicant",
    inviterAccountId: "inviter"
  }).reason, "inviter_approver_separation_required");
  assert.equal(canApproveRoleApplication({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    actor: authority("volunteer-1", "volunteer"),
    targetScope: target,
    requestedRole: "coordinator",
    applicantAccountId: "applicant"
  }).allowed, false);
  assert.equal(canApproveRoleApplication({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    actor: authority("equal", "coordinator"),
    targetScope: target,
    requestedRole: "coordinator",
    applicantAccountId: "applicant"
  }).reason, "higher_authority_required");
});

test("Volunteer invitation journey remains manual, scoped, audited, and notification-independent", () => {
  const inviter = authority("coordinator-1", "coordinator", scope({
    jurisdictionId: "state-odisha",
    jurisdictionPath: ["india", "state-odisha"]
  }));
  let state = createRoleInvitation({
    state: emptyState(),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    invitationId: "invite-1",
    tokenHash: "sha256-token",
    inviter,
    intendedAccountId: "applicant",
    roleId: "volunteer",
    targetScope: scope(),
    now,
    expiresAt: "2026-12-17T10:00:00.000Z",
    operationId: "op-invite",
    language: "or"
  });
  assert.equal(state.assignments.length, 0);
  assert.equal(state.notifications[0].channel, "in_app");
  assert.throws(() => acceptRoleInvitation({
    state,
    invitationId: "invite-1",
    accountId: "other-account",
    tokenHash: "sha256-token",
    expectedVersion: 1,
    now,
    operationId: "op-bad-accept",
    language: "en"
  }), /role_invitation_recipient_invalid/);
  state = acceptRoleInvitation({
    state,
    invitationId: "invite-1",
    accountId: "applicant",
    tokenHash: "sha256-token",
    expectedVersion: 1,
    now,
    operationId: "op-accept",
    language: "hi"
  });
  state = submitRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-1",
    profile: profile(),
    scope: scope(),
    roleId: "volunteer",
    referrals: [],
    invitationId: "invite-1",
    now,
    operationId: "op-submit",
    language: "en"
  });
  assert.equal(state.assignments.length, 0);
  const application = state.applications[0];
  const reviewer = authority("admin-2", "campaign_admin", scope({
    jurisdictionId: "state-odisha",
    jurisdictionPath: ["india", "state-odisha"]
  }), { independentlyGrantedCapabilities: ["approve_volunteer_applications"] });
  state = decideRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: application.id,
    expectedVersion: 1,
    reviewer,
    decision: "approved",
    reason: "Evidence verified",
    authoritativeProfile: profile(),
    authoritativeReferrals: [],
    assignmentId: "assignment-1",
    now,
    operationId: "op-approve",
    language: "en"
  });
  assert.equal(state.applications[0].status, "approved");
  assert.equal(state.assignments[0].status, "active");
  assert.equal(state.audit.length, 4);
  assert.equal(state.notifications.length, 4);
});

test("Coordinator eligibility requires broader jurisdiction, active Volunteer, and three explicitly reporting active Volunteers", () => {
  const stateScope = scope({
    jurisdictionId: "state-odisha",
    jurisdictionPath: ["india", "state-odisha"]
  });
  const assignments = [
    assignment("own-volunteer", "volunteer", "applicant", scope()),
    assignment("team-1", "volunteer", "team-1", scope(), { reportsToAccountId: "applicant" }),
    assignment("team-2", "volunteer", "team-2", scope(), { reportsToAccountId: "applicant" }),
    assignment("team-3", "volunteer", "team-3", scope(), { reportsToAccountId: "applicant" }),
    assignment("team-revoked", "volunteer", "team-4", scope(), { reportsToAccountId: "applicant", status: "revoked" })
  ];
  const reportingRelationships = assignments.slice(1, 4).map((item, index) => ({
    id: `relationship-${index + 1}`,
    managerAssignmentId: "own-volunteer",
    managerAccountId: "applicant",
    volunteerAssignmentId: item.id,
    volunteerAccountId: item.accountId,
    scope: item.scope,
    status: "active",
    createdAt: now,
    createdBy: "admin-1",
    version: 1
  }));
  const eligible = evaluateRoleEligibility({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    roleId: "coordinator",
    profile: profile("applicant", { canonicalJurisdictionId: "state-odisha" }),
    scope: stateScope,
    referrals: [],
    assignments,
    reportingRelationships
  });
  assert.equal(eligible.eligible, true);
  assert.deepEqual(eligible.qualification.evidenceIds, ["relationship-1", "relationship-2", "relationship-3"]);
  const equalScope = evaluateRoleEligibility({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    roleId: "coordinator",
    profile: profile(),
    scope: scope(),
    referrals: [],
    assignments,
    reportingRelationships
  });
  assert.equal(equalScope.eligible, false);
  assert.ok(equalScope.reasons.includes("active_volunteer_assignment_required"));
});

test("Duplicate active applications, stale decisions, expiry, and rejection cooldown fail closed", () => {
  let state = submitRoleApplication({
    state: emptyState(),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-1",
    profile: profile(),
    scope: scope(),
    roleId: "volunteer",
    referrals: qualifiedReferrals(),
    now,
    operationId: "op-submit",
    language: "en"
  });
  assert.throws(() => submitRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-2",
    profile: profile(),
    scope: scope(),
    roleId: "volunteer",
    referrals: qualifiedReferrals(),
    now,
    operationId: "op-duplicate",
    language: "en"
  }), /role_application_active_duplicate/);
  const reviewer = authority("admin-1", "campaign_admin", scope({
    jurisdictionId: "state-odisha",
    jurisdictionPath: ["india", "state-odisha"]
  }), { independentlyGrantedCapabilities: ["approve_volunteer_applications"] });
  assert.throws(() => decideRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-1",
    expectedVersion: 99,
    reviewer,
    decision: "rejected",
    reason: "Evidence invalid",
    now,
    operationId: "op-stale",
    language: "en"
  }), /role_application_stale/);
  state = decideRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-1",
    expectedVersion: 1,
    reviewer,
    decision: "rejected",
    reason: "Evidence invalid",
    now,
    operationId: "op-reject",
    language: "en"
  });
  assert.throws(() => submitRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-2",
    profile: profile(),
    scope: scope(),
    roleId: "volunteer",
    referrals: qualifiedReferrals(),
    now: "2026-12-11T10:00:00.000Z",
    operationId: "op-cooldown",
    language: "en"
  }), /role_application_rejection_cooldown/);

  const expiredState = submitRoleApplication({
    state: emptyState(),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "expired-application",
    profile: profile(),
    scope: scope(),
    roleId: "volunteer",
    referrals: qualifiedReferrals(),
    now,
    operationId: "op-expired-submit",
    language: "en"
  });
  assert.throws(() => decideRoleApplication({
    state: expiredState,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "expired-application",
    expectedVersion: 1,
    reviewer,
    decision: "rejected",
    reason: "Too late",
    now: "2027-01-10T10:00:00.000Z",
    operationId: "op-expired",
    language: "en"
  }), /role_application_expired/);
  const expired = expireRoleApplication({
    state: expiredState,
    applicationId: "expired-application",
    expectedVersion: 1,
    now: "2027-01-10T10:00:00.000Z",
    operationId: "op-expire-terminal",
    language: "en"
  });
  assert.equal(expired.applications[0].status, "expired");
  assert.equal(expired.audit[1].action, "role.application.expired");
});

test("Withdrawal and revocation are versioned, scoped, audited, and immediately remove active authority", () => {
  let state = submitRoleApplication({
    state: emptyState(),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-1",
    profile: profile(),
    scope: scope(),
    roleId: "volunteer",
    referrals: qualifiedReferrals(),
    now,
    operationId: "op-submit",
    language: "en"
  });
  state = withdrawRoleApplication({
    state,
    applicationId: "application-1",
    applicantAccountId: "applicant",
    expectedVersion: 1,
    reason: "Not ready",
    now,
    operationId: "op-withdraw",
    language: "en"
  });
  assert.equal(state.applications[0].status, "withdrawn");

  const activeAssignment = assignment("assignment-1", "volunteer", "volunteer-1");
  const managerAssignment = assignment("manager-assignment", "coordinator", "coordinator-1", scope({
    jurisdictionId: "state-odisha",
    jurisdictionPath: ["india", "state-odisha"]
  }));
  state = emptyState({ assignments: [activeAssignment, managerAssignment] });
  const coordinator = authority("coordinator-1", "coordinator", scope({
    jurisdictionId: "state-odisha",
    jurisdictionPath: ["india", "state-odisha"]
  }), { assignmentId: managerAssignment.id });
  state = assignVolunteerReportingManager({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    relationshipId: "relationship-1",
    volunteerAssignmentId: activeAssignment.id,
    expectedVolunteerVersion: 1,
    managerAssignmentId: managerAssignment.id,
    expectedManagerVersion: 1,
    actor: authority("admin-1", "campaign_admin", coordinator.scope, {
      independentlyGrantedCapabilities: ["manage_assigned_volunteers"]
    }),
    reason: "Authoritative assignment",
    now,
    operationId: "op-assign-manager"
  });
  state = revokeRoleAssignment({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    assignmentId: "assignment-1",
    expectedVersion: 2,
    actor: coordinator,
    reason: "Scope removed",
    now,
    operationId: "op-revoke",
    language: "en"
  });
  assert.equal(state.assignments[0].status, "revoked");
  assert.equal(state.audit.at(-1).action, "role.assignment.revoked");
  assert.equal(state.notifications[0].kind, "revoked");
  assert.equal(evaluateRoleCapability({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    actor: authority("volunteer-1", "volunteer", scope(), { assignmentStatus: state.assignments[0].status }),
    targetScope: scope(),
    capability: "assigned_campaign_activities"
  }).allowed, false);
});
