import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  decodeJwtSecurityClaims,
  evaluateGovernanceSecurityPolicy,
  type JwtSecurityClaims
} from "./securityGovernancePolicy.ts";
export { decodeJwtSecurityClaims, evaluateGovernanceSecurityPolicy, type JwtSecurityClaims };

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json"
    }
  });
}

export function createAdminClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRoleKey) throw new Error("Missing Supabase service configuration.");
  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
}

export function createUserClient(req: Request) {
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anonKey) throw new Error("Missing Supabase anon configuration.");
  return createClient(url, anonKey, {
    global: {
      headers: {
        Authorization: req.headers.get("Authorization") ?? ""
      }
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
}

export async function parseJson(req: Request) {
  if (req.method === "OPTIONS") return null;
  try {
    return await req.json();
  } catch {
    return {};
  }
}

export async function sha256Hex(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function normalizePhone(value: string): string {
  const digits = value.replace(/\D/g, "");

  if (digits.startsWith("0") && /^0[6-9][0-9]{9}$/.test(digits)) {
    return digits.slice(1);
  }

  if (/^91[6-9][0-9]{9}$/.test(digits)) {
    return digits.slice(2);
  }

  return digits;
}

export function createSecureToken(prefix: string): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const random = Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `${prefix}_${random}`;
}

export async function getUser(req: Request) {
  const userClient = createUserClient(req);
  const { data, error } = await userClient.auth.getUser();
  if (error) return null;
  return data.user ?? null;
}

/**
 * Finds an existing Supabase Auth user by exact (normalized) email using the
 * admin API. The GoTrue admin `listUsers` endpoint has no server-side email
 * filter, so this performs a bounded pagination scan -- acceptable for the
 * low-frequency, admin-initiated provisioning operations this is used for.
 * Returns null if no match is found within the scanned pages.
 */
export async function findAuthUserByEmail(
  admin: ReturnType<typeof createAdminClient>,
  normalizedEmail: string,
  options: { maxPages?: number; perPage?: number } = {}
): Promise<{ id: string; email: string } | null> {
  const maxPages = options.maxPages ?? 20;
  const perPage = options.perPage ?? 200;
  for (let page = 1; page <= maxPages; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const users = data?.users ?? [];
    const match = users.find((user) => (user.email ?? "").trim().toLowerCase() === normalizedEmail);
    if (match) return { id: match.id, email: match.email ?? normalizedEmail };
    if (users.length < perPage) break;
  }
  return null;
}

export async function isPlatformAdmin(admin: ReturnType<typeof createAdminClient>, userId: string | null) {
  if (!userId) return false;
  const [workspaceResult, orgResult] = await Promise.all([
    admin
      .from("voiceup_workspace_members")
      .select("id")
      .eq("user_id", userId)
      .eq("role", "platform_owner")
      .eq("active", true)
      .limit(1)
      .maybeSingle(),
    admin
      .from("organization_members")
      .select("id")
      .eq("user_id", userId)
      .eq("role", "platform_owner")
      .limit(1)
      .maybeSingle()
  ]);
  if (workspaceResult.error || orgResult.error) {
    throw new Error("platform_authorization_lookup_failed");
  }
  return Boolean(workspaceResult.data || orgResult.data);
}

export async function getWorkspaceRole(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  userId: string | null
) {
  if (!userId) return "";
  const { data, error } = await admin
    .from("voiceup_workspace_members")
    .select("role")
    .eq("workspace_id", workspaceId)
    .eq("user_id", userId)
    .eq("active", true)
    .maybeSingle();
  if (error) throw new Error("workspace_authorization_lookup_failed");
  return data?.role ?? "";
}

export async function enforceRuntimeSecurityGovernance(
  req: Request,
  admin: ReturnType<typeof createAdminClient>,
  customerSession?: { created_at?: string | null } | null
): Promise<void> {
  const unavailable = () => jsonResponse({
    code: "governance_policy_unavailable",
    error: "Unable to verify the current security policy."
  }, 503);
  let response;
  try {
    response = await admin.rpc("voiceup_governance_runtime_policy", { p_application: "campaignos" });
  } catch {
    throw unavailable();
  }
  const data = response?.data;
  if (response?.error || !data || typeof data !== "object" || Array.isArray(data)
      || (data.applicationId !== undefined && data.applicationId !== "campaignos")) throw unavailable();
  const effective = data.effective;
  if (!effective || typeof effective !== "object" || Array.isArray(effective)) throw unavailable();
  const mfa = effective["security.mfa_required"];
  const timeout = effective["security.session_timeout_minutes"];
  // The RPC emits JSON null for an unconfigured key. A missing key indicates
  // a partial/older policy and cannot establish a successful authorization.
  if ((mfa != null && typeof mfa !== "boolean")
      || (timeout != null && (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout < 0))) {
    throw unavailable();
  }
  const verdict = evaluateGovernanceSecurityPolicy({
    effectiveSettings: effective,
    jwtClaims: decodeJwtSecurityClaims(req.headers.get("Authorization")),
    hasCustomerSession: Boolean(customerSession),
    customerSessionCreatedAt: customerSession?.created_at ?? null
  });
  if (!verdict.allowed) {
    throw jsonResponse({ error: verdict.error, code: verdict.code }, verdict.status);
  }
  if (mfa === undefined || timeout === undefined) throw unavailable();
}

export async function validateCustomerSession(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  token: string | undefined
) {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const { data, error } = await admin
    .from("voiceup_customer_sessions")
    .select("id, workspace_id, role, campaign_id, created_at, expires_at, revoked_at")
    .eq("workspace_id", workspaceId)
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (error || !data || data.revoked_at) return null;
  if (data.workspace_id !== workspaceId || data.role !== "organization_admin") return null;
  if (typeof data.campaign_id !== "string" || !data.campaign_id.trim()) return null;
  const expiry = new Date(data.expires_at).getTime();
  if (!Number.isFinite(expiry) || expiry <= Date.now()) return null;
  return data;
}

export async function requireWorkspaceAccess(
  req: Request,
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  customerSessionToken?: string
) {
  const access = await _requireWorkspaceAccessBase(req, admin, workspaceId, customerSessionToken);
  await enforceRuntimeSecurityGovernance(
    req,
    admin,
    access.authorizationRoute === "customer_session"
      ? (access.customerSession as { created_at?: string | null } | null)
      : null
  );
  return access;
}

async function _requireWorkspaceAccessBase(
  req: Request,
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  customerSessionToken?: string
) {
  const user = await getUser(req);
  const platformAdmin = await isPlatformAdmin(admin, user?.id ?? null);
  const role = await getWorkspaceRole(admin, workspaceId, user?.id ?? null);
  const customerSession = await validateCustomerSession(admin, workspaceId, customerSessionToken);
  if (!platformAdmin && !role && !customerSession) {
    throw new Response("Workspace access denied.", { status: 403 });
  }
  return {
    user,
    platformAdmin,
    authorizationRoute: platformAdmin ? "platform_admin" as const
      : role ? "workspace_member" as const : "customer_session" as const,
    role: platformAdmin ? "platform_owner" : role || customerSession?.role || "",
    customerSession
  };
}

export async function readWorkspace(admin: ReturnType<typeof createAdminClient>, workspaceId: string) {
  const { data, error } = await admin
    .from("voiceup_workspaces")
    .select("data")
    .eq("id", workspaceId)
    .maybeSingle();
  if (error) throw error;
  return data?.data ?? null;
}

export function getCampaigns(state: any) {
  return Array.isArray(state?.campaigns) ? state.campaigns : [];
}

export function getSigners(state: any) {
  return Array.isArray(state?.signers) ? state.signers : [];
}

export function calculateMetrics(campaign: any, signers: any[]) {
  const campaignSigners = signers.filter((signer) => signer.campaignId === campaign.id);
  const verified = campaignSigners.filter((signer) => signer.status === "verified").length;
  const pending = campaignSigners.filter((signer) => signer.status === "pending").length;
  const duplicates = campaignSigners.filter((signer) => signer.status === "duplicate").length;
  const online = campaignSigners.filter((signer) => signer.source === "online").length;
  const scanned = campaignSigners.filter((signer) => signer.source === "scan").length;
  const target = campaign.maxSignersAllowed > 0 ? campaign.maxSignersAllowed : campaign.goal;
  return {
    total: campaignSigners.length,
    verified,
    pending,
    duplicates,
    online,
    scanned,
    progress: target > 0 ? Math.min(Math.round((verified / target) * 100), 100) : 0
  };
}

export function sanitizePublicOrganization(organization: any) {
  if (!organization) return null;
  return {
    id: organization.id,
    name: organization.name,
    plan: organization.plan,
    subscriptionStatus: organization.subscriptionStatus,
    trialEndsAt: organization.trialEndsAt,
    monthlySignatureLimit: organization.monthlySignatureLimit,
    monthlyScanLimit: organization.monthlyScanLimit,
    monthlyMessageLimit: organization.monthlyMessageLimit,
    bonusSignatureCredits: organization.bonusSignatureCredits ?? 0,
    bonusScanCredits: organization.bonusScanCredits ?? 0,
    bonusMessageCredits: organization.bonusMessageCredits ?? 0,
    customBranding: Boolean(organization.customBranding),
    customDomain: organization.customDomain ?? "",
    ownerEmail: "",
    billingEmail: "",
    seats: organization.seats ?? 1,
    paymentReference: "",
    enabledFeatureKeys: organization.enabledFeatureKeys ?? []
  };
}

export function publicAuthoritiesForCampaign(state: any, campaign: any) {
  return Array.isArray(state?.authorities)
    ? state.authorities.filter((authority: any) => {
        if (authority.category && authority.category !== "Any" && authority.category !== campaign.category) return false;
        if (authority.state && campaign.state && authority.state !== campaign.state) return false;
        if (authority.district && campaign.district && authority.district !== campaign.district) return false;
        return true;
      })
      .map((authority: any) => {
        const { jurisdictionLocationReference: _privateJurisdiction, ...publicAuthority } = authority;
        return publicAuthority;
      })
    : [];
}

export function sanitizePublicCampaign(campaign: any) {
  if (!campaign || typeof campaign !== "object") return campaign;
  const {
    locationReference: _workspaceLocationReference,
    adminPasscode: _adminPasscode,
    adminEmail: _adminEmail,
    adminUrl: _adminUrl,
    adminProvisioningStatus: _adminProvisioningStatus,
    ...publicCampaign
  } = campaign;
  return publicCampaign;
}

export function buildPublicCampaignIndexRows(
  workspaceId: string,
  state: any
) {
  return getCampaigns(state)
    .filter((campaign: any) => campaign.slug && campaign.status === "Published")
    .map((campaign: any) => ({
      workspace_id: workspaceId,
      campaign_id: campaign.id,
      slug: campaign.slug,
      status: campaign.status,
      campaign: sanitizePublicCampaign(campaign),
      organization: sanitizePublicOrganization(state?.organization),
      authorities: publicAuthoritiesForCampaign(state, campaign),
      metrics: calculateMetrics(campaign, getSigners(state)),
      updated_at: new Date().toISOString()
    }));
}

export async function commitWorkspaceStateAtomic(
  admin: ReturnType<typeof createAdminClient>,
  input: {
    workspaceId: string;
    expectedUpdatedAt: string | null;
    baseState: Record<string, unknown>;
    nextState: Record<string, unknown>;
    allowCreate?: boolean;
    actorUserId?: string | null;
    changeSource?: string;
    authorization?: { route: string; role: string; customerSessionId: string | null };
  }
) {
  const { data, error } = await admin.rpc(input.authorization ? "voiceup_cp2_commit_authorized_workspace" : "voiceup_commit_workspace_state_v2", {
    p_workspace_id: input.workspaceId,
    p_expected_updated_at: input.expectedUpdatedAt,
    p_base_state: input.baseState,
    p_next_state: input.nextState,
    p_public_rows: buildPublicCampaignIndexRows(input.workspaceId, input.nextState),
    p_allow_create: input.allowCreate === true,
    p_actor_user_id: input.actorUserId ?? null,
    p_change_source: input.changeSource ?? "workspace_save",
    ...(input.authorization ? { p_authorization_route: input.authorization.route,
      p_expected_role: input.authorization.role, p_customer_session_id: input.authorization.customerSessionId } : {})
  });
  if (error) throw error;
  const result = data && typeof data === "object" && !Array.isArray(data)
    ? data as { state?: Record<string, unknown>; updatedAt?: string }
    : null;
  if (!result?.state || !result.updatedAt) throw new Error("atomic_workspace_commit_incomplete");
  return { state: result.state, updatedAt: result.updatedAt };
}

export function getPlanLimit(plan: string): number | "Unlimited" {
  if (plan === "Free Trial") return 1;
  if (plan === "Starter") return 1;
  if (plan === "Growth") return 5;
  return "Unlimited";
}

export function getSignatureLimit(plan: string): number {
  if (plan === "Free Trial") return 100;
  if (plan === "Starter") return 1000;
  if (plan === "Growth") return 25000;
  if (plan === "Pro Movement") return 100000;
  return 500000;
}

export function subscriptionBlockReason(organization: any): string {
  if (!organization) return "Workspace subscription is not configured.";
  if (organization.subscriptionStatus === "Active") return "";
  if (organization.subscriptionStatus === "Trial") {
    if (!organization.trialEndsAt) return "";
    const trialEnd = new Date(`${organization.trialEndsAt}T23:59:59`).getTime();
    return trialEnd >= Date.now() ? "" : "The trial has ended. Upgrade before continuing.";
  }
  return `Subscription is ${organization.subscriptionStatus || "not active"}.`;
}

export function hasDuplicateSigner(candidate: any, signers: any[], campaignId: string) {
  const email = String(candidate.email ?? "").trim().toLowerCase();
  const phone = normalizePhone(String(candidate.phone ?? ""));
  return signers.some((signer) => {
    if (signer.campaignId !== campaignId) return false;
    const signerEmail = String(signer.email ?? "").trim().toLowerCase();
    const signerPhone = normalizePhone(String(signer.phone ?? ""));
    return Boolean((email && signerEmail === email) || (phone && signerPhone === phone));
  });
}
