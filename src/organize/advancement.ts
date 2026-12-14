export type OrganizeApplicationKind = "volunteer" | "coordinator";
export type OrganizeApplicationStatus = "pending" | "approved" | "rejected" | "withdrawn";

export interface OrganizeJurisdiction {
  id: string;
  canonicalLocationId: string;
  level: "country" | "state" | "district" | "block" | "panchayat" | "ward";
  path: string[];
}

export interface OrganizeReferralEvidence {
  referralId: string;
  referrerSupporterId: string;
  referredSupporterId: string;
  direct: boolean;
  qualified: boolean;
  accountActivatedAt?: string;
  providerPhoneVerifiedAt?: string;
  revokedAt?: string;
}

export interface ApprovedVolunteerEvidence {
  assignmentId: string;
  sponsorSupporterId: string;
  volunteerSupporterId: string;
  jurisdictionId: string;
  approvedAt: string;
  revokedAt?: string;
}

export interface OrganizeApplicantContext {
  supporterId: string;
  accountActivatedAt?: string;
  canonicalLocationId?: string;
  jurisdiction: OrganizeJurisdiction;
}

export interface OrganizeEligibility {
  eligible: boolean;
  qualifiedCount: number;
  requiredCount: number;
  reasons: string[];
  decision: "manual_review_required";
}

export interface OrganizeApplication {
  id: string;
  campaignId: string;
  applicantSupporterId: string;
  kind: OrganizeApplicationKind;
  jurisdiction: OrganizeJurisdiction;
  status: OrganizeApplicationStatus;
  evidenceIds: string[];
  createdAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewReason?: string;
}

export interface OrganizeReviewerAuthority {
  reviewerId: string;
  canReviewVolunteers: boolean;
  canReviewCoordinators: boolean;
  jurisdictionPath: string[];
  jurisdictionLevel: OrganizeJurisdiction["level"];
}

const jurisdictionRank: Record<OrganizeJurisdiction["level"], number> = {
  country: 0,
  state: 1,
  district: 2,
  block: 3,
  panchayat: 4,
  ward: 5
};

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function isAncestorPath(ancestor: string[], descendant: string[]): boolean {
  return ancestor.length > 0
    && descendant.length > 0
    && ancestor.length <= descendant.length
    && ancestor.every((value, index) => value === descendant[index]);
}

function hasConsistentJurisdictionShape(
  jurisdiction: Pick<OrganizeJurisdiction, "level" | "path">
): boolean {
  return jurisdiction.path.length === jurisdictionRank[jurisdiction.level] + 1
    && jurisdiction.path.every((entry) => entry.trim().length > 0);
}

function requirePositiveThreshold(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("organize_qualification_threshold_invalid");
  }
}

function baseApplicantReasons(applicant: OrganizeApplicantContext): string[] {
  const reasons: string[] = [];
  if (!applicant.accountActivatedAt) reasons.push("activated_account_required");
  if (!applicant.canonicalLocationId) reasons.push("canonical_profile_location_required");
  if (
    applicant.canonicalLocationId
    && applicant.canonicalLocationId !== applicant.jurisdiction.canonicalLocationId
  ) reasons.push("profile_location_outside_jurisdiction");
  return reasons;
}

export function evaluateVolunteerEligibility(options: {
  applicant: OrganizeApplicantContext;
  referrals: OrganizeReferralEvidence[];
  requiredQualifiedDirectReferrals?: number;
}): OrganizeEligibility {
  const requiredCount = options.requiredQualifiedDirectReferrals ?? 3;
  requirePositiveThreshold(requiredCount);
  const qualifiedSupporters = unique(options.referrals
    .filter((referral) =>
      referral.referrerSupporterId === options.applicant.supporterId
      && referral.direct
      && referral.qualified
      && Boolean(referral.accountActivatedAt)
      && !referral.revokedAt
    )
    .map((referral) => referral.referredSupporterId));
  const reasons = baseApplicantReasons(options.applicant);
  if (qualifiedSupporters.length < requiredCount) reasons.push("qualified_direct_referrals_required");
  return {
    eligible: reasons.length === 0,
    qualifiedCount: qualifiedSupporters.length,
    requiredCount,
    reasons,
    decision: "manual_review_required"
  };
}

export function evaluateCoordinatorEligibility(options: {
  applicant: OrganizeApplicantContext;
  volunteers: ApprovedVolunteerEvidence[];
  requiredApprovedVolunteers?: number;
}): OrganizeEligibility {
  const requiredCount = options.requiredApprovedVolunteers ?? 3;
  requirePositiveThreshold(requiredCount);
  const approvedVolunteerIds = unique(options.volunteers
    .filter((assignment) =>
      assignment.sponsorSupporterId === options.applicant.supporterId
      && assignment.jurisdictionId === options.applicant.jurisdiction.id
      && Boolean(assignment.approvedAt)
      && !assignment.revokedAt
    )
    .map((assignment) => assignment.volunteerSupporterId));
  const reasons = baseApplicantReasons(options.applicant);
  if (approvedVolunteerIds.length < requiredCount) reasons.push("qualified_approved_volunteers_required");
  return {
    eligible: reasons.length === 0,
    qualifiedCount: approvedVolunteerIds.length,
    requiredCount,
    reasons,
    decision: "manual_review_required"
  };
}

export function canInviteToJurisdiction(
  authority: Pick<OrganizeReviewerAuthority, "jurisdictionPath">,
  target: OrganizeJurisdiction
): boolean {
  return hasConsistentJurisdictionShape(target)
    && isAncestorPath(authority.jurisdictionPath, target.path);
}

export function reviewOrganizeApplication(options: {
  application: OrganizeApplication;
  reviewer: OrganizeReviewerAuthority;
  decision: "approved" | "rejected";
  reason: string;
  now?: string;
}): OrganizeApplication {
  if (options.application.status !== "pending") throw new Error("organize_application_not_pending");
  if (!options.reason.trim()) throw new Error("organize_review_reason_required");
  if (
    !hasConsistentJurisdictionShape(options.application.jurisdiction)
    || !hasConsistentJurisdictionShape({
      level: options.reviewer.jurisdictionLevel,
      path: options.reviewer.jurisdictionPath
    })
  ) throw new Error("organize_jurisdiction_invalid");
  if (!canInviteToJurisdiction(options.reviewer, options.application.jurisdiction)) {
    throw new Error("organize_reviewer_outside_jurisdiction");
  }
  if (options.application.kind === "volunteer" && !options.reviewer.canReviewVolunteers) {
    throw new Error("organize_volunteer_reviewer_required");
  }
  if (options.application.kind === "coordinator") {
    if (!options.reviewer.canReviewCoordinators) throw new Error("organize_coordinator_reviewer_required");
    const reviewerRank = jurisdictionRank[options.reviewer.jurisdictionLevel];
    const applicantRank = jurisdictionRank[options.application.jurisdiction.level];
    if (reviewerRank >= applicantRank) throw new Error("organize_higher_authority_required");
  }
  return {
    ...options.application,
    status: options.decision,
    reviewedAt: options.now ?? new Date().toISOString(),
    reviewedBy: options.reviewer.reviewerId,
    reviewReason: options.reason.trim()
  };
}
