import test from "node:test";
import assert from "node:assert/strict";
import {
  canInviteToJurisdiction,
  evaluateCoordinatorEligibility,
  evaluateVolunteerEligibility,
  reviewOrganizeApplication
} from "../src/organize/advancement.ts";

const jurisdiction = {
  id: "district-khordha",
  canonicalLocationId: "location-khordha",
  level: "district",
  path: ["india", "odisha", "khordha"]
};
const applicant = {
  supporterId: "supporter-1",
  accountActivatedAt: "2026-12-01T00:00:00.000Z",
  canonicalLocationId: "location-khordha",
  jurisdiction
};

test("three distinct qualified direct referrals permit only a volunteer request", () => {
  const referrals = [1, 2, 3].map((index) => ({
    referralId: `ref-${index}`,
    referrerSupporterId: applicant.supporterId,
    referredSupporterId: `supporter-${index + 1}`,
    direct: true,
    qualified: true,
    accountActivatedAt: "2026-12-02T00:00:00.000Z"
  }));
  const result = evaluateVolunteerEligibility({ applicant, referrals });
  assert.equal(result.eligible, true);
  assert.equal(result.qualifiedCount, 3);
  assert.equal(result.decision, "manual_review_required");
});

test("revoked, duplicate, indirect, and unactivated referrals do not qualify", () => {
  const result = evaluateVolunteerEligibility({
    applicant,
    referrals: [
      { referralId: "1", referrerSupporterId: applicant.supporterId, referredSupporterId: "same", direct: true, qualified: true, accountActivatedAt: "now" },
      { referralId: "2", referrerSupporterId: applicant.supporterId, referredSupporterId: "same", direct: true, qualified: true, accountActivatedAt: "now" },
      { referralId: "3", referrerSupporterId: applicant.supporterId, referredSupporterId: "indirect", direct: false, qualified: true, accountActivatedAt: "now" },
      { referralId: "4", referrerSupporterId: applicant.supporterId, referredSupporterId: "revoked", direct: true, qualified: true, accountActivatedAt: "now", revokedAt: "now" }
    ]
  });
  assert.equal(result.eligible, false);
  assert.equal(result.qualifiedCount, 1);
});

test("coordinator eligibility counts distinct approved volunteers in the requested jurisdiction", () => {
  const volunteers = [1, 2, 3].map((index) => ({
    assignmentId: `assignment-${index}`,
    sponsorSupporterId: applicant.supporterId,
    volunteerSupporterId: `volunteer-${index}`,
    jurisdictionId: jurisdiction.id,
    approvedAt: "2026-12-03T00:00:00.000Z"
  }));
  const result = evaluateCoordinatorEligibility({ applicant, volunteers });
  assert.equal(result.eligible, true);
  assert.equal(result.decision, "manual_review_required");
});

test("coordinator approval requires an ancestor jurisdiction and higher authority", () => {
  const application = {
    id: "application-1",
    campaignId: "campaign-1",
    applicantSupporterId: applicant.supporterId,
    kind: "coordinator",
    jurisdiction,
    status: "pending",
    evidenceIds: ["assignment-1", "assignment-2", "assignment-3"],
    createdAt: "2026-12-04T00:00:00.000Z"
  };
  assert.throws(() => reviewOrganizeApplication({
    application,
    reviewer: {
      reviewerId: "peer",
      canReviewVolunteers: true,
      canReviewCoordinators: true,
      jurisdictionPath: jurisdiction.path,
      jurisdictionLevel: "district"
    },
    decision: "approved",
    reason: "Peer approval"
  }), /organize_higher_authority_required/);
  const approved = reviewOrganizeApplication({
    application,
    reviewer: {
      reviewerId: "state-admin",
      canReviewVolunteers: true,
      canReviewCoordinators: true,
      jurisdictionPath: ["india", "odisha"],
      jurisdictionLevel: "state"
    },
    decision: "approved",
    reason: "Evidence reviewed",
    now: "2026-12-05T00:00:00.000Z"
  });
  assert.equal(approved.status, "approved");
  assert.equal(approved.reviewedBy, "state-admin");
  assert.equal(canInviteToJurisdiction({ jurisdictionPath: ["india", "odisha"] }, jurisdiction), true);
});

test("review authority fails closed for empty or internally inconsistent jurisdictions", () => {
  const application = {
    id: "application-2",
    campaignId: "campaign-1",
    applicantSupporterId: applicant.supporterId,
    kind: "coordinator",
    jurisdiction,
    status: "pending",
    evidenceIds: ["assignment-1", "assignment-2", "assignment-3"],
    createdAt: "2026-12-04T00:00:00.000Z"
  };

  assert.equal(canInviteToJurisdiction({ jurisdictionPath: [] }, jurisdiction), false);
  assert.equal(canInviteToJurisdiction(
    { jurisdictionPath: ["india"] },
    { ...jurisdiction, level: "state" }
  ), false);
  assert.throws(() => reviewOrganizeApplication({
    application,
    reviewer: {
      reviewerId: "forged-level",
      canReviewVolunteers: true,
      canReviewCoordinators: true,
      jurisdictionPath: ["india", "odisha", "khordha"],
      jurisdictionLevel: "country"
    },
    decision: "approved",
    reason: "Claims country authority with a district path"
  }), /organize_jurisdiction_invalid/);
});

test("qualification thresholds cannot be disabled by invalid overrides", () => {
  assert.throws(() => evaluateVolunteerEligibility({
    applicant,
    referrals: [],
    requiredQualifiedDirectReferrals: 0
  }), /organize_qualification_threshold_invalid/);
  assert.throws(() => evaluateCoordinatorEligibility({
    applicant,
    volunteers: [],
    requiredApprovedVolunteers: Number.NaN
  }), /organize_qualification_threshold_invalid/);
});
