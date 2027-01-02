// Pure, framework-agnostic decision logic for the `provision-workspace-member`
// Edge Function. This file intentionally has NO imports (not Deno's
// supabase-js client, not Node, not the frontend `src/` tree) so it can be:
//  - imported by the Edge Function (`./index.ts`) at the Deno runtime, and
//  - imported directly by `node --test` for fast, deterministic unit tests
//    of every authorization/provisioning/replacement decision, without a
//    live Supabase project or service-role secret.
//
// Generic across every future Business OS application: nothing here is
// specific to VoiceUp, campaigns, or any particular plan/pricing model.

export interface ProvisionAssignmentInput {
  resourceType: string;
  resourceId: string;
  resourceSlug: string;
}

export interface ProvisionRequestBody {
  workspaceId: string;
  applicationKey: string;
  role: string;
  email: string;

  selfAssign: boolean;
  assignment: ProvisionAssignmentInput;
}

export type ProvisionRequestValidation =
  | { valid: true; request: ProvisionRequestBody }
  | { valid: false; error: string };

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Validates the wire-shape of a provisioning request before any DB/Auth work happens. */
export function validateProvisionRequest(body: unknown): ProvisionRequestValidation {
  const candidate = (body ?? {}) as Partial<ProvisionRequestBody>;
  if (!isNonEmptyString(candidate.workspaceId)) return { valid: false, error: "workspaceId is required." };
  if (!isNonEmptyString(candidate.applicationKey)) return { valid: false, error: "applicationKey is required." };
  if (!isNonEmptyString(candidate.role)) return { valid: false, error: "role is required." };
  const selfAssign = candidate.selfAssign === true;
  if (!selfAssign && !isNonEmptyString(candidate.email)) return { valid: false, error: "email is required." };
  if (!selfAssign && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate.email!.trim())) {
    return { valid: false, error: "A valid email is required." };
  }
  const assignment = candidate.assignment;
  if (!assignment || typeof assignment !== "object") return { valid: false, error: "assignment is required." };
  if (!isNonEmptyString(assignment.resourceType)) return { valid: false, error: "assignment.resourceType is required." };
  if (!isNonEmptyString(assignment.resourceId)) return { valid: false, error: "assignment.resourceId is required." };

  return {
    valid: true,
    request: {
      workspaceId: candidate.workspaceId!.trim(),
      applicationKey: candidate.applicationKey!.trim(),
      role: candidate.role!.trim(),
      email: isNonEmptyString(candidate.email) ? normalizeProvisioningEmail(candidate.email) : "",

      selfAssign,
      assignment: {
        resourceType: assignment.resourceType.trim(),
        resourceId: assignment.resourceId.trim(),
        resourceSlug: isNonEmptyString(assignment.resourceSlug) ? assignment.resourceSlug.trim() : ""
      }
    }
  };
}

export function normalizeProvisioningEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Authorization: only an existing platform admin, or an existing
 * `workspace_admin`/`platform_owner` role for the EXACT target workspace, may
 * provision workspace members. Role/workspace claims must always come from a
 * database lookup performed by the caller (never trust values sent by the
 * browser) -- this function only makes the yes/no decision from the already
 * DB-verified booleans.
 */
export function isCallerAuthorizedToProvision(input: {
  isPlatformAdmin: boolean;
  callerWorkspaceRole: string;
}): boolean {
  return input.isPlatformAdmin || input.callerWorkspaceRole === "workspace_admin" || input.callerWorkspaceRole === "platform_owner";
}

const VALID_PROVISIONING_ROLES = new Set([
  "platform_owner",
  "workspace_admin",
  "campaign_admin",
  "field_officer",
  "viewer"
]);

export type RoleTransitionAuthorization =
  | { allowed: true }
  | { allowed: false; code: "unauthorized" | "platform_privilege_required" | "invalid_role"; reason: string };

/**
 * Enforces strict separation between platform-level provisioning and
 * application/workspace resource provisioning. Workspace administrators may NEVER
 * grant platform_owner or elevate across platform boundaries.
 */
