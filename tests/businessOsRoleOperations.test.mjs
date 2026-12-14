import assert from "node:assert/strict";
import test from "node:test";
import {
  CAMPAIGN_OS_ROLE_POLICY,
  acceptRoleInvitation,
  createRoleInvitation,
  decideRoleApplication,
  getRoleCommandCenterMetrics,
  planRoleNotifications,
  reconcileLegacyCoordinatorAssignments,
  resubmitRoleApplication,
  submitRoleApplication,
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

function profile(overrides = {}) {
  return {
    accountId: "applicant",
    name: "Asha Das",
    accountActivatedAt: "2026-12-01T00:00:00.000Z",
    verifiedMobileAt: "2026-12-01T00:01:00.000Z",
    canonicalJurisdictionId: "district-khordha",
    consents: { organise_participation: true },
    fields: {},
    ...overrides
  };
}

function referral(id, identity, overrides = {}) {
  return {
    id,
    tenantId: "tenant-1",
    workspaceId: "workspace-1",
    campaignId: "campaign-1",
    jurisdictionId: "district-khordha",
    referrerAccountId: "applicant",
    referredAccountId: `account-${identity}`,
    referredIdentityId: identity,
    direct: true,
    accepted: true,
    active: true,
    authorized: true,
    fraudulent: false,
    stale: false,
    ...overrides
  };
}

function emptyState() {
  return { invitations: [], applications: [], assignments: [], audit: [], notifications: [] };
}

function coordinatorAuthority(accountId = "coordinator-1") {
  return {
    accountId,
    kind: "coordinator",
    assignmentStatus: "active",
    scope: scope({ jurisdictionId: "state-odisha", jurisdictionPath: ["india", "state-odisha"] }),
    independentlyGrantedCapabilities: [],
    enabledFeatureKeys: ["volunteer_management"]
  };
}

function reviewer(accountId = "admin-1") {
  return {
    accountId,
    kind: "campaign_admin",
    scope: scope({ jurisdictionId: "state-odisha", jurisdictionPath: ["india", "state-odisha"] }),
    independentlyGrantedCapabilities: ["approve_volunteer_applications"],
    enabledFeatureKeys: ["volunteer_management"]
  };
}

function qualificationReferrals() {
  return [referral("ref-1", "one"), referral("ref-2", "two"), referral("ref-3", "three")];
}

test("decision-time facts, stale versions, and active-assignment uniqueness prevent duplicate approval", () => {
  let state = submitRoleApplication({
    state: emptyState(),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-1",
    profile: profile(),
    scope: scope(),
    roleId: "volunteer",
    referrals: qualificationReferrals(),
    now,
    operationId: "submit-1",
    language: "en"
  });
  assert.throws(() => decideRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-1",
    expectedVersion: 1,
    reviewer: reviewer(),
    decision: "approved",
    reason: "Approve",
    authoritativeProfile: profile(),
    authoritativeReferrals: [],
    assignmentId: "assignment-1",
    now,
    operationId: "approve-with-stale-evidence",
    language: "en"
  }), /role_application_decision_eligibility_invalid/);

  state = decideRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-1",
    expectedVersion: 1,
    reviewer: reviewer(),
    decision: "approved",
    reason: "Current evidence verified",
    authoritativeProfile: profile(),
    authoritativeReferrals: qualificationReferrals(),
    assignmentId: "assignment-1",
    now,
    operationId: "approve-1",
    language: "en"
  });
  assert.equal(state.assignments.length, 1);
  assert.throws(() => decideRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-1",
    expectedVersion: 1,
    reviewer: reviewer(),
    decision: "approved",
    reason: "Duplicate",
    authoritativeProfile: profile(),
    authoritativeReferrals: qualificationReferrals(),
    assignmentId: "assignment-2",
    now,
    operationId: "approve-duplicate",
    language: "en"
  }), /role_application_stale/);
});

