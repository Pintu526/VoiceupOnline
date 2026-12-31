
export interface CampaignBannerBrief {
 title:string; goal:string; category:string; jurisdiction:string;
}
export interface GeneratedCampaignBanner {
 base64:string; mime:"image/png"|"image/jpeg";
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
     jurisdiction:brief.jurisdiction.slice(0,100)
   }),
   signal
 });
 if(response.status===429)throw Error("QUOTA");
 if(!response.ok)throw Error("UNAVAILABLE");
 const data=await response.json();
 if(!Array.isArray(data.images)||data.images.length!==3)
   throw Error("INVALID");
 return data.images.map((v:GeneratedCampaignBanner)=>{
   if(typeof v.base64!=="string"||v.base64.length>10000000||
      !["image/png","image/jpeg"].includes(v.mime))
     throw Error("INVALID");
   return v;
 });
}
