import { createAdminClient } from "../_shared/voiceup.ts";
import { notificationEventRegistry } from "../_shared/notificationPolicyContract.ts";
import { requireFeatureAdmission } from "../_shared/featureAdmission.ts";
import { isPersonalDeliveryAddress } from "../_shared/deliveryRecipient.ts";
const env = (key: string) => Deno.env.get(key) ?? "";
const response = (status: number, body: unknown) => new Response(JSON.stringify(body), {status, headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const email = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
export function equalSecret(a: string,b: string) { if (!b || a.length!==b.length) return false; let diff=0; for(let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i); return diff===0; }
export function render(job: any) {
  if(job.locale!=="en") return null;
  if(job.campaign_id===null && job.event_type==="subscription.trial_expired" && job.template_key==="subscription_trial_expired_v1") return {subject:"VoiceUp: Trial expired",text:"Your workspace trial has expired. Sign in to VoiceUp to review your subscription and campaign availability."};
  const registry = notificationEventRegistry as Record<string,{templateKey:string}>;
  if(!job.campaign_id || !Object.prototype.hasOwnProperty.call(registry,job.event_type) || registry[job.event_type].templateKey!==job.template_key) return null;
  const action=job.event_type.split(".")[1];
  return {subject:`VoiceUp: Campaign ${action}`,text:`A campaign in your workspace was ${action}. Sign in to VoiceUp to review the campaign.`};
}
export function providerOutcome(status:number) { return status===408 || status===429 || status>=500 ? "retry" : "failed"; }
Deno.serve(async (req: Request) => {
  if(req.method!=="POST") return response(405,{error:"method_not_allowed"});
  if(env("SUPABASE_URL").replace(/\/$/,"")!=="https://ravweavcfrpiykfgtmbf.supabase.co") return response(403,{error:"development_only"});
  if(!equalSecret(req.headers.get("Authorization")??"",`Bearer ${env("VOICEUP_NOTIFICATION_WORKER_SECRET")}`) || env("VOICEUP_NOTIFICATION_WORKER_SECRET").length<32) return response(401,{error:"unauthorized"});
  if(env("VOICEUP_NOTIFICATION_DELIVERY_ENABLED")!=="true") return response(200,{deliveryEnabled:false,claimed:0});
  const key=env("RESEND_API_KEY"), sender=env("VOICEUP_RECEIPT_FROM_EMAIL").trim();
  if(key.length<20 || /\s/.test(key) || !email.test(sender) || sender.split("@")[1]!=="dev-mail.voiceup.live") return response(503,{error:"provider_unavailable"});
  try {
    const admin=createAdminClient();
    const {data:jobs,error}=await admin.rpc("voiceup_claim_notifications_v1",{p_limit:1});
    if(error || !Array.isArray(jobs)) return response(503,{error:"claim_failed"});
    if(!jobs.length) return response(200,{claimed:0});
    const j=jobs[0];
    if(!uuid.test(j.id)||!uuid.test(j.lease_token)) return response(500,{error:"invalid_lease"});
    const complete=async(outcome:string,code:string|null,provider:string|null=null)=>{
      const r=await admin.rpc("voiceup_complete_notification_v1",{p_id:j.id,p_lease:j.lease_token,p_outcome:outcome,p_provider_id:provider,p_failure_code:code});
      return response(r.error||r.data!==true?503:200,{claimed:1,outcome:r.error||r.data!==true?"completion_unconfirmed":outcome});
    };
    const message=render(j);
    if(!message || j.application_key!=="voiceup" || j.channel!=="email" || !uuid.test(j.recipient_user_id)) return await complete("cancelled","unsupported_job");
    const members=await admin.from("voiceup_workspace_members").select("role").eq("workspace_id",j.workspace_id).eq("user_id",j.recipient_user_id).eq("active",true);
    if(members.error) return await complete("retry","membership_lookup_failed");
    const roles=(members.data??[]).map((m:any)=>m.role);
    let allowed=roles.includes("workspace_admin");
    if(j.campaign_id!==null){
      const policy=await admin.from("voiceup_campaign_notification_policies").select("enabled,template_key").eq("workspace_id",j.workspace_id).eq("campaign_id",j.campaign_id).eq("event_type",j.event_type).eq("channel","email").maybeSingle();
      if(policy.error) return await complete("retry","policy_lookup_failed");
      if(!policy.data?.enabled || policy.data.template_key!==j.template_key) return await complete("cancelled","policy_disabled");
      if(!allowed && roles.includes("campaign_admin")){
        const assignment=await admin.from("workspace_resource_members").select("id,revoked_at,cp2_expires_at,cp2_jurisdiction").eq("workspace_id",j.workspace_id).eq("user_id",j.recipient_user_id).eq("application_key","voiceup").eq("resource_type","campaign").eq("resource_id",j.campaign_id).eq("role","campaign_admin").eq("active",true).is("revoked_at",null).maybeSingle();
        if(assignment.error) return await complete("retry","assignment_lookup_failed");
        const row=assignment.data;
        const notExpired=!row?.revoked_at && (!row?.cp2_expires_at || Date.parse(row.cp2_expires_at)>Date.now());
        if(row && notExpired){
          if(row.cp2_jurisdiction){
            const ws=await admin.from("voiceup_workspaces").select("data").eq("id",j.workspace_id).maybeSingle();
            if(ws.error) return await complete("retry","workspace_lookup_failed");
            const campaigns=Array.isArray(ws.data?.data?.campaigns)?ws.data.data.campaigns:[];
            const campaign=campaigns.find((c:any)=>c?.id===j.campaign_id);
            const cov=await admin.rpc("voiceup_cp2_jurisdiction_covers",{p_jurisdiction:row.cp2_jurisdiction,p_location:campaign?.locationReference??null});
            if(cov.error) return await complete("retry","jurisdiction_lookup_failed");
            allowed=cov.data===true;
          }else{
            allowed=true;
          }
        }else{
          allowed=false;
        }
      }
    }
    if(!allowed) return await complete("cancelled","recipient_unauthorized");
    const user=await admin.auth.admin.getUserById(j.recipient_user_id);
    if(user.error) return await complete("retry","recipient_lookup_failed");
    const u=user.data.user;
    if(!u?.email_confirmed_at || !isPersonalDeliveryAddress(u.email) || u.app_metadata?.voiceup_admin_provisioned_unverified===true) return await complete("cancelled","recipient_unverified");
    if(Date.parse(j.lease_expires_at)-Date.now()<20000) return await complete("retry","lease_near_expiry");
    // Never retry an old job beyond the provider's 24-hour idempotency window.
    if(!Number.isFinite(Date.parse(j.created_at)) || Date.now()-Date.parse(j.created_at)>23*3600000) return await complete("failed","idempotency_window_expired");
    let sent: Response;
    if (j.campaign_id !== null) {
      try {
        await requireFeatureAdmission(async parameters => await admin.rpc("voiceup_cp2_admit_feature", parameters).abortSignal(AbortSignal.timeout(2000)), {
          p_workspace_id: j.workspace_id, p_campaign_id: j.campaign_id, p_feature: "communication_hub", p_provider: "resend",
          p_idempotency_key: `notification:${j.id}`, p_units: 1
        });
      } catch { return await complete("retry", "feature_admission_unavailable"); }
    }
    try { sent=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${key}`,"Content-Type":"application/json","Idempotency-Key":`notification-${j.id}`},body:JSON.stringify({from:sender,to:[u.email],...message}),signal:AbortSignal.timeout(15000)}); }
    catch {return await complete("retry","provider_transport_failed");}
    if(!sent.ok) return await complete(providerOutcome(sent.status),"provider_rejected");
    const result=await sent.json().catch(()=>null);
    if(typeof result?.id!=="string" || !result.id.trim() || result.id.length>256) return await complete("retry","provider_reference_missing");
    return await complete("sent",null,result.id);
  } catch { return response(503,{error:"worker_failed"}); }
});