test("accepted invitations are single-use and cannot create roles without approval", () => {
  let state = createRoleInvitation({
    state: emptyState(),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    invitationId: "invite-1",
    tokenHash: "hash-1",
    inviter: coordinatorAuthority(),
    intendedAccountId: "applicant",
    roleId: "volunteer",
    targetScope: scope(),
    now,
    expiresAt: "2026-12-20T10:00:00.000Z",
    operationId: "invite-1",
    language: "en"
  });
  assert.throws(() => createRoleInvitation({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    invitationId: "invite-2",
    tokenHash: "hash-2",
    inviter: coordinatorAuthority(),
    intendedAccountId: "applicant",
    roleId: "volunteer",
    targetScope: scope(),
    now,
    expiresAt: "2026-12-20T10:00:00.000Z",
    operationId: "invite-duplicate",
    language: "en"
  }), /role_invitation_active_duplicate/);
  state = acceptRoleInvitation({
    state,
    invitationId: "invite-1",
    accountId: "applicant",
    tokenHash: "hash-1",
    expectedVersion: 1,
    now,
    operationId: "accept-1",
    language: "en"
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
    operationId: "submit-1",
    language: "en"
  });
  assert.equal(state.assignments.length, 0);
  state = withdrawRoleApplication({
    state,
    applicationId: "application-1",
    applicantAccountId: "applicant",
    expectedVersion: 1,
    reason: "Withdraw",
    now,
    operationId: "withdraw-1",
    language: "en"
  });
  assert.throws(() => submitRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-2",
    profile: profile(),
    scope: scope(),
    roleId: "volunteer",
    referrals: [],
    invitationId: "invite-1",
    now: "2026-12-11T10:00:00.000Z",
    operationId: "reuse-invite",
    language: "en"
  }), /role_application_invitation_invalid/);
});

test("more-information workflow requires fresh eligibility and preserves original expiry", () => {
  let state = submitRoleApplication({
    state: emptyState(),
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-info",
    profile: profile(),
    scope: scope(),
    roleId: "volunteer",
    referrals: qualificationReferrals(),
    now,
    operationId: "submit-info",
    language: "en"
  });
  state = decideRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-info",
    expectedVersion: 1,
    reviewer: reviewer(),
    decision: "more_information_required",
    reason: "Refresh referral evidence",
    now,
    operationId: "request-info",
    language: "en"
  });
  const originalExpiry = state.applications[0].expiresAt;
  assert.throws(() => resubmitRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-info",
    applicantAccountId: "applicant",
    expectedVersion: 2,
    authoritativeProfile: profile(),
    authoritativeReferrals: [],
    now: "2026-12-12T10:00:00.000Z",
    operationId: "resubmit-invalid",
    language: "en"
  }), /role_application_ineligible/);
  state = resubmitRoleApplication({
    state,
    policy: CAMPAIGN_OS_ROLE_POLICY,
    applicationId: "application-info",
    applicantAccountId: "applicant",
    expectedVersion: 2,
    authoritativeProfile: profile(),
    authoritativeReferrals: qualificationReferrals(),
    now: "2026-12-12T10:00:00.000Z",
    operationId: "resubmit-valid",
    language: "en"
  });
  assert.equal(state.applications[0].status, "submitted");
  assert.equal(state.applications[0].expiresAt, originalExpiry);
  assert.equal(state.notifications.at(-1).kind, "application_resubmitted");
});

