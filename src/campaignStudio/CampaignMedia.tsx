import { CampaignAIUpload } from "../components/CampaignAIUpload";
import { useEffect, useId, useRef, useState } from "react";
import { describeFile, MAX_BYTES, validManifest, type LocalFile, type MediaScope } from "./media";
import { bannerFirstLine, bannerLines } from "./bannerText";
import { CREATIVE_FORMATS, CREATIVE_FORMAT_ORDER, coverTransform, type CreativeFormat } from "./creativeFormats";
import { createHistory, redo, undo, updateFormat, type FormatDesign, type FormatDesigns } from "./designHistory";
import { draftScope, loadMediaDraft, saveMediaDraft, type DocumentMetadata } from "./mediaDraft";
import { defaultDocumentMetadata, documentMetadataFor } from "./documentMetadata";
import { readMedia, uploadMedia, type UploadScope } from "./mediaClient";
import type { Language } from "../i18n/provider";

const copy={
  en:["Banner and documents","Select images","Zoom","Horizontal position","Vertical position","Describe this banner","Use crop","Cancel","Add documents","Remove","Download","Choose a JPEG, PNG or WebP up to 8 MB. Documents must be PDF or DOCX, up to 2 MB each, maximum four.","File unavailable or invalid. Check the file and try again.","Files become public with the campaign. Only use material you have permission to publish.","Preparing files…","Documents","Reposition","Add a short banner description to enable Use crop.","Deterministic text layers","AI artwork never receives campaign text. Exact words are rendered separately and exported with the artwork. Automated embedded-text detection is not perfect.","Title","Subtitle","Organizer","Call to action","Show","Language","Position","Alignment","Font size","Text color","Overlay","Contrast","Safe margin","Restore previous design","Top","Center","Bottom","Left","Right","Normal","High","English","Hindi","Odia"],
  hi:["बैनर और दस्तावेज़","चित्र चुनें","ज़ूम","क्षैतिज स्थिति","लंबवत स्थिति","बैनर का विवरण","कटे चित्र का उपयोग करें","रद्द करें","दस्तावेज़ जोड़ें","हटाएँ","डाउनलोड करें","JPEG, PNG या WebP 8 MB तक। अधिकतम चार PDF या DOCX, प्रत्येक 2 MB तक।","फ़ाइल उपलब्ध नहीं या अमान्य है। जाँच कर फिर कोशिश करें।","अभियान के साथ फ़ाइलें सार्वजनिक होंगी। केवल अधिकृत सामग्री का उपयोग करें।","फ़ाइलें तैयार हो रही हैं…","दस्तावेज़","स्थिति बदलें","कटे चित्र का उपयोग करने के लिए संक्षिप्त विवरण लिखें।","नियत पाठ परतें","AI चित्र को अभियान पाठ नहीं मिलता। सटीक शब्द अलग से बनाए और निर्यात किए जाते हैं। स्वचालित पाठ पहचान पूर्ण नहीं है।","शीर्षक","उपशीर्षक","आयोजक","कार्रवाई का आह्वान","दिखाएँ","भाषा","स्थिति","संरेखण","फ़ॉन्ट आकार","पाठ रंग","आच्छादन","कंट्रास्ट","सुरक्षित हाशिया","पिछला डिज़ाइन बहाल करें","ऊपर","मध्य","नीचे","बाएँ","दाएँ","सामान्य","उच्च","अंग्रेज़ी","हिन्दी","ओड़िया"],
  or:["ବ୍ୟାନର ଓ ଦଲିଲ","ଛବି ବାଛନ୍ତୁ","ଜୁମ୍","ଅନୁଭୂମିକ ସ୍ଥିତି","ଭୂଲମ୍ବ ସ୍ଥିତି","ବ୍ୟାନର ବିବରଣୀ","କଟା ଛବି ରଖନ୍ତୁ","ବାତିଲ","ଦଲିଲ ଯୋଡ଼ନ୍ତୁ","ହଟାନ୍ତୁ","ଡାଉନଲୋଡ୍","JPEG, PNG କିମ୍ବା WebP 8 MB ପର୍ଯ୍ୟନ୍ତ। ସର୍ବାଧିକ ଚାରିଟି PDF କିମ୍ବା DOCX, ପ୍ରତିଟି 2 MB ପର୍ଯ୍ୟନ୍ତ।","ଫାଇଲ ଉପଲବ୍ଧ ନାହିଁ କିମ୍ବା ଅବୈଧ। ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।","ଅଭିଯାନ ସହ ଫାଇଲ ସାର୍ବଜନୀନ ହେବ। କେବଳ ଅନୁମୋଦିତ ବିଷୟ ବ୍ୟବହାର କରନ୍ତୁ।","ଫାଇଲ ପ୍ରସ୍ତୁତ ହେଉଛି…","ଦଲିଲ","ସ୍ଥିତି ବଦଳାନ୍ତୁ","କଟା ଛବି ରଖିବାକୁ ସଂକ୍ଷିପ୍ତ ବିବରଣୀ ଲେଖନ୍ତୁ।","ନିର୍ଦ୍ଧାରିତ ପାଠ୍ୟ ସ୍ତର","AI ଛବିକୁ ଅଭିଯାନ ପାଠ୍ୟ ମିଳେ ନାହିଁ। ସଠିକ ଶବ୍ଦ ପୃଥକ ଭାବେ ରେଣ୍ଡର ଓ ଏକ୍ସପୋର୍ଟ ହୁଏ। ସ୍ୱୟଂଚାଳିତ ପାଠ୍ୟ ଚିହ୍ନଟ ସମ୍ପୂର୍ଣ୍ଣ ନୁହେଁ।","ଶୀର୍ଷକ","ଉପଶୀର୍ଷକ","ଆୟୋଜକ","କାର୍ଯ୍ୟ ଆହ୍ୱାନ","ଦେଖାନ୍ତୁ","ଭାଷା","ସ୍ଥିତି","ସଜାଣି","ଫଣ୍ଟ ଆକାର","ପାଠ୍ୟ ରଙ୍ଗ","ଆବରଣ","କଣ୍ଟ୍ରାଷ୍ଟ","ସୁରକ୍ଷିତ ମାର୍ଜିନ","ପୂର୍ବ ଡିଜାଇନ ପୁନଃସ୍ଥାପନ","ଉପର","ମଧ୍ୟ","ତଳ","ବାମ","ଡାହାଣ","ସାଧାରଣ","ଉଚ୍ଚ","ଇଂରାଜୀ","ହିନ୍ଦୀ","ଓଡ଼ିଆ"]
};

