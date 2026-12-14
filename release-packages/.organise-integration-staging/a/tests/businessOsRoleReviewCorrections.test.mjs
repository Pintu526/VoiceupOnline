import assert from "node:assert/strict";
import test from "node:test";
import {
  CAMPAIGN_OS_ROLE_POLICY,
  assignVolunteerReportingManager,
  decideRoleApplication,
  evaluateRoleEligibility,
  revalidateEligibility,
  resubmitRoleApplication,
  revokeRoleAssignment,
  submitRoleApplication,
  validateRoleManagementPolicy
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

function profile(overrides = {}) {
  return {
    accountId: "applicant",
    name: "Asha Das",
    accountActivatedAt: now,
    verifiedMobileAt: now,
    canonicalJurisdictionId: "state-odisha",
    consents: { organise_participation: true },
    fields: {},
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
    approvedAt: now,
    approvedBy: "admin-1",
    version: 1,
    ...overrides
  };
}

function emptyState(assignments = []) {
  return { invitations: [], applications: [], assignments, reportingRelationships: [], audit: [], notifications: [] };
}

function admin(capabilities, adminScope = scope({
  jurisdictionId: "state-odisha",
  jurisdictionPath: ["india", "state-odisha"]
})) {
  return {
    accountId: "admin-1",
    kind: "campaign_admin",
    scope: adminScope,
    independentlyGrantedCapabilities: capabilities,
    enabledFeatureKeys: ["volunteer_management"]
  };
}

function relationship(id, manager, volunteer, overrides = {}) {
  return {
    id,
    managerAssignmentId: manager.id,
    managerAccountId: manager.accountId,
    volunteerAssignmentId: volunteer.id,
    volunteerAccountId: volunteer.accountId,
    scope: volunteer.scope,
    status: "active",
    createdAt: now,
    createdBy: "admin-1",
    version: 1,
    ...overrides
  };
}

test("ORG-01 coordinator cannot revoke a geographically contained but unassigned Volunteer", () => {
  const volunteer = assignment("volunteer-assignment", "volunteer", "volunteer-1");
  const coordinator = {
    accountId: "coordinator-1",
    kind: "coordinator",
    assignmentStatus: "active",
    scope: scope({ jurisdictionId: "state-odisha", jurisdictionPath: ["india", "state-odisha"] }),
    independentlyGrantedCapabilities: [],
    enabledFeatureKeys: ["volunteer_management"]
  };
  assert.throws(() => revokeRoleAssignment({
    state: emptyState([volunteer]),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    assignmentId: volunteer.id,
    expectedVersion: 1,
    actor: coordinator,
    reason: "Not assigned to this coordinator",
    now,
    operationId: "org-01",
    language: "en"
  }), /assigned_volunteer_relationship_required/);
});

test("ORG-03 applicant's own self-reporting assignment never counts as a qualified Volunteer", () => {
  const stateScope = scope({ jurisdictionId: "state-odisha", jurisdictionPath: ["india", "state-odisha"] });
  const assignments = [
    assignment("own", "volunteer", "applicant", scope(), { reportsToAccountId: "applicant" }),
    assignment("team-1", "volunteer", "team-1", scope(), { reportsToAccountId: "applicant" }),
    assignment("team-2", "volunteer", "team-2", scope(), { reportsToAccountId: "applicant" })
  ];
  const reportingRelationships = [
    relationship("self", assignments[0], assignments[0]),
    relationship("team-rel-1", assignments[0], assignments[1]),
    relationship("team-rel-2", assignments[0], assignments[2])
  ];
  const result = evaluateRoleEligibility({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    roleId: "coordinator",
    profile: profile(),
    scope: stateScope,
    referrals: [],
    assignments,
    reportingRelationships
  });
  assert.equal(result.qualification.count, 2);
  assert.equal(result.eligible, false);
});

test("ORG-01 authoritative relationship grants assigned-Volunteer authority while Campaign Admin remains independent", () => {
  const volunteer = assignment("volunteer-assignment", "volunteer", "volunteer-1");
  const manager = assignment("manager-assignment", "coordinator", "coordinator-1", scope({
    jurisdictionId: "state-odisha",
    jurisdictionPath: ["india", "state-odisha"]
  }));
  const coordinator = {
    accountId: manager.accountId,
    kind: "coordinator",
    assignmentId: manager.id,
    assignmentStatus: "active",
    scope: manager.scope,
    independentlyGrantedCapabilities: [],
    enabledFeatureKeys: ["volunteer_management"]
  };
  let state = emptyState([volunteer, manager]);
  state = assignVolunteerReportingManager({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    relationshipId: "relationship-1",
    volunteerAssignmentId: volunteer.id,
    expectedVolunteerVersion: 1,
    managerAssignmentId: manager.id,
    expectedManagerVersion: 1,
    actor: admin(["manage_assigned_volunteers"]),
    reason: "Verified organisational assignment",
    now,
    operationId: "assign-1"
  });
  assert.equal(state.assignments[0].reportsToAccountId, manager.accountId);
  state = revokeRoleAssignment({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    assignmentId: volunteer.id,
    expectedVersion: 2,
    actor: coordinator,
    reason: "Assignment ended",
    now,
    operationId: "revoke-assigned",
    language: "en"
  });
  assert.equal(state.assignments[0].status, "revoked");

  const independent = assignment("independent", "volunteer", "volunteer-2");
  const adminRevoked = revokeRoleAssignment({
    state: emptyState([independent]),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    assignmentId: independent.id,
    expectedVersion: 1,
    actor: admin(["manage_assigned_volunteers"]),
    reason: "Campaign administration decision",
    now,
    operationId: "admin-revoke",
    language: "en"
  });
  assert.equal(adminRevoked.assignments[0].status, "revoked");
});

test("ORG-02 authoritative assignment rejects self-reference, unauthorized selection, and hierarchy cycles", () => {
  const first = assignment("first", "volunteer", "first-account");
  const second = assignment("second", "volunteer", "second-account");
  const base = emptyState([first, second]);
  assert.throws(() => assignVolunteerReportingManager({
    state: base,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    relationshipId: "self",
    volunteerAssignmentId: first.id,
    expectedVolunteerVersion: 1,
    managerAssignmentId: first.id,
    expectedManagerVersion: 1,
    actor: admin(["manage_assigned_volunteers"]),
    reason: "Invalid",
    now,
    operationId: "self"
  }), /role_reporting_self_reference_denied/);
  assert.throws(() => assignVolunteerReportingManager({
    state: base,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    relationshipId: "unauthorized",
    volunteerAssignmentId: first.id,
    expectedVolunteerVersion: 1,
    managerAssignmentId: second.id,
    expectedManagerVersion: 1,
    actor: { ...admin([]), kind: "coordinator", assignmentStatus: "active" },
    reason: "Undefined selection route",
    now,
    operationId: "unauthorized"
  }), /role_reporting_manager_selection_policy_required/);
  const oneWay = assignVolunteerReportingManager({
    state: base,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    relationshipId: "first-to-second",
    volunteerAssignmentId: first.id,
    expectedVolunteerVersion: 1,
    managerAssignmentId: second.id,
    expectedManagerVersion: 1,
    actor: admin(["manage_assigned_volunteers"]),
    reason: "Verified",
    now,
    operationId: "one-way"
  });
  assert.throws(() => assignVolunteerReportingManager({
    state: oneWay,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    relationshipId: "second-to-first",
    volunteerAssignmentId: second.id,
    expectedVolunteerVersion: 1,
    managerAssignmentId: first.id,
    expectedManagerVersion: 2,
    actor: admin(["manage_assigned_volunteers"]),
    reason: "Would cycle",
    now,
    operationId: "cycle"
  }), /role_reporting_hierarchy_cycle/);
});

test("ORG-04 accepted invitation without application consumption binding cannot bypass qualification", () => {
  const application = {
    id: "application-1",
    roleId: "volunteer",
    applicantAccountId: "applicant",
    scope: scope(),
    status: "submitted",
    policyId: CAMPAIGN_OS_ROLE_POLICY.policyId,
    policyVersion: CAMPAIGN_OS_ROLE_POLICY.version,
    invitationId: "invite-1",
    inviterAccountId: "coordinator-1",
    eligibilityEvidenceIds: [],
    submittedAt: now,
    reviewDueAt: "2026-12-17T10:00:00.000Z",
    expiresAt: "2027-01-09T10:00:00.000Z",
    version: 1
  };
  const invitation = {
    id: "invite-1",
    roleId: "volunteer",
    inviterAccountId: "coordinator-1",
    intendedAccountId: "applicant",
    tokenHash: "hash",
    scope: scope(),
    status: "accepted",
    policyId: CAMPAIGN_OS_ROLE_POLICY.policyId,
    policyVersion: CAMPAIGN_OS_ROLE_POLICY.version,
    createdAt: "2026-12-09T10:00:00.000Z",
    acceptedAt: now,
    expiresAt: "2026-12-20T10:00:00.000Z",
    version: 2
  };
  const result = revalidateEligibility({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    application,
    profile: profile({ canonicalJurisdictionId: "district-khordha" }),
    referrals: [],
    assignments: [],
    invitation
  });
  assert.equal(result.qualification.bypassedByInvitation, false);
  assert.equal(result.eligible, false);
});

test("ORG-04 submission and decision revalidate exact recipient, scope, policy, and application consumption binding", () => {
  const accepted = {
    id: "invite-bound",
    roleId: "volunteer",
    inviterAccountId: "coordinator-1",
    intendedAccountId: "applicant",
    tokenHash: "hash",
    scope: scope(),
    status: "accepted",
    policyId: CAMPAIGN_OS_ROLE_POLICY.policyId,
    policyVersion: CAMPAIGN_OS_ROLE_POLICY.version,
    createdAt: "2026-12-01T10:00:00.000Z",
    acceptedAt: "2026-12-02T10:00:00.000Z",
    expiresAt: "2026-12-03T10:00:00.000Z",
    version: 2
  };
  assert.throws(() => submitRoleApplication({
    state: { ...emptyState(), invitations: [{ ...accepted, policyVersion: 99 }] },
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "invalid-policy",
    profile: profile({ canonicalJurisdictionId: "district-khordha" }),
    scope: scope(),
    roleId: "volunteer",
    referrals: [],
    invitationId: accepted.id,
    now,
    operationId: "invalid-policy",
    language: "en"
  }), /invitation_policy_invalid/);

  let state = submitRoleApplication({
    state: { ...emptyState(), invitations: [accepted] },
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-bound",
    profile: profile({ canonicalJurisdictionId: "district-khordha" }),
    scope: scope(),
    roleId: "volunteer",
    referrals: [],
    invitationId: accepted.id,
    now,
    operationId: "bound-submit",
    language: "en"
  });
  assert.equal(state.invitations[0].consumedByApplicationId, "application-bound");
  const afterAcceptedExpiry = revalidateEligibility({
    policy: CAMPAIGN_OS_ROLE_POLICY,
    application: state.applications[0],
    profile: profile({ canonicalJurisdictionId: "district-khordha" }),
    referrals: [],
    assignments: [],
    invitation: state.invitations[0]
  });
  assert.equal(afterAcceptedExpiry.eligible, true);
  assert.equal(afterAcceptedExpiry.qualification.bypassedByInvitation, true);

  const validState = state;
  state = { ...validState, invitations: [{ ...validState.invitations[0], consumedByApplicationId: "other-application" }] };
  assert.throws(() => decideRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-bound",
    expectedVersion: 1,
    reviewer: admin(["approve_volunteer_applications"]),
    decision: "approved",
    reason: "Should fail binding",
    authoritativeProfile: profile({ canonicalJurisdictionId: "district-khordha" }),
    authoritativeReferrals: [],
    assignmentId: "assignment-bound",
    now,
    operationId: "invalid-binding-decision",
    language: "en"
  }), /role_application_decision_eligibility_invalid/);

  let resubmissionState = decideRoleApplication({
    state: validState,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-bound",
    expectedVersion: 1,
    reviewer: admin(["approve_volunteer_applications"]),
    decision: "more_information_required",
    reason: "Refresh profile evidence",
    now,
    operationId: "request-information",
    language: "en"
  });
  resubmissionState = {
    ...resubmissionState,
    invitations: [{ ...resubmissionState.invitations[0], consumedByApplicationId: "other-application" }]
  };
  assert.throws(() => resubmitRoleApplication({
    state: resubmissionState,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-bound",
    applicantAccountId: "applicant",
    expectedVersion: 2,
    authoritativeProfile: profile({ canonicalJurisdictionId: "district-khordha" }),
    authoritativeReferrals: [],
    now,
    operationId: "invalid-binding-resubmit",
    language: "en"
  }), /invitation_binding_invalid/);
});

