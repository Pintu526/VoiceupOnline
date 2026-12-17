import assert from 'node:assert/strict';
import test from 'node:test';
import { canRenderWorkspaceHydration, workspaceHydrationDeadline, scheduleWorkspaceAuthorization } from '../src/workspaceHydration.ts';
import { WorkspaceEditingContextCoordinator } from '../src/workspaceEditingContext.ts';

const identity = (principalId='account-a',workspaceId='workspace-a') => ({principalId,workspaceId,selectedWorkspaceId:workspaceId,customerSessionToken:''});
const ready = (context,coordinator,overrides={}) => canRenderWorkspaceHydration({loaded:true,authPending:false,context,contextIsCurrent:coordinator.isCurrent(context),selectedWorkspaceId:context.workspaceId,...overrides});
test('only successfully hydrated, currently authorized matching data renders',()=>{
 const c=new WorkspaceEditingContextCoordinator(),context=c.activate(c.beginLoad(),identity());
 assert.equal(ready(context,c),true);
 for(const overrides of [{loaded:false},{authPending:true},{contextIsCurrent:false},{selectedWorkspaceId:'workspace-b'},{selectedWorkspaceId:''},{context:null}])assert.equal(ready(context,c,overrides),false);
});
for(const reason of ['authentication_changed','workspace_selection_changed','logout','customer_session_changed','manual'])test(reason+' immediately hides a retained workspace',()=>{
 const c=new WorkspaceEditingContextCoordinator(),context=c.activate(c.beginLoad(),identity());c.invalidate(reason);assert.equal(ready(context,c),false);
});
test('account switching in the same workspace cannot reactivate an old response',()=>{
 const c=new WorkspaceEditingContextCoordinator(),old=c.beginLoad();c.invalidate('authentication_changed');
 const current=c.activate(c.beginLoad(),identity('account-b'));
 assert.throws(()=>c.activate(old,identity()),e=>e.code==='stale_load');assert.equal(ready(current,c),true);
});
test('a failed newer load never restores previous data; retry requires fresh authorization',()=>{
 const c=new WorkspaceEditingContextCoordinator(),old=c.activate(c.beginLoad(),identity());c.beginLoad();
 assert.equal(ready(old,c),false);const current=c.activate(c.beginLoad(),identity());assert.equal(ready(current,c),true);
});
test('concurrent delayed loads cannot paint an older workspace',async()=>{
 const c=new WorkspaceEditingContextCoordinator(),first=c.beginLoad();let resolve;const delayed=new Promise(r=>resolve=r);
 const slow=delayed.then(()=>c.activate(first,identity()));const current=c.activate(c.beginLoad(),identity('account-b','workspace-b'));resolve();
 await assert.rejects(slow,e=>e.code==='stale_load');assert.equal(ready(current,c),true);
});
test('browser refresh with cached records but no verified context cannot render',()=>{
 assert.equal(canRenderWorkspaceHydration({loaded:false,authPending:false,context:null,contextIsCurrent:false,selectedWorkspaceId:'cached-workspace'}),false);
});
test('expiry and revocation rechecks have a bounded deadline, never beyond customer expiry',()=>{
 const now=Date.parse('2026-12-13T00:00:00Z');assert.equal(workspaceHydrationDeadline(now),now+30000);
 assert.equal(workspaceHydrationDeadline(now,new Date(now+500).toISOString()),now+500);
 assert.ok(workspaceHydrationDeadline(now,new Date(now-1).toISOString())<now);
 assert.equal(workspaceHydrationDeadline(now,'malformed'),now);
});

function simulatedRenewal() {
 let now=0, deadline=30000, serial=0, redraws=0, rejected=0, online=true;
 const timers=new Map(), requests=[];
 const scheduler=scheduleWorkspaceAuthorization({
  deadline:()=>deadline, now:()=>now, isOnline:()=>online,
  setTimer:(callback,wait)=>{const id=++serial;timers.set(id,{at:now+wait,callback});return id;},
  clearTimer:id=>timers.delete(id),
  onVisibilityChanged:()=>{redraws++;}, onRejected:()=>{rejected++;},
  renew:()=>new Promise((resolve,reject)=>requests.push({resolve,reject,at:now}))
 });
 async function advance(target) {
  for (;;) {
   const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
   if(!next || next[1].at>target) break;
   timers.delete(next[0]);now=next[1].at;next[1].callback();
   await Promise.resolve();
  }
  now=target;
 }
 return {scheduler,advance,requests,counts:()=>[redraws,rejected],
  approve:(index,until=now+30000)=>{deadline=until;requests[index].resolve();},
  offline:()=>{online=false;},online:()=>{online=true;}};
}

