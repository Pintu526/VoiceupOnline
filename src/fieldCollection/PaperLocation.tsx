import { useState } from "react";
import { SmartLocation } from "../businessOs/location/smart/SmartLocation";
import { copy, type Lang } from "../businessOs/location/smart/copy";
import { scopeKey, type Capture } from "../businessOs/location/smart/model";

export function PaperLocation({lang,scope,count,apply}:{
  lang:Lang;scope:string[];count:number;apply:(capture:Capture,bulk:boolean)=>void
}) {
  const [bulk,setBulk]=useState(false);
  return <div>
    {count>1&&<label><input type="checkbox" checked={bulk} onChange={e=>setBulk(e.target.checked)}/>
      {copy(lang)("batch")} ({count})</label>}
    <SmartLocation key={String(bulk)} lang={lang} manual config={{purpose:"residential",gps:false,map:true}}
      accept={p=>Boolean(p.district)} storageKey={scopeKey(scope,"residential")}
      onConfirm={capture=>{apply(capture,bulk&&count>1);setBulk(false)}}/>
  </div>;
}
