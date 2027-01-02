
import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from "react";
import {TranslationContext} from "../i18n/provider";
import {hasCloudflareBannerProvider,generateCampaignBanners,generateCampaignBanner,type CampaignBannerBrief,type GeneratedCampaignBanner} from "../ai/campaignBannerProvider";
import "./campaignAIUpload.css";

export const CampaignAIContext=createContext<CampaignBannerBrief>({
 title:"",goal:"",category:"",jurisdiction:"",tone:"Professional",
 visualStyle:"Minimal",creativeDirection:"emotional",language:"en"
});

const copy={
 en:[
 "Generate 3 AI banners",
 "Generating banners…",
 "Use this banner",
 "Enter campaign name and goal first.",
 "AI generation is unavailable on this host. You can upload an image here.",
 "AI unavailable or not configured. Manual upload remains available.",
 "Daily AI allowance exhausted. Upload an image or try tomorrow.",
 "Choose or drop files here",
 "AI banner previews",
 "Sent to image editor",
 "Campaign brief is processed by Cloudflare AI.",
 "Tone","Visual style","Visual prompt","Cancel generation"
 ],
 hi:[
 "3 AI बैनर बनाएं",
 "बैनर तैयार हो रहे हैं…",
 "यह बैनर चुनें",
 "पहले अभियान का नाम और लक्ष्य लिखें।",
 "इस होस्ट पर AI उपलब्ध नहीं है। यहां चित्र अपलोड कर सकते हैं।",
 "AI उपलब्ध नहीं है। चित्र अपलोड करें।",
 "आज की AI सीमा समाप्त। कल प्रयास करें या चित्र अपलोड करें।",
 "फ़ाइलें चुनें या यहां छोड़ें",
 "AI बैनर पूर्वावलोकन",
 "चित्र संपादक को भेजा गया",
 "अभियान विवरण Cloudflare AI द्वारा संसाधित होता है।",
 "स्वभाव","दृश्य शैली","दृश्य संकेत","उत्पन्न करना रद्द करें"
 ],
 or:[
 "3ଟି AI ବ୍ୟାନର ତିଆରି କରନ୍ତୁ",
 "ବ୍ୟାନର ପ୍ରସ୍ତୁତ ହେଉଛି…",
 "ଏହି ବ୍ୟାନର ବାଛନ୍ତୁ",
 "ପ୍ରଥମେ ଅଭିଯାନର ନାମ ଓ ଲକ୍ଷ୍ୟ ଲେଖନ୍ତୁ।",
 "ଏହି ହୋଷ୍ଟରେ AI ଉପଲବ୍ଧ ନାହିଁ। ଏଠାରେ ଛବି ଅପଲୋଡ୍ କରନ୍ତୁ।",
 "AI ଉପଲବ୍ଧ ନାହିଁ। ଛବି ଅପଲୋଡ୍ କରନ୍ତୁ।",
 "ଆଜିର AI ସୀମା ଶେଷ। ଆସନ୍ତାକାଲି ଚେଷ୍ଟା କରନ୍ତୁ।",
 "ଫାଇଲ୍ ବାଛନ୍ତୁ କିମ୍ବା ଏଠାରେ ଛାଡ଼ନ୍ତୁ",
 "AI ବ୍ୟାନର ପ୍ରାକ୍ଦର୍ଶନ",
 "ଛବି ସମ୍ପାଦକକୁ ପଠାଗଲା",
 "ଅଭିଯାନ ବିବରଣୀ Cloudflare AI ଦ୍ୱାରା ପ୍ରକ୍ରିୟାକରଣ ହୁଏ।",
 "ସ୍ୱଭାବ","ଦୃଶ୍ୟ ଶୈଳୀ","ଦୃଶ୍ୟ ସୂଚନା","ପ୍ରସ୍ତୁତି ବାତିଲ କରନ୍ତୁ"
 ]
};

