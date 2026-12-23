import { useEffect, useMemo, useRef, useState } from "react";
import { BrowserGPSAdapter } from "../../geography/GPSAdapter";
import type { GPSReading } from "../../geography/types";
import { copy, type Lang, type Phrase } from "./copy";
import { findPlaces, jurisdictions, label, matches, project, unproject, validFix, type Capture, type Place, type LocationCapability } from "./model";
import { layer, projection, reverse, type Layer } from "./map";
import "./smart.css";

type Props = {
  lang: Lang; config: LocationCapability; storageKey?: string;
  rows?: Place[]; accept?: (place:Place)=>boolean;
  onConfirm:(capture:Capture)=>void; manual?:boolean;
};
type Memory = {recent:Place[];saved:Place[];preferred?:Place};
const empty:Memory={recent:[],saved:[]};
const levels=["state","district","block","panchayat","village"] as const;
const gps=new BrowserGPSAdapter();

export function SmartLocation(props:Props) {
  const [open,setOpen]=useState(false);
  const t=copy(props.lang);
  return <details className="vu-smart" onToggle={e=>{if(e.currentTarget.open)setOpen(true)}}>
    <summary>{t("title")} · {t(props.config.purpose)}</summary>
    {open && <Picker key={props.storageKey ?? props.config.purpose} {...props}/>}
  </details>;
}

