export const campaignOsOperationalRoleIds = ["volunteer", "coordinator"] as const;
export type CampaignOsOperationalRoleId = (typeof campaignOsOperationalRoleIds)[number];
export type OperationalRoleId = string;

export const roleCapabilities = [
  "own_profile",
  "own_dashboard",
  "own_referral_tracking",
  "assigned_campaign_activities",
  "own_activity_performance",
  "manage_assigned_volunteers",
  "assigned_jurisdiction_performance",
  "invite_volunteers",
  "approve_volunteer_applications",
  "approve_coordinator_applications",
  "manage_coordinator_assignments",
  "campaign_configuration",
  "campaign_publish_pause",
  "commercial_administration",
  "platform_administration"
] as const;
export type RoleCapability = (typeof roleCapabilities)[number];

export type MandatoryProfileRequirement =
  | "name"
  | "activated_account"
  | "verified_mobile"
  | "canonical_geography"
  | `consent:${string}`
  | `field:${string}`;

export interface RoleDefinition {
  id: OperationalRoleId;
  category: "operational";
  enabled: boolean;
  mandatoryProfile: MandatoryProfileRequirement[];
  capabilities: RoleCapability[];
  qualification:
    | {
        kind: "qualified_referrals";
        threshold: number;
      }
    | {
        kind: "qualified_reporting_assignments";
        threshold: number;
        qualifyingRoleId: OperationalRoleId;
        prerequisiteActiveRoleId: OperationalRoleId;
        prerequisiteJurisdiction: "strictly_narrower";
      };
  invitationMayBypassQualificationThreshold: boolean;
  invitationCapability: RoleCapability;
  approval: {
    capability: RoleCapability;
    requiresStrictlyBroaderJurisdiction: boolean;
    prohibitedApproverRoleIds: OperationalRoleId[];
  };
  assignmentManagementCapability: RoleCapability;
}

export interface RoleManagementPolicy {
  schemaVersion: 1;
  policyId: string;
  version: number;
  effectiveFrom: string;
  roles: RoleDefinition[];
  approval: {
    requiredApprovals: number;
    reviewSlaDays: number;
    pendingExpiryDays: number;
    rejectionCooldownDays: number;
  };
  invitation: {
    applicationSubmissionWindowDays: number;
  };
  notifications: {
    inAppRequired: true;
    enabledChannels: Array<"in_app" | "email" | "sms" | "whatsapp">;
    paidChannelsEnabled: boolean;
  };
  privacy: {
    automatedDeletionEnabled: false;
  };
}

export interface RoleScope {
  tenantId: string;
  workspaceId: string;
  campaignId: string;
  jurisdictionId: string;
  jurisdictionPath: string[];
}

export interface ApplicantProfileFacts {
  accountId: string;
  name?: string;
  accountActivatedAt?: string;
  verifiedMobileAt?: string;
  canonicalJurisdictionId?: string;
  consents: Record<string, boolean>;
  fields: Record<string, unknown>;
}

export interface ReferralQualificationFact {
  id: string;
  tenantId: string;
  workspaceId: string;
  campaignId: string;
  jurisdictionId: string;
  referrerAccountId: string;
  referredAccountId: string;
  referredIdentityId: string;
  direct: boolean;
  accepted: boolean;
  active: boolean;
  authorized: boolean;
  fraudulent: boolean;
  stale: boolean;
  revokedAt?: string;
}

export type RoleAssignmentStatus = "active" | "suspended" | "revoked";
export type RoleAssignmentOrigin = "application" | "invitation" | "legacy";

export interface RoleAssignment {
  id: string;
  roleId: OperationalRoleId;
  accountId: string;
  scope: RoleScope;
  status: RoleAssignmentStatus;
  origin: RoleAssignmentOrigin;
  applicationId?: string;
  reportsToAccountId?: string;
  approvedAt: string;
  approvedBy: string;
  version: number;
  revokedAt?: string;
  revokedBy?: string;
  revocationReason?: string;
}

export type RoleReportingRelationshipStatus = "active" | "revoked";

