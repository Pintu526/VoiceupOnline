import { useEffect, useRef, useState } from "react";
import type { FcLanguage } from "./i18n";

const labels = {
  en: ["Save batch location", "Waiting for connection", "Saving…", "Batch location saved", "Save failed. Check access and retry.", "Cancel pending save"],
  hi: ["बैच का स्थान सहेजें", "कनेक्शन की प्रतीक्षा है", "सहेज रहे हैं…", "बैच का स्थान सहेजा गया", "सहेज नहीं पाए। अनुमति जाँचकर पुनः प्रयास करें।", "लंबित अनुरोध रद्द करें"],
  or: ["ବ୍ୟାଚ୍ ସ୍ଥାନ ସଞ୍ଚୟ କରନ୍ତୁ", "ସଂଯୋଗ ଅପେକ୍ଷାରେ", "ସଞ୍ଚୟ ହେଉଛି…", "ବ୍ୟାଚ୍ ସ୍ଥାନ ସଞ୍ଚିତ", "ସଞ୍ଚୟ ବିଫଳ। ଅନୁମତି ଯାଞ୍ଚ କରି ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।", "ଅପେକ୍ଷାରତ ଅନୁରୋଧ ବାତିଲ କରନ୍ତୁ"]
};

// Store only the idempotency key. Replay always uses the current authenticated portal,
// a complete matching session geography and the normal server-side canCapture check.
export function BatchLocationSave({scope, batchKey, language, save}:{
  scope:string; batchKey:string; language:FcLanguage; save:()=>Promise<string>
}) {
  const key="voiceup.fc.pendingLocation."+scope;
  const [status,setStatus]=useState(0);
  const busy=useRef(false);
  const current=useRef(save);
  current.current=save;
  const copy=labels[language];
  async function submit(){
    if(busy.current)return;
    if(!navigator.onLine){
      try{sessionStorage.setItem(key,batchKey);setStatus(1)}catch{setStatus(4)}
      return;
    }
    busy.current=true;
    setStatus(2);
    try {
      await current.current();
      if(sessionStorage.getItem(key)===batchKey)sessionStorage.removeItem(key);
      setStatus(3);
    }catch{
      if(!navigator.onLine){
        try{sessionStorage.setItem(key,batchKey);setStatus(1)}catch{setStatus(4)}
      }else setStatus(4);
    }finally{busy.current=false}
  }
  useEffect(()=>{
    const replay=()=>{
      try{
        const queued=sessionStorage.getItem(key);
        if(queued===batchKey)void submit();
        else if(queued)sessionStorage.removeItem(key);
      }catch{setStatus(4)}
    };
    window.addEventListener("online",replay);
    replay();
    return ()=>window.removeEventListener("online",replay);
  },[key,batchKey]);
  return <div data-batch-location={status}>
    <button type="button" className="secondary-button" disabled={status===1||status===2} onClick={()=>void submit()}>{copy[0]}</button>
    {status>0&&<p role="status">{copy[status]}</p>}
    {status===1&&<button type="button" onClick={()=>{sessionStorage.removeItem(key);setStatus(0)}}>{copy[5]}</button>}
  </div>;
}
