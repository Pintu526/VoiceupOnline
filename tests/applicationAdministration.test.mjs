import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canEnterAdministration } from '../src/businessOs/roles/applicationAdministration.ts';
const now = Date.parse('2026-12-10T00:00:00Z');
const assignment = {accountId:'a', applicationId:'campaignos', role:'application_admin', status:'active', expiresAt:null};
const base = {accountId:'a', platformOwner:false, assignments:[assignment], scope:{kind:'application',applicationId:'campaignos'}, now};
for (const [name, changes, expected] of [
  ['assigned application', {}, true],
  ['platform denied', {scope:{kind:'platform'}}, false],
  ['other application denied', {scope:{kind:'application',applicationId:'engine'}}, false],
  ['platform owner', {platformOwner:true,scope:{kind:'platform'}}, true],
  ['platform owner product admission', {platformOwner:true,assignments:[]}, true],
  ['no assignment', {assignments:[]}, false],
  ['wrong account', {accountId:'b'}, false],
  ['revoked', {assignments:[{...assignment,status:'revoked'}]}, false],
  ['inactive', {assignments:[{...assignment,status:'inactive'}]}, false],
  ['expired', {assignments:[{...assignment,expiresAt:new Date(now).toISOString()}]}, false],
  ['invalid expiry', {assignments:[{...assignment,expiresAt:'invalid'}]}, false],
  ['ambiguous assignment', {assignments:[assignment,assignment]}, false],
  ['wrong role', {assignments:[{...assignment,role:'campaign_admin'}]}, false],
  ['blank identity', {accountId:' ',platformOwner:true}, false],
  ['invalid clock', {now:NaN}, false],
]) test(name,()=>assert.equal(canEnterAdministration({...base,...changes}),expected));
