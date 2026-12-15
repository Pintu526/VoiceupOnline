// These certify harness safety and transport contracts, NOT native Supabase behavior.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROJECT, ROOT, sha, workspaceId, fixtureEmail, authorize, fixtureSQL, compatibility, unwrap, Native, makePlan } from './f01-native.mjs';
const id='11111111-1111-4111-8111-111111111111';
function approvalFixture(){
  const now=Date.now();
  const plan={project:PROJECT,root:ROOT,runId:id,ready:true,gaps:[],createdAt:new Date(now).toISOString(),observedAt:new Date(now).toISOString(),actions:['create-fixtures','native-auth','onboarding','revoke-fixtures','retire-fixtures']};
  const approval={project:PROJECT,runId:id,planSHA256:sha(JSON.stringify(plan)),ownerApproved:true,retentionAccepted:true,externalDeliveryForbidden:true,cleanupMode:'retire-preserving-identity',expiresAt:new Date(now+600_000).toISOString(),actions:plan.actions};
  return {plan,approval,now};
}
test('approval allows only exact project, run and reviewed plan',()=>{
  const {plan,approval,now}=approvalFixture();authorize(plan,approval,now);
  for(const field of ['project','runId','planSHA256']) assert.throws(()=>authorize(plan,{...approval,[field]:'wrong'},now));
  assert.throws(()=>authorize(plan,{...approval,ownerApproved:false},now));
});
test('fixture writes fail closed on incompatible native contracts',()=>{
  const {plan,approval,now}=approvalFixture();plan.ready=false;plan.gaps=['missing RPC'];approval.planSHA256=sha(JSON.stringify(plan));
  assert.throws(()=>authorize(plan,approval,now),/incompatible/);
  // Recovery remains available after a partially completed run even when deployment drifts.
  authorize(plan,approval,now,'cleanup');
});
test('old catalog evidence cannot be made fresh merely by regenerating plan',()=>{
  const {plan,approval,now}=approvalFixture();plan.observedAt=new Date(now-16*60_000).toISOString();approval.planSHA256=sha(JSON.stringify(plan));
  assert.throws(()=>authorize(plan,approval,now),/Catalog evidence is stale/);
});
test('retention and no external delivery require explicit approval',()=>{
  const {plan,approval,now}=approvalFixture();
  for(const field of ['retentionAccepted','externalDeliveryForbidden']) assert.throws(()=>authorize(plan,{...approval,[field]:false},now));
  assert.throws(()=>authorize(plan,{...approval,cleanupMode:'delete'},now));
  assert.throws(()=>authorize(plan,{...approval,actions:['deploy']},now));
});
test('approval expires and cannot authorize an unlimited window',()=>{
  const {plan,approval,now}=approvalFixture();
  assert.throws(()=>authorize(plan,{...approval,expiresAt:new Date(now-1).toISOString()},now));
  assert.throws(()=>authorize(plan,{...approval,expiresAt:new Date(now+5*3600_000).toISOString()},now));
});
test('workspace allocation is principal bound and rejects SQL injection',()=>{
  assert.equal(workspaceId(id),workspaceId(id));
  assert.notEqual(workspaceId(id),workspaceId('22222222-2222-4222-8222-222222222222'));
  assert.throws(()=>workspaceId("x';delete from auth.users;--"));
});
test('fixture scope rejects arbitrary workspace and run identities before SQL',()=>{
  const f={runId:id,userId:id,index:0,workspaceId:workspaceId(id)};
  assert.ok(fixtureSQL(f));
  assert.throws(()=>fixtureSQL({...f,workspaceId:'existing-customer'}));
  assert.throws(()=>fixtureSQL({...f,runId:"x';--"}));
  assert.throws(()=>fixtureEmail(id,2));
});
test('catalog wrappers must prove explicit read-only transaction',()=>{
  assert.deepEqual(unwrap({rows:[{x:{readOnly:'on'}}]},'x'),{readOnly:'on'});
  assert.throws(()=>unwrap({rows:[{x:{readOnly:'off'}}]},'x'));
  assert.throws(()=>unwrap({rows:[]},'x'));
});
test('real observed missing objects block readiness, not native PASS',()=>{
  const gaps=compatibility({objects:[],functions:[],columns:[],rls:[]},{objects:[],assignmentColumns:[]},{},{'src/evidence.ts':'abc'});
  assert.ok(gaps.includes('missing RPC voiceup_issue_onboarding_email_proof'));
  assert.ok(gaps.includes('missing voiceup_otp_policies.default_channel'));
  assert.ok(gaps.includes('missing table public.voiceup_workspaces'));
  assert.ok(!gaps.includes('missing table public.voiceup_accounts'),'Do not turn CP1 closure into a prerequisite for UUID-based F01 ownership tests');
  assert.ok(gaps.includes('deployed dependency differs or missing: src/evidence.ts'));
});
test('transport is pinned to DEV, refuses redirects and never sends email requests',async()=>{
  const calls=[];
  const native=new Native('anon-fixture','service-fixture',async(url,options)=>{
    calls.push({url,options});return {status:200,json:async()=>({})};
  });
  await native.request('/auth/v1/admin/generate_link',{admin:true,body:{type:'magiclink',email:fixtureEmail(id,0)}});
  assert.equal(calls[0].url,`https://${PROJECT}.supabase.co/auth/v1/admin/generate_link`);
  assert.equal(calls[0].options.redirect,'error');
  assert.equal(calls[0].options.headers.Authorization,'Bearer service-fixture');
  await assert.rejects(()=>native.request('https://production.invalid/auth/v1/signup'));
  assert.equal(calls.length,1);
});
test('native OTP session requires provider token and exclusive OTP AMR',async()=>{
  let count=0;
  const jwt=`header.${Buffer.from(JSON.stringify({sub:id,session_id:id,amr:[{method:'password'}]})).toString('base64url')}.fixture`;
  const native=new Native('a','s',async()=>({status:200,json:async()=>++count===1?{hashed_token:'one-time-fixture'}:{access_token:jwt}}));
  await assert.rejects(()=>native.otpSession(fixtureEmail(id,0)));
});
test('load sends customer token only explicitly and retains native principal token',async()=>{
  let sent;
  const native=new Native('a','s',async(_url,options)=>{sent=options;return{status:403,json:async()=>({})};});
  const response=await native.load({workspaceId:workspaceId(id)},'principal-fixture');
  assert.equal(response.status,403);
  assert.equal(sent.headers.Authorization,'Bearer principal-fixture');
  assert.equal(JSON.parse(sent.body).customerSessionToken,undefined);
});
test('actual saved live evidence generates a blocked executable plan without requiring credentials',()=>{
  const plan=makePlan();
  assert.equal(plan.project,PROJECT);assert.equal(plan.ready,false);
  assert.ok(plan.gaps.includes('missing RPC voiceup_issue_onboarding_email_proof'));
  assert.equal(plan.executor['f01-native.mjs'].length,64);
  assert.equal(plan.limits.users,2);assert.equal(plan.limits.migrations,0);assert.equal(plan.limits.deployments,0);
  assert.equal(plan.cleanupMode,'retire-preserving-identity');
});
