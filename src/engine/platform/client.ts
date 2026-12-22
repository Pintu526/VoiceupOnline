// Browser client for the Engine platform. Writes that need the kernel go through the voiceup-engine Edge Function;
// authorization-scoped reads and lifecycle commands call the database functions directly with the user's session.
import { EngineError, toEngineError } from "./commands.ts";
import type { Blueprint } from "../contracts.ts";
import type { ServerImpact } from "../runtime/upgradeImpact.ts";

export interface EngineSupabase {
  rpc(name: string, args?: Record<string, unknown>, options?: { get?: boolean }): PromiseLike<{ data: unknown; error: unknown }>;
  functions: {
    invoke(name: string, options: { body: Record<string, unknown> }): Promise<{ data: unknown; error: unknown }>;
  };
}

export type ReleaseClass = "preview" | "production";

export interface InstallationSummary {
  installationId: string; slug: string; status: string; releaseClass: ReleaseClass; activeVersion: number | null;
  application: string; roles: { role: string; scope: string[] }[];
}

export function createEnginePlatformClient(supabase: EngineSupabase) {
  async function rpc<T>(name: string, args: Record<string, unknown> = {}, options?: { get: true }): Promise<T> {
    const { data, error } = await (options ? supabase.rpc(name, args, options) : supabase.rpc(name, args));
    if (error) throw toEngineError(error);
    return data as T;
  }
  async function command<T>(action: string, input: Record<string, unknown>): Promise<T> {
    const { data, error } = await supabase.functions.invoke("voiceup-engine", { body: { action, input } });
    const payload = data as { ok?: boolean; result?: T; error?: string; detail?: string; issues?: [] } | null;
    if (payload?.ok) return payload.result as T;
    const context = (error as { context?: { status?: number; json?: () => Promise<unknown> } } | null)?.context;
    const body = payload ?? (await context?.json?.().catch(() => null) as typeof payload);
    throw new EngineError(context?.status ?? 500, body?.error ?? "internal_error", body?.detail, body?.issues);
  }
  return {
    createApplication: (applicationKey: string, name: string) =>
      command<{ applicationId: string }>("create_application", { applicationKey, name }),
    saveDraft: (applicationKey: string, expectedRevision: number | null, dna: Blueprint) =>
      command<{ revision: number; sha256: string; issueCount: number }>("save_draft", { applicationKey, expectedRevision, dna }),
    publishVersion: (applicationKey: string, expectedDraftRevision: number, previewSha256: string) =>
      command<{ version: number; sha256: string }>("publish_version", { applicationKey, expectedDraftRevision, previewSha256 }),
    getDraft: (applicationKey: string) => rpc<{ revision: number | null; dna: Blueprint | null; sha256: string | null; issues: [] }>(
      "voiceup_engine_get_draft", { p_application_key: applicationKey }),
    listVersions: (applicationKey: string) => rpc<{ version: number; sha256: string; pins: string[] }[]>(
      "voiceup_engine_list_versions", { p_application_key: applicationKey }),
    provisionInstallation: (input: { applicationKey: string; version: number; workspaceId: string; slug: string;
      releaseClass: ReleaseClass; idempotencyKey: string }) => rpc<{ installationId: string; status: string; replayed: boolean }>(
      "voiceup_engine_provision_installation", {
        p_application_key: input.applicationKey, p_version: input.version, p_workspace_id: input.workspaceId,
        p_slug: input.slug, p_release_class: input.releaseClass, p_idempotency_key: input.idempotencyKey
      }),
    // A breaking move needs the acknowledgement returned by upgradeImpact for exactly this move (ENG-IR-005).
    setActiveVersion: (installationId: string, version: number, expectedVersion: number, reason: string, acknowledgement?: string) =>
      rpc("voiceup_engine_set_active_version", {
        p_installation_id: installationId, p_version: version, p_expected_version: expectedVersion, p_reason: reason,
        ...(acknowledgement ? { p_acknowledgement: acknowledgement } : {})
      }),
    upgradeImpact: (installationId: string, version: number) =>
      rpc<ServerImpact>("voiceup_engine_upgrade_impact", { p_installation_id: installationId, p_version: version }),
    setInstallationStatus: (installationId: string, status: "active" | "suspended" | "archived", expectedStatus: string, reason: string) =>
      rpc("voiceup_engine_set_installation_status", {
        p_installation_id: installationId, p_status: status, p_expected_status: expectedStatus, p_reason: reason
      }),
    saveOwnerDraft: (applicationKey: string, expectedRevision: number | null, source: Record<string, unknown>) =>
      rpc<{ applicationKey: string; revision: number }>("voiceup_engine_save_owner_draft", {
        p_application_key: applicationKey, p_expected_revision: expectedRevision, p_source: source
      }),
    ownerDrafts: () => rpc<{ applicationKey: string; name: string; revision: number; source: unknown; updatedAt: string;
      latestVersion: number | null }[]>("voiceup_engine_owner_drafts"),
    deleteOwnerDraft: (applicationKey: string, expectedRevision: number) =>
      rpc("voiceup_engine_delete_owner_draft", { p_application_key: applicationKey, p_expected_revision: expectedRevision }),
    myInstallations: () => rpc<InstallationSummary[]>("voiceup_engine_my_installations"),
    installation: (installationId: string) => rpc("voiceup_engine_installation", { p_installation_id: installationId }),
    listMembers: (installationId: string) => rpc("voiceup_engine_list_members", { p_installation_id: installationId }),
    grantMembership: (installationId: string, accountId: string, roleKey: string, scopePath: string[] = []) =>
      rpc("voiceup_engine_grant_membership", {
        p_installation_id: installationId, p_account_id: accountId, p_role_key: roleKey, p_scope_path: scopePath
      }),
    revokeMembership: (installationId: string, membershipId: string) =>
      rpc("voiceup_engine_revoke_membership", { p_installation_id: installationId, p_membership_id: membershipId }),
    /** Server-side portal admission: the memberships that admit the caller, or 403 (ENG-IR-009). */
    portal: (installationId: string, portal: "customer" | "seller" | "provider" | "admin") =>
      rpc<{ installationId: string; portal: string; access: { role: string; scope: string[] }[] }>("voiceup_engine_portal", {
        p_installation_id: installationId, p_portal: portal
      }),
    /** Members whose role predates the portal permissions; no portal opens for them until confirmed (ENG-IR-012). */
    portalReview: (installationId: string) =>
      rpc<{ membershipId: string; role: string; scope: string[]; confirmedPortals: string[] }[]>("voiceup_engine_portal_review", {
        p_installation_id: installationId
      }),
    confirmPortalAccess: (installationId: string, membershipId: string, portal: "customer" | "seller" | "provider", confirmed: boolean, reason: string) =>
      rpc<{ changed: boolean }>("voiceup_engine_confirm_portal_access", {
        p_installation_id: installationId, p_membership_id: membershipId, p_portal: portal, p_confirmed: confirmed, p_reason: reason
      }),
    can: (installationId: string, action: string, scopePath: string[] = []) =>
      rpc<boolean>("voiceup_engine_can", { p_installation_id: installationId, p_action: action, p_scope_path: scopePath }),
    // GET so browsers cache the projection and revalidate it with the server's ETag (AR-04).
    runtime: (target: { slug?: string; host?: string }) =>
      rpc("voiceup_engine_runtime", target.host ? { p_host: target.host } : { p_slug: target.slug ?? null }, { get: true })
  };
}
