import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const source=fs.readFileSync(new URL('../supabase/functions/voiceup-notification-worker/index.ts',import.meta.url),'utf8');
const contract=fs.readFileSync(new URL('../supabase/functions/_shared/notificationPolicyContract.ts',import.meta.url),'utf8');
function load(src,require,deno){const exports={};new Function('require','exports','Deno',ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(require,exports,deno);return exports;}
const registry=load(contract,()=>{},{});let handler;let claims=0;const env={SUPABASE_URL:'https://ravweavcfrpiykfgtmbf.supabase.co',VOICEUP_NOTIFICATION_WORKER_SECRET:'x'.repeat(48)};
const worker=load(source,p=>p.includes('Contract')?registry:{createAdminClient(){claims++;throw Error('unexpected')}},{env:{get:k=>env[k]},serve:f=>handler=f});
const request=(auth,method='POST')=>new Request('https://example.test',{method,headers:{Authorization:auth}});
test('disabled worker never claims',async()=>{const r=await handler(request('Bearer '+env.VOICEUP_NOTIFICATION_WORKER_SECRET));assert.equal(r.status,200);assert.equal((await r.json()).deliveryEnabled,false);assert.equal(claims,0)});
test('wrong secret rejected',async()=>assert.equal((await handler(request('Bearer wrong'))).status,401));
test('GET rejected',async()=>assert.equal((await handler(request('','GET'))).status,405));
test('template allowlist',()=>{assert.ok(worker.render({locale:'en',campaign_id:'c',event_type:'campaign.paused',template_key:'campaign_paused_v1'}));assert.equal(worker.render({locale:'en',campaign_id:'c',event_type:'campaign.paused',template_key:'other'}),null);assert.equal(worker.render({locale:'hi',campaign_id:'c',event_type:'campaign.paused',template_key:'campaign_paused_v1'}),null)});
test('provider retry classification',()=>{for(const s of [408,429,500,503])assert.equal(worker.providerOutcome(s),'retry');assert.equal(worker.providerOutcome(400),'failed')});