const extra={en:{reset:"Reset crop",undo:"Undo removal"},hi:{reset:"काट को पहले जैसा करें",undo:"हटाना वापस लें"},or:{reset:"କଟା ପୂର୍ବବତ୍ କରନ୍ତୁ",undo:"ହଟାଇବା ଫେରାନ୍ତୁ"}};

export function CampaignDownloads({files,scope,language}: {files?: LocalFile[] | null; scope?: MediaScope; language: Language}) {
  const [error,fail]=useState(false);
  const [loading,load]=useState(false);
  const docs=files?.filter(f=>f.mime!=="image/jpeg") ?? [];
  if (!docs.length) return null;
  const t=copy[language];
  return <section className="vu-doc-list" style={{overflowWrap:"anywhere",paddingBlock:8}}>
    <strong>{t[15]}</strong>
    {docs.map((f)=><div className="vu-doc-row" key={f.id}>
      <span className="vu-doc-name">{f.name}</span>
      <button type="button" className="secondary-button" disabled={loading}
        onClick={async()=>{
          fail(false);load(true);
          try {
            const file=await readMedia(scope,f);
            const url=URL.createObjectURL(new Blob([file],{type:"application/octet-stream"}));
            const link=document.createElement("a");link.href=url;link.download=file.name;link.click();
            setTimeout(()=>URL.revokeObjectURL(url),30000);
          } catch {fail(true);} finally {load(false);}
        }}>{t[10]}</button>
    </div>)}
    {error && <p role="alert">{t[12]}</p>}
  </section>;
}

