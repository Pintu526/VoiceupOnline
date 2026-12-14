import { corsHeaders, createAdminClient, jsonResponse, readWorkspace } from "../_shared/voiceup.ts";
import { requireCampaignNotificationAccess } from "../_shared/notificationAuthorization.ts";
import { createOdishaProfileSourceReader, discoverOdishaAnimalWelfareAuthority, readLimitedAuthorityText } from "../_shared/odishaAuthorityDiscovery.ts";
import { discoverPublicOfficeholderProfile, publicProfileFields, type PublicProfileField } from "../_shared/publicOfficeholderProfiles.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  try {
    const body = JSON.parse(await readLimitedAuthorityText(new Response(request.body), 4096));
    const { workspaceId, campaignId, field } = body ?? {};
    if (typeof workspaceId !== "string" || typeof campaignId !== "string" || workspaceId.length > 256 || campaignId.length > 256
        || (field !== undefined && !publicProfileFields.includes(field))) {
      return jsonResponse({ error: "invalid_request" }, 400);
    }
    const admin = createAdminClient();
    const access = await requireCampaignNotificationAccess(request, admin, workspaceId, campaignId);
    if (access.role !== "platform_owner" && access.role !== "workspace_admin") {
      return jsonResponse({ error: "authority_discovery_forbidden" }, 403);
    }
    const state = await readWorkspace(admin, workspaceId);
    const campaigns = Array.isArray(state?.campaigns) ? state.campaigns.filter((item: { id?: string }) => item?.id === campaignId) : [];
    if (campaigns.length !== 1) return jsonResponse({ error: "authority_scope_unsupported" }, 422);
    const campaign = campaigns[0];
    const { data: locationReference, error } = await admin.rpc("voiceup_validate_persisted_location_reference_v1", {
      candidate: campaign.locationReference ?? null
    });
    if (error || !locationReference) return jsonResponse({ error: "authority_scope_unsupported" }, 422);
    const discovery = await discoverOdishaAnimalWelfareAuthority({ ...campaign, locationReference });
    const phone = discovery.fields.phone;
    discovery.publicProfile = await discoverPublicOfficeholderProfile({
      name: discovery.fields.officeholder.value, role: discovery.fields.designation.value, department: discovery.fields.department.value,
      departmentSource: discovery.fields.officeholder.evidence.sourceUrl,
      ...(phone ? { departmentPhone: { value: phone.value, sourceUrl: phone.evidence.sourceUrl } } : {})
    }, createOdishaProfileSourceReader(), new Date(), field as PublicProfileField | undefined);
    return jsonResponse({ discovery, locationReference });
  } catch (error) {
    if (error instanceof Response) return error;
    const message = error instanceof Error ? error.message : "";
    if (message === "authority_scope_unsupported") return jsonResponse({ error: message }, 422);
    return jsonResponse({ error: "authority_sources_unavailable_or_uncorroborated" }, 503);
  }
});
