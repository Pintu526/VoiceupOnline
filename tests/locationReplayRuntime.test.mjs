import test from "node:test";
import assert from "node:assert/strict";
import { geographyBatchKey, sessionGeographyStorageKey } from "../src/fieldCollection/collectionGeography.ts";
import { createEngineRegistry } from "../src/engine/registry.ts";
import { installedContracts, ownerPins, smartLocationContract } from "../src/engine/businessRegistry.ts";
import { prepareBlueprint } from "../src/engine/owner/drafts.ts";
import { composeRuntime } from "../src/engine/runtime/projection.ts";
import { purposes } from "../src/businessOs/location/smart/model.ts";

test("batch replay resumes the same observation but separates different fixes, PINs and principals",()=>{
 const geo={locationClass:"rural",state:"Odisha",district:"Khordha",block:"Balianta",country:"India",panchayat:"",postalCode:"",observation:'{"accuracyMeters":12}'};
 const key=geographyBatchKey("a",geo);
 assert.equal(geographyBatchKey("a",JSON.parse(JSON.stringify(geo))),key);
 for(const changes of [{postalCode:"123456"},{observation:'{"accuracyMeters":22}'},{block:"Other"}])
   assert.notEqual(geographyBatchKey("a",{...geo,...changes}),key);
 assert.notEqual(geographyBatchKey("b",geo),key);
 assert.notEqual(sessionGeographyStorageKey("a","b","c"),sessionGeographyStorageKey("a","b","d"));
});
const draft={id:"00000000-0000-4000-8000-000000000000",name:"QA",idea:"QA",model:"product",catalogue:true,bookings:false,offerings:["test"]};
const registry=createEngineRegistry(installedContracts);
function runtime(input,config){
 const dna=prepareBlueprint(input,"en");
 return composeRuntime({configuration:{...dna,capabilities:dna.capabilities.map(c=>c.key),
   capabilityConfiguration:config??Object.fromEntries(dna.capabilities.map(c=>[c.key,c.configuration]))}},"en",registry);
}
test("installed location is opt-in, release scoped and limited to purpose",()=>{
 assert.deepEqual(smartLocationContract.publicConfiguration,["purpose"]);
 assert.equal(runtime(draft).configuration.capabilities.has(ownerPins.smartLocation),false);
 for(const purpose of purposes){
  const input={...draft,locationPurpose:purpose};
  const compiled=runtime(input);
  assert.equal(compiled.ok,true);
  assert.deepEqual(compiled.configuration.capabilities.get(ownerPins.smartLocation),{purpose});
  assert.deepEqual(Object.keys(prepareBlueprint(input,"en").locales),["en","hi","or"]);
 }
});
test("invalid, missing or private runtime settings fail closed",()=>{
 for(const value of [{},{purpose:"other"},{purpose:"event",latitude:20}]){
  assert.equal(runtime({...draft,locationPurpose:"event"},{[ownerPins.smartLocation]:value}).ok,false);
 }
});
