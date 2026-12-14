import type { SupabaseClient } from "@supabase/supabase-js";

export interface RoleManagementSnapshot {
  policy: Record<string, unknown> | null;
  invitations: Record<string, unknown>[];
  applications: Record<string, unknown>[];
  assignments: Record<string, unknown>[];
  relationships: Record<string, unknown>[];
  proposals: Record<string, unknown>[];
}

function rpcError(error: { message?: string } | null, fallback: string): never {
  throw new Error(error?.message || fallback);
}

export function createSupabaseRoleManagementService(client: SupabaseClient) {
  return {
    async loadSnapshot(workspaceId: string, campaignId: string): Promise<RoleManagementSnapshot> {
      const { data, error } = await client.rpc("voiceup_get_role_management_snapshot", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId
      });
      if (error || !data) rpcError(error, "ORGANISE role state could not be loaded.");
      return data as unknown as RoleManagementSnapshot;
    },

    async acceptInvitation(input: {
      invitationId: string;
      tokenHash: string;
      expectedVersion: number;
      operationId: string;
    }): Promise<void> {
      const { error } = await client.rpc("voiceup_accept_role_invitation", {
        p_invitation_id: input.invitationId,
        p_token_hash: input.tokenHash,
        p_expected_version: input.expectedVersion,
        p_operation_id: input.operationId
      });
      if (error) rpcError(error, "Invitation could not be accepted.");
    },

    async submitApplication(input: {
      eligibilitySnapshotId: string;
      invitationId?: string;
      operationId: string;
    }): Promise<string> {
      const { data, error } = await client.rpc("voiceup_submit_role_application", {
        p_eligibility_snapshot_id: input.eligibilitySnapshotId,
        p_invitation_id: input.invitationId ?? null,
        p_operation_id: input.operationId
      });
      if (error || !data) rpcError(error, "Role application could not be submitted.");
      return String(data);
    },

    async decideApplication(input: {
      applicationId: string;
      expectedVersion: number;
      decision: "under_review" | "more_information_required" | "approved" | "rejected";
      reason: string;
      currentEligibilitySnapshotId?: string;
      assignmentId?: string;
      operationId: string;
    }): Promise<void> {
      const { error } = await client.rpc("voiceup_decide_role_application", {
        p_application_id: input.applicationId,
        p_expected_version: input.expectedVersion,
        p_decision: input.decision,
        p_reason: input.reason,
        p_current_eligibility_snapshot_id: input.currentEligibilitySnapshotId ?? null,
        p_assignment_id: input.assignmentId ?? null,
        p_operation_id: input.operationId
      });
      if (error) rpcError(error, "Role application decision failed.");
    },

    async requestReportingAssignment(input: {
      workspaceId: string;
      campaignId: string;
      requesterAssignmentId: string;
      volunteerAssignmentId: string;
      managerAssignmentId: string;
      proposalId: string;
      reason: string;
      operationId: string;
    }): Promise<string> {
      const { data, error } = await client.rpc("voiceup_request_role_reporting_assignment", {
        p_workspace_id: input.workspaceId,
        p_campaign_id: input.campaignId,
        p_requester_assignment_id: input.requesterAssignmentId,
        p_volunteer_assignment_id: input.volunteerAssignmentId,
        p_manager_assignment_id: input.managerAssignmentId,
        p_proposal_id: input.proposalId,
        p_reason: input.reason,
        p_operation_id: input.operationId
      });
      if (error || !data) rpcError(error, "Reporting assignment request failed.");
      return String(data);
    },

    async decideReportingAssignment(input: {
      proposalId: string;
      expectedProposalVersion: number;
      expectedVolunteerVersion: number;
      expectedManagerVersion: number;
      decision: "approved" | "rejected";
      relationshipId?: string;
      reason: string;
      operationId: string;
    }): Promise<void> {
      const { error } = await client.rpc("voiceup_decide_role_reporting_assignment", {
        p_proposal_id: input.proposalId,
        p_expected_proposal_version: input.expectedProposalVersion,
        p_expected_volunteer_version: input.expectedVolunteerVersion,
        p_expected_manager_version: input.expectedManagerVersion,
        p_decision: input.decision,
        p_relationship_id: input.relationshipId ?? null,
        p_reason: input.reason,
        p_operation_id: input.operationId
      });
      if (error) rpcError(error, "Reporting assignment decision failed.");
    }
  };
}
