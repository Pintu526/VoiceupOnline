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
import { preserveSubscriptionTerms } from "../_shared/subscriptionAuthority.ts";
import {
  prepareWorkspaceLocationReferences,
  WorkspaceLocationReferenceError
} from "../_shared/workspaceLocationReferences.ts";
import {
  collectForeignCampaignOwnership,
  projectWorkspaceStateForAssignedCampaigns,
  reconstructFullWorkspaceStateFromScopedProjection,
  validateCampaignAdminWorkspaceChange,
  validateWorkspaceStateOwnership,
  WorkspaceOwnershipError,
  type ForeignCampaignOwnership
} from "../_shared/workspaceOwnership.ts";

async function resolveScopedCampaignIds(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  access: {
    user: { id: string } | null;
    platformAdmin: boolean;
    authorizationRoute: "platform_admin" | "workspace_member" | "customer_session";
    role: string;
    customerSession: { campaign_id?: string | null } | null;
  },
  workspaceState: unknown
): Promise<ReadonlySet<string> | null> {
  if (access.platformAdmin || access.role === "platform_owner" || access.role === "workspace_admin") {
    return null;
  }
  if (access.authorizationRoute === "customer_session") {
    const scopedCampaignId = String(access.customerSession?.campaign_id ?? "").trim();
    return scopedCampaignId ? new Set([scopedCampaignId]) : new Set();
  }
  if (!access.user?.id) {
    return new Set();
  }
  const nowMs = Date.now();
  const { data: assignments, error } = await admin
    .from("workspace_resource_members")
    .select("resource_id, cp2_expires_at, revoked_at, cp2_jurisdiction")
    .eq("workspace_id", workspaceId)
    .eq("user_id", access.user.id)
    .eq("application_key", "voiceup")
    .eq("role", "campaign_admin")
    .eq("resource_type", "campaign")
    .eq("active", true)
    .is("revoked_at", null);
  if (error) throw new Error("campaign_assignment_lookup_failed");

  const campaigns = getCampaigns(workspaceState);
  const allowed = new Set<string>();
  for (const assignment of assignments ?? []) {
    const campaignId = String(assignment.resource_id ?? "").trim();
    if (!campaignId) continue;
    if (assignment.revoked_at) continue;
    if (assignment.cp2_expires_at && Date.parse(String(assignment.cp2_expires_at)) <= nowMs) {
      continue;
    }
    if (assignment.cp2_jurisdiction) {
      const targetCampaign = campaigns.find((c: { id?: unknown } | null | undefined) => c?.id === campaignId);
      const { data: covered, error: jurError } = await admin.rpc("voiceup_cp2_jurisdiction_covers", {
        p_jurisdiction: assignment.cp2_jurisdiction,
        p_location: targetCampaign?.locationReference ?? null
      });
      if (jurError || covered !== true) continue;
    }
    allowed.add(campaignId);
  }
  return allowed;
}