export function authorizeProvisioningRoleTransition(input: {
  isPlatformAdmin: boolean;
  callerWorkspaceRole: string;
  targetRole: string;
  applicationKey: string;
  resourceType: string;
}): RoleTransitionAuthorization {
  if (!VALID_PROVISIONING_ROLES.has(input.targetRole)) {
    return {
      allowed: false,
      code: "invalid_role",
      reason: `Unsupported provisioning role: ${input.targetRole}.`
    };
  }
  if (input.targetRole === "platform_owner") {
    if (!input.isPlatformAdmin || input.resourceType === "campaign") {
      return {
        allowed: false,
        code: "platform_privilege_required",
        reason: "Only authorized platform owners may assign platform-level privileges outside campaign scope."
      };
    }
    return { allowed: true };
  }
  if (input.isPlatformAdmin || input.callerWorkspaceRole === "workspace_admin") {
    return { allowed: true };
  }
  return {
    allowed: false,
    code: "unauthorized",
    reason: "You are not authorized to provision workspace or resource members."
  };
}

export type AuthUserDecision =
  | { action: "create" }
  | { action: "reuse"; userId: string }
  | { action: "conflict"; reason: string };

/**
 * Decides what to do with a resolved Auth user lookup for the normalized
 * email. Never returns a decision that would change an existing user's
 * password -- "reuse" means "link this existing identity", not "overwrite
 * its credentials".
 */
export function decideAuthUserProvisioning(input: {
  existingUserId: string | null;
  existingUserIsPlatformOwnerElsewhere: boolean;
  email?: string;
}): AuthUserDecision {
  const email = (input.email ?? "").trim().toLowerCase();
  if (email && (/\.invalid$/i.test(email) || /@([a-z0-9-]+\.)*voiceup\.internal$/i.test(email))) {
    return {
      action: "conflict",
      reason: "Internal or dependent aliases cannot be provisioned as personal administrative accounts."
    };
  }
  if (!input.existingUserId) return { action: "create" };
  if (input.existingUserIsPlatformOwnerElsewhere) {
    return {
      action: "conflict",
      reason:
        "This email belongs to an existing platform administrator identity and cannot be safely reused as a resource assignment for a different workspace."
    };
  }
  return { action: "reuse", userId: input.existingUserId };
}

export interface ExistingResourceAssignment {
  id: string;
  userId: string;
  active: boolean;
}

export type AssignmentTransition =
  | { action: "create" }
  | { action: "already_active" }
  | { action: "replace"; previousAssignmentId: string };

/**
 * Decides the transition for the (workspace, applicationKey, role,
 * resourceType, resourceId) assignment slot: create a new one, treat an
 * idempotent retry as a no-op, or revoke the previous administrator's
 * assignment and create a fresh active one for the newly resolved user.
 */
export function decideAssignmentTransition(
  existing: ExistingResourceAssignment | null,
  resolvedUserId: string
): AssignmentTransition {
  if (!existing || !existing.active) return { action: "create" };
  if (existing.userId === resolvedUserId) return { action: "already_active" };
  return { action: "replace", previousAssignmentId: existing.id };
}

export interface ProvisioningFailure {
  status: number;
  code: string;
  message: string;
}

const NOTHING_STORED = "Nothing was assigned.";

/**
 * Turns the reason of the database into an answer a person can act on. The membership, the assignment and the audit line are written
 * together or not at all, so the same request can always be sent again. Raw database text is never handed on.
 */
export function describeAtomicFailure(reason: string | undefined): ProvisioningFailure {
  const text = reason ?? "";
  const is = (name: string) => text.includes(name);
  if (is("assignment_version_conflict")) {
    return { status: 409, code: "assignment_conflict", message: `Somebody else changed this assignment in the meantime. ${NOTHING_STORED} Reload the page and check who is assigned now.` };
  }
  if (is("member_email_required")) {
    return { status: 422, code: "member_email_required", message: `This sign-in account has no email address, and this workspace needs one for every member. ${NOTHING_STORED} Ask the person to add an email address to the account, then try again.` };
  }
  if (is("member_account_unknown")) {
    return { status: 409, code: "member_account_unknown", message: `The sign-in account of this person no longer exists. ${NOTHING_STORED} Try again to invite the person anew.` };
  }
  if (is("platform_privilege_required") || is("workspace_admin_required") || is("workspace_provisioning_forbidden")) {
    return { status: 403, code: "forbidden", message: `You are not allowed to give this role. ${NOTHING_STORED}` };
  }
  if (is("invalid_provisioning_request") || is("cp2_jurisdiction_does_not_cover_campaign")) {
    return { status: 400, code: "invalid_request", message: `The role or the area does not fit this campaign. ${NOTHING_STORED}` };
  }
  return { status: 500, code: "atomic_provisioning_failed", message: `The person could not be assigned because of a fault in the system. ${NOTHING_STORED} You can safely try again; nobody is added twice.` };
}