test("ORG-03 complete Volunteer-to-Coordinator journey uses authoritative hierarchy facts", () => {
  const stateScope = scope({ jurisdictionId: "state-odisha", jurisdictionPath: ["india", "state-odisha"] });
  const manager = assignment("manager-volunteer", "volunteer", "applicant");
  const volunteers = [1, 2, 3].map((index) => assignment(`volunteer-${index}`, "volunteer", `team-${index}`));
  let state = emptyState([manager, ...volunteers]);
  for (const [index, volunteer] of volunteers.entries()) {
    state = assignVolunteerReportingManager({
      state,
      policy: CAMPAIGN_OS_ROLE_POLICY,
      relationshipId: `relationship-${index + 1}`,
      volunteerAssignmentId: volunteer.id,
      expectedVolunteerVersion: 1,
      managerAssignmentId: manager.id,
      expectedManagerVersion: 1,
      actor: admin(["manage_assigned_volunteers"]),
      reason: "Verified reporting line",
      now,
      operationId: `relationship-${index + 1}`
    });
  }
  state = submitRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "coordinator-application",
    profile: profile({ canonicalJurisdictionId: "state-odisha" }),
    scope: stateScope,
    roleId: "coordinator",
    referrals: [],
    now,
    operationId: "coordinator-submit",
    language: "or"
  });
  state = decideRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "coordinator-application",
    expectedVersion: 1,
    reviewer: admin(["approve_coordinator_applications"]),
    decision: "approved",
    reason: "Hierarchy evidence verified",
    authoritativeProfile: profile({ canonicalJurisdictionId: "state-odisha" }),
    authoritativeReferrals: [],
    assignmentId: "coordinator-assignment",
    now,
    operationId: "coordinator-approve",
    language: "hi"
  });
  assert.equal(state.applications.at(-1).status, "approved");
  assert.equal(state.assignments.at(-1).roleId, "coordinator");
  assert.deepEqual(state.applications.at(-1).eligibilityEvidenceIds, [
    "relationship-1",
    "relationship-2",
    "relationship-3"
  ]);
});

test("ORG-06 future multi-approval configuration remains explicitly fail-closed", () => {
  const policy = structuredClone(CAMPAIGN_OS_ROLE_POLICY);
  policy.approval.requiredApprovals = 2;
  assert.ok(validateRoleManagementPolicy(policy).includes("multi_approval_not_implemented"));
});
