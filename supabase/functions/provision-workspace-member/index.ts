// Generic Supabase Edge Function: provisions (or safely re-provisions) a real
// Supabase Auth user as a member of a workspace, assigned to a specific
// resource (e.g. a VoiceUp campaign). Deliberately contains no
// application-specific hard-coded users, slugs, plans, passwords, or
// workspace IDs -- every future Business OS application can call this same
// function with its own `applicationKey`.
import {
  corsHeaders,
  createAdminClient,
  findAuthUserByEmail,
  getUser,
  getWorkspaceRole,
  isPlatformAdmin,
  jsonResponse,
  parseJson
} from "../_shared/voiceup.ts";
import {
  authorizeProvisioningRoleTransition,
  decideAssignmentTransition,
  decideAuthUserProvisioning,
  describeAtomicFailure,
  isCallerAuthorizedToProvision,
  validateProvisionRequest,
  type ExistingResourceAssignment
} from "./logic.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const body = await parseJson(req);
    const validation = validateProvisionRequest(body);
    if (!validation.valid) {
      return jsonResponse({ error: validation.error, code: "invalid_request" }, 400);
    }
    const request = validation.request;

    // ── Authorization: identify the caller from their bearer token and verify,
    // via the database, that they may manage the target workspace. Never trust
    // role/workspace claims sent by the browser. ──────────────────────────────
    const caller = await getUser(req);
    if (!caller) {
      return jsonResponse({ error: "A valid Supabase session is required.", code: "unauthenticated" }, 401);
    }

    const admin = createAdminClient();
    const [callerIsPlatformAdmin, callerWorkspaceRole] = await Promise.all([
      isPlatformAdmin(admin, caller.id),
      getWorkspaceRole(admin, request.workspaceId, caller.id)
    ]);

    if (!isCallerAuthorizedToProvision({ isPlatformAdmin: callerIsPlatformAdmin, callerWorkspaceRole })) {
      return jsonResponse({ error: "You are not authorized to manage this workspace.", code: "unauthorized" }, 403);
    }

    const roleAuthorization = authorizeProvisioningRoleTransition({
      isPlatformAdmin: callerIsPlatformAdmin,
      callerWorkspaceRole,
      targetRole: request.role,
      applicationKey: request.applicationKey,
      resourceType: request.assignment.resourceType
    });
    if (!roleAuthorization.allowed) {
      return jsonResponse({ error: roleAuthorization.reason, code: roleAuthorization.code }, 403);
    }

    // ── Auth user: create or safely reuse, never overwrite an unrelated
    // user's password. ─────────────────────────────────────────────────────
    let userId: string;
    let authUserAction: "create" | "reuse";
    if (request.selfAssign) {
      userId = caller.id;
      authUserAction = "reuse";
    } else {
      const existingUser = await findAuthUserByEmail(admin, request.email);
      let existingUserIsPlatformOwnerElsewhere = false;
      if (existingUser) {
        const { data: platformRow } = await admin
          .from("voiceup_workspace_members")
          .select("workspace_id")
          .eq("user_id", existingUser.id)
          .eq("role", "platform_owner")
          .neq("workspace_id", request.workspaceId)
          .maybeSingle();
        existingUserIsPlatformOwnerElsewhere = Boolean(platformRow);
      }

      const authDecision = decideAuthUserProvisioning({
        existingUserId: existingUser?.id ?? null,
        existingUserIsPlatformOwnerElsewhere,
        email: request.email
      });
      if (authDecision.action === "conflict") {
        return jsonResponse({ error: authDecision.reason, code: "identity_conflict" }, 409);
      }

      authUserAction = authDecision.action;
      if (authDecision.action === "create") {
        // R12: Use Supabase Auth's native invitation/confirmation mechanism and NEVER
        // fabricate recipient-owned email confirmation (email_confirm is NEVER true).
        const invited = await admin.auth.admin.inviteUserByEmail(request.email, {
          data: {
            voiceup_provisioned_workspace_id: request.workspaceId,
            voiceup_provisioned_role: request.role
          }
        });
        if (!invited.error && invited.data?.user) {
          userId = invited.data.user.id;
        } else {
          const { data: created, error: createError } = await admin.auth.admin.createUser({
            email: request.email,
            email_confirm: false,
            app_metadata: {
              voiceup_admin_provisioned_unverified: true,
              voiceup_provisioned_workspace_id: request.workspaceId
            }
          });
          if (createError || !created?.user) {
            console.error("provision-workspace-member", "account_not_created", createError?.code ?? "");
            return jsonResponse({ error: "The sign-in account could not be prepared. Nothing was assigned. Check the address and try again; if the person already has an account, ask them to sign in once first.", code: "account_not_created" }, 502);
          }
          userId = created.user.id;
        }
      } else {
        // Reuse: identity is linked, existing user credentials & verification state are untouched.
        userId = authDecision.userId;
      }
    }

    // ── Workspace-level membership (upsert, active). Preserve an existing
    // administrator role: Campaign Admin is a resource assignment, not a
    // replacement for Organization/Workspace Admin privileges. ─────────────
    const { data: existingMembership, error: existingMembershipError } = await admin
      .from("voiceup_workspace_members")
      .select("role")
      .eq("workspace_id", request.workspaceId)
      .eq("user_id", userId)
      .maybeSingle();
    if (existingMembershipError) {
      return jsonResponse(
        { error: "The members of this workspace could not be read. Nothing was assigned. You can safely try again.", code: "membership_lookup_failed", userId },
        500
      );
    }
    const preflightMembershipRole = ["platform_owner", "workspace_admin"].includes(existingMembership?.role ?? "")
      ? existingMembership!.role
      : request.role;

    const { data: existingAssignmentRow, error: existingAssignmentError } = await admin
      .from("workspace_resource_members")
      .select("id,user_id,active")
      .eq("workspace_id", request.workspaceId)
      .eq("application_key", request.applicationKey)
      .eq("role", request.role)
      .eq("resource_type", request.assignment.resourceType)
      .eq("resource_id", request.assignment.resourceId)
      .eq("active", true)
      .maybeSingle();

    if (existingAssignmentError) {
      return jsonResponse(
        { error: "The present assignment could not be read. Nothing was assigned. You can safely try again.", code: "assignment_lookup_failed", userId },
        500
      );
    }

    const existingAssignment: ExistingResourceAssignment | null = existingAssignmentRow
      ? { id: existingAssignmentRow.id, userId: existingAssignmentRow.user_id, active: existingAssignmentRow.active }
      : null;
    const expectedPreviousAssignmentId = typeof (body as Record<string, unknown>)?.expectedPreviousAssignmentId === "string"
      ? String((body as Record<string, unknown>).expectedPreviousAssignmentId)
      : existingAssignment?.id ?? null;

    // R13: Execute membership upsert, conflicting assignment revocation, new assignment
    // insert, and audit record inside ONE atomic locked SQL transaction.
    const { data: atomicResult, error: atomicError } = await admin.rpc("voiceup_provision_workspace_member_atomic", {
      p_actor_user_id: caller.id,
      p_workspace_id: request.workspaceId,
      p_target_user_id: userId,
      p_application_key: request.applicationKey,
      p_role: request.role,
      p_resource_type: request.assignment.resourceType,
      p_resource_id: request.assignment.resourceId,
      p_resource_slug: request.assignment.resourceSlug || null,
      p_expected_previous_assignment_id: expectedPreviousAssignmentId
    });

    if (atomicError || !atomicResult) {
      const failure = describeAtomicFailure(atomicError?.message);
      // The database text stays in the function's own log. Nothing was stored: membership, assignment and audit line are one transaction.
      console.error("provision-workspace-member", failure.code, atomicError?.code ?? "");
      return jsonResponse({ error: failure.message, code: failure.code, userId, accountReady: true }, failure.status);
    }

    const membershipRole = String((atomicResult as Record<string, unknown>).membershipRole ?? preflightMembershipRole);
    const assignmentId = String((atomicResult as Record<string, unknown>).assignmentId ?? "");
    const transitionAction = String((atomicResult as Record<string, unknown>).transition ?? decideAssignmentTransition(existingAssignment, userId).action);

    // Never log or return the plaintext password.
    return jsonResponse({
      userId,
      authUserAction,
      verificationRequired: authUserAction === "create",
      workspaceMembership: { workspaceId: request.workspaceId, role: membershipRole, active: true },
      assignment: {
        id: assignmentId,
        transition: transitionAction,
        resourceType: request.assignment.resourceType,
        resourceId: request.assignment.resourceId,
        resourceSlug: request.assignment.resourceSlug,
        active: true
      }
    });
  } catch (error) {
    console.error("provision-workspace-member", "unexpected_error", error instanceof Error ? error.name : "");
    return jsonResponse(
      { error: "The person could not be assigned because of a fault in the system. Nothing was assigned. You can safely try again.", code: "unexpected_error" },
      500
    );
  }
});
