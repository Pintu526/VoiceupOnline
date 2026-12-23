import projections from "./projections.json";
import { project, type Projection } from "./model";

export interface Layer {
  viewBox:string; features:{code:string;label:string;path:string}[];
}
const layers = new Map<string,Layer>();
export function projection(key:string) {
  return (projections as Record<string,number[]>)[key] as Projection;
}
export async function layer(key:string):Promise<Layer> {
  if (!Object.prototype.hasOwnProperty.call(projections,key)) throw Error("unknown layer");
  const ready=layers.get(key);
  if (ready) return ready;
  const path="/geography/india-soi-2023/"+key+".json";
  const cache=await window.caches?.open("voiceup-soi-2023-v1").catch(()=>undefined);
  const cached=await cache?.match(path).catch(()=>undefined);
  const response=cached ?? await fetch(path,{credentials:"omit",signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw Error("map unavailable");
  if (!cached && cache) void cache.put(path,response.clone()).catch(()=>{});
  const data:Layer=await response.json();
  layers.set(key,data);
  return data;
}
export async function locate(key:string,lat:number,lon:number) {
  const {x,y}=project(projection(key),lat,lon);
  const data=await layer(key);
  const ctx=document.createElement("canvas").getContext("2d");
  if (!ctx) throw Error("canvas unavailable");
  const hits=data.features.filter(f=>ctx.isPointInPath(new Path2D(f.path),x,y,"evenodd"));
  return hits.length===1 && /^\d+$/.test(hits[0].code) ? hits[0].code : undefined;
}
export async function reverse(lat:number,lon:number) {
  const state=await locate("india",lat,lon);
  if (!state) return;
  const district=await locate("state-"+state,lat,lon);
  if (!district) return;
  return {state,district};
}