function Picker({lang,config,storageKey,rows,accept,onConfirm,manual}:Props) {
  const t=copy(lang);
  const [catalog,setCatalog]=useState<typeof import("./catalog")>();
  const [query,setQuery]=useState("");
  const [message,setMessage]=useState<Phrase>();
  const [candidate,setCandidate]=useState<Capture>();
  const [map,setMap]=useState<{key:string;data:Layer}>();
  const [point,setPoint]=useState<GPSReading>();
  const [path,setPath]=useState<Partial<Place>>({});
  const [memory,setMemory]=useState<Memory>(()=>{
    if(storageKey) try {
      const v=JSON.parse(sessionStorage.getItem(storageKey)??"null");
      if(Array.isArray(v?.recent)&&Array.isArray(v.saved))return v;
    } catch { /* volatile only */ }
    return empty;
  });
  const request=useRef(0);
  const pending=useRef<GPSReading|undefined>(undefined);
  const source=useMemo(()=>[...(rows??[]),...(catalog?.master??[])],[rows,catalog]);
  const pendingKey=config.purpose==="collection" && storageKey ? storageKey+".pending" : undefined;
  function queue(reading?:GPSReading) {
    pending.current=reading;
    if(!pendingKey)return;
    try {
      if(!reading)sessionStorage.removeItem(pendingKey);
      else sessionStorage.setItem(pendingKey,JSON.stringify({
        latitude:Math.round(reading.latitude*100)/100,longitude:Math.round(reading.longitude*100)/100,
        accuracyMeters:Math.max(800,reading.accuracyMeters),capturedAt:reading.capturedAt
      }));
    } catch { /* the live tab retains the observation */ }
  }
  const allowed=(p:Place)=>!!p && typeof p.state==="string" &&
    (!accept || accept(p));
  const optionsByLevel=useMemo(()=>levels.map((level,i)=>{
    if(!manual || (i>0 && !path.state) || (i>1 && !path.district) || (i>2 && !path.block))return [];
    const parents=Object.fromEntries(levels.slice(0,i).filter(k=>path[k]).map(k=>[k,path[k]]));
    return [...new Set(source.filter(r=>matches(r,parents)).map(r=>r[level]).filter(Boolean))].sort();
  }),[path,source,manual]);
  const results=useMemo(()=>findPlaces(source,query),[source,query]);
  function remember(m:Memory) {
    setMemory(m);
    if(storageKey)try {sessionStorage.setItem(storageKey,JSON.stringify(m))}catch { /* volatile only */ }
  }
  function cancel() {
    request.current++;queue();setCandidate(undefined);setMessage(undefined);setPoint(undefined);
  }
  function choose(place:Place,method:Capture["method"]="search") {
    cancel();
    if (!allowed(place)) {setMessage("none");return}
    setCandidate({place,purpose:config.purpose,method,confirmed:false,capturedAt:new Date().toISOString()});
  }
  async function showMap(key:string) {
    try { const data=await layer(key); setMap({key,data}) }
    catch {setMessage(navigator.onLine?"unavailable":"offline")}
  }
  async function resolve(reading:GPSReading,method:"gps"|"pin",token:number) {
    setQuery("");
    if (!validFix(reading)) {setMessage("unavailable");return}
    setPoint(reading);
    if (reading.accuracyMeters>1000) {setMessage("poor");return}
    try {
      const hit=await reverse(reading.latitude,reading.longitude);
      if(token!==request.current)return;
      if(!hit){queue();setMessage("none");return}
      const official=(await import("./catalog")).districtAt(hit.state,hit.district);
      if(token!==request.current)return;
      if(config.map) void showMap("state-"+hit.state);
      if(!official){setMessage("none");return}
      const local=rows?.find(r=>matches(r,{state:official.state,district:official.district}));
      const place=local ? {...official,state:local.state,district:local.district} : official;
      queue();
      setMessage(undefined);
      setCandidate({method,purpose:config.purpose,place,capturedAt:reading.capturedAt,
        accuracyMeters:method==="gps"?reading.accuracyMeters:undefined,confirmed:false});
    }catch {
      if(token!==request.current)return;
      if(method==="gps") queue(reading);
      setMessage(navigator.onLine?"unavailable":"offline");
    }
  }
  const resume=useRef(()=>{});
  resume.current=()=>{if(pending.current)void resolve(pending.current,"gps",request.current)};
  useEffect(()=>{
    let live=true;
    void import("./catalog").then(c=>{if(live)setCatalog(c)}).catch(()=>{if(live)setMessage("unavailable")});
    const retry=()=>resume.current();
    if(pendingKey)try {
      const reading=JSON.parse(sessionStorage.getItem(pendingKey)??"null");
      if(reading && validFix(reading) && Math.abs(Date.now()-Date.parse(reading.capturedAt))<3600000) {
        queue(reading);retry();
      } else queue();
    } catch {queue()}
    window.addEventListener("online",retry);
    return ()=>{live=false;request.current++;window.removeEventListener("online",retry)};
  },[]);
  async function current() {
    cancel();setMessage("pending");
    const token=request.current;
    try {
      const reading=await gps.requestPosition({enableHighAccuracy:true,maximumAgeMs:0,timeoutMs:12000});
      if(token===request.current)await resolve(reading,"gps",token);
    }catch(e) {
      if(token===request.current)setMessage(e instanceof Error && (e.message==="denied"||e.message==="timeout")?e.message:"unavailable");
    }
  }
  const marker=map&&point?project(projection(map.key),point.latitude,point.longitude):undefined;
  // Stored choices must rejoin the current catalogue. Never trust identifiers from browser storage.
  const list=(items:Place[],saved=false)=>(saved ? items.map(item=>source.find(p=>label(p)===label(item))).filter((p):p is Place=>!!p) : items).filter(allowed).map((p,i)=>
    <button key={i} type="button" onClick={()=>choose(p,saved?"saved":"search")}>{label(p)}</button>);
  const place=candidate?.place;
  const prepend=(items:Place[])=>place?[place,...items.filter(p=>label(p)!==label(place))].slice(0,6):items;
  return <div className="vu-smart-body">
    {config.gps&&<><small>{t("privacy")}</small><button type="button" onClick={current}>{t("gps")}</button></>}
    {config.map&&<button type="button" onClick={()=>void showMap("india")}>{t("map")}</button>}
    {map&&<div>
      <svg viewBox={map.data.viewBox} role="img" aria-label={t("map")} onClick={e=>{
        const matrix=e.currentTarget.getScreenCTM();if(!matrix)return;
        const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
        cancel();setMessage("pending");
        void resolve({...unproject(projection(map.key),p.x,p.y),accuracyMeters:0,capturedAt:new Date().toISOString()},"pin",request.current);
      }}>
        {map.data.features.map(f=><path key={f.code} fillRule="evenodd" d={f.path}><title>{f.label}</title></path>)}
        {marker&&<circle cx={marker.x} cy={marker.y} r={15} fill="#b52130" stroke="white" strokeWidth={4}/>}
      </svg>
      <small>Survey of India · DataMeet · ramSeraph · 2023 · CC0</small>
    </div>}
    {point&&point.accuracyMeters>0&&<small>± {Math.round(point.accuracyMeters)} m</small>}
    <label>{t("search")}<input type="search" autoComplete="off" value={query} onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}}
      onChange={e=>{cancel();setQuery(e.target.value)}}/></label>
    {query.trim().length>=2&&<div className="vu-smart-results">{results.length>1&&<small>{t("many")}</small>}
      {list(results)}{!results.some(allowed)&&<small>{t("none")}</small>}</div>}
    {manual&&<details><summary>{t("manual")}</summary>{levels.map((level,i)=>{
      const options=optionsByLevel[i];
      if(!options.length&&!path[level])return null;
      return <label key={level}>{t(level)}<select value={path[level]??""} onChange={e=>{
        const next=Object.fromEntries(levels.slice(0,i).map(k=>[k,path[k]]).filter(pair=>pair[1]));
        if(e.target.value)next[level]=e.target.value;
        setPath(next);cancel();
        const exact=source.find(p=>matches(p,next)&&levels.every(k=>!!next[k]===!!p[k]));
        if(exact)choose(exact);
      }}><option value="">—</option>{options.map(o=><option key={o}>{o}</option>)}</select></label>
    })}</details>}
    {candidate&&!allowed(candidate.place)&&<small role="status">{t("none")}</small>}
    {message&&<small role="status">{t(message)}</small>}
    {candidate&&place&&allowed(place)&&<div className="vu-smart-choice">
      <strong>{label(place)}</strong><small>{jurisdictions(place).administrative.join(" › ")} · {t("electoral")}</small>
      {!candidate.confirmed?<button type="button" onClick={()=>{
        if(!allowed(place))return;
        const selection={...candidate,confirmed:true};
        onConfirm(selection);setCandidate(selection);remember({...memory,recent:prepend(memory.recent)});
        setPoint(undefined);setMap(undefined);setQuery("");
      }}>{t("confirm")} · {t(config.purpose)}</button>:<>
        <small role="status">{t("confirmed")}</small>
        <button type="button" onClick={()=>remember({...memory,saved:prepend(memory.saved)})}>{t("save")}</button>
        <button type="button" onClick={()=>remember({...memory,preferred:place})}>{t("default")}</button>
      </>}
    </div>}
    {memory.preferred&&<div>{t("default")}{list([memory.preferred],true)}</div>}
    {!!memory.saved.length&&<div>{t("saved")}{list(memory.saved,true)}</div>}
    {!!memory.recent.length&&<div>{t("recent")}{list(memory.recent,true)}</div>}
    <button type="button" onClick={()=>{cancel();setQuery("");setMap(undefined);setPath({});remember(empty)}}>{t("clear")}</button>
  </div>;
}
