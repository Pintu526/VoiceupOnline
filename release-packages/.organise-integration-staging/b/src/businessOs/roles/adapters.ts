import type {
  ApplicantProfileFacts,
  ReferralQualificationFact,
  RoleApplication,
  RoleAssignment,
  RoleAuthorityContext,
  RoleInvitation,
  RoleNotificationEvent,
  RoleReportingAssignmentProposal,
  RoleReportingRelationship,
  RoleScope
} from "./types.ts";
import type { RoleWorkflowState } from "./workflow.ts";

export interface AuthoritativeRequestIdentity {
  accountId: string;
  tenantId: string;
  workspaceId: string;
  authenticatedAt: string;
}

export interface RoleActorDerivationPort {
  deriveActor(options: {
    identity: AuthoritativeRequestIdentity;
    campaignId: string;
    jurisdictionId: string;
  }): Promise<RoleAuthorityContext>;
}

export interface RoleAuthoritativeFactsPort {
  loadApplicantProfile(accountId: string, scope: RoleScope): Promise<ApplicantProfileFacts>;
  loadReferralFacts(accountId: string, scope: RoleScope): Promise<ReferralQualificationFact[]>;
  loadAssignments(scope: RoleScope): Promise<RoleAssignment[]>;
  loadReportingRelationships(scope: RoleScope): Promise<RoleReportingRelationship[]>;
  loadReportingAssignmentProposals(scope: RoleScope): Promise<RoleReportingAssignmentProposal[]>;
  loadInvitation(invitationId: string, scope: RoleScope): Promise<RoleInvitation | undefined>;
}

export interface RoleAtomicMutation {
  operationId: string;
  scope: RoleScope;
  expectedVersions: ReadonlyArray<{
    entity: "application" | "assignment" | "invitation" | "reporting_relationship" | "reporting_assignment_proposal";
    id: string;
    version: number;
  }>;
  nextState: RoleWorkflowState;
}

export interface RoleWorkflowPersistencePort {
  loadForUpdate(scope: RoleScope): Promise<RoleWorkflowState>;
  applyAtomically(mutation: RoleAtomicMutation): Promise<void>;
}

export interface RoleNotificationOutboxPort {
  enqueueAtomically(events: readonly RoleNotificationEvent[], operationId: string): Promise<void>;
}

export interface RoleCommandCenterReadPort {
  listApplications(scope: RoleScope): Promise<RoleApplication[]>;
  listAssignments(scope: RoleScope): Promise<RoleAssignment[]>;
  listInvitations(scope: RoleScope): Promise<RoleInvitation[]>;
}
