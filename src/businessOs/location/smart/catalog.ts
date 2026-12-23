import districts from "./districts.json";
import { odishaLgdDataset } from "../../geography/OdishaLgdGenerated";
import { pinCodeDirectory } from "../../../geography";
import { type Place } from "./model";

const title = (s:string) => s.toLowerCase().replace(/\b[a-z]/g,c=>c.toUpperCase());
const nodes = new Map(odishaLgdDataset.nodes.filter(n=>n.active).map(n=>[n.id,n]));
const byCode = new Map<string,Place>();
const places: Place[] = [];
for (const [stateCode,entry] of Object.entries(districts)) {
  const state = title(entry.name);
  const root = {state,ids:["LGD:state:"+stateCode]};
  places.push(root);
  for (const [code,name] of Object.entries(entry.districts)) {
    const node = stateCode==="21" ? nodes.get("in-state-odisha-district-"+code) : undefined;
    const district = node?.name ?? title(name);
    const row = {state,district,ids:node ? [...node.ancestorIds,node.id] : [...root.ids,"LGD:district:"+code]};
    places.push(row);
    byCode.set(stateCode+"/"+code,row);
  }
}
for (const node of nodes.values()) {
  if (!["block","local_body","village"].includes(node.level)) continue;
  const ancestors = node.ancestorIds.map(id=>nodes.get(id));
  const district = ancestors.find(n=>n?.level==="district")?.name;
  if (!district) continue;
  const block = ancestors.find(n=>n?.level==="block")?.name;
  const gp = String(node.metadata?.gramPanchayatCodes ?? "");
  const parent = /^\d+$/.test(gp) ? nodes.get("in-state-odisha-local-"+gp) : undefined;
  const row:Place = {state:"Odisha",district,block,ids:[...node.ancestorIds,node.id]};
  if (node.level==="village") {
    row.village=node.name;
    if (parent?.kind==="gram_panchayat") row.panchayat=parent.name;
  } else if (node.kind==="gram_panchayat") row.panchayat=node.name;
  else if (node.level==="block" || ["municipality","municipal_corporation","nagar_panchayat"].includes(node.kind)) row.block=node.name;
  else continue;
  places.push(row);
}
for (const {state,district,block,panchayat,postalCode} of pinCodeDirectory)
  places.push({state,district,block,panchayat,postalCode});

export const districtAt = (state:string,code:string)=>byCode.get(state+"/"+code);
export const master = places;
