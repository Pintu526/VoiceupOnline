import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

export const PROJECT = 'ravweavcfrpiykfgtmbf';
export const ROOT = 'D:/VoiceupOnline-ReleaseCandidates/VOICEUP-CONSOLIDATION-20261122';
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const EDGE = ['voiceup-workspace-state', 'voiceup-trial-onboarding', 'voiceup-otp'];
export const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const readJSON = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const save = (name, value) => fs.writeFileSync(path.join(HERE, name), JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function workspaceId(userId) {
  assert.match(userId, uuidPattern);
  return `workspace-onboarding-${sha(`voiceup-onboarding:${userId}`).slice(0, 32)}`;
}
export function fixtureEmail(run, index) {
  assert.match(run, uuidPattern); assert.ok(index === 0 || index === 1);
  return `f01-${run}-${index}@example.invalid`;
}
export function unwrap(raw, key) {
  assert.equal(raw.rows?.length, 1, 'Expected exactly one catalog result');
  const data = raw.rows[0][key];
  assert.equal(data?.readOnly, 'on', 'Catalog transaction was not read-only');
  return data;
}
export function closure(root, entryFiles) {
  const result = new Map();
  function visit(relative) {
    relative = relative.replaceAll('\\', '/');
    assert.ok(!relative.startsWith('../') && !path.isAbsolute(relative), 'Import escaped source root');
    if (result.has(relative)) return;
    const filename = path.join(root, relative);
    if (!fs.existsSync(filename)) { result.set(relative, null); return; }
    const content = fs.readFileSync(filename, 'utf8');
    result.set(relative, sha(content.replace(/\r\n/g, '\n')));
    for (const match of content.matchAll(/(?:from\s*|import\s*)['"]([^'"]+)['"]/g)) {
      if (match[1].startsWith('.')) visit(path.posix.normalize(path.posix.join(path.posix.dirname(relative), match[1])));
    }
  }
  entryFiles.forEach(visit);
  return Object.fromEntries([...result].sort(([a], [b]) => a.localeCompare(b)));
}
export function compatibility(preflight, safety, deployed, local) {
  const gaps = [];
  const objects = new Map([...preflight.objects, ...safety.objects].map(x => [x.name, x.exists]));
  for (const name of ['voiceup_workspaces','voiceup_workspace_members','voiceup_customer_sessions',
    'voiceup_campaign_identity_registry','voiceup_campaign_configuration_history','voiceup_otp_policies',
    'voiceup_otp_challenges','voiceup_governance_config_keys']) {
    if (!objects.get(`public.${name}`)) gaps.push(`missing table public.${name}`);
  }
  const functions = new Map(preflight.functions.map(x => [x.name, x]));
  for (const name of ['voiceup_commit_workspace_state_v2','voiceup_issue_onboarding_email_proof',
    'voiceup_consume_onboarding_email_proof','voiceup_governance_runtime_policy',
    'voiceup_cp2_jurisdiction_covers','voiceup_cp2_commit_authorized_workspace']) {
    if (!functions.has(name)) gaps.push(`missing RPC ${name}`);
  }
  for (const name of ['voiceup_commit_workspace_state_v2','voiceup_issue_onboarding_email_proof',
    'voiceup_consume_onboarding_email_proof','voiceup_cp2_commit_authorized_workspace']) {
    const f = functions.get(name);
    if (f && (f.authenticatedExecute || f.anonExecute || !f.serviceExecute)) gaps.push(`unsafe RPC grants ${name}`);
  }
  if (!preflight.columns.some(x => x.table === 'voiceup_otp_policies' && x.column === 'default_channel')) gaps.push('missing voiceup_otp_policies.default_channel');
  for (const c of ['cp2_expires_at','cp2_jurisdiction']) {
    if (!safety.assignmentColumns.includes(c)) gaps.push(`missing workspace_resource_members.${c}`);
  }
  for (const name of ['voiceup_workspaces','voiceup_workspace_members']) {
    if (!preflight.rls.some(x => x.table === name && x.enabled)) gaps.push(`RLS disabled ${name}`);
  }
  for (const [name, hash] of Object.entries(local)) if (!hash || deployed[name] !== hash) gaps.push(`deployed dependency differs or missing: ${name}`);
  return gaps;
}
function linkedProject() {
  assert.equal(fs.readFileSync(path.join(ROOT, 'supabase/.temp/project-ref'), 'utf8').trim(), PROJECT, 'Wrong linked project');
}
export function makePlan() {
  linkedProject();
  const p = unwrap(readJSON(path.join(HERE,'LIVE-PREFLIGHT-RAW.json')), 'f01_preflight');
  const s = unwrap(readJSON(path.join(HERE,'LIVE-SAFETY-RAW.json')), 'f01_safety');
  const entries = EDGE.map(n => `supabase/functions/${n}/index.ts`);
  const local = closure(ROOT, entries);
  const runId = crypto.randomUUID();
  const gaps = compatibility(p, s, {}, {});
  const deployedByFunction={};
  for(const name of EDGE){
    const entry=[`supabase/functions/${name}/index.ts`];
    const wanted=closure(ROOT,entry);
    const observed=closure(path.join(HERE,'deployed-by-function',name),entry);
    deployedByFunction[name]=observed;
    for(const [file,hash] of Object.entries(wanted)) if(!hash||hash!==observed[file]) gaps.push(`${name}: deployed dependency differs or missing: ${file}`);
  }
  const evidenceFiles=['LIVE-PREFLIGHT-RAW.json','LIVE-SAFETY-RAW.json','LIVE-CONTRACTS-RAW.json','LIVE-EDGE-METADATA.json'];
  return { schema: 1, project: PROJECT, createdAt: new Date().toISOString(), runId,
    observedAt: new Date(Math.min(...evidenceFiles.map(n=>fs.statSync(path.join(HERE,n)).mtimeMs))).toISOString(),
    root: ROOT, source: local, deployedByFunction, gaps, ready: gaps.length === 0,
    executor: Object.fromEntries(['f01-native.mjs','resource-status.py'].map(n=>[n,sha(fs.readFileSync(path.join(HERE,n)))])),
    integrationContext: { permanentAccountTables: s.objects.filter(x=>['public.voiceup_accounts','public.voiceup_account_identifiers'].includes(x.name)), note:'These CP1 tables are not prerequisites for F01 GoTrue-UUID ownership tests and do not independently block this plan.' },
    evidence: Object.fromEntries(evidenceFiles.map(n => [n, sha(fs.readFileSync(path.join(HERE,n)))])),
    actions: ['create-fixtures','native-auth','onboarding','authorization-negative-probes','revoke-fixtures','retire-fixtures'],
    cleanupMode: 'retire-preserving-identity',
    syntheticEmails: [fixtureEmail(runId,0),fixtureEmail(runId,1)],
    limits: { users: 2, workspaces: 2, externalEmails: 0, migrations: 0, deployments: 0 },
    note: 'READY only means inspected contract compatibility; native results remain NOT RUN. Permanent fixture identity/history retention requires explicit approval.' };
}
export function authorize(plan, approval, now = Date.now(), mode = 'run') {
  assert.equal(plan.project, PROJECT); assert.equal(plan.root, ROOT);
  assert.equal(approval.project, PROJECT); assert.equal(approval.runId, plan.runId);
  assert.equal(approval.planSHA256, sha(JSON.stringify(plan)));
  assert.equal(approval.ownerApproved, true);
  assert.equal(approval.retentionAccepted, true);
  assert.equal(approval.externalDeliveryForbidden, true);
  assert.equal(approval.cleanupMode, 'retire-preserving-identity');
  assert.ok(Date.parse(approval.expiresAt) > now, 'Approval expired');
  assert.ok(Date.parse(approval.expiresAt) - now <= 4*3600_000, 'Approval window exceeds four hours');
  assert.deepEqual(approval.actions, plan.actions);
  if (mode === 'run') {
    assert.equal(plan.ready, true, 'Live environment incompatible; do not provision fixtures');
    assert.deepEqual(plan.gaps, []);
    assert.ok(now - Date.parse(plan.createdAt) < 15*60_000 && now >= Date.parse(plan.createdAt), 'Refresh evidence/approval within fifteen minutes');
    assert.ok(now - Date.parse(plan.observedAt) < 15*60_000 && now >= Date.parse(plan.observedAt), 'Catalog evidence is stale; re-running plan is insufficient');
  }
}
export function fixtureSQL(f) {
  assert.match(f.userId, uuidPattern); assert.match(f.runId, uuidPattern);
  assert.equal(f.workspaceId, workspaceId(f.userId));
  return `if not exists(select 1 from auth.users where id='${f.userId}'::uuid and raw_app_meta_data->>'f01_cert_run'='${f.runId}' and email='${fixtureEmail(f.runId,f.index)}') then raise exception 'fixture_principal_mismatch'; end if;
    if exists(select 1 from public.voiceup_workspaces where id='${f.workspaceId}') and not exists(select 1 from public.voiceup_campaign_configuration_history where workspace_id='${f.workspaceId}' and version=1 and change_source='campaign_created' and actor_user_id='${f.userId}'::uuid) then raise exception 'fixture_creation_provenance_missing'; end if;
    if exists(select 1 from public.voiceup_workspace_members where workspace_id='${f.workspaceId}' and user_id<>'${f.userId}'::uuid) then raise exception 'foreign_membership_cleanup_blocked'; end if;
    if exists(select 1 from public.voiceup_workspaces where id='${f.workspaceId}' and jsonb_array_length(data->'signers')<>0) then raise exception 'fixture_has_supporters_cleanup_blocked'; end if;`;
}
function sqlFile(sql, readonly = false) {
  linkedProject();
  const filename = path.join(HERE, `runtime-${crypto.randomUUID()}.sql`);
  fs.writeFileSync(filename, sql, {mode:0o600});
  const quote = s => `'${s.replaceAll("'", "''")}'`;
  const command = `$ErrorActionPreference='Stop';Set-Location -LiteralPath ${quote(ROOT)};supabase db query --linked --file ${quote(filename)} --output json;if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}`;
  const result = spawnSync('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', ['-NoProfile','-NonInteractive','-EncodedCommand', Buffer.from(command,'utf16le').toString('base64')], {encoding:'utf8',timeout:45_000,maxBuffer:2*1024*1024});
  // Never print stderr (CLI may include connection information). SQL contains synthetic IDs only.
  if (result.status !== 0) throw new Error(`Native ${readonly?'read':'approved mutation'} failed; scoped SQL retained: ${path.basename(filename)}`);
  try { return JSON.parse(result.stdout); } catch { throw new Error('Native SQL result unavailable; do not infer PASS'); }
}
function mutateFixture(f, statement) {
  return sqlFile(`begin;set local lock_timeout='3s';set local statement_timeout='15s';set local request.jwt.claims='{"role":"service_role"}';set local request.jwt.claim.role='service_role';do $scope$ begin perform 1 from public.voiceup_workspaces where id='${f.workspaceId}' for update; ${fixtureSQL(f)} end $scope$;${statement};commit;`);
}
function snapshot(f) {
  fixtureSQL(f); // Validate checkpoint-controlled IDs before constructing even read-only SQL.
  const raw = sqlFile(`begin read only;set local statement_timeout='15s';select jsonb_build_object(
    'state',(select data from public.voiceup_workspaces where id='${f.workspaceId}'),
    'workspaceCount',(select count(*) from public.voiceup_workspaces where id='${f.workspaceId}'),
    'members',(select jsonb_agg(jsonb_build_object('userId',user_id,'role',role,'active',active)) from public.voiceup_workspace_members where workspace_id='${f.workspaceId}'),
    'registry',(select jsonb_agg(jsonb_build_object('campaignId',campaign_id,'slug',normalized_slug,'organizationId',organization_id) order by campaign_id) from public.voiceup_campaign_identity_registry where workspace_id='${f.workspaceId}'),
    'historyCount',(select count(*) from public.voiceup_campaign_configuration_history where workspace_id='${f.workspaceId}'),
    'notificationCount',(select count(*) from public.voiceup_notification_outbox where workspace_id='${f.workspaceId}')
  ) as observation;rollback;`, true);
  return raw.rows[0].observation;
}
export class Native {
  constructor(anon, service, transport = fetch) {
    assert.ok(anon && service, 'Keys must be supplied in process environment, never files/arguments');
    this.anon=anon; this.service=service; this.transport=transport;
  }
  async request(route, {admin=false, token, body, method='POST'}={}) {
    assert.ok(/^\/(auth\/v1|functions\/v1|rest\/v1)\//.test(route), 'Unapproved endpoint family');
    const response = await this.transport(`https://${PROJECT}.supabase.co${route}`, {
      method, redirect:'error', signal:AbortSignal.timeout(25_000),
      headers:{apikey:admin?this.service:this.anon,Authorization:`Bearer ${admin?this.service:token??this.anon}`,'Content-Type':'application/json'},
      ...(body===undefined?{}:{body:JSON.stringify(body)})
    });
    let data; try { data=await response.json(); } catch { data=null; }
    return { status:response.status, data };
  }
  async otpSession(email) {
    const link=await this.request('/auth/v1/admin/generate_link',{admin:true,body:{type:'magiclink',email}});
    assert.equal(link.status,200,'Native generated link failed (no delivery requested)');
    assert.ok(link.data.hashed_token,'Native one-time token missing');
    const verified=await this.request('/auth/v1/verify',{body:{type:'magiclink',token_hash:link.data.hashed_token}});
    assert.equal(verified.status,200,'Native token verification failed');
    const token=verified.data.access_token;
    assert.equal(typeof token,'string');
    const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());
    assert.equal(claims.amr?.length,1,'Native AMR is not an exclusive OTP event');
    assert.equal(claims.amr[0].method,'otp');
    assert.ok(claims.session_id && claims.sub);
    return token;
  }
  async proof(token) {
    const r=await this.request('/functions/v1/voiceup-otp',{token,body:{purpose:'onboarding',action:'issue_onboarding_email_proof',channel:'email'}});
    assert.equal(r.status,200,'Fresh native OTP evidence rejected');
    assert.ok(r.data.verificationToken);
    return r.data.verificationToken;
  }
  onboarding(f, token, proof) {
    return this.request('/functions/v1/voiceup-trial-onboarding',{token,body:{payload:{
      fullName:`F01 certification ${f.runId}`,email:f.email,mobileNumber:'',country:'India',
      campaignName:`F01 isolated ${f.runId}-${f.index}`,campaignGoal:'25 synthetic acceptance checks',
      otpChannel:'email',otpVerificationToken:proof}}});
  }
  load(f, token, customerSessionToken) {
    return this.request('/functions/v1/voiceup-workspace-state',{token,body:{action:'load',workspaceId:f.workspaceId,...(customerSessionToken?{customerSessionToken}:{})}});
  }
}
async function retire(native, fixtures, results) {
  for (const f of fixtures) {
    try {
      // Scope must be checked in the same DB transaction as revocation/closing.
      const before=snapshot(f);
      mutateFixture(f, `
        update public.voiceup_customer_sessions set revoked_at=clock_timestamp() where workspace_id='${f.workspaceId}' and revoked_at is null;
        update public.voiceup_workspace_members set active=false where workspace_id='${f.workspaceId}' and user_id='${f.userId}'::uuid;
        do $retire$ declare w public.voiceup_workspaces; n jsonb; begin
          select * into w from public.voiceup_workspaces where id='${f.workspaceId}' for update;
          if found then
            select jsonb_set(w.data,'{campaigns}',coalesce(jsonb_agg(jsonb_set(c,'{status}','"Closed"')), '[]'::jsonb)) into n from jsonb_array_elements(w.data->'campaigns') c;
            perform public.voiceup_commit_workspace_state_v2(w.id,w.updated_at,w.data,n,'[]'::jsonb,false,'${f.userId}'::uuid,'f01_fixture_retirement');
          end if;
        end $retire$`);
      const ban=await native.request(`/auth/v1/admin/users/${f.userId}`,{admin:true,method:'PUT',body:{ban_duration:'876000h'}});
      assert.equal(ban.status,200,'Fixture Auth ban failed');
      const authAfter=await native.request(`/auth/v1/admin/users/${f.userId}`,{admin:true,method:'GET'});
      assert.equal(authAfter.status,200);assert.ok(Date.parse(authAfter.data.banned_until)>Date.now());
      const after=snapshot(f);
      if(after.workspaceCount) {
        assert.deepEqual(after.registry,before.registry,'Retirement must preserve exact permanent campaign ownership');
        const expected=structuredClone(before.state);for(const c of expected.campaigns)c.status='Closed';
        assert.deepEqual(after.state,expected,'Retirement must preserve all fields except campaign status');
        assert.ok(after.state.campaigns.every(c=>c.status==='Closed'));
        assert.ok(after.members.every(m=>m.active===false));
        assert.equal(after.notificationCount,0,'Unexpected provider work: investigate before any other write');
        const verify=sqlFile(`begin read only;select jsonb_build_object('sessions',(select count(*) from public.voiceup_customer_sessions where workspace_id='${f.workspaceId}' and revoked_at is null),'public',(select count(*) from public.voiceup_public_campaign_index where workspace_id='${f.workspaceId}')) as cleanup;rollback;`,true).rows[0].cleanup;
        assert.equal(verify.sessions,0); assert.equal(verify.public,0);
      }
      results.push({case:`retirement-${f.index}`,status:'PASS',retainedIdentity:true,after});
    } catch(error) { results.push({case:`retirement-${f.index}`,status:'BLOCKED',message:error.name==='AssertionError'?String(error.message).split('\n')[0]:'Scope or native cleanup failed. Scoped SQL retained; keep records and do not disable guards or cascade delete.'}); }
  }
}
async function run(plan, approval, cleanupOnly=false) {
  authorize(plan,approval,Date.now(),cleanupOnly?'cleanup':'run'); linkedProject();
  for(const [file,hash] of Object.entries(plan.executor)) assert.equal(sha(fs.readFileSync(path.join(HERE,file))),hash,'Executor changed; review and renew approval');
  if(!cleanupOnly){
    const memory=spawnSync('python',[path.join(HERE,'resource-status.py')],{encoding:'utf8',timeout:10_000});
    assert.equal(memory.status,0,'Memory status unavailable');
    assert.ok(JSON.parse(memory.stdout).availablePhysicalMiB>=512,'Native run requires at least 512 MiB available physical RAM; do not start another stack');
  }
  if(!cleanupOnly) assert.deepEqual(closure(ROOT,EDGE.map(n=>`supabase/functions/${n}/index.ts`)),plan.source,'Source changed; renew evidence/approval');
  if(!cleanupOnly) for(const [file,hash] of Object.entries(plan.evidence)) assert.equal(sha(fs.readFileSync(path.join(HERE,file))),hash,'Catalog evidence changed; renew approval');
  const native=new Native(process.env.F01_CERT_ANON_KEY,process.env.F01_CERT_SERVICE_ROLE_KEY);
  const checkpointName=`run-${plan.runId}.json`;
  const checkpoint=cleanupOnly?readJSON(path.join(HERE,checkpointName)):{runId:plan.runId,project:PROJECT,fixtures:[],results:[],nativeStatus:'NOT RUN'};
  if(!cleanupOnly) assert.ok(!fs.existsSync(path.join(HERE,checkpointName)),'Run already exists; use its checkpoint and scoped cleanup, never overwrite it');
  const {fixtures,results}=checkpoint;
  assert.equal(checkpoint.runId,plan.runId);assert.equal(checkpoint.project,PROJECT);
  assert.ok(fixtures.length<=2);
  for(const f of fixtures){assert.equal(f.runId,plan.runId);assert.equal(f.email,fixtureEmail(plan.runId,f.index));fixtureSQL(f);}
  assert.equal(new Set(fixtures.map(f=>f.userId)).size,fixtures.length);
  assert.equal(new Set(fixtures.map(f=>f.index)).size,fixtures.length);
  const record=(name,evidence={})=>{results.push({case:name,status:'PASS',...evidence});save(checkpointName,checkpoint);};
  const finalize=()=>{
    checkpoint.cleanupStatus=fixtures.every(f=>results.findLast(r=>r.case===`retirement-${f.index}`)?.status==='PASS')?'PASS':'BLOCKED';
    checkpoint.certificationStatus=checkpoint.nativeStatus==='PASS'&&checkpoint.cleanupStatus==='PASS'?'PASS':'INCOMPLETE';
    save(checkpointName,checkpoint);
    if(checkpoint.certificationStatus!=='PASS')process.exitCode=1;
  };
  if(cleanupOnly){await retire(native,fixtures,results);finalize();return;}
  try {
    const policy=await native.request('/functions/v1/voiceup-otp',{body:{purpose:'onboarding',action:'get_policy'}});
    assert.equal(policy.status,200); assert.equal(policy.data.verificationRequired,true,'Do not alter shared policy for this test');
    assert.ok(policy.data.operationalChannels.includes('email'),'Do not enable a provider for certification');
    checkpoint.creationIntents=plan.syntheticEmails.map((email,index)=>({email,index}));save(checkpointName,checkpoint);
    for(let index=0;index<2;index++){
      const email=fixtureEmail(plan.runId,index);
      const created=await native.request('/auth/v1/admin/users',{admin:true,body:{email,email_confirm:false,password:crypto.randomBytes(32).toString('base64url'),app_metadata:{f01_cert_run:plan.runId}}});
      assert.ok([200,201].includes(created.status),'Native fixture creation failed');
      const userId=created.data.id; const f={runId:plan.runId,index,email,userId,workspaceId:workspaceId(userId)};
      fixtures.push(f);save(checkpointName,checkpoint); // Recovery checkpoint before any next operation. No tokens/passwords persisted.
      const token=await native.otpSession(email);
      assert.equal(JSON.parse(Buffer.from(token.split('.')[1],'base64url')).sub,userId);
      record(`native-otp-${index}`,{userId});
    }
    const [a,b]=fixtures;
    const bToken=await native.otpSession(b.email),bProof=await native.proof(bToken);
    const consumeRace=await Promise.all([native.onboarding(b,bToken,bProof),native.onboarding(b,bToken,bProof)]);
    assert.deepEqual(consumeRace.map(r=>r.status).sort(),[200,403],'One-time proof must have exactly one concurrent winner');
    const originalB=snapshot(b);assert.equal(originalB.workspaceCount,1);assert.equal(originalB.state.campaigns.length,1);
    record('concurrent-single-proof-consumption',{statuses:consumeRace.map(r=>r.status),observation:originalB});
    const first=await native.otpSession(a.email),second=await native.otpSession(a.email);
    const p1=await native.proof(first),p2=await native.proof(second);
    assert.notEqual(p1,p2,'Need independent native session-bound proofs for creation race');
    const race=await Promise.all([native.onboarding(a,first,p1),native.onboarding(a,second,p2)]);
    assert.ok(race.some(r=>r.status===200));
    assert.ok(race.every(r=>[200,409].includes(r.status)),'Concurrent creation must not report an internal error or false success');
    const original=snapshot(a);
    assert.equal(original.workspaceCount,1);assert.equal(original.state.campaigns.length,1);assert.equal(original.registry.length,1);
    assert.equal(original.members.length,1);assert.equal(original.members[0].userId,a.userId);assert.equal(original.notificationCount,0);
    record('concurrent-creation',{statuses:race.map(r=>r.status),observation:original});
    const replay=await native.onboarding(a,first,p1);assert.equal(replay.status,403);record('consumed-proof-replay-denied');
    const restoreToken=await native.otpSession(a.email);
    const restored=await native.onboarding(a,restoreToken,await native.proof(restoreToken));
    assert.equal(restored.status,200);assert.equal(restored.data.result.restored,true);
    assert.equal(restored.data.result.workspaceId,a.workspaceId);
    const customerToken=restored.data.customerSessionToken;
    const after=snapshot(a);assert.deepEqual(after.state,original.state);assert.deepEqual(after.registry,original.registry);assert.equal(after.historyCount,original.historyCount);
    record('restoration-preserves-exact-state-and-ownership');
    const authorized=await native.load(a,restoreToken);assert.equal(authorized.status,200);assert.ok(authorized.data.authorizationScope);
    record('verified-native-workspace-load');
    const foreign=await native.otpSession(b.email);
    const bLoad=await native.load(b,foreign);assert.equal(bLoad.status,200);assert.deepEqual(snapshot(b).state,originalB.state);
    const denied=await native.load(a,foreign);assert.equal(denied.status,403);assert.ok(!denied.data?.state);
    const rls=await native.request(`/rest/v1/voiceup_workspaces?id=eq.${a.workspaceId}&select=id`,{token:foreign,method:'GET'});
    assert.equal(rls.status,200);assert.deepEqual(rls.data,[]);
    record('cross-account-edge-and-rls-isolation');
    const foreignWrite=await native.request('/functions/v1/voiceup-workspace-state',{token:foreign,body:{action:'save',workspaceId:a.workspaceId,state:original.state,expectedUpdatedAt:authorized.data.updatedAt}});
    assert.equal(foreignWrite.status,403);assert.deepEqual(snapshot(a).state,original.state);
    const escalation=await native.request('/rest/v1/voiceup_workspace_members',{token:foreign,body:{workspace_id:a.workspaceId,user_id:b.userId,role:'workspace_admin',active:true}});
    assert.ok([401,403].includes(escalation.status));assert.equal(snapshot(a).members.length,1);
    const directProof=await native.request('/rest/v1/rpc/voiceup_issue_onboarding_email_proof',{token:foreign,body:{
      p_workspace_id:`onboarding:${a.userId}`,p_identifier_hash:sha(`email:${a.email}`),
      p_verification_token_hash:sha('unauthorized-fixture-token'),p_auth_event_key:sha(`unauthorized:${plan.runId}`),
      p_auth_user_id:a.userId,p_auth_email_hash:sha(a.email),p_expires_at:new Date(Date.now()+60000).toISOString()}});
    assert.ok([401,403,404].includes(directProof.status),'Authenticated caller must not mint verification evidence');
    record('unauthorized-write-role-escalation-and-proof-mint-denied');
    const forged=await native.onboarding({...a,email:b.email},restoreToken,await native.proof(restoreToken));
    assert.ok([401,403].includes(forged.status));record('foreign-identifier-rejected');
    // Simulate interrupted membership write only for exact synthetic creator; no role promotion.
    mutateFixture(a,`delete from public.voiceup_workspace_members where workspace_id='${a.workspaceId}' and user_id='${a.userId}'::uuid`);
    const repairToken=await native.otpSession(a.email);
    const repaired=await native.onboarding(a,repairToken,await native.proof(repairToken));
    assert.equal(repaired.status,200);assert.equal(repaired.data.result.restored,true);
    assert.deepEqual(snapshot(a).state,original.state);record('interrupted-creation-provenance-recovery');
    mutateFixture(a,`update public.voiceup_workspace_members set active=false where workspace_id='${a.workspaceId}' and user_id='${a.userId}'::uuid`);
    assert.equal((await native.load(a,repairToken)).status,403);
    const revokedToken=await native.otpSession(a.email);
    assert.equal((await native.onboarding(a,revokedToken,await native.proof(revokedToken))).status,403);
    record('revoked-membership-cannot-load-or-reactivate');
    mutateFixture(a,`update public.voiceup_customer_sessions set expires_at=clock_timestamp()-interval '1 second' where workspace_id='${a.workspaceId}'`);
    assert.ok([401,403].includes((await native.load(a,undefined,customerToken)).status));record('expired-customer-session-denied');
    mutateFixture(a,`update public.voiceup_customer_sessions set revoked_at=clock_timestamp() where workspace_id='${a.workspaceId}' and revoked_at is null`);
    assert.equal((await native.load(a,undefined,customerToken)).status,403);record('revoked-customer-session-denied');
    mutateFixture(a,`update public.voiceup_workspace_members set active=true where workspace_id='${a.workspaceId}' and user_id='${a.userId}'::uuid`);
    assert.equal((await native.load(a,revokedToken)).status,200);
    const loggedOut=await native.request('/auth/v1/logout?scope=global',{token:revokedToken});assert.equal(loggedOut.status,204);
    assert.ok([401,403].includes((await native.load(a,revokedToken)).status),'Native logged-out session still authorizes access');
    record('stale-native-session-denied');
    checkpoint.nativeStatus='PASS';
  } catch(error) {
    checkpoint.nativeStatus='FAIL';
    // Assertion descriptions only; never serialize API payloads, keys or tokens on failure.
    results.push({case:'native-run',status:'FAIL',message:error.name==='AssertionError'?String(error.message).split('\n')[0]:'Native operation failed; inspect scoped evidence without exposing credentials'});
  } finally {
    await retire(native,fixtures,results);finalize();
  }
  if(checkpoint.nativeStatus!=='PASS'||results.some(r=>r.status!=='PASS')) process.exitCode=1;
}
function recover(runId) {
  assert.match(runId,uuidPattern);linkedProject();
  const plan=readJSON(path.join(HERE,`PLAN-${runId}.json`));assert.equal(plan.project,PROJECT);
  const raw=sqlFile(`begin read only;set local statement_timeout='15s';select id,email from auth.users where raw_app_meta_data->>'f01_cert_run'='${runId}' and email in ('${fixtureEmail(runId,0)}','${fixtureEmail(runId,1)}');rollback;`,true);
  assert.ok(raw.rows.length<=2,'Unexpected fixture principal count; stop');
  const name=`run-${runId}.json`;
  const prior=fs.existsSync(path.join(HERE,name))?readJSON(path.join(HERE,name)):{runId,project:PROJECT,fixtures:[],results:[],nativeStatus:'INTERRUPTED'};
  assert.equal(prior.runId,runId);assert.equal(prior.project,PROJECT);
  save(`recovery-before-${runId}-${Date.now()}.json`,prior);
  prior.fixtures=raw.rows.map(row=>{
    const index=[0,1].find(i=>fixtureEmail(runId,i)===row.email);assert.ok(index!==undefined);
    return {runId,index,email:row.email,userId:row.id,workspaceId:workspaceId(row.id)};
  });
  save(name,prior);console.log(JSON.stringify({runId,recovered:prior.fixtures.length,writesToDatabase:0}));
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const command=process.argv[2];
    if(command==='plan') {
      const plan=makePlan();save(`PLAN-${plan.runId}.json`,plan);save('PLAN.json',plan);
      save(`APPROVAL-TEMPLATE-${plan.runId}.json`,{project:PROJECT,runId:plan.runId,planSHA256:sha(JSON.stringify(plan)),ownerApproved:false,retentionAccepted:false,externalDeliveryForbidden:true,cleanupMode:plan.cleanupMode,actions:plan.actions,expiresAt:null});
      console.log(JSON.stringify({ready:plan.ready,runId:plan.runId,planSHA256:sha(JSON.stringify(plan)),gaps:plan.gaps},null,2));
    }
    else if(command==='recover') recover(process.argv[3]);
    else if(command==='run'||command==='cleanup') {
      assert.ok(process.argv[3],'An explicit, owner-approved JSON authorization file is required');
      const approval=readJSON(process.argv[3]);assert.match(approval.runId,uuidPattern);
      await run(readJSON(path.join(HERE,`PLAN-${approval.runId}.json`)),approval,command==='cleanup');
    } else throw new Error('Use: node f01-native.mjs plan | run <approval.json> | recover <run-id> | cleanup <approval.json>');
  } catch(error) {console.error(error.name==='AssertionError'?String(error.message).split('\n')[0]:error.message);process.exitCode=1;}
}
