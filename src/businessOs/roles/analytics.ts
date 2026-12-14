import type {
  RoleApplication,
  RoleAssignment,
  RoleEligibilityResult,
  RoleInvitation,
  RoleScope
} from "./types.ts";

export interface ScopedEligibilityRecord {
  accountId: string;
  scope: RoleScope;
  result: RoleEligibilityResult;
}

function sameCampaignScope(left: RoleScope, right: RoleScope): boolean {
  return left.tenantId === right.tenantId
    && left.workspaceId === right.workspaceId
    && left.campaignId === right.campaignId;
}

function validMinimumCohort(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("role_analytics_cohort_threshold_invalid");
}

export function getRoleCommandCenterMetrics(options: {
  scope: RoleScope;
  now: string;
  eligibility: ScopedEligibilityRecord[];
  invitations: RoleInvitation[];
  applications: RoleApplication[];
  assignments: RoleAssignment[];
  minimumCohortSize: number;
  historicalCoverageStartedAt?: string;
}) {
  validMinimumCohort(options.minimumCohortSize);
  const now = Date.parse(options.now);
  if (!Number.isFinite(now)) throw new Error("role_analytics_time_invalid");
  const eligibility = options.eligibility.filter((item) => sameCampaignScope(item.scope, options.scope));
  const invitations = options.invitations.filter((item) => sameCampaignScope(item.scope, options.scope));
  const applications = options.applications.filter((item) => sameCampaignScope(item.scope, options.scope));
  const assignments = options.assignments.filter((item) => sameCampaignScope(item.scope, options.scope));
  const approved = applications.filter((item) => item.status === "approved");
  const reviewed = applications.filter((item) => item.reviewedAt);
  const withinSla = reviewed.filter((item) => (
    Date.parse(item.reviewedAt as string) <= Date.parse(item.reviewDueAt)
  ));
  const overduePending = applications.filter((item) => (
    (item.status === "submitted" || item.status === "under_review" || item.status === "more_information_required")
    && Date.parse(item.reviewDueAt) < now
  ));
  const statusCount = (status: RoleApplication["status"]) => (
    applications.filter((item) => item.status === status).length
  );
  const sensitiveBreakdownSuppressed = applications.length < options.minimumCohortSize;
  return {
    scope: {
      tenantId: options.scope.tenantId,
      workspaceId: options.scope.workspaceId,
      campaignId: options.scope.campaignId
    },
    eligibleApplicants: new Set(
      eligibility.filter((item) => item.result.eligible).map((item) => item.accountId)
    ).size,
    invitations: invitations.length,
    invitationAccepted: invitations.filter((item) => item.status === "accepted").length,
    applications: applications.length,
    pendingReview: statusCount("submitted") + statusCount("under_review"),
    moreInformationRequired: statusCount("more_information_required"),
    approvals: approved.length,
    rejections: statusCount("rejected"),
    withdrawals: statusCount("withdrawn"),
    expired: statusCount("expired"),
    activeVolunteers: assignments.filter((item) => item.roleId === "volunteer" && item.status === "active").length,
    activeCoordinators: assignments.filter((item) => item.roleId === "coordinator" && item.status === "active").length,
    revocations: assignments.filter((item) => item.status === "revoked").length,
    referralQualification: eligibility
      .filter((item) => item.result.roleId === "volunteer")
      .reduce((total, item) => total + item.result.qualification.count, 0),
    conversion: {
      approved: approved.length,
      submitted: applications.length,
      percentage: applications.length === 0 ? 0 : Math.round((approved.length / applications.length) * 100)
    },
    jurisdictionCoverage: new Set(
      assignments.filter((item) => item.status === "active").map((item) => item.scope.jurisdictionId)
    ).size,
    reviewSla: {
      reviewed: reviewed.length,
      withinSla: withinSla.length,
      overduePending: overduePending.length,
      percentageWithinSla: reviewed.length === 0 ? 0 : Math.round((withinSla.length / reviewed.length) * 100)
    },
    sensitiveBreakdown: sensitiveBreakdownSuppressed
      ? { suppressed: true as const, reason: "small_cohort" as const }
      : {
          suppressed: false as const,
          byRole: {
            volunteer: applications.filter((item) => item.roleId === "volunteer").length,
            coordinator: applications.filter((item) => item.roleId === "coordinator").length
          }
        },
    historicalCoverage: options.historicalCoverageStartedAt
      ? { complete: false as const, startedAt: options.historicalCoverageStartedAt }
      : { complete: true as const }
  };
}
