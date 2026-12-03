import {
  createAdminClient,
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

  if (role === "campaign_admin") {
    const { data: assignment, error: assignmentError } = await admin
      .from("workspace_resource_members")
      .select("id")
      .eq("workspace_id", workspaceId)
      .eq("user_id", user.id)
      .eq("application_key", "voiceup")
      .eq("role", "campaign_admin")
      .eq("resource_type", "campaign")
      .eq("resource_id", campaignId)
      .eq("active", true)
      .maybeSingle();

    if (assignmentError) {
      throw new Error("notification_assignment_lookup_failed");
    }

    if (!assignment) {
      throw denied();
    }
  }

  return {
    userId: user.id,
    workspaceId,
    campaignId,
    role
  };
}