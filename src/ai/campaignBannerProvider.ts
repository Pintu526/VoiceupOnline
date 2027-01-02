
export interface CampaignBannerBrief {
 title:string; goal:string; category:string; jurisdiction:string;
 tone?:string; visualStyle?:string; visualPrompt?:string;
 creativeDirection?: "emotional"|"documentary"|"poster";
 language?: "en"|"hi"|"or";
}
export interface GeneratedCampaignBanner {
 base64:string; mime:"image/png"|"image/jpeg";
 direction?: "emotional"|"documentary"|"poster";
 id?:string;
}

export function hasCloudflareBannerProvider(){
 if(typeof window==="undefined")return false;
 const h=window.location.hostname;
 const allowed=(import.meta.env.VITE_BANNER_AI_ALLOWED_HOSTS as string|undefined||"").split(",").map(v=>v.trim()).filter(Boolean);
 return allowed.some(v=>h===v||h.endsWith("."+v));
}

export async function generateCampaignBanners(
 brief:CampaignBannerBrief,signal:AbortSignal
):Promise<GeneratedCampaignBanner[]>{
 if(!hasCloudflareBannerProvider())throw Error("Disabled");
 const url=import.meta.env.VITE_SUPABASE_URL as string|undefined;
 const anon=import.meta.env.VITE_SUPABASE_ANON_KEY as string|undefined;
 let authorization="";
 if(url&&anon){
   const {getVoiceupSupabaseClient}=await import("./../voiceupSupabaseClient");
   const session=(await getVoiceupSupabaseClient(url,anon).auth.getSession()).data.session;
   if(session?.access_token)authorization=`Bearer ${session.access_token}`;
 }

 if(!authorization)throw Error("SIGN_IN");
 const response=await fetch("/api/voiceup-campaign-banner-ai",{
   method:"POST",
   headers:{
    "Content-Type":"application/json",
    Authorization:authorization,
    apikey:anon??""
   },
   body:JSON.stringify({
     title:brief.title.slice(0,160),
     goal:brief.goal.slice(0,400),
     category:brief.category.slice(0,80),
     jurisdiction:brief.jurisdiction.slice(0,100),
     tone:brief.tone?.slice(0,40),
     visualStyle:brief.visualStyle?.slice(0,40),
     visualPrompt:brief.visualPrompt?.slice(0,600),
     creativeDirection:brief.creativeDirection,
     language:brief.language
   }),
   signal
 });
 if(response.status===429)throw Error("QUOTA");
 if(!response.ok)throw Error("UNAVAILABLE");
 const data=await response.json();
 if(!Array.isArray(data.images)||data.images.length!==3)
   throw Error("INVALID");
 return data.images.map((v:GeneratedCampaignBanner,index:number)=>{
   if(typeof v.base64!=="string"||v.base64.length>10000000||
      !["image/png","image/jpeg"].includes(v.mime))
     throw Error("INVALID");
   return {
    ...v,
    direction:v.direction??(["emotional","documentary","poster"] as const)[index],
    id:v.id??`${index}-${v.base64.slice(0,24)}`
   };
 });
}

export async function generateCampaignBanner(
 brief:CampaignBannerBrief,direction:"emotional"|"documentary"|"poster",signal:AbortSignal
):Promise<GeneratedCampaignBanner>{
 if(!hasCloudflareBannerProvider())throw Error("Disabled");
 const url=import.meta.env.VITE_SUPABASE_URL as string|undefined;
 const anon=import.meta.env.VITE_SUPABASE_ANON_KEY as string|undefined;
 let authorization="";
 if(url&&anon){
  const {getVoiceupSupabaseClient}=await import("./../voiceupSupabaseClient");
  const session=(await getVoiceupSupabaseClient(url,anon).auth.getSession()).data.session;
  if(session?.access_token)authorization=`Bearer ${session.access_token}`;
 }
 if(!authorization)throw Error("SIGN_IN");
 const response=await fetch("/api/voiceup-campaign-banner-ai",{
  method:"POST",headers:{
   "Content-Type":"application/json",Authorization:authorization,apikey:anon??""
  },body:JSON.stringify({
   title:brief.title.slice(0,160),goal:brief.goal.slice(0,400),
   category:brief.category.slice(0,80),jurisdiction:brief.jurisdiction.slice(0,100),
   tone:brief.tone?.slice(0,40),visualStyle:brief.visualStyle?.slice(0,40),
   visualPrompt:brief.visualPrompt?.slice(0,600),creativeDirection:direction,
   language:brief.language,mode:"single",direction
  }),signal
 });
 if(response.status===429)throw Error("QUOTA");
 if(!response.ok)throw Error("UNAVAILABLE");
 const data=await response.json();
 const item=data.images?.[0] as GeneratedCampaignBanner|undefined;
 if(!item||typeof item.base64!=="string"||!["image/png","image/jpeg"].includes(item.mime))throw Error("INVALID");
 return {...item,direction,id:item.id??`${direction}-${item.base64.slice(0,24)}`};
}