function validateStateChange(previousState: any, nextState: any, platformAdmin: boolean) {
  const organization = nextState?.organization;
  // A platform administrator is the one who suspends, cancels and reactivates; a stopped plan must not lock that out.
  const subscriptionReason = platformAdmin ? "" : subscriptionBlockReason(organization);
  if (subscriptionReason) {
    throw jsonResponse({ error: subscriptionReason, code: "subscription_inactive" }, 403);
  }

  const previousCampaigns = getCampaigns(previousState);
  const nextCampaigns = getCampaigns(nextState);
  const planLimit = getPlanLimit(organization?.plan);
  if (planLimit !== "Unlimited" && nextCampaigns.length > planLimit) {
    throw jsonResponse({
      error: `The ${organization?.plan ?? "current"} plan allows ${planLimit} campaign(s).`,
      code: "plan_limit_exceeded"
    }, 403);
  }

  if (nextCampaigns.length > previousCampaigns.length && planLimit !== "Unlimited" && previousCampaigns.length >= planLimit) {
    throw jsonResponse({
      error: "Campaign creation requires an upgraded plan.",
      code: "plan_limit_exceeded"
    }, 403);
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
  actorUserId: string | null,
  authorization: { route: string; role: string; customerSessionId: string | null }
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
  // Only a platform administrator changes plan, state, limits and credits. The database verifies the administrator again.
  const platformAdmin = authorization.route === "platform_admin";
  const nextState = platformAdmin ? merged.state : preserveSubscriptionTerms(snapshot.state, merged.state);
  validateStateChange(snapshot.state, nextState, platformAdmin);

  try {
    return await commitWorkspaceStateAtomic(admin, {
      workspaceId,
      expectedUpdatedAt,
      baseState,
      nextState,
      actorUserId,
      authorization,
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

    if (action === "load_campaign_admin") {
      const campaignId = String(body?.campaignId ?? "").trim();
      const campaignSlug = String(body?.campaignSlug ?? "").trim().toLowerCase();

      const denied = () => jsonResponse({
        error: "Campaign administration access denied.",
        code: "campaign_admin_scope_forbidden"
      }, 403);

      if (
        !access.user?.id ||
        access.authorizationRoute === "customer_session" ||
        !campaignId ||
        !campaignSlug
      ) return denied();

      const { data: membership, error: membershipError } = await admin
        .from("voiceup_workspace_members")
        .select("role")
        .eq("workspace_id", workspaceId)
        .eq("user_id", access.user.id)
        .eq("active", true)
        .maybeSingle();

      if (membershipError) throw membershipError;

      if (
        !membership ||
        !["campaign_admin", "workspace_admin", "platform_owner"].includes(membership.role)
      ) return denied();

      const snapshot = await readVersionedWorkspace(admin, workspaceId);

      const campaign = getCampaigns(snapshot.state).find(
        (item: any) =>
          item?.id === campaignId &&
          String(item?.slug ?? "").trim().toLowerCase() === campaignSlug
      );

      if (!campaign) return denied();

      const { data: assignments, error: assignmentError } = await admin
        .from("workspace_resource_members")
        .select("resource_id,resource_slug,cp2_expires_at,cp2_jurisdiction")
        .eq("workspace_id", workspaceId)
        .eq("user_id", access.user.id)
        .eq("application_key", "voiceup")
        .eq("resource_type", "campaign")
        .eq("resource_id", campaignId)
        .eq("role", "campaign_admin")
        .eq("active", true)
        .is("revoked_at", null);

      if (assignmentError) throw assignmentError;

      if (assignments?.length !== 1) return denied();

      const assignment = assignments[0];

      const assignedSlug = String(
        assignment.resource_slug ?? ""
      ).trim().toLowerCase();

      if (assignedSlug && assignedSlug !== campaignSlug) return denied();

      if (assignment.cp2_expires_at) {
        const expiresAt = Date.parse(String(assignment.cp2_expires_at));
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          return denied();
        }
      }

      // This endpoint returns campaign-wide operational data.
      // Restricted assignments must use jurisdiction-scoped APIs.
      if (assignment.cp2_jurisdiction != null) {
        return denied();
      }

      const projectedState = projectWorkspaceStateForAssignedCampaigns(
        snapshot.state,
        new Set([campaignId])
      );

      const scopedState = {
        campaigns: Array.isArray(projectedState.campaigns)
          ? projectedState.campaigns.map((entry: any) => {
              const { adminPasscode, ...safeCampaign } = entry;
              return safeCampaign;
            })
          : [],
        signers: projectedState.signers ?? [],
        scanItems: projectedState.scanItems ?? [],
        auditLogs: projectedState.auditLogs ?? [],
        organization: projectedState.organization ?? null,
        activeCampaignId: campaignId
      };

      return jsonResponse({
        state: scopedState,
        workspaceId,
        campaignId,
        campaignSlug,
        updatedAt: snapshot.updatedAt
      });
    }

    if (action === "load") {
      const snapshot = await readVersionedWorkspace(admin, workspaceId);
      const scopedCampaignIds = await resolveScopedCampaignIds(admin, workspaceId, access, snapshot.state);
      const projectedState = scopedCampaignIds !== null
        ? projectWorkspaceStateForAssignedCampaigns(snapshot.state, scopedCampaignIds)
        : snapshot.state;
      return jsonResponse({
        state: projectedState,
        baseState: projectedState ?? {},
        authorizationScope: JSON.stringify([access.authorizationRoute, access.role,
          scopedCampaignIds === null ? null : [...scopedCampaignIds].sort()]),
        authorizationExpiresAt: access.authorizationRoute === "customer_session"
          ? access.customerSession?.expires_at ?? null : null,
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

      const currentSnapshot = await readVersionedWorkspace(admin, workspaceId);
      const scopedCampaignIds = await resolveScopedCampaignIds(admin, workspaceId, access, currentSnapshot.state);
      if (access.role === "campaign_admin" && (!scopedCampaignIds || scopedCampaignIds.size === 0)) {
        throw new WorkspaceOwnershipError("campaign_admin_assignment_required");
      }

      let effectiveRequestedState = preparedState;
      let effectiveBaseState = baseState as Record<string, unknown>;
      if (scopedCampaignIds !== null) {
        const expectedProjectedBase = projectWorkspaceStateForAssignedCampaigns(currentSnapshot.state, scopedCampaignIds);
        if (!workspaceStatesEqual(expectedProjectedBase, baseState)) {
          return jsonResponse({
            error: "Workspace baseline does not match the loaded version. Reload before saving.",
            code: "workspace_state_conflict",
            retryable: true
          }, 409);
        }
        effectiveRequestedState = reconstructFullWorkspaceStateFromScopedProjection({
          authoritativeState: currentSnapshot.state,
          scopedRequestedState: preparedState,
          assignedCampaignIds: scopedCampaignIds
        });
        effectiveBaseState = (currentSnapshot.state ?? {}) as Record<string, unknown>;
      }

      const saved = await saveVersionedWorkspace(
        admin,
        workspaceId,
        effectiveRequestedState,
        effectiveBaseState,
        expectedUpdatedAt,
        foreignOwnership,
        access.role === "campaign_admin" ? scopedCampaignIds : null,
        access.user?.id ?? null,
        { route: access.authorizationRoute, role: access.role,
          customerSessionId: access.authorizationRoute === "customer_session" ? access.customerSession?.id ?? null : null }
      );
      const returnedState = scopedCampaignIds !== null
        ? projectWorkspaceStateForAssignedCampaigns(saved.state, scopedCampaignIds)
        : saved.state;
      return jsonResponse({ ok: true, state: returnedState, updatedAt: saved.updatedAt });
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
