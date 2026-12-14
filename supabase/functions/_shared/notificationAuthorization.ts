import {
  createAdminClient,
  enforceRuntimeSecurityGovernance,
  getUser,
  getWorkspaceRole,
  isPlatformAdmin,
  jsonResponse
} from "./voiceup.ts";

type AdminClient = ReturnType<typeof createAdminClient>;

export async function requireCampaignNotificationAccess(
  req: Request,
  admin: AdminClient,
  workspaceId: string,
  campaignId: string
) {
  const user = await getUser(req);

  if (!user?.id) {
    throw jsonResponse({
      code: "authentication_required"
    }, 401);
  }

  if (
    !workspaceId ||
    !campaignId ||
    workspaceId !== workspaceId.trim() ||
    campaignId !== campaignId.trim()
  ) {
    throw jsonResponse({
      code: "invalid_campaign_scope"
    }, 400);
  }

  const denied = () => jsonResponse({
    code: "campaign_notification_access_denied"
  }, 403);

  const platformAdmin = await isPlatformAdmin(admin, user.id);

  const role = platformAdmin
    ? "platform_owner"
    : await getWorkspaceRole(admin, workspaceId, user.id);

  if (
    role !== "platform_owner" &&
    role !== "workspace_admin" &&
    role !== "campaign_admin"
  ) {
    throw denied();
  }

  if (role === "platform_owner" && !platformAdmin) {
    throw denied();
  }

  const { data: ownership, error: ownershipError } = await admin
    .from("voiceup_campaign_identity_registry")
    .select("campaign_id")
    .eq("workspace_id", workspaceId)
    .eq("campaign_id", campaignId)
    .maybeSingle();

  if (ownershipError) {
    throw new Error("notification_ownership_lookup_failed");
  }

  if (!ownership) {
    throw denied();
  }

  await enforceRuntimeSecurityGovernance(req, admin);

  if (role === "campaign_admin") {
    // R14: Enforce live active, non-revoked, non-expired, and jurisdiction-covered assignment.
    const { data: assignment, error: assignmentError } = await admin
      .from("workspace_resource_members")
      .select("id, revoked_at, cp2_expires_at, cp2_jurisdiction")
      .eq("workspace_id", workspaceId)
      .eq("user_id", user.id)
      .eq("application_key", "voiceup")
      .eq("role", "campaign_admin")
      .eq("resource_type", "campaign")
      .eq("resource_id", campaignId)
      .eq("active", true)
      .is("revoked_at", null)
      .maybeSingle();

    if (assignmentError) {
      throw new Error("notification_assignment_lookup_failed");
    }

    if (!assignment || assignment.revoked_at) {
      throw denied();
    }

    if (assignment.cp2_expires_at && Date.parse(String(assignment.cp2_expires_at)) <= Date.now()) {
      throw denied();
    }

    if (assignment.cp2_jurisdiction) {
      const { data: wsRow, error: wsError } = await admin
        .from("voiceup_workspaces")
        .select("data")
        .eq("id", workspaceId)
        .maybeSingle();
      if (wsError) throw new Error("notification_workspace_lookup_failed");
      const campaigns = Array.isArray(wsRow?.data?.campaigns) ? wsRow.data.campaigns : [];
      const targetCampaign = campaigns.find((c: { id?: unknown } | null | undefined) => c?.id === campaignId);
      const { data: covered, error: jurError } = await admin.rpc("voiceup_cp2_jurisdiction_covers", {
        p_jurisdiction: assignment.cp2_jurisdiction,
        p_location: targetCampaign?.locationReference ?? null
      });
      if (jurError || covered !== true) {
        throw denied();
      }
    }
  }

  return {
    userId: user.id,
    workspaceId,
    campaignId,
    role
  };
}