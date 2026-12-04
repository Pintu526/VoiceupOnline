import {
  corsHeaders,
  commitWorkspaceStateAtomic,
  createAdminClient,
  getCampaigns,
  getPlanLimit,
  jsonResponse,
  parseJson,
  requireWorkspaceAccess,
  subscriptionBlockReason
} from "../_shared/voiceup.ts";
import {
  mergeWorkspaceStateForSave,
  workspaceStatesEqual
} from "../_shared/workspaceStateMerge.ts";
import {
  prepareWorkspaceLocationReferences,
  WorkspaceLocationReferenceError
} from "../_shared/workspaceLocationReferences.ts";
import {
  collectForeignCampaignOwnership,
  validateCampaignAdminWorkspaceChange,
  validateWorkspaceStateOwnership,
  WorkspaceOwnershipError,
  type ForeignCampaignOwnership
} from "../_shared/workspaceOwnership.ts";

function validateStateChange(previousState: any, nextState: any) {
  const organization = nextState?.organization;
  const subscriptionReason = subscriptionBlockReason(organization);
  if (subscriptionReason) {
    throw new Error(subscriptionReason);
  }

  const previousCampaigns = getCampaigns(previousState);
  const nextCampaigns = getCampaigns(nextState);
  const planLimit = getPlanLimit(organization?.plan);
  if (planLimit !== "Unlimited" && nextCampaigns.length > planLimit) {
    throw new Error(`The ${organization?.plan ?? "current"} plan allows ${planLimit} campaign(s).`);
  }

  if (nextCampaigns.length > previousCampaigns.length && planLimit !== "Unlimited" && previousCampaigns.length >= planLimit) {
    throw new Error(`Campaign creation requires an upgraded plan.`);
  }
}

async function readVersionedWorkspace(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string
) {
  const { data, error } = await admin
    .from("voiceup_workspaces")
    .select("data,updated_at")
    .eq("id", workspaceId)
    .maybeSingle();
  if (error) throw error;
  return {
    state: data?.data ?? null,
    updatedAt: data?.updated_at ? String(data.updated_at) : null
  };
}

