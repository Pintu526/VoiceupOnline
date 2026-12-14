import assert from 'node:assert/strict';
import test from 'node:test';
import { canRenderWorkspaceHydration, workspaceHydrationDeadline } from '../src/workspaceHydration.ts';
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
