import { useEffect, useState } from "react";
import type { FcLanguage } from "./i18n";
import { profileKey, readSnapshot, writeSnapshot } from "./profileRecovery";

export type ManualFields = {
  requestId?:string; name:string; mobile:string; village:string; district:string; state:string; note:string
};
const labels={
  en:["Save draft on this device","Resume saved draft","Draft saved for 12 hours. Confirm consent again before submission.","Draft unavailable. Check browser storage."],
  hi:["इस डिवाइस पर मसौदा सहेजें","सहेजा मसौदा खोलें","मसौदा 12 घंटे के लिए सहेजा गया। जमा करने से पहले सहमति फिर से जाँचें।","मसौदा उपलब्ध नहीं है। ब्राउज़र संग्रहण जाँचें।"],
  or:["ଏହି ଡିଭାଇସରେ ଡ୍ରାଫ୍ଟ ସଞ୍ଚୟ କରନ୍ତୁ","ସଞ୍ଚିତ ଡ୍ରାଫ୍ଟ ଖୋଲନ୍ତୁ","ଡ୍ରାଫ୍ଟ ୧୨ ଘଣ୍ଟା ପାଇଁ ସଞ୍ଚିତ। ଦାଖଲ ପୂର୍ବରୁ ସମ୍ମତି ପୁଣି ଯାଞ୍ଚ କରନ୍ତୁ।","ଡ୍ରାଫ୍ଟ ଉପଲବ୍ଧ ନାହିଁ। ବ୍ରାଉଜର ସଂରକ୍ଷଣ ଯାଞ୍ଚ କରନ୍ତୁ।"]
};
export function manualSlot(scope:string,sheet:string) {
  return JSON.stringify(["manual",scope,sheet]);
}

// No consent checkbox, account session or document URL is saved. A sheet-bound
// draft is offered only after the same evidence sheet is opened again.
export function ManualRecovery({account,workspace,slot,language,fields,restore,disabled}:{
  account:string;workspace:string;slot:string;language:FcLanguage;fields:ManualFields;
  restore:(fields:ManualFields)=>void;disabled:boolean
}) {
  const [available,setAvailable]=useState(false);
  const [message,setMessage]=useState<2|3>();
  const [busy,setBusy]=useState(false);
  const text=labels[language];
  useEffect(()=>{
    let active=true;
    void readSnapshot(account,slot).then(raw=>{
      if(active && raw) setAvailable(true);
    }).catch(()=>{if(active)setMessage(3)});
    return ()=>{active=false};
  },[account,slot]);
  async function transfer(save:boolean) {
    setBusy(true);
    try {
      const key=await profileKey(account,workspace,save);
      if(!key) throw Error();
      const encoder=new TextEncoder();
      if(save) {
        const expires=Date.now()+12*60*60*1000;
        const iv=crypto.getRandomValues(new Uint8Array(12));
        const additionalData=encoder.encode(JSON.stringify([slot,expires]));
        const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData},key,encoder.encode(JSON.stringify(fields)));
        await writeSnapshot(account,slot,JSON.stringify({expires,iv:[...iv],data:[...new Uint8Array(encrypted)]}));
        setAvailable(true);
        setMessage(2);
      } else {
        const {expires,iv,data}=JSON.parse(await readSnapshot(account,slot) ?? "{}");
        if(!Number.isFinite(expires)||expires<=Date.now()) {
          await writeSnapshot(account,slot,null);
          setAvailable(false);
          throw Error();
        }
        const additionalData=encoder.encode(JSON.stringify([slot,expires]));
        const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:new Uint8Array(iv),additionalData},key,new Uint8Array(data));
        restore(JSON.parse(new TextDecoder().decode(plain)));
        setMessage(undefined);
      }
    } catch { setMessage(3); }
    finally { setBusy(false); }
  }
  return <div className="button-row">
    <button type="button" disabled={disabled||busy||!fields.name.trim()} onClick={()=>void transfer(true)}>{text[0]}</button>
    {available && <button type="button" disabled={disabled||busy} onClick={()=>void transfer(false)}>{text[1]}</button>}
    {message && <span role="status">{text[message]}</span>}
  </div>;
}