export function CampaignMedia({files=[],language,scope,change,pending}:{
  files?:LocalFile[]; language:Language; scope?:Exclude<UploadScope,{trial:true}>;
  change:(files:LocalFile[])=>void; pending:(busy:boolean)=>void;
}) {
  const t=copy[language];
  const uid=useId();
  const [expanded,setExpanded]=useState(false);
  const [images,select]=useState<File[]>([]);
  const [image,choose]=useState<File>();
  const [bitmap,draw]=useState<ImageBitmap>();
  const [format,setFormat]=useState<CreativeFormat>("hero");
  const [history,setHistory]=useState(()=>createHistory());
  const current=history.present[format];
  const zoom=current.zoom,x=current.x,y=current.y,text=current.text;
  function scale(value:number){setHistory(h=>updateFormat(h,format,v=>({...v,zoom:value})));}
  function moveX(value:number){setHistory(h=>updateFormat(h,format,v=>({...v,x:value})));}
  function moveY(value:number){setHistory(h=>updateFormat(h,format,v=>({...v,y:value})));}
  function setText(updater:(value:FormatDesign["text"])=>FormatDesign["text"]){
   setHistory(h=>updateFormat(h,format,v=>({...v,text:updater(v.text)})));
  }
  const [alt,describe]=useState("");
  const spec=CREATIVE_FORMATS[format];
  const [metadata,setMetadata]=useState<Record<string,DocumentMetadata>>({});
  const [previous,setPrevious]=useState<LocalFile>();
  const [removed,setRemoved]=useState<LocalFile>();
  const [error,fail]=useState(false),[busy,working]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  const banner=files.find(f=>f.mime==="image/jpeg");
  const docs=files.filter(f=>f!==banner);
  const [url,show]=useState("");
  const alive=useRef(false);
  const scopeKey=draftScope(scope?.workspaceId,scope?.campaignId);
  function persistDraft(sourceId:string,formats:FormatDesigns,documents=metadata){
   saveMediaDraft(scopeKey,{sourceId,formats,documents});
  }
  useEffect(()=>{
   const draft=loadMediaDraft(scopeKey);if(!draft)return;
   if(draft.sourceId===banner?.id||!banner)setHistory(createHistory(draft.formats));
   setMetadata(draft.documents);
  },[scopeKey,banner?.id]);
  useEffect(()=>{
   saveMediaDraft(scopeKey,{sourceId:banner?.id??"",formats:history.present,documents:metadata});
  },[scopeKey,banner?.id,history.present,metadata]);
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false;pending(false);};},[]);
  useEffect(()=>{
    let current=true, value="";
    show("");
    if(banner) void readMedia(scope,banner).then(f=>{if(current){value=URL.createObjectURL(f);show(value);}},()=>{if(current)fail(true);});
    return ()=>{current=false;if(value)URL.revokeObjectURL(value);};
  },[banner?.id,scope?.workspaceId,scope?.campaignId]);
  useEffect(()=>{
    if(!image)return;
    let valid=true, loaded: ImageBitmap|undefined;
    draw(undefined);
    void createImageBitmap(image).then(b=>{
      if(!valid){b.close();return;}
      if(b.width*b.height>40000000){b.close();fail(true);return;}
      loaded=b;draw(b);
    },()=>{if(valid)fail(true);});
    return ()=>{valid=false;loaded?.close();};
  },[image]);
  useEffect(()=>{
    const ctx=canvas.current?.getContext("2d");
    if(!bitmap||!ctx)return;
    const transform=coverTransform(bitmap.width,bitmap.height,spec.width,spec.height,zoom/100);
    const ratio=transform.ratio;
    const w=bitmap.width*ratio,h=bitmap.height*ratio;
    ctx.fillStyle="#fff";ctx.fillRect(0,0,spec.width,spec.height);
    ctx.drawImage(bitmap,(spec.width-w)*x/100,(spec.height-h)*y/100,w,h);
    const lines=bannerLines(text);
    if(!lines.length)return; // a banner without text stays as the picture is
    const overlay=text.contrast==="high"?Math.max(text.overlay,.55):text.overlay;
    ctx.fillStyle=`rgba(0,0,0,${overlay})`;ctx.fillRect(0,0,spec.width,spec.height);
    const align=text.alignment==="left"?"left":text.alignment==="right"?"right":"center";
    const tx=text.alignment==="left"?text.safeMargin:text.alignment==="right"?spec.width-text.safeMargin:spec.width/2;
    const step=text.fontSize*1.12,base=bannerFirstLine(text,lines.length,spec.height);
    ctx.fillStyle=text.color;ctx.textAlign=align;ctx.textBaseline="alphabetic";
    ctx.font=`700 ${text.fontSize}px Anek, sans-serif`;
    lines.forEach((line,i)=>ctx.fillText(line,tx,base+i*step));
  },[bitmap,zoom,x,y,text,spec]);
  function edit(f?:File) {
    if(f)setExpanded(true);
    choose(f);scale(100);moveX(50);moveY(50);describe(f?.name==="banner.jpg"?banner?.alt??"":"");
    pending(!!f);fail(false);
  }
  async function apply(next:()=>Promise<LocalFile[]>) {
    if (busy)return;
    pending(true);working(true);fail(false);
    try {
      const list=await next();
      if(!validManifest(list.map(({file:_file,...meta})=>meta)))throw Error();
      const saved=scope ? await uploadMedia(scope,list) : list;
      if(alive.current){
       change(saved);edit();
       const savedBanner=saved.find(f=>f.mime==="image/jpeg");
       persistDraft(savedBanner?.id??"",history.present);
      }
    } catch { if(alive.current){fail(true);pending(!!image);} }
    finally {if(alive.current)working(false);}
  }
  const altHintId=`${uid}-alt-hint`;
  const altMissing=!alt.trim();
  return <details className="wide" style={{minWidth:0,overflowWrap:"anywhere"}} open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>{t[0]}</summary>
    <fieldset disabled={busy} style={{border:0,padding:0,minWidth:0,display:"grid",gap:12}}>
      <small>{t[11]} {t[13]}</small>
      {banner && !image && <div className="vu-banner-preview">
        {url&&<img src={url} alt={banner.alt}/>}
        <div className="vu-banner-actions">
          <button type="button" className="secondary-button" onClick={async()=>{try{edit(await readMedia(scope,banner));}catch{fail(true);}}}>{t[16]}</button>
          <button type="button" className="secondary-button vu-btn-remove" onClick={()=>void apply(async()=>files.filter(f=>f!==banner))}>{t[9]}</button>
        </div>
      </div>}
      <CampaignAIUpload kind="image"><label className="field">{t[1]}<input type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={e=>{
        const items=Array.from(e.target.files??[]);e.target.value="";
        if(!items.length)return;
        if(items.length>6||items.some(f=>!/^image\/(png|jpeg|webp)$/.test(f.type)||!f.size||f.size>8*1024*1024)){fail(true);return;}
        select(items);edit(items[0]);
      }}/></label></CampaignAIUpload>
      {images.length>0 && <div className="vu-image-choices">{images.map((f,i)=><button type="button" className="secondary-button" key={i} aria-pressed={image===f} onClick={()=>edit(f)}>{f.name}</button>)}</div>}
      {image && <div className="vu-crop-editor">
        <label className="field">Creative format
          <select value={format} onChange={e=>setFormat(e.target.value as CreativeFormat)}>
            {CREATIVE_FORMAT_ORDER.map(id=><option value={id} key={id}>{CREATIVE_FORMATS[id].label} · {CREATIVE_FORMATS[id].ratio}</option>)}
          </select>
        </label>
        <canvas ref={canvas} width={spec.width} height={spec.height} role="img" aria-label={alt.trim()||t[5]} style={{width:"100%",maxWidth:640,aspectRatio:`${spec.width}/${spec.height}`}}/>
        <div className="vu-crop-sliders">
          {[zoom,x,y].map((v,i)=>{
            const sid=`${uid}-slider-${i}`;
            const labelText=t[2+i];
            const valText=`${v}%`;
            return <label className="vu-slider-field" key={i} htmlFor={sid}>
              <span className="vu-slider-head"><span>{labelText}</span><span className="vu-slider-val" aria-hidden="true">{valText}</span></span>
              <input id={sid} type="range" min={i?0:100} max={i?100:300} value={v}
                aria-label={labelText} aria-valuetext={valText}
                onChange={e=>[scale,moveX,moveY][i](Number(e.target.value))}/>
            </label>;
          })}
        </div>
        <label className="field" htmlFor={`${uid}-alt`}>{t[5]}
          <input id={`${uid}-alt`} maxLength={240} value={alt} aria-describedby={altMissing?altHintId:undefined} onChange={e=>describe(e.target.value)}/>
        </label>
        {altMissing && <small id={altHintId} className="vu-crop-hint">{t[17]}</small>}
        <div className="vu-crop-actions">
          <button type="button" className="primary-button" disabled={!bitmap || altMissing || format!=="hero"} aria-describedby={altMissing?altHintId:undefined} onClick={()=>void apply(async()=>{
            const blob=await new Promise<Blob>((resolve,reject)=>canvas.current!.toBlob(b=>b?resolve(b):reject(),"image/jpeg",0.9));
            const file=new File([blob],"banner.jpg",{type:"image/jpeg"});
            setPrevious(banner);
            return [{...await describeFile(file,alt),file},...files.filter(f=>f!==banner)];
          })}>{t[6]}</button>
          {format!=="hero"&&<button type="button" className="secondary-button" disabled={!bitmap} onClick={()=>canvas.current?.toBlob(b=>{
            if(!b)return;
            const url=URL.createObjectURL(b),link=document.createElement("a");
            link.href=url;link.download=`campaign-${format}.jpg`;link.click();
            setTimeout(()=>URL.revokeObjectURL(url),30000);
          },"image/jpeg",0.9)}>Download {spec.label}</button>}
          <button type="button" className="secondary-button" onClick={()=>edit()}>{t[7]}</button>
          <button type="button" className="secondary-button" onClick={()=>{scale(100);moveX(50);moveY(50);}}>{extra[language].reset}</button>
          <button type="button" className="secondary-button" disabled={!history.past.length} onClick={()=>setHistory(h=>undo(h))}>Undo</button>
          <button type="button" className="secondary-button" disabled={!history.future.length} onClick={()=>setHistory(h=>redo(h))}>Redo</button>
        </div>
        <fieldset className="vu-text-layer" style={{display:"grid",gap:8,border:0,padding:0}}>
          <legend>{t[18]}</legend>
          <small>{t[19]}</small>
          {(["title","subtitle","organizer","cta"] as const).map(key=>{
            const showKey=`show${key[0].toUpperCase()}${key.slice(1)}` as "showTitle"|"showSubtitle"|"showOrganizer"|"showCta";
            return <div key={key}>
              <label className="field">{t[20+(["title","subtitle","organizer","cta"] as const).indexOf(key)]}
                <textarea value={text[key]} maxLength={key==="title"?160:400} onChange={e=>setText(v=>({...v,[key]:e.target.value}))}/>
              </label>
              <label><input type="checkbox" checked={text[showKey]} onChange={e=>setText(v=>({...v,[showKey]:e.target.checked}))}/> {t[24]} {t[20+(["title","subtitle","organizer","cta"] as const).indexOf(key)]}</label>
            </div>;
          })}
          <label className="field">{t[25]}<select value={text.language} onChange={e=>setText(v=>({...v,language:e.target.value as "en"|"hi"|"or"}))}><option value="en">{t[41]}</option><option value="hi">{t[42]}</option><option value="or">{t[43]}</option></select></label>
          <label className="field">{t[26]}<select value={text.position} onChange={e=>setText(v=>({...v,position:e.target.value as "top"|"center"|"bottom"}))}><option value="top">{t[34]}</option><option value="center">{t[35]}</option><option value="bottom">{t[36]}</option></select></label>
          <label className="field">{t[27]}<select value={text.alignment} onChange={e=>setText(v=>({...v,alignment:e.target.value as "left"|"center"|"right"}))}><option value="left">{t[37]}</option><option value="center">{t[35]}</option><option value="right">{t[38]}</option></select></label>
          <label className="field">{t[28]}<input type="range" min="36" max="120" value={text.fontSize} onChange={e=>setText(v=>({...v,fontSize:Number(e.target.value)}))}/></label>
          <label className="field">{t[29]}<input type="color" value={text.color} onChange={e=>setText(v=>({...v,color:e.target.value}))}/></label>
          <label className="field">{t[30]}<input type="range" min="0" max="0.8" step="0.05" value={text.overlay} onChange={e=>setText(v=>({...v,overlay:Number(e.target.value)}))}/></label>
          <label className="field">{t[31]}<select value={text.contrast} onChange={e=>setText(v=>({...v,contrast:e.target.value as "normal"|"high"}))}><option value="normal">{t[39]}</option><option value="high">{t[40]}</option></select></label>
          <label className="field">{t[32]}<input type="range" min="24" max="140" value={text.safeMargin} onChange={e=>setText(v=>({...v,safeMargin:Number(e.target.value)}))}/></label>
        </fieldset>
      </div>}
      {previous && !image && <button type="button" className="secondary-button" onClick={()=>void apply(async()=>[previous,...files.filter(f=>f!==banner&&f!==previous)])}>{t[33]}</button>}
      {!image && <>
        <CampaignAIUpload kind="document"><label className="field">{t[8]}<input type="file" multiple accept=".pdf,.docx" onChange={e=>{
          const selected=Array.from(e.target.files??[]);e.target.value="";
          if(!selected.length)return;
          void apply(async()=>{
            const docs=files.filter(f=>f.mime!== "image/jpeg");
            if(docs.length+selected.length>4 || selected.some(f=>f.size>MAX_BYTES))throw Error();
            const described=await Promise.all(selected.map(async file=>({...await describeFile(file),file})));
            if(described.some(d=>files.some(v=>v.id===d.id)))throw Error();
            return [...files,...described];
          });
        }}/></label></CampaignAIUpload>
        {docs.length>0 && <section className="vu-doc-list" aria-label={t[15]}>
          <strong>{t[15]}</strong>
          {docs.map((f,index)=><div className="vu-doc-row" key={f.id}>
            <span className="vu-doc-name">{f.name}</span>
            <label className="field">Display title<input value={documentMetadataFor(f.id,metadata,index).displayTitle} onChange={e=>{
              const next={...metadata,[f.id]:{...documentMetadataFor(f.id,metadata,index),displayTitle:e.target.value}};
              setMetadata(next);saveMediaDraft(scopeKey,{sourceId:banner?.id??"",formats:history.present,documents:next});
            }}/></label>
            <label className="field">Language<select value={documentMetadataFor(f.id,metadata,index).language} onChange={e=>{
              const next={...metadata,[f.id]:{...documentMetadataFor(f.id,metadata,index),language:e.target.value as "en"|"hi"|"or"}};
              setMetadata(next);saveMediaDraft(scopeKey,{sourceId:banner?.id??"",formats:history.present,documents:next});
            }}><option value="en">English</option><option value="hi">Hindi</option><option value="or">Odia</option></select></label>
            <label className="field">Category<select value={documentMetadataFor(f.id,metadata,index).category} onChange={e=>{
              const next={...metadata,[f.id]:{...documentMetadataFor(f.id,metadata,index),category:e.target.value as DocumentMetadata["category"]}};
              setMetadata(next);saveMediaDraft(scopeKey,{sourceId:banner?.id??"",formats:history.present,documents:next});
            }}><option value="appeal">Campaign appeal</option><option value="bill">Proposed bill</option><option value="annexure">Legislation annexure</option><option value="memorandum">Supporting memorandum</option></select></label>
            <label className="field">Description<textarea value={documentMetadataFor(f.id,metadata,index).description} onChange={e=>{
              const next={...metadata,[f.id]:{...documentMetadataFor(f.id,metadata,index),description:e.target.value}};
              setMetadata(next);saveMediaDraft(scopeKey,{sourceId:banner?.id??"",formats:history.present,documents:next});
            }}/></label>
            <div className="vu-doc-actions">
              <button type="button" className="secondary-button" disabled={busy} onClick={async()=>{
                fail(false);working(true);
                try {
                  const file=await readMedia(scope,f);
                  const dlUrl=URL.createObjectURL(new Blob([file],{type:"application/octet-stream"}));
                  const link=document.createElement("a");link.href=dlUrl;link.download=file.name;link.click();
                  setTimeout(()=>URL.revokeObjectURL(dlUrl),30000);
                } catch {fail(true);} finally {working(false);}
              }}>{t[10]}</button>
              <button type="button" className="secondary-button vu-btn-remove" disabled={busy}
                aria-label={`${t[9]} ${f.name}`}
                onClick={()=>{setRemoved(f);void apply(async()=>files.filter(v=>v!==f));}}>{t[9]}</button>
              <label className="secondary-button">Replace<input type="file" accept=".pdf,.docx" hidden onChange={e=>{
               const file=e.target.files?.[0];e.target.value="";if(!file)return;
               void apply(async()=>{
                const described={...await describeFile(file),file};
                const next=files.map(v=>v===f?described:v);
                const nextMetadata={...metadata,[described.id]:metadata[f.id]??defaultDocumentMetadata(index)};
                setMetadata(nextMetadata);saveMediaDraft(scopeKey,{sourceId:banner?.id??"",formats:history.present,documents:nextMetadata});
                return next;
               });
              }}/></label>
              {index>0&&<button type="button" className="secondary-button" onClick={()=>void apply(async()=>{
               const next=[...files];const a=next.indexOf(f),b=a-1;[next[a],next[b]]=[next[b],next[a]];return next;
              })}>Move up</button>}
              {index<docs.length-1&&<button type="button" className="secondary-button" onClick={()=>void apply(async()=>{
               const next=[...files];const a=next.indexOf(f),b=a+1;[next[a],next[b]]=[next[b],next[a]];return next;
              })}>Move down</button>}
            </div>
          </div>)}
        </section>}
      </>}
      {removed && !image && <button type="button" className="secondary-button" onClick={()=>void apply(async()=>[...files,removed])}>{extra[language].undo}: {removed.name}</button>}
    </fieldset>
    {busy && <p role="status">{t[14]}</p>}
    {error && <p role="alert">{t[12]}</p>}
  </details>;
}

export function PublishedBanner({files,slug}:{files:LocalFile[];slug:string}) {
  const banner=files.find(f=>f.mime==="image/jpeg");
  const [src,setSrc]=useState("");
  useEffect(()=>{
    let active=true,url="";
    setSrc("");
    if(banner) void readMedia({slug},banner).then(file=>{
      if(active){url=URL.createObjectURL(file);setSrc(url);}
    }).catch(()=>{ /* Keep the public story available if storage is offline. */ });
    return ()=>{active=false;if(url)URL.revokeObjectURL(url);};
  },[slug,banner]);
  return src && banner ? <img style={{width:"100%",height:"auto"}} alt={banner.alt} src={src}/> : null;
}
