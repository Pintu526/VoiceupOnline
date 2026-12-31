
/* VOICEUP_BANNER_AI_V1 */
const MODEL="@cf/black-forest-labs/flux-1-schnell";
const LIMIT=5;

function reply(status,data){
 return Response.json(data,{
   status,
   headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}
 });
}

export async function onRequest({request,env}){
 const url=new URL(request.url);
 const h=url.hostname;

 if(h!=="voiceup-staging.pages.dev"&&
    !h.endsWith(".voiceup-staging.pages.dev"))
   return reply(404,{error:"Disabled"});

 if(env.BANNER_AI_FREE_PLAN_CONFIRMED!=="true"||
    !env.CAMPAIGN_BANNER_AI||!env.CAMPAIGN_BANNER_QUOTA)
   return reply(503,{error:"AI disabled"});

 if(request.method!=="POST")
   return reply(405,{error:"POST required"});

 if(request.headers.get("Origin")!==url.origin||
    !request.headers.get("Content-Type")?.startsWith("application/json"))
   return reply(403,{error:"Invalid origin or content type"});

 let brief;

 try{
   if(Number(request.headers.get("Content-Length")||0)>8192)
     return reply(413,{error:"Request too large"});
   const body=await request.text();
   if(new TextEncoder().encode(body).length>8192)
     return reply(413,{error:"Request too large"});
   brief=JSON.parse(body);
 }catch{return reply(400,{error:"Invalid request"});}

 if(!brief||typeof brief!=="object"||
    typeof brief.title!=="string"||
    typeof brief.goal!=="string"||
    !brief.title.trim()||!brief.goal.trim()||
    brief.title.length>160||brief.goal.length>400||
    Object.keys(brief).some(k=>!["title","goal","category","jurisdiction"].includes(k))||
    (brief.category!==undefined&&
      (typeof brief.category!=="string"||brief.category.length>80))||
    (brief.jurisdiction!==undefined&&
      (typeof brief.jurisdiction!=="string"||brief.jurisdiction.length>100)))
   return reply(400,{error:"Invalid campaign brief"});

 const day=new Date().toISOString().slice(0,10);

 try{
   const reservation=await env.CAMPAIGN_BANNER_QUOTA.prepare(
    "INSERT INTO banner_ai_reservations(id,day) SELECT ?,? WHERE (SELECT COUNT(*) FROM banner_ai_reservations WHERE day=?)<?"
   ).bind(crypto.randomUUID(),day,day,LIMIT).run();

   if(reservation.meta?.changes!==1)
     return reply(429,{error:"Daily allowance exhausted"});

   const images=[];
   const styles=[
     "Professional editorial documentary photography",
     "Premium cinematic photography, warm natural lighting",
     "Elegant civic campaign visual, landscape composition"
   ];

   for(const style of styles){
     const prompt=style+
       ". Create a respectful, realistic campaign banner. "+
       "Campaign: "+brief.title+
       ". Goal: "+brief.goal+
       ". Category: "+(brief.category||"")+
       ". Region: "+(brief.jurisdiction||"")+
       ". Wide composition suitable for cropping. No text, logos, watermarks or graphic violence.";

     const result=await env.CAMPAIGN_BANNER_AI.run(MODEL,{prompt,steps:4});
     const base64=result?.image;

     if(typeof base64!=="string"||base64.length>10000000)
       throw Error("Invalid provider result");

     const mime=base64.startsWith("iVBORw0KGgo")?"image/png":
                base64.startsWith("/9j/")?"image/jpeg":null;

     if(!mime)throw Error("Unsupported image");

     images.push({base64,mime});
   }

   return reply(200,{images});
 }catch{
   return reply(503,{error:"AI unavailable"});
 }
}
