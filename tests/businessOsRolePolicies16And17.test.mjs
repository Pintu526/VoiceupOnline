import assert from "node:assert/strict";
import test from "node:test";
import {
  CAMPAIGN_OS_ROLE_POLICY,
  acceptRoleInvitation,
  assignVolunteerReportingManager,
  createRoleInvitation,
  decideRoleApplication,
  decideVolunteerReportingAssignment,
  requestVolunteerReportingAssignment,
  revokeRoleInvitation,
  submitRoleApplication
} from "../src/businessOs/roles/index.ts";

const day = 86_400_000;
const iso = (value) => new Date(value).toISOString();
const baseTime = Date.parse("2026-12-10T10:00:00.000Z");

function scope(path = ["india", "odisha", "khordha"], overrides = {}) {
  return {
    tenantId: "tenant-1",
    workspaceId: "workspace-1",
    campaignId: "campaign-1",
    jurisdictionId: path.at(-1),
    jurisdictionPath: path,
    ...overrides
  };
}

function assignment(id, roleId, accountId, assignmentScope, overrides = {}) {
  return {
    id,
    roleId,
    accountId,
    scope: assignmentScope,
    status: "active",
    origin: "application",
    approvedAt: iso(baseTime - day),
    approvedBy: "admin-origin",
    version: 1,
    ...overrides
  };
}

function authority(assignmentRow, kind = assignmentRow.roleId) {
  return {
    accountId: assignmentRow.accountId,
    kind,
    assignmentId: assignmentRow.id,
    assignmentStatus: assignmentRow.status,
    scope: assignmentRow.scope,
    independentlyGrantedCapabilities: [],
    enabledFeatureKeys: ["volunteer_management"]
  };
}

function admin(capabilities, adminScope = scope(["india", "odisha"])) {
  return {
    accountId: "admin-reviewer",
    kind: "campaign_admin",
    scope: adminScope,
    independentlyGrantedCapabilities: capabilities,
    enabledFeatureKeys: ["volunteer_management"]
  };
}

function state(assignments = []) {
  return {
    invitations: [],
    applications: [],
    assignments,
    reportingRelationships: [],
    reportingAssignmentProposals: [],
    audit: [],
    notifications: []
  };
}

function profile() {
  return {
    accountId: "applicant",
    name: "Asha Das",
    accountActivatedAt: iso(baseTime - day),
    verifiedMobileAt: iso(baseTime - day),
    canonicalJurisdictionId: "khordha",
    consents: { organise_participation: true },
    fields: {}
  };
}

test("Policy 16 Coordinator request creates no authority until independent Campaign Admin approval", () => {
  const manager = assignment("manager", "coordinator", "coordinator-1", scope(["india", "odisha"]));
  const volunteer = assignment("volunteer", "volunteer", "volunteer-1", scope());
  let current = requestVolunteerReportingAssignment({
    state: state([manager, volunteer]),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    proposalId: "proposal-1",
    volunteerAssignmentId: volunteer.id,
    proposedManagerAssignmentId: manager.id,
    requester: authority(manager),
    reason: "Request assignment",
    now: iso(baseTime),
    operationId: "proposal-1"
  });
  assert.equal(current.reportingAssignmentProposals[0].kind, "coordinator_assignment_request");
  assert.equal(current.reportingRelationships.length, 0);
  assert.throws(() => decideVolunteerReportingAssignment({
    state: current,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    proposalId: "proposal-1",
    expectedProposalVersion: 1,
    expectedVolunteerVersion: 1,
    expectedManagerVersion: 1,
    relationshipId: "relationship-1",
    reviewer: authority(manager),
    decision: "approved",
    reason: "Self approve",
    now: iso(baseTime),
    operationId: "bad-approval"
  }), /independent_approval_required/);
  current = decideVolunteerReportingAssignment({
    state: current,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    proposalId: "proposal-1",
    expectedProposalVersion: 1,
    expectedVolunteerVersion: 1,
    expectedManagerVersion: 1,
    relationshipId: "relationship-1",
    reviewer: admin(["manage_assigned_volunteers"]),
    decision: "approved",
    reason: "Independent scope and assignment verified",
    now: iso(baseTime),
    operationId: "approve-proposal"
  });
  assert.equal(current.reportingAssignmentProposals[0].status, "approved");
  assert.equal(current.assignments.find((item) => item.id === volunteer.id).reportsToAccountId, manager.accountId);
});