test('background authorization renews for five minutes without remounting the workspace',async()=>{
 const f=simulatedRenewal();
 for(let i=0;i<20;i++){
  const at=15000+15500*i;
  await f.advance(at);
  assert.equal(f.requests.length,i+1);
  assert.equal(f.requests[i].at,at);
  void f.scheduler.check();
  assert.equal(f.requests.length,i+1,'visibility checks join the pending renewal');
  await f.advance(at+500);f.approve(i);await Promise.resolve();
 }
 assert.deepEqual(f.counts(),[0,0]);
 f.scheduler.dispose();
});

test('a pending request cannot extend expired access or overwrite another context',async()=>{
 const f=simulatedRenewal();
 await f.advance(25000);
 await f.advance(30000);
 assert.deepEqual(f.counts(),[1,0]);
 f.scheduler.dispose();f.approve(0);await Promise.resolve();
 await f.advance(60000);
 assert.deepEqual(f.counts(),[1,0]);
});

test('revocation invalidates a workspace while the previous proof is still fresh',async()=>{
 const f=simulatedRenewal();
 await f.advance(25000);
 f.requests[0].reject(new Error('scope changed'));
 await Promise.resolve();
 assert.deepEqual(f.counts(),[0,1]);
 f.scheduler.dispose();
});

test('offline timers hide expired data and reconnect starts one fresh proof',async()=>{
 const f=simulatedRenewal();
 f.offline();await f.advance(31500);
 assert.equal(f.requests.length,0);
 assert.deepEqual(f.counts(),[1,0]);
 f.online();void f.scheduler.check();void f.scheduler.check();
 assert.equal(f.requests.length,1);
 f.approve(0);await Promise.resolve();
 assert.deepEqual(f.counts(),[2,0]);
 f.scheduler.dispose();
});

test('an unchanged near server expiry does not create a rapid renewal loop',async()=>{
 const f=simulatedRenewal();
 await f.advance(25000);await f.advance(27000);f.approve(0,30000);
 await Promise.resolve();await f.advance(29999);
 assert.equal(f.requests.length,1);
 await f.advance(30000);
 assert.equal(f.requests.length,2);
 assert.deepEqual(f.counts(),[1,0]);
 f.scheduler.dispose();
});


test('temporary gateway failure retries without hiding authorized workspace',async()=>{
 const f=simulatedRenewal();
 await f.advance(15000);
 f.requests[0].reject(Object.assign(
   new Error('Temporary gateway failure'),
   {name:'WorkspaceSaveError',status:503}
 ));
 await Promise.resolve();
 assert.deepEqual(f.counts(),[0,0]);
 await f.advance(16000);
 assert.equal(f.requests.length,2);
 f.approve(1);
 await Promise.resolve();
 assert.deepEqual(f.counts(),[0,0]);
 f.scheduler.dispose();
});

test('authorization denial never enters temporary retry path',async()=>{
 const f=simulatedRenewal();
 await f.advance(15000);
 f.requests[0].reject(Object.assign(
   new Error('Forbidden'),
   {name:'WorkspaceSaveError',status:403}
 ));
 await Promise.resolve();
 assert.deepEqual(f.counts(),[0,1]);
 f.scheduler.dispose();
});

test('temporary failures cannot extend the authorization deadline',async()=>{
 const f=simulatedRenewal();
 await f.advance(15000);
 await f.advance(29500);
 f.requests[0].reject(Object.assign(
   new Error('Gateway timeout'),
   {name:'WorkspaceSaveError',status:504}
 ));
 await Promise.resolve();
 assert.deepEqual(f.counts(),[0,1]);
 f.scheduler.dispose();
});
