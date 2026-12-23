import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {findPlaces, matches, validFix, project, unproject, jurisdictions, paperTargets, scopeKey} from "../src/businessOs/location/smart/model.ts";
import {assignDocumentedResidence} from "../src/businessOs/location/persistence/paperLocation.ts";
import {normalizeDraft, toForm, fromForm} from "../src/engine/owner/drafts.ts";
const village={state:"Odisha",district:"Angul",village:"Amantapur",ids:["in-state-odisha-village-404262"]};
test("places preserve ambiguity, ancestor filters, scripts and PIN",()=>{
 const rows=[village,{...village,district:"Puri"},{state:"ओडिशा",village:"କଟକ",postalCode:"753001"}];
 assert.equal(findPlaces(rows,"amantapur").length,2);
 assert.deepEqual(findPlaces(rows,"Angul Amantapur"),[village]);
 for(const q of ["କଟକ","ओडिशा","753001"])assert.deepEqual(findPlaces(rows,q),[rows[2]]);
 assert.equal(matches(village,{district:"Puri"}),false);
 assert.equal(matches(village,{block:"Missing"}),false);
});
test("untrusted GPS and unverified election mappings never establish jurisdiction",()=>{
 const fix={latitude:20,longitude:85,capturedAt:new Date().toISOString(),accuracyMeters:8};
 for(const v of [{latitude:91},{longitude:-181},{accuracyMeters:-1},{longitude:NaN},{capturedAt:""}])assert.equal(validFix({...fix,...v}),false);
 const l={nodeId:village.ids[0],constituency:"A",verified:true};
 assert.equal(jurisdictions(village,[{...l,verified:false}]).electoral,undefined);
 assert.equal(jurisdictions(village,[l]).electoral,"A");
 assert.equal(jurisdictions(village,[l,{...l,constituency:"B"}]).electoral,undefined);
});
test("all published SOI map transforms invert and remain tied to their layers",()=>{
 const transforms=JSON.parse(readFileSync("src/businessOs/location/smart/projections.json"));
 assert.equal(Object.keys(transforms).length,37);
 for(const [key,m] of Object.entries(transforms)){
  const {x,y}=project(m,20.42,85.4),p=unproject(m,x,y);
  assert.ok(Math.abs(p.latitude-20.42)<1e-9&&Math.abs(p.longitude-85.4)<1e-9);
  assert.ok(JSON.parse(readFileSync("public/geography/india-soi-2023/"+key+".json")).features.length);
 }
});
test("scopes separate users, purposes, campaigns and workspaces",()=>{
 const k=scopeKey(["a","b","c"],"collection");
 for(const scope of [["a","b","d"],["a","x","c"],["x","b","c"]])assert.notEqual(scopeKey(scope,"collection"),k);
 assert.notEqual(scopeKey(["a","b","c"],"residential"),k);
});
test("paper corrections exclude other batches, campaigns, approvals, locks and verified data",()=>{
 const item={id:"1",sourceBatchId:"A",campaignId:"c",status:"Needs review",parsedSigner:{name:"Example"}};
 const items=[item,...[{},{sourceBatchId:"B"},{campaignId:"d"},{status:"Approved"},{}].map((r,i)=>({...item,...r,id:String(i+2)}))];
 assert.deepEqual(paperTargets(items,item,true,id=>id==="6").map(x=>x.id),["1","2"]);
 assert.deepEqual(paperTargets(items,item,false,()=>false),[item]);
 const capture={place:village,confirmed:true,method:"search",purpose:"residential",capturedAt:new Date().toISOString(),latitude:22,longitude:84};
 const corrected=assignDocumentedResidence(item,capture);
 assert.equal(corrected.parsedSigner.address,"Amantapur");
 assert.equal(corrected.locationReference.verificationState,"unverified_observation");
 assert.doesNotMatch(JSON.stringify(corrected),/latitude|longitude/);
 for(const change of [{purpose:"collection"},{confirmed:false}])assert.equal(assignDocumentedResidence(item,{...capture,...change}),item);
 const verified={...item,locationReference:{verificationState:"canonical_verified"}};
 assert.equal(assignDocumentedResidence(verified,capture),verified);
});
test("Engine retains only bounded location configuration in drafts",()=>{
 const draft={id:"00000000-0000-4000-8000-000000000000",idea:"event",name:"Venue",model:"product",catalogue:true,bookings:false,offerings:["A"],locationPurpose:"event"};
 assert.deepEqual(fromForm(draft.id,toForm(draft)),draft);
 assert.equal(normalizeDraft({...draft,locationPurpose:"arbitrary"}),undefined);
 assert.equal(normalizeDraft({...draft,latitude:1}),undefined);
});