async function saveVersionedWorkspace(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  requestedState: Record<string, unknown>,
  baseState: Record<string, unknown>,
  expectedUpdatedAt: string | null,
  foreignOwnership: ForeignCampaignOwnership,
  campaignAdminAssignments: ReadonlySet<string> | null,
  actorUserId: string | null
) {
  const snapshot = await readVersionedWorkspace(admin, workspaceId);
  if (snapshot.updatedAt !== expectedUpdatedAt) {
    throw jsonResponse({
      error: "Workspace changed after it was loaded. Reload before saving.",
      code: "workspace_state_conflict",
      retryable: true
    }, 409);
  }
  if (!workspaceStatesEqual(snapshot.state ?? {}, baseState)) {
    throw jsonResponse({
      error: "Workspace baseline does not match the loaded version. Reload before saving.",
      code: "workspace_state_conflict",
      retryable: true
    }, 409);
  }

  validateWorkspaceStateOwnership({
    workspaceId,
    authoritativeState: snapshot.state,
    requestedState,
    foreignOwnership
  });
  if (campaignAdminAssignments) {
    validateCampaignAdminWorkspaceChange({
      authoritativeState: snapshot.state,
      requestedState,
      assignedCampaignIds: campaignAdminAssignments
    });
  }

  const merged = mergeWorkspaceStateForSave(
    snapshot.state ?? {},
    requestedState,
    baseState,
    baseState
  );
  if (merged.conflicts.length > 0) {
    throw jsonResponse({
      error: "Public participation changed while the workspace was being edited. Reload before saving.",
      code: "workspace_participation_conflict",
      retryable: true
    }, 409);
  }
  validateWorkspaceStateOwnership({
    workspaceId,
    authoritativeState: snapshot.state,
    requestedState: merged.state,
    foreignOwnership
  });
  validateStateChange(snapshot.state, merged.state);

  try {
    return await commitWorkspaceStateAtomic(admin, {
      workspaceId,
      expectedUpdatedAt,
      baseState,
      nextState: merged.state,
      actorUserId,
      changeSource: "workspace_save"
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("workspace_state_conflict")) {
      throw jsonResponse({
        error: "Workspace changed after validation. Reload before saving.",
        code: "workspace_state_conflict",
        retryable: true
      }, 409);
    }
    throw error;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = await parseJson(req);
    const workspaceId = String(body?.workspaceId ?? "default");
    const action = String(body?.action ?? "load");
    const customerSessionToken = String(body?.customerSessionToken ?? "");
    const admin = createAdminClient();

    const access = await requireWorkspaceAccess(req, admin, workspaceId, customerSessionToken);

    if (action === "access") {
      return jsonResponse({ ok: true, role: access.role });
    }

    if (action === "access_campaign") {
      const campaignId = String(body?.campaignId ?? "").trim();
      if (!access.platformAdmin || !campaignId) {
        return jsonResponse({
          error: "Platform campaign access denied.",
          code: "platform_campaign_access_denied"
        }, 403);
      }
      const snapshot = await readVersionedWorkspace(admin, workspaceId);
      const campaign = getCampaigns(snapshot.state).find((item: { id?: unknown } | null | undefined) => item?.id === campaignId);
      if (!campaign) {
        return jsonResponse({
          error: "Campaign was not found in the selected workspace.",
          code: "platform_campaign_not_found"
        }, 404);
      }
      return jsonResponse({
        ok: true,
        role: access.role,
        workspaceId,
        campaignId
      });
    }

    if (action === "load") {
      const snapshot = await readVersionedWorkspace(admin, workspaceId);
      return jsonResponse({
        state: snapshot.state,
        baseState: snapshot.state ?? {},
        updatedAt: snapshot.updatedAt
      });
    }

    if (action === "save") {
      const nextState = body?.state;
      if (!nextState || typeof nextState !== "object" || Array.isArray(nextState)) {
        return jsonResponse({ error: "State payload is required." }, 400);
      }
      const hasExpectedUpdatedAt = Object.prototype.hasOwnProperty.call(body ?? {}, "expectedUpdatedAt");
      const baseState = body?.baseState;
      if (
        !hasExpectedUpdatedAt
        || !baseState
        || typeof baseState !== "object"
        || Array.isArray(baseState)
      ) {
        return jsonResponse({
          error: "Reload the workspace before saving.",
          code: "workspace_save_baseline_required",
          retryable: true
        }, 409);
      }
      const expectedUpdatedAt = body.expectedUpdatedAt === null
        ? null
        : String(body.expectedUpdatedAt ?? "");
      if (expectedUpdatedAt !== null && !expectedUpdatedAt) {
        return jsonResponse({
          error: "Reload the workspace before saving.",
          code: "workspace_save_baseline_required",
          retryable: true
        }, 409);
      }
      let preparedState: Record<string, unknown>;
      try {
        preparedState = await prepareWorkspaceLocationReferences(nextState, {
          validateCanonical: async (candidate) => {
            const { data, error } = await admin.rpc(
              "voiceup_validate_persisted_location_reference_v1",
              { candidate }
            );
            if (error || !data || typeof data !== "object" || Array.isArray(data)) {
              throw new WorkspaceLocationReferenceError("invalid_workspace_location_reference");
            }
            return data as Record<string, unknown>;
          },
          validateShape: async (candidate) => {
            const { data, error } = await admin.rpc(
              "voiceup_is_persisted_location_reference_v1_shape",
              { candidate }
            );
            return !error && data === true;
          }
        });
      } catch (error) {
        if (error instanceof WorkspaceLocationReferenceError) {
          return jsonResponse({
            error: "Workspace location reference validation failed.",
            code: error.code
          }, 422);
        }
        throw error;
      }
      const { data: workspaceRows, error: workspaceRowsError } = await admin
        .from("voiceup_workspaces")
        .select("id,data")
        .neq("id", workspaceId);
      if (workspaceRowsError) throw new Error("workspace_ownership_lookup_failed");
      const foreignOwnership = collectForeignCampaignOwnership(workspaceRows ?? [], workspaceId);

      let campaignAdminAssignments: ReadonlySet<string> | null = null;
      if (access.role === "campaign_admin") {
        if (!access.user?.id) {
          throw new WorkspaceOwnershipError("campaign_admin_assignment_required");
        }
        const { data: assignments, error: assignmentsError } = await admin
          .from("workspace_resource_members")
          .select("resource_id")
          .eq("workspace_id", workspaceId)
          .eq("user_id", access.user.id)
          .eq("application_key", "voiceup")
          .eq("role", "campaign_admin")
          .eq("resource_type", "campaign")
          .eq("active", true);
        if (assignmentsError) throw new Error("campaign_assignment_lookup_failed");
        campaignAdminAssignments = new Set(
          (assignments ?? []).map((assignment) => String(assignment.resource_id ?? "")).filter(Boolean)
        );
      }
      const saved = await saveVersionedWorkspace(
        admin,
        workspaceId,
        preparedState,
        baseState,
        expectedUpdatedAt,
        foreignOwnership,
        campaignAdminAssignments,
        access.user?.id ?? null
      );
      return jsonResponse({ ok: true, state: saved.state, updatedAt: saved.updatedAt });
    }

    return jsonResponse({ error: "Unsupported workspace action." }, 400);
  } catch (error) {
    if (error instanceof Response) return error;
    if (error instanceof WorkspaceOwnershipError) {
      return jsonResponse({
        error: "Workspace ownership validation failed.",
        code: error.code
      }, error.code.startsWith("campaign_admin_") || error.code.startsWith("foreign_") ? 403 : 409);
    }
    return jsonResponse({ error: "Workspace state request failed.", code: "workspace_state_error" }, 500);
  }
});