test("Policy 16 higher Coordinator proposal, Volunteer reassignment request, and applicant denial are explicit", () => {
  const higher = assignment("higher", "coordinator", "higher-1", scope(["india"]));
  const manager = assignment("manager", "coordinator", "manager-1", scope(["india", "odisha"]));
  const replacement = assignment("replacement", "coordinator", "manager-2", scope(["india", "odisha"]));
  const volunteer = assignment("volunteer", "volunteer", "volunteer-1", scope());
  let current = requestVolunteerReportingAssignment({
    state: state([higher, manager, replacement, volunteer]),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    proposalId: "higher-proposal",
    volunteerAssignmentId: volunteer.id,
    proposedManagerAssignmentId: manager.id,
    requester: authority(higher),
    reason: "Higher-level proposal",
    now: iso(baseTime),
    operationId: "higher-proposal"
  });
  assert.equal(current.reportingAssignmentProposals[0].kind, "higher_coordinator_proposal");
  current = decideVolunteerReportingAssignment({
    state: current,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    proposalId: "higher-proposal",
    expectedProposalVersion: 1,
    expectedVolunteerVersion: 1,
    expectedManagerVersion: 1,
    relationshipId: "relationship-original",
    reviewer: admin(["manage_assigned_volunteers"], scope(["india"])),
    decision: "approved",
    reason: "Verified",
    now: iso(baseTime),
    operationId: "approve-higher"
  });
  current = requestVolunteerReportingAssignment({
    state: current,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    proposalId: "volunteer-reassignment",
    volunteerAssignmentId: volunteer.id,
    proposedManagerAssignmentId: replacement.id,
    requester: authority(current.assignments.find((item) => item.id === volunteer.id)),
    reason: "Request reassignment",
    now: iso(baseTime + day),
    operationId: "volunteer-request"
  });
  assert.equal(current.reportingAssignmentProposals.at(-1).kind, "volunteer_reassignment_request");
  assert.throws(() => requestVolunteerReportingAssignment({
    state: current,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    proposalId: "applicant-selection",
    volunteerAssignmentId: volunteer.id,
    proposedManagerAssignmentId: replacement.id,
    requester: { ...authority(replacement, "applicant"), accountId: "applicant" },
    reason: "Applicant selects authority",
    now: iso(baseTime),
    operationId: "applicant-selection"
  }), /assignment_not_found|requester_not_authorized/);
});

test("Policy 16 rejects a reporting manager without Volunteer-management capability", () => {
  const higher = assignment("higher-capability", "coordinator", "higher-capability", scope(["india"]));
  const volunteer = assignment("volunteer-capability", "volunteer", "volunteer-capability", scope());
  const incapableManager = assignment(
    "incapable-manager",
    "volunteer",
    "incapable-manager",
    scope(["india", "odisha"])
  );
  assert.throws(() => requestVolunteerReportingAssignment({
    state: state([higher, volunteer, incapableManager]),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    proposalId: "incapable-manager-proposal",
    volunteerAssignmentId: volunteer.id,
    proposedManagerAssignmentId: incapableManager.id,
    requester: authority(higher),
    reason: "Invalid manager role",
    now: iso(baseTime),
    operationId: "incapable-manager-proposal"
  }), /role_reporting_manager_capability_required/);
});

