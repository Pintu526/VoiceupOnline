
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {onRequest} from "../functions/api/voiceup-campaign-banner-ai.js";

test("Staging quota, disabled environments and provider call limits",async()=>{
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE banner_ai_reservations(id TEXT PRIMARY KEY,day TEXT NOT NULL)");
 let calls=0;

 const env={
   BANNER_AI_ALLOWED_HOSTS:"voiceup-staging.pages.dev",
   BANNER_AI_AUTH_URL:"https://auth.example/auth/v1/user",
   BANNER_AI_FREE_PLAN_CONFIRMED:"true",
   CAMPAIGN_BANNER_AI:{run:async(model,options)=>{
     calls++;
     assert.equal(model,"@cf/black-forest-labs/flux-1-schnell");
     assert.equal(options.steps,4);
     return {image:"/9j/TEST"};
   }},
   CAMPAIGN_BANNER_QUOTA:{prepare:sql=>({
     bind:(...args)=>({run:async()=>({
       meta:{changes:Number(db.prepare(sql).run(...args).changes)}
     })})
   })}
 };

 function request(host="voiceup-staging.pages.dev",origin){
   return new Request("https://"+host+"/api/voiceup-campaign-banner-ai",{
     method:"POST",
     headers:{
       Origin:origin||"https://"+host,
       "Content-Type":"application/json",
       Authorization:"Bearer session",
       apikey:"public-key"
     },
     body:JSON.stringify({title:"Test campaign",goal:"Test brief"})
   });
 }

 assert.equal((await onRequest({request:request("localhost"),env})).status,404);
 assert.equal((await onRequest({request:request(),env:{}})).status,503);
 assert.equal((await onRequest({
   request:request(undefined,"https://other.example"),env
 })).status,403);
 assert.equal(calls,0);

 const original=globalThis.fetch;
 globalThis.fetch=async()=>Response.json({id:"user-1"});
 const responses=await Promise.all(Array.from({length:6},()=>
   onRequest({request:request(),env})));
 globalThis.fetch=original;

 assert.equal(responses.filter(r=>r.status===200).length,5);
 assert.equal(responses.filter(r=>r.status===429).length,1);
 assert.equal(calls,15);

 db.close();
});
