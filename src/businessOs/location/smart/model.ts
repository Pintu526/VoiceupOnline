import type { GPSReading } from "../../geography/types.ts";

export const purposes = ["physical","residential","collection","event","jurisdiction"] as const;
export type Purpose = typeof purposes[number];
export interface Place {
  state: string; district?: string; block?: string; panchayat?: string; village?: string; postalCode?: string;
  ids?: string[];
}
export interface Capture {
  place: Place; purpose: Purpose; method: "gps" | "pin" | "search" | "saved";
  capturedAt: string; accuracyMeters?: number; confirmed: boolean;
}
export interface LocationCapability {
  purpose: Purpose;
  gps: boolean;
  map: boolean;
}
export const label = (p: Place) => [p.village,p.panchayat,p.block,p.district,p.state,p.postalCode].filter(Boolean).join(", ");
export const normalize = (v = "") => v.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu,"");
export function matches(path: Place, scope: Partial<Place>) {
  return (["state","district","block","panchayat","village","postalCode"] as const)
    .every(k => !scope[k] || normalize(path[k]) === normalize(scope[k]));
}
const fieldsByRow=new WeakMap<Place,string[]>();
export function findPlaces(rows: Place[], text: string, limit = 20) {
  const terms = text.trim().split(/[\s,]+/).map(normalize).filter(Boolean);
  if (!terms.length || terms.join("").length < 2) return [];
  const exact: Place[] = [], rest: Place[] = [];
  for (const row of rows) {
    const fields = fieldsByRow.get(row) ?? [row.village,row.panchayat,row.block,row.district,row.state,row.postalCode].filter(Boolean).map(normalize);
    fieldsByRow.set(row,fields);
    if (!terms.every(t => fields.some(f => f.includes(t)))) continue;
    const bucket = fields.includes(terms[0]) ? exact : rest;
    if (bucket.length < limit) bucket.push(row);
    if (exact.length >= limit) break;
  }
  return [...exact,...rest].slice(0,limit);
}
export function validFix(p: GPSReading) {
  return Number.isFinite(p.latitude) && Math.abs(p.latitude)<=90 && Number.isFinite(p.longitude) &&
    Math.abs(p.longitude)<=180 && Number.isFinite(p.accuracyMeters) && p.accuracyMeters >= 0 &&
    Number.isFinite(Date.parse(p.capturedAt));
}
export type Projection = [number,number,number,number];
export function project([west,north,x,y]: Projection, latitude:number, longitude:number) {
  return {x:20+(longitude-west)*x,y:20+(north-latitude)*y};
}
export function unproject([west,north,x,y]: Projection, px:number, py:number) {
  return {longitude:west+(px-20)/x,latitude:north-(py-20)/y};
}
// Only a published, verified crosswalk can associate an electoral area with a leaf.
// A candidate never represents an entitlement or a verified persistence reference.
export function jurisdictions(place: Place, links: readonly {nodeId:string; constituency:string; verified:boolean}[] = []) {
  const ids = place.ids ?? [];
  const verified = [...new Set(links.filter(l => l.verified && l.nodeId === ids[ids.length-1]).map(l => l.constituency))];
  return {administrative: ids, electoral: verified.length === 1 ? verified[0] : undefined};
}
export function paperTargets<T extends {id:string;campaignId:string;sourceBatchId?:string;status:string}>(
  items:T[], current:T, bulk:boolean, locked:(id:string)=>boolean
) {
  return items.filter(i=>i.campaignId===current.campaignId && i.status==="Needs review" && !locked(i.id) &&
    (bulk ? Boolean(current.sourceBatchId?.trim()) && i.sourceBatchId===current.sourceBatchId : i.id===current.id));
}
export const scopeKey = (scope: string[], purpose:Purpose) => "voiceup.smart.v1."+JSON.stringify([...scope,purpose]);