test("Policy 16 rejects self, cross-jurisdiction, hierarchy cycles, and stale concurrent decisions", () => {
  const managerA = assignment("manager-a", "coordinator", "manager-a", scope(["india", "odisha"]));
  const managerB = assignment("manager-b", "coordinator", "manager-b", scope(["india", "odisha"]));
  const volunteer = assignment("volunteer", "volunteer", "volunteer-1", scope());
  assert.throws(() => requestVolunteerReportingAssignment({
    state: state([managerA, volunteer]), policy: CAMPAIGN_OS_ROLE_POLICY, proposalId: "self",
    volunteerAssignmentId: volunteer.id, proposedManagerAssignmentId: volunteer.id,
    requester: authority(volunteer), reason: "Self", now: iso(baseTime), operationId: "self"
  }), /self_reference_denied/);
  const foreign = assignment("foreign", "coordinator", "foreign", scope(["india", "gujarat"]));
  assert.throws(() => requestVolunteerReportingAssignment({
    state: state([managerA, foreign, volunteer]), policy: CAMPAIGN_OS_ROLE_POLICY, proposalId: "foreign",
    volunteerAssignmentId: volunteer.id, proposedManagerAssignmentId: foreign.id,
    requester: authority(managerA), reason: "Cross jurisdiction", now: iso(baseTime), operationId: "foreign"
  }), /role_reporting_scope_invalid/);

  let current = state([managerA, managerB, volunteer]);
  for (const [id, manager] of [["proposal-a", managerA], ["proposal-b", managerB]]) {
    current = requestVolunteerReportingAssignment({
      state: current, policy: CAMPAIGN_OS_ROLE_POLICY, proposalId: id,
      volunteerAssignmentId: volunteer.id, proposedManagerAssignmentId: manager.id,
      requester: authority(manager), reason: "Concurrent request", now: iso(baseTime), operationId: id
    });
  }
  current = decideVolunteerReportingAssignment({
    state: current, policy: CAMPAIGN_OS_ROLE_POLICY, proposalId: "proposal-a",
    expectedProposalVersion: 1, expectedVolunteerVersion: 1, expectedManagerVersion: 1,
    relationshipId: "relationship-a", reviewer: admin(["manage_assigned_volunteers"]),
    decision: "approved", reason: "First decision", now: iso(baseTime), operationId: "approve-a"
  });
  assert.throws(() => decideVolunteerReportingAssignment({
    state: current, policy: CAMPAIGN_OS_ROLE_POLICY, proposalId: "proposal-b",
    expectedProposalVersion: 1, expectedVolunteerVersion: 1, expectedManagerVersion: 1,
    relationshipId: "relationship-b", reviewer: admin(["manage_assigned_volunteers"]),
    decision: "approved", reason: "Stale concurrent decision", now: iso(baseTime), operationId: "approve-b"
  }), /role_reporting_assignment_stale/);

  const first = assignment("first-volunteer", "volunteer", "first", scope());
  const firstManager = assignment("first-manager", "coordinator", "first", scope(["india", "odisha"]));
  const second = assignment("second-volunteer", "volunteer", "second", scope());
  const secondManager = assignment("second-manager", "coordinator", "second", scope(["india", "odisha"]));
  const oneWay = assignVolunteerReportingManager({
    state: state([first, firstManager, second, secondManager]), policy: CAMPAIGN_OS_ROLE_POLICY, relationshipId: "first-to-second",
    volunteerAssignmentId: first.id, expectedVolunteerVersion: 1,
    managerAssignmentId: secondManager.id, expectedManagerVersion: 1,
    actor: admin(["manage_assigned_volunteers"]), reason: "First edge", now: iso(baseTime), operationId: "first-edge"
  });
  assert.throws(() => assignVolunteerReportingManager({
    state: oneWay, policy: CAMPAIGN_OS_ROLE_POLICY, relationshipId: "second-to-first",
    volunteerAssignmentId: second.id, expectedVolunteerVersion: 1,
    managerAssignmentId: firstManager.id, expectedManagerVersion: 1,
    actor: admin(["manage_assigned_volunteers"]), reason: "Cycle", now: iso(baseTime), operationId: "cycle"
  }), /hierarchy_cycle/);
});

function acceptedInvitationState({ acceptedAt, expiresAt }) {
  const inviterAssignment = assignment("inviter", "coordinator", "inviter", scope(["india", "odisha"]));
  let current = createRoleInvitation({
    state: state([inviterAssignment]), policy: CAMPAIGN_OS_ROLE_POLICY,
    invitationId: "invitation-1", tokenHash: "hash-1", inviter: authority(inviterAssignment),
    intendedAccountId: "applicant", roleId: "volunteer", targetScope: scope(),
    now: iso(Date.parse(acceptedAt) - day), expiresAt, operationId: "create-invite", language: "en"
  });
  return acceptRoleInvitation({
    state: current, invitationId: "invitation-1", accountId: "applicant", tokenHash: "hash-1",
    expectedVersion: 1, now: acceptedAt, operationId: "accept-invite", language: "en"
  });
}

test("Policy 17 requires acceptance before expiry and submission within 30 days", () => {
  const acceptedAt = iso(baseTime);
  const expiresAt = iso(baseTime + day);
  const accepted = acceptedInvitationState({ acceptedAt, expiresAt });
  assert.throws(() => submitRoleApplication({
    state: accepted, policy: CAMPAIGN_OS_ROLE_POLICY, applicationId: "late-application",
    profile: profile(), scope: scope(), roleId: "volunteer", referrals: [], invitationId: "invitation-1",
    now: iso(baseTime + 31 * day), operationId: "late-submit", language: "en"
  }), /invitation_submission_window_expired/);

  const pending = createRoleInvitation({
    state: state([assignment("inviter", "coordinator", "inviter", scope(["india", "odisha"]))]),
    policy: CAMPAIGN_OS_ROLE_POLICY, invitationId: "expired-invite", tokenHash: "expired-hash",
    inviter: authority(assignment("inviter", "coordinator", "inviter", scope(["india", "odisha"]))),
    intendedAccountId: "applicant", roleId: "volunteer", targetScope: scope(),
    now: iso(baseTime), expiresAt: iso(baseTime + day), operationId: "expired-create", language: "en"
  });
  assert.throws(() => acceptRoleInvitation({
    state: pending, invitationId: "expired-invite", accountId: "applicant", tokenHash: "expired-hash",
    expectedVersion: 1, now: iso(baseTime + day), operationId: "expired-accept", language: "en"
  }), /role_invitation_expired/);
});

