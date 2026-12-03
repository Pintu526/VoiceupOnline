import { corsHeaders, createAdminClient, jsonResponse } from "../_shared/voiceup.ts";
import { requireCampaignNotificationAccess } from "../_shared/notificationAuthorization.ts";
import { notificationEventRegistry, validateNotificationPolicy } from "../_shared/notificationPolicyContract.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({error: "method_not_allowed"}, 405);
  try {
    const reader = req.body?.getReader();
    if (!reader) return jsonResponse({error: "invalid_body"}, 400);
    const decoder = new TextDecoder();
    let size = 0, raw = "";
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) { await reader.cancel(); return jsonResponse({error: "body_too_large"}, 413); }
      raw += decoder.decode(value, {stream: true});
    }
    raw += decoder.decode();
    let body;
    try { body = JSON.parse(raw); } catch { return jsonResponse({error: "invalid_json"}, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["action", "workspaceId", "campaignId", "policy"].includes(k)) || typeof body.workspaceId !== "string" || typeof body.campaignId !== "string" || !["list", "save"].includes(body.action)) return jsonResponse({error: "invalid_request"}, 400);
    const admin = createAdminClient();
    const access = await requireCampaignNotificationAccess(req, admin, body.workspaceId, body.campaignId);
    if (body.action === "list") {
      const {data, error} = await admin.from("voiceup_campaign_notification_policies").select("event_type,channel,enabled,revision,template_key,updated_at").eq("workspace_id", access.workspaceId).eq("campaign_id", access.campaignId);
      if (error) throw error;
      return jsonResponse({policies: data, registry: notificationEventRegistry, deliveryEnabled: Deno.env.get("VOICEUP_NOTIFICATION_DELIVERY_ENABLED") === "true" && Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "") === "https://ravweavcfrpiykfgtmbf.supabase.co"});
    }
    let policy;
    try { policy = validateNotificationPolicy(body.policy); } catch { return jsonResponse({error: "invalid_policy"}, 400); }
    const {data, error} = await admin.rpc("voiceup_save_notification_policy_v1", {
      p_actor_user_id: access.userId, p_workspace_id: access.workspaceId, p_campaign_id: access.campaignId,
      p_event_type: policy.eventType, p_channel: policy.channel, p_enabled: policy.enabled,
      p_template_key: policy.templateKey, p_configuration: policy.configuration, p_expected_revision: policy.expectedRevision
    });
    if (error) {
      if (error.code === "40001") return jsonResponse({error: "revision_conflict"}, 409);
      if (error.code === "42501") return jsonResponse({error: "access_denied"}, 403);
      if (error.code === "22023") return jsonResponse({error: "invalid_policy"}, 400);
      throw error;
    }
    return jsonResponse({policy: data, deliveryEnabled: Deno.env.get("VOICEUP_NOTIFICATION_DELIVERY_ENABLED") === "true" && Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "") === "https://ravweavcfrpiykfgtmbf.supabase.co"});
  } catch (error) {
    if (error instanceof Response) return error;
    return jsonResponse({error: "notification_policy_error"}, 500);
  }
});
