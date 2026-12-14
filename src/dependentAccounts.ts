import { getCurrentSupporterIdentity, getSupporterAuthClient } from "./supporterAuth.ts";
import type { PersistedCanonicalLocationReference } from "./businessOs/location/persistence/PersistedLocationReference.ts";

export interface DependentInvitation {
  invitationToken: string;
  expiresAt: string;
}

export interface DependentProvisioningResult {
  status: "activation_pending";
  accountId: string;
  chosenId: string;
}

export interface DependentParticipationSummary {
  id: string;
  workspaceId: string;
  campaignId: string;
  decision: "pending" | "approved" | "rejected";
  canonicalSupporterId?: string;
}

export interface DependentAccountManifest {
  authUserId: string;
  accountId: string;
  chosenId: string;
  status: string;
  approvalStatus: string;
  profileComplete: boolean;
  participations: DependentParticipationSummary[];
}

export async function createDependentInvitation(authUserId: string): Promise<DependentInvitation> {
  const identity = await getCurrentSupporterIdentity();
  if (!identity || identity.id !== authUserId || identity.dependentAccount) throw new Error("dependent_invitation_denied");
  const { data, error } = await getSupporterAuthClient().functions.invoke<DependentInvitation>("voiceup-dependent-account", {
    body: { action: "create_invitation" }
  });
  if (error || !data?.invitationToken || !data.expiresAt) throw new Error("dependent_invitation_denied");
  if ((await getCurrentSupporterIdentity())?.id !== authUserId) throw new Error("account_changed");
  return data;
}

export async function provisionDependentAccount(
  invitationToken: string,
  chosenId: string,
  password: string
): Promise<DependentProvisioningResult> {
  const { data, error } = await getSupporterAuthClient().functions.invoke<DependentProvisioningResult>("voiceup-dependent-account", {
    body: { action: "provision", invitationToken, chosenId, password }
  });
  if (error || data?.status !== "activation_pending" || !data.accountId || !data.chosenId) {
    throw new Error("dependent_provisioning_denied");
  }
  return data;
}

export async function loadDependentAccountManifest(authUserId: string): Promise<DependentAccountManifest> {
  const { data, error } = await getSupporterAuthClient().rpc<DependentAccountManifest>("voiceup_get_dependent_account_manifest", {
    p_expected_auth_user_id: authUserId
  });
  if (error || !data || data.authUserId !== authUserId || !Array.isArray(data.participations)) {
    throw new Error("dependent_manifest_denied");
  }
  return data;
}

export async function submitDependentParticipation(input: {
  campaignId: string;
  campaignSlug: string;
  consentText: string;
  consentGranted: boolean;
  profile: Record<string, string>;
  locationReference?: PersistedCanonicalLocationReference | null;
}): Promise<string> {
  if (input.consentGranted !== true) throw new Error("dependent_consent_required");
  const { data, error } = await getSupporterAuthClient().rpc<string>("voiceup_submit_dependent_participation_v3", {
    p_campaign_id: input.campaignId,
    p_campaign_slug: input.campaignSlug,
    p_consent_text: input.consentText,
    p_consent_granted: input.consentGranted,
    p_profile: input.profile,
    p_location_reference: input.locationReference ?? null
  });
  if (error || typeof data !== "string") throw new Error("dependent_participation_denied");
  return data;
}