test("Policy 17 preserves a valid submitted application after original invitation expiry but enforces application expiry", () => {
  const acceptedAt = iso(baseTime);
  let current = acceptedInvitationState({ acceptedAt, expiresAt: iso(baseTime + day) });
  current = submitRoleApplication({
    state: current, policy: CAMPAIGN_OS_ROLE_POLICY, applicationId: "application-1",
    profile: profile(), scope: scope(), roleId: "volunteer", referrals: [], invitationId: "invitation-1",
    now: iso(baseTime + 20 * day), operationId: "submit-valid", language: "hi"
  });
  current = decideRoleApplication({
    state: current, policy: CAMPAIGN_OS_ROLE_POLICY, applicationId: "application-1", expectedVersion: 1,
    reviewer: admin(["approve_volunteer_applications"]), decision: "approved", reason: "Current facts valid",
    authoritativeProfile: profile(), authoritativeReferrals: [], assignmentId: "approved-assignment",
    now: iso(baseTime + 25 * day), operationId: "approve-valid", language: "or"
  });
  assert.equal(current.applications[0].status, "approved");

  let expiring = acceptedInvitationState({ acceptedAt, expiresAt: iso(baseTime + day) });
  expiring = submitRoleApplication({
    state: expiring, policy: CAMPAIGN_OS_ROLE_POLICY, applicationId: "application-expiring",
    profile: profile(), scope: scope(), roleId: "volunteer", referrals: [], invitationId: "invitation-1",
    now: iso(baseTime + 20 * day), operationId: "submit-expiring", language: "en"
  });
  assert.throws(() => decideRoleApplication({
    state: expiring, policy: CAMPAIGN_OS_ROLE_POLICY, applicationId: "application-expiring", expectedVersion: 1,
    reviewer: admin(["approve_volunteer_applications"]), decision: "approved", reason: "Too late",
    authoritativeProfile: profile(), authoritativeReferrals: [], assignmentId: "late-assignment",
    now: iso(baseTime + 51 * day), operationId: "late-decision", language: "en"
  }), /role_application_expired/);
});

test("Policy 17 revocation invalidates the bound application and replay remains denied", () => {
  let current = acceptedInvitationState({ acceptedAt: iso(baseTime), expiresAt: iso(baseTime + day) });
  current = submitRoleApplication({
    state: current, policy: CAMPAIGN_OS_ROLE_POLICY, applicationId: "application-1",
    profile: profile(), scope: scope(), roleId: "volunteer", referrals: [], invitationId: "invitation-1",
    now: iso(baseTime + day), operationId: "submit", language: "en"
  });
  assert.throws(() => submitRoleApplication({
    state: current, policy: CAMPAIGN_OS_ROLE_POLICY, applicationId: "application-2",
    profile: profile(), scope: scope(), roleId: "volunteer", referrals: [], invitationId: "invitation-1",
    now: iso(baseTime + 2 * day), operationId: "replay", language: "en"
  }), /active_duplicate|invitation_already_consumed/);
  current = revokeRoleInvitation({
    state: current, policy: CAMPAIGN_OS_ROLE_POLICY, invitationId: "invitation-1", expectedVersion: 3,
    actor: admin(["manage_assigned_volunteers"]), reason: "Identity assurance changed",
    now: iso(baseTime + 2 * day), operationId: "revoke-invitation", language: "en"
  });
  assert.throws(() => decideRoleApplication({
    state: current, policy: CAMPAIGN_OS_ROLE_POLICY, applicationId: "application-1", expectedVersion: 1,
    reviewer: admin(["approve_volunteer_applications"]), decision: "approved", reason: "Must revalidate",
    authoritativeProfile: profile(), authoritativeReferrals: [], assignmentId: "assignment-1",
    now: iso(baseTime + 3 * day), operationId: "approve-revoked", language: "en"
  }), /role_application_decision_eligibility_invalid/);
});
