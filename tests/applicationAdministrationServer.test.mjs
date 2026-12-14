import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requireApplicationAdministration } from '../supabase/functions/_shared/applicationAdministration.ts';
const row = {account_id:'a', application_id:'campaignos', role:'application_admin', status:'active', expires_at:null};
const deps = {verifiedUser:async()=>({id:'a'}),lookupAssignment:async()=>row};
test('exact assignment',async()=>assert.deepEqual(await requireApplicationAdministration('campaignos',deps),{accountId:'a',applicationId:'campaignos'}));
for (const [name, change] of Object.entries({wrongAccount:{account_id:'b'},wrongApplication:{application_id:'engine'},wrongRole:{role:'platform_owner'},inactive:{status:'inactive'},revoked:{status:'revoked'},expired:{expires_at:'2000-01-01'},invalidExpiry:{expires_at:'bad'}})) {
  test(name,async()=>assert.rejects(requireApplicationAdministration('campaignos',{...deps,lookupAssignment:async()=>({...row,...change})}),e=>e.status===403));
}
test('missing assignment',async()=>assert.rejects(requireApplicationAdministration('campaignos',{...deps,lookupAssignment:async()=>null}),e=>e.status===403));
test('anonymous',async()=>assert.rejects(requireApplicationAdministration('campaignos',{...deps,verifiedUser:async()=>({id:'a',is_anonymous:true})}),e=>e.status===401));
test('unauthenticated',async()=>assert.rejects(requireApplicationAdministration('campaignos',{...deps,verifiedUser:async()=>null}),e=>e.status===401));
test('lookup failure denies',async()=>assert.rejects(requireApplicationAdministration('campaignos',{...deps,lookupAssignment:async()=>{throw Error('database unavailable')}}),/database unavailable/));
