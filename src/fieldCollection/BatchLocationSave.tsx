import { useEffect, useRef, useState } from "react";
import { geographyBatchKey, type CollectionGeography } from "./collectionGeography";
import { pendingLocations, queueLocation, clearPending, type PendingLocation } from "./profileRecovery";
import type { FcLanguage } from "./i18n";

const labels = {
  en: ["Save batch location", "Waiting for connection", "Saving…", "Batch location saved", "Save failed. Check access and retry.", "Cancel pending save"],
  hi: ["बैच का स्थान सहेजें", "कनेक्शन की प्रतीक्षा है", "सहेज रहे हैं…", "बैच का स्थान सहेजा गया", "सहेज नहीं पाए। अनुमति जाँचकर पुनः प्रयास करें।", "लंबित अनुरोध रद्द करें"],
  or: ["ବ୍ୟାଚ୍ ସ୍ଥାନ ସଞ୍ଚୟ କରନ୍ତୁ", "ସଂଯୋଗ ଅପେକ୍ଷାରେ", "ସଞ୍ଚୟ ହେଉଛି…", "ବ୍ୟାଚ୍ ସ୍ଥାନ ସଞ୍ଚିତ", "ସଞ୍ଚୟ ବିଫଳ। ଅନୁମତି ଯାଞ୍ଚ କରି ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।", "ଅପେକ୍ଷାରତ ଅନୁରୋଧ ବାତିଲ କରନ୍ତୁ"]
};

// Persist only explicit offline saves. Online retries still require the live
// authorized portal, and the server checks current permissions and geography.
export function BatchLocationSave({account, scope, uploader, geography, language, save, replay}:{
  account:string; scope:string; uploader:string; geography:CollectionGeography|null; language:FcLanguage;
  save:()=>Promise<string>; replay:(item:PendingLocation)=>Promise<void>
}) {
  const [status,setStatus]=useState(0);
  const [waiting,setWaiting]=useState<PendingLocation[]>([]);
  const busy=useRef(false);
  const current=useRef(replay);
  current.current=replay;
  const copy=labels[language];
  const batchKey=geographyBatchKey(uploader,geography);
  async function processQueue(active:()=>boolean) {
    if (busy.current) return;
    busy.current=true;
    try {
      const items=await pendingLocations(account,scope);
      if (!active()) return;
      setWaiting(items);
      for (const item of items) {
        if (!active()) return;
        if (!navigator.onLine) { setStatus(1); return; }
        if (geographyBatchKey(uploader,item.geography)!==item.batchKey) throw Error("Invalid queue");
        setStatus(2);
        await current.current(item);
        await clearPending(account,scope,item.batchKey);
        if (!active()) return;
        setWaiting(prev=>prev.filter(x=>x.batchKey!==item.batchKey));
        setStatus(3);
      }
    } catch { if(active()) setStatus(4); }
    finally { busy.current=false; }
  }

  useEffect(()=>{setStatus(s=>s===3 ? 0 : s)},[batchKey]);
  const mounted=useRef(false);
  useEffect(()=>{
    mounted.current=true;
    const resume=()=>void processQueue(()=>mounted.current);
    window.addEventListener("online",resume);
    resume();
    return ()=>{mounted.current=false;window.removeEventListener("online",resume)};
  },[scope,account]);

  async function submit() {
    if (busy.current) return;
    if (waiting.length) return processQueue(()=>mounted.current);
    if (!geography) return;
    busy.current=true;
    setStatus(2);
    try {
      if (navigator.onLine) {
        try { await save(); setStatus(3); return; }
        catch(error) { if(navigator.onLine) throw error; }
      }
      await queueLocation(account,scope,{batchKey,geography});
      setWaiting(await pendingLocations(account,scope));
      setStatus(1);
    } catch { setStatus(4); }
    finally { busy.current=false; }
    if(navigator.onLine && mounted.current && !busy.current) void processQueue(()=>mounted.current);
  }

  async function cancel() {
    if (busy.current || !waiting.length) return;
    busy.current=true;
    try {
      await clearPending(account,scope,waiting[0].batchKey);
      setWaiting(waiting.slice(1));
      setStatus(waiting.length>1 ? 4 : 0);
    } catch { setStatus(4); }
    finally { busy.current=false; }
  }

  if(!geography && !waiting.length && !status) return null;
  return <div data-batch-location={status}>
    {(geography || waiting.length>0) && <button type="button" className="secondary-button"
      disabled={status===1||status===2} onClick={()=>void submit()}>{copy[0]}</button>}
    {status>0&&<p role="status">{copy[status]}</p>}
    {waiting.length>0 && status!==2 && <button type="button" onClick={()=>void cancel()}>
      {copy[5]} · {waiting[0].geography.block} ({waiting.length})
    </button>}
  </div>;
}
