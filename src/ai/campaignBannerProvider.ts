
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
 return h==="voiceup-staging.pages.dev"||
        h.endsWith(".voiceup-staging.pages.dev");
}

export async function generateCampaignBanners(
 brief:CampaignBannerBrief,signal:AbortSignal
):Promise<GeneratedCampaignBanner[]>{
 if(!hasCloudflareBannerProvider())throw Error("Disabled");
 const response=await fetch("/api/voiceup-campaign-banner-ai",{
   method:"POST",
   headers:{"Content-Type":"application/json"},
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
