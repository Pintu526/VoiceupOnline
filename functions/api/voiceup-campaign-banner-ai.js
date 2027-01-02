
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

 if(env.BANNER_AI_FREE_PLAN_CONFIRMED!=="true"||
    !env.CAMPAIGN_BANNER_AI||!env.CAMPAIGN_BANNER_QUOTA)
   return reply(503,{error:"AI disabled"});

 const allowed=(env.BANNER_AI_ALLOWED_HOSTS||"").split(",").map(v=>v.trim()).filter(Boolean);
 if(!allowed.length||!allowed.some(v=>h===v||h.endsWith("."+v)))
   return reply(404,{error:"Disabled"});

 if(request.method!=="POST")
   return reply(405,{error:"POST required"});

 if(request.headers.get("Origin")!==url.origin||
    !request.headers.get("Content-Type")?.startsWith("application/json"))
   return reply(403,{error:"Invalid origin or content type"});

 const authorization=request.headers.get("Authorization");
 const apikey=request.headers.get("apikey");
 if(!env.BANNER_AI_AUTH_URL||!/^Bearer \S+$/.test(authorization||"")||!apikey)
   return reply(401,{error:"Sign in required"});
 let authenticatedUser="";
 try{
   const auth=await fetch(env.BANNER_AI_AUTH_URL,{
    headers:{Authorization:authorization,apikey},
    signal:AbortSignal.timeout(8000)
   });
   const user=auth.ok?await auth.json():null;
   authenticatedUser=typeof user?.id==="string"&&user.is_anonymous!==true?user.id:"";
 }catch{}
 if(!authenticatedUser)return reply(401,{error:"Sign in required"});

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
    Object.keys(brief).some(k=>!["title","goal","category","jurisdiction","tone","visualStyle","visualPrompt","creativeDirection","language","mode","direction"].includes(k))||
    (brief.category!==undefined&&
      (typeof brief.category!=="string"||brief.category.length>80))||
    (brief.jurisdiction!==undefined&&
      (typeof brief.jurisdiction!=="string"||brief.jurisdiction.length>100))||
    (brief.tone!==undefined&&(typeof brief.tone!=="string"||brief.tone.length>40))||
    (brief.visualStyle!==undefined&&(typeof brief.visualStyle!=="string"||brief.visualStyle.length>40))||
    (brief.visualPrompt!==undefined&&(typeof brief.visualPrompt!=="string"||brief.visualPrompt.length>600))||
    (brief.creativeDirection!==undefined&&!["emotional","documentary","poster"].includes(brief.creativeDirection))||
    (brief.language!==undefined&&!["en","hi","or"].includes(brief.language))||
    (brief.mode!==undefined&&brief.mode!=="single")||
    (brief.mode==="single"&&brief.direction===undefined)||
    (brief.direction!==undefined&&!["emotional","documentary","poster"].includes(brief.direction)))
   return reply(400,{error:"Invalid campaign brief"});

 const day=`banner:${authenticatedUser}:${new Date().toISOString().slice(0,10)}`;

 try{
   const reservation=await env.CAMPAIGN_BANNER_QUOTA.prepare(
    "INSERT INTO banner_ai_reservations(id,day) SELECT ?,? WHERE (SELECT COUNT(*) FROM banner_ai_reservations WHERE day=?)<?"
   ).bind(crypto.randomUUID(),day,day,LIMIT).run();

   if(reservation.meta?.changes!==1)
     return reply(429,{error:"Daily allowance exhausted"});

   const images=[];
   const directions=[
     {id:"emotional",style:"Documentary or realistic photography, calm local detail and authentic human-centered storytelling"},
     {id:"documentary",style:"Premium culturally appropriate illustration, dignified rural composition and respectful civic symbolism"},
     {id:"poster",style:"Minimal editorial campaign design, strong negative space and restrained premium visual hierarchy"}
   ];
   const selected=brief.mode==="single"&&brief.direction?directions.filter(v=>v.id===brief.direction):directions;

   for(const direction of selected){
     const requested=brief.creativeDirection===direction.id;
     const prompt=(requested?direction.style+"; ":"")+
       direction.style+". Create a respectful campaign artwork. "+
       "Campaign: "+brief.title+
       ". Goal: "+brief.goal+
       ". Category: "+(brief.category||"")+
       ". Region: "+(brief.jurisdiction||"")+
       ". Tone: "+(brief.tone||"professional")+
       ". Visual style: "+(brief.visualStyle||"")+
       ". Additional visual direction: "+(brief.visualPrompt||"")+
       ". Wide composition suitable for cropping. "+
       "Never include typography, letters, numbers, slogans, logos, signatures, watermarks, badges or embedded campaign text. "+
       "No graphic violence, threatening imagery, communal antagonism or fabricated government endorsements.";

     const result=await env.CAMPAIGN_BANNER_AI.run(MODEL,{prompt,steps:4});
     const base64=result?.image;

     if(typeof base64!=="string"||base64.length>10000000)
       throw Error("Invalid provider result");

     const mime=base64.startsWith("iVBORw0KGgo")?"image/png":
                base64.startsWith("/9j/")?"image/jpeg":null;

     if(!mime)throw Error("Unsupported image");

     images.push({base64,mime,direction:direction.id});
   }

   return reply(200,{images});
 }catch{
   return reply(503,{error:"AI unavailable"});
 }
}