export function CampaignAIUpload({kind,children}:{
 kind:"image"|"document";children:ReactNode
}){
 const brief=useContext(CampaignAIContext);
 const locale=useContext(TranslationContext)?.language;
 const t=copy[locale==="hi"||locale==="or"?locale:"en"];
 const key=JSON.stringify(brief);
 const ref=useRef<HTMLDivElement>(null);
 const request=useRef<AbortController|null>(null);
 const [gallery,setGallery]=useState<{
   key:string;items:GeneratedCampaignBanner[]
 }|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [selected,setSelected]=useState(-1);
 const [tone,setTone]=useState("Professional");
 const [visualStyle,setVisualStyle]=useState("Minimal");
 const [visualPrompt,setVisualPrompt]=useState("");
 const images=gallery?.key===key?gallery.items:[];
 const enabled=hasCloudflareBannerProvider();

 useEffect(()=>{
   setGallery(null);setBusy(false);setSelected(-1);setError("");
   return()=>{request.current?.abort();request.current=null;};
 },[key]);

 function choose(files:File[]){
   const input=ref.current?.querySelector<HTMLInputElement>('input[type=file]');
   if(!input||input.disabled||!files.length||
      (!input.multiple&&files.length>1))throw Error("Invalid input");

   const accept=input.accept.split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
   if(accept.length&&!files.every(f=>accept.some(a=>
     a.startsWith(".")?f.name.toLowerCase().endsWith(a):
     a.endsWith("/*")?f.type.toLowerCase().startsWith(a.slice(0,-1)):
     f.type.toLowerCase()===a)))throw Error("Invalid file");

   const dt=new DataTransfer();
   files.forEach(f=>dt.items.add(f));
   input.files=dt.files;
   input.dispatchEvent(new Event("change",{bubbles:true}));
 }

 function cancel(){
   request.current?.abort();
   request.current=null;
   setBusy(false);setError("");
 }

 async function generate(){
   if(!brief.title.trim()||!brief.goal.trim()){
     setError(t[3]);return;
   }
   if(request.current)return;
   const c=new AbortController();
   request.current=c;
   setBusy(true);setError("");

   try{
     const result=await generateCampaignBanners({...brief,tone,visualStyle,visualPrompt,
       creativeDirection:brief.creativeDirection??"emotional",language:brief.language??"en"},c.signal);
     if(request.current===c)setGallery({key,items:result});
   }catch(e){
     if(request.current===c)
       setError(e instanceof Error&&e.message==="QUOTA"?t[6]:t[5]);
   }finally{
     if(request.current===c){request.current=null;setBusy(false);}
   }

   async function regenerateSelected(){
    const item=images[selected];if(!item||request.current)return;
    const c=new AbortController();request.current=c;setBusy(true);setError("");
    try{
     const result=await generateCampaignBanner({...brief,tone,visualStyle,visualPrompt,
      creativeDirection:item.direction??"emotional",language:brief.language??"en"},
      item.direction??"emotional",c.signal);
     if(request.current===c)setGallery(v=>v?{...v,items:v.items.map((row,i)=>i===selected?result:row)}:v);
    }catch(e){
     if(request.current===c)setError(e instanceof Error&&e.message==="QUOTA"?t[6]:t[5]);
    }finally{if(request.current===c){request.current=null;setBusy(false);}}
   }
 }

 function select(item:GeneratedCampaignBanner,i:number){
   try{
     const raw=atob(item.base64);
     const buf=new ArrayBuffer(raw.length);
     const bytes=new Uint8Array(buf);
     for(let j=0;j<raw.length;j++)bytes[j]=raw.charCodeAt(j);
     choose([new File([buf],"ai-banner-"+(i+1)+
       (item.mime==="image/png"?".png":".jpg"),{type:item.mime})]);
     setSelected(i);
   }catch{setError(t[5]);}
 }

 return <div className="vu-ai-upload">
   <div ref={ref} className="vu-ai-drop"
     onDragOver={e=>e.preventDefault()}
     onDrop={e=>{
       e.preventDefault();
       try{choose(Array.from(e.dataTransfer.files));setSelected(-1);}
       catch{setError(t[5]);}
     }}>
     <small>{t[7]}</small>
     {children}
   </div>

   {kind==="image"&&<section className="vu-ai-gallery">
     {!enabled?
       <small className="vu-ai-note">{t[4]}</small>:
       <>
         <label className="field">{t[11]}
           <select value={tone} onChange={e=>setTone(e.target.value)}>
             {["Compassionate","Professional","Community","Documentary","Traditional","Minimal","Inspirational"].map(v=><option key={v}>{v}</option>)}
           </select>
         </label>
         <label className="field">{t[12]}
           <select value={visualStyle} onChange={e=>setVisualStyle(e.target.value)}>
             {["Compassionate","Professional","Community","Documentary","Traditional","Minimal","Inspirational"].map(v=><option key={v}>{v}</option>)}
           </select>
         </label>
         <label className="field">{t[13]}
           <textarea value={visualPrompt} maxLength={600} onChange={e=>setVisualPrompt(e.target.value)} />
         </label>
         <button type="button" className="vu-ai-generate"
           disabled={busy} onClick={()=>void generate()}>
           {busy?t[1]:t[0]}
         </button>
         {images.length>0&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>void generate()}>{t[0].replace("Generate","Regenerate")}</button>}
         {selected>=0&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>void regenerateSelected()}>Regenerate selected</button>}
         {selected>=0&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>select(images[selected],selected)}>Duplicate selected</button>}
         {busy&&<button type="button" className="secondary-button" onClick={cancel}>{t[14]}</button>}
         <small>{t[10]}</small>
         {images.length>0&&<>
           <strong>{t[8]}</strong>
           <div className="vu-ai-grid">
             {images.map((item,i)=><button type="button" key={i}
               aria-pressed={selected===i}
               onClick={()=>select(item,i)}>
               <img src={"data:"+item.mime+";base64,"+item.base64}
                 alt={t[2]+" "+(i+1)}/>
               <span>{selected===i?t[9]:t[2]+" "+(i+1)}</span>
             </button>)}
           </div>
         </>}
       </>}
   </section>}
   {error&&<small role="alert">{error}</small>}
 </div>;
}