test("Command Center metrics are campaign-scoped, evidence-derived, SLA-aware, and privacy-suppressed", () => {
  const baseScope = scope();
  const otherScope = scope({ campaignId: "campaign-2" });
  const application = {
    id: "application-1",
    roleId: "volunteer",
    applicantAccountId: "applicant",
    scope: baseScope,
    status: "approved",
    policyId: "campaignos-organise",
    policyVersion: 1,
    eligibilityEvidenceIds: ["ref-1", "ref-2", "ref-3"],
    submittedAt: now,
    reviewDueAt: "2026-12-17T10:00:00.000Z",
    expiresAt: "2027-01-09T10:00:00.000Z",
    reviewedAt: "2026-12-12T10:00:00.000Z",
    version: 2
  };
  const eligibility = {
    eligible: true,
    roleId: "volunteer",
    profileCompletion: { completed: 5, required: 5, percentage: 100, missing: [] },
    qualification: { count: 3, required: 3, bypassedByInvitation: false, evidenceIds: ["ref-1", "ref-2", "ref-3"] },
    reasons: [],
    policyId: "campaignos-organise",
    policyVersion: 1
  };
  const metrics = getRoleCommandCenterMetrics({
    scope: baseScope,
    now: "2026-12-20T10:00:00.000Z",
    eligibility: [
      { accountId: "applicant", scope: baseScope, result: eligibility },
      { accountId: "other", scope: otherScope, result: eligibility }
    ],
    invitations: [],
    applications: [application, { ...application, id: "cross-campaign", scope: otherScope }],
    assignments: [
      {
        id: "assignment-1",
        roleId: "volunteer",
        accountId: "applicant",
        scope: baseScope,
        status: "active",
        origin: "application",
        approvedAt: now,
        approvedBy: "admin-1",
        version: 1
      }
    ],
    minimumCohortSize: 3,
    historicalCoverageStartedAt: "2026-12-10T00:00:00.000Z"
  });
  assert.equal(metrics.applications, 1);
  assert.equal(metrics.approvals, 1);
  assert.equal(metrics.activeVolunteers, 1);
  assert.equal(metrics.referralQualification, 3);
  assert.equal(metrics.reviewSla.percentageWithinSla, 100);
  assert.deepEqual(metrics.sensitiveBreakdown, { suppressed: true, reason: "small_cohort" });
  assert.equal(metrics.historicalCoverage.complete, false);
});

test("Notification planning is idempotent, consent-aware, and keeps paid channels disabled", () => {
  const policy = structuredClone(CAMPAIGN_OS_ROLE_POLICY);
  policy.notifications.enabledChannels = ["in_app", "email", "sms", "whatsapp"];
  const events = planRoleNotifications({
    policy,
    eventId: "event-1",
    kind: "approved",
    recipientAccountId: "applicant",
    language: "hi",
    consentedChannels: ["email", "sms", "whatsapp"],
    createdAt: now,
    applicationId: "application-1"
  });
  assert.deepEqual(events.map((event) => event.channel), ["in_app", "email"]);
  assert.equal(new Set(events.map((event) => event.idempotencyKey)).size, 2);
});

test("Legacy reconciliation preserves known assignments and quarantines ambiguous mappings", () => {
  const existing = {
    id: "existing-1",
    roleId: "coordinator",
    accountId: "known-account",
    scope: scope(),
    status: "active",
    origin: "legacy",
    approvedAt: "2026-01-01T00:00:00.000Z",
    approvedBy: "legacy-origin-no-historical-approval",
    version: 1
  };
  const result = reconcileLegacyCoordinatorAssignments({
    records: [
      {
        sourceId: "known-source",
        accountId: "known-account",
        tenantId: "tenant-1",
        workspaceId: "workspace-1",
        campaignId: "campaign-1",
        jurisdictionId: "district-khordha",
        jurisdictionPath: ["india", "state-odisha", "district-khordha"],
        status: "active",
        createdAt: "2026-01-01T00:00:00.000Z"
      },
      {
        sourceId: "new-source",
        accountId: "new-account",
        tenantId: "tenant-1",
        workspaceId: "workspace-1",
        campaignId: "campaign-1",
        jurisdictionId: "district-khordha",
        jurisdictionPath: ["india", "state-odisha", "district-khordha"],
        status: "active",
        createdAt: "2026-01-02T00:00:00.000Z"
      },
      { sourceId: "ambiguous", status: "unknown" }
    ],
    existingAssignments: [existing],
    reconciledAt: now
  });
  assert.deepEqual(result.summary, { inspected: 3, generated: 1, preserved: 1, quarantined: 1 });
  assert.deepEqual(result.preservedAssignmentIds, ["existing-1"]);
  assert.equal(result.generatedAssignments[0].origin, "legacy");
  assert.equal(result.generatedAssignments[0].approvedBy, "legacy-origin-no-historical-approval");
  assert.ok(result.quarantine[0].reasons.includes("canonical_scope_mapping_required"));
});
