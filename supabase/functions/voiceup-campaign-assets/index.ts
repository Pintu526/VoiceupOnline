import { createAdminClient, createUserClient, getUser, corsHeaders, jsonResponse } from "../_shared/voiceup.ts";
import { fetchCanonicalPublishedCampaignBySlug } from "../_shared/publicCampaignIndex.ts";
import { assetBucket, assetFolder, assetKey, publishedFile, trialAssetScope } from "../_shared/campaignAssetScope.ts";
import { describeFile, validFile, MAX_BYTES } from "../../../src/campaignStudio/media.ts";

const fail = (status=403) => jsonResponse({error:"campaign_file_unavailable"}, status);
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok",{headers:corsHeaders});
  if (req.method !== "POST") return fail(405);
  try {
    const length=Number(req.headers.get("content-length"));
    const limit=MAX_BYTES+16384;
    if (length>limit || !req.body) return fail(413);
    // Gateways can forward chunked bodies without a Content-Length header.
    const reader=req.body.getReader();
    const chunks:Uint8Array<ArrayBuffer>[]=[];
    let total=0;
    for (;;) {
      const part=await reader.read();
      if(part.done) break;
      total+=part.value.length;
      if(total>limit){await reader.cancel();return fail(413);}
      chunks.push(part.value.slice());
    }
    if(!total || (length && length!==total)) return fail(400);
    const body=new Response(new Blob(chunks),{headers:req.headers});
    const admin=createAdminClient();
    const store=admin.storage.from(assetBucket);
    const multipart=req.headers.get("content-type")?.startsWith("multipart/form-data;");
    const form=multipart ? await body.formData() : null;
    const request=form ? JSON.parse(String(form.get("scope"))) : await body.json();
    let workspace:string, campaign:string;
    let file=request.file;
    if (request.slug !== undefined) {
      if (form || typeof request.slug!=="string" || typeof request.id!=="string") return fail();
      const resolved=await fetchCanonicalPublishedCampaignBySlug(admin,request.slug);
      if (!resolved.ok) return fail(404);
      const row=resolved.row;
      workspace=row.workspace_id;
      campaign=row.campaign_id;
      file=publishedFile(row.campaign,request.id);
      if (!file) return fail(404);
    } else {
      const caller=await getUser(req);
      if (!caller?.id || caller.is_anonymous) return fail(401);
      if (request.trial===true) {
        if (!caller.email_confirmed_at && !caller.phone_confirmed_at) return fail();
        const scope=await trialAssetScope(caller.id);
        workspace=scope.workspaceId;
        campaign=scope.campaignId;
      } else {
        workspace=request.workspaceId;
        campaign=request.campaignId;
        if (![workspace,campaign].every(x=>typeof x==="string" && x.trim() && x.length<=200)) return fail();
        const member=await admin.from("voiceup_workspace_members").select("role,active")
          .eq("workspace_id",workspace).eq("user_id",caller.id).maybeSingle();
        if (member.error) return fail();
        if (!member.data?.active || member.data.role!=="workspace_admin") {
          if (member.data?.active===false) return fail();
          const scope=await createUserClient(req).rpc("voiceup_cp2_configuration_context",{
            p_workspace_id:workspace,p_campaign_id:campaign
          });
          if (scope.error || !scope.data) return fail();
        }
      }
    }
    const folder=await assetFolder(workspace,campaign);
    if (form) {
      const upload=form.get("asset");
      if (!(upload instanceof File)) return fail(400);
      file=await describeFile(upload,String(form.get("alt")||""));
      const path=await assetKey(folder,file);
      const listing=await store.list(folder,{limit:33});
      if (listing.error) return fail(503);
      if (!listing.data.some(entry=>entry.name===path.split("/")[1])) {
        if (listing.data.length>=32) return fail(429);
        const {error}=await store.upload(path,await upload.arrayBuffer(),{contentType:"application/octet-stream",upsert:false});
        if (error) return fail(503);
      }
      return jsonResponse({file});
    }
    if (!file || !validFile(file)) return fail(404);
    const result=await store.download(await assetKey(folder,file));
    if (result.error || !result.data || result.data.size!==file.size) return fail(404);
    return new Response(result.data,{headers:{...corsHeaders,"Cache-Control":"private, no-store",
      "Content-Type":"application/octet-stream","Content-Disposition":"attachment","X-Content-Type-Options":"nosniff"}});
  } catch { return fail(400); }
});