export interface RoleReportingRelationship {
  id: string;
  managerAssignmentId: string;
  managerAccountId: string;
  volunteerAssignmentId: string;
  volunteerAccountId: string;
  scope: RoleScope;
  status: RoleReportingRelationshipStatus;
  createdAt: string;
  createdBy: string;
  version: number;
  revokedAt?: string;
  revokedBy?: string;
}

export type RoleReportingAssignmentProposalStatus = "pending" | "approved" | "rejected" | "cancelled";
export type RoleReportingAssignmentProposalKind = "coordinator_assignment_request" | "higher_coordinator_proposal" | "volunteer_reassignment_request";

export interface RoleReportingAssignmentProposal {
  id: string;
  kind: RoleReportingAssignmentProposalKind;
  volunteerAssignmentId: string;
  proposedManagerAssignmentId: string;
  requesterAccountId: string;
  requesterAssignmentId: string;
  scope: RoleScope;
  status: RoleReportingAssignmentProposalStatus;
  reason: string;
  createdAt: string;
  version: number;
  decidedAt?: string;
  decidedBy?: string;
  decisionReason?: string;
  relationshipId?: string;
}

export interface RoleEligibilityResult {
  eligible: boolean;
  roleId: OperationalRoleId;
  profileCompletion: {
    completed: number;
    required: number;
    percentage: number;
    missing: MandatoryProfileRequirement[];
  };
  qualification: {
    count: number;
    required: number;
    bypassedByInvitation: boolean;
    evidenceIds: string[];
  };
  reasons: string[];
  policyId: string;
  policyVersion: number;
}

export type RoleInvitationStatus = "pending" | "accepted" | "declined" | "cancelled" | "expired" | "revoked";

export interface RoleInvitation {
  id: string;
  roleId: OperationalRoleId;
  inviterAccountId: string;
  intendedAccountId: string;
  tokenHash: string;
  scope: RoleScope;
  status: RoleInvitationStatus;
  policyId: string;
  policyVersion: number;
  createdAt: string;
  expiresAt: string;
  acceptedAt?: string;
  consumedByApplicationId?: string;
  version: number;
}

export type RoleApplicationStatus =
  | "submitted"
  | "under_review"
  | "more_information_required"
  | "approved"
  | "rejected"
  | "withdrawn"
  | "cancelled"
  | "expired";

export interface RoleApplication {
  id: string;
  roleId: OperationalRoleId;
  applicantAccountId: string;
  scope: RoleScope;
  status: RoleApplicationStatus;
  policyId: string;
  policyVersion: number;
  invitationId?: string;
  inviterAccountId?: string;
  eligibilityEvidenceIds: string[];
  submittedAt: string;
  reviewDueAt: string;
  expiresAt: string;
  version: number;
  reviewedBy?: string;
  reviewedAt?: string;
  decisionReason?: string;
}

export type AuthorityKind = OperationalRoleId | "campaign_admin";

export interface RoleAuthorityContext {
  accountId: string;
  kind: AuthorityKind;
  scope: RoleScope;
  assignmentId?: string;
  assignmentStatus?: RoleAssignmentStatus;
  independentlyGrantedCapabilities?: RoleCapability[];
  enabledFeatureKeys: string[];
}

export interface RoleAuditEvent {
  id: string;
  action: string;
  actorAccountId: string;
  tenantId: string;
  workspaceId: string;
  campaignId: string;
  applicationId?: string;
  assignmentId?: string;
  invitationId?: string;
  occurredAt: string;
  metadata: Record<string, string | number | boolean | null>;
}

export type RoleNotificationKind =
  | "invitation"
  | "invitation_accepted"
  | "invitation_revoked"
  | "application_submitted"
  | "application_resubmitted"
  | "review_started"
  | "more_information_required"
  | "approved"
  | "rejected"
  | "withdrawn"
  | "expired"
  | "revoked";

export interface RoleNotificationEvent {
  id: string;
  idempotencyKey: string;
  kind: RoleNotificationKind;
  recipientAccountId: string;
  channel: "in_app" | "email" | "sms" | "whatsapp";
  language: "en" | "hi" | "or";
  createdAt: string;
  applicationId?: string;
  invitationId?: string;
  assignmentId?: string;
}
