// Bounded functional migration smoke, not full certification. Own loopback PG only.
import assert from 'node:assert/strict';import{spawnSync,spawn}from'node:child_process';
import fs from'node:fs';import path from'node:path';import net from'node:net';import{fileURLToPath}from'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url)),base=path.dirname(root.replace(/[\\/]$/,''));
const evidence=fs.mkdtempSync(path.join(base,'functional-20261209/pg-')),data=path.join(evidence,'data');
const bin='C:/Program Files/PostgreSQL/17/bin';const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^PG|SUPABASE|DATABASE_URL/i.test(k)));
const port=await new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const n=s.address().port;s.close(()=>resolve(n));});});
let started=false;const log=[];
function run(name,args,input){const fd=name==='pg_ctl'?fs.openSync(path.join(evidence,'pg_ctl.log'),'a'):null;let r;
 try{r=spawnSync(path.join(bin,name+'.exe'),args,{input,encoding:'utf8',cwd:evidence,env,windowsHide:true,timeout:45000,...(fd!==null?{stdio:['ignore',fd,fd]}:{})});}finally{if(fd!==null)fs.closeSync(fd);}
 log.push(r.stdout??'',r.stderr??'');if(r.error||r.status!==0)throw Error(name+': '+(r.error?.message??r.stderr));return(r.stdout??'').trim();}
const conn=['-XAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',String(port),'-U','cp2functional','-d','postgres'];
const sql=s=>run('psql',conn,s),file=p=>fs.readFileSync(path.join(root,p),'utf8');
// Pin this suite to its reviewed CP2 forward chain. Integration must not pick up
// another workstream's migrations merely because its filename matches a date.
const forwardMigrations=()=>[
 '20261210100600_campaignos_full_configuration.sql','20261210100700_campaignos_draft_identity.sql',
 '20261210100800_campaignos_lifecycle_enforcement.sql','20261210100900_campaignos_provider_budget_enforcement.sql',
 '20261210101000_campaignos_delegation_write_fence.sql','20261210101100_campaignos_consumer_admission.sql',
 '20261210101200_campaignos_delegated_service_boundary.sql'
];
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
function concurrentSql(query){return new Promise((resolve,reject)=>{
 const child=spawn(path.join(bin,'psql.exe'),conn,{cwd:evidence,env,windowsHide:true});let stdout='',stderr='';
 const timer=setTimeout(()=>{child.kill();reject(Error('Owned concurrency client timed out'));},30000);
 child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
 child.on('error',error=>{clearTimeout(timer);reject(error);});
 child.on('close',code=>{clearTimeout(timer);log.push(stdout,stderr);resolve({code,stdout,stderr});});child.stdin.end(query);
});}
try{
 run('initdb',['-D',data,'-U','cp2functional','--auth=trust','--no-locale','--encoding=UTF8']);
 started=true;run('pg_ctl',['-D',data,'-l',path.join(evidence,'postgres.log'),'-o',`-h 127.0.0.1 -p ${port} -c shared_buffers=8MB -c max_connections=10 -c work_mem=1MB -c max_worker_processes=0`,'-w','start']);
 assert.equal(path.normalize(sql('show data_directory')),path.normalize(fs.realpathSync(data)));
 // Fixture-only equivalent of pgcrypto.digest for the one SHA-256 operation
 // used by this bootstrap. Production migrations retain pgcrypto unchanged.
 // Core SHA-256 avoids loading the DLL blocked by local Application Control.
 function initialize(){
 const bootstrap=fs.readFileSync(path.join(base,'pg-bootstrap.sql'),'utf8');
 assert.equal(bootstrap.split('create extension pgcrypto with schema extensions;').length,2);
 sql(bootstrap.replace('create extension pgcrypto with schema extensions;',()=>`create function extensions.digest(value bytea, algorithm text) returns bytea language plpgsql immutable strict as $$begin
 if algorithm <> 'sha256' then raise exception 'unsupported fixture digest'; end if;
 return pg_catalog.sha256(value); end;$$;`));
 assert.equal(sql("select encode(extensions.digest(convert_to('abc','UTF8'),'sha256'),'hex')"),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
 sql(`create function auth.role() returns text language sql stable as $$select current_setting('request.jwt.claim.role',true)$$;
 alter table public.workspace_resource_members add column id uuid primary key default gen_random_uuid(), add column revoked_at timestamptz,
 add column assigned_by uuid,add column resource_slug text;
 create table public.organization_members(user_id uuid,role text);
 create function public.voiceup_is_platform_admin() returns boolean language sql stable security definer as $$select exists(select 1 from public.organization_members where user_id=auth.uid() and role='platform_owner') or exists(select 1 from public.voiceup_workspace_members where user_id=auth.uid() and role='platform_owner')$$;
 create table public.voiceup_otp_challenges(id uuid primary key default gen_random_uuid(),workspace_id text,purpose text,metadata jsonb);
 create table public.voiceup_participation_email_receipts(id uuid primary key,workspace_id text,campaign_id text,status text);`);
 }
 initialize();
 for(const name of ['20260914000000_location_platform_canonical_schema_v1.sql','20260916010000_persisted_location_reference_contract.sql','20260916020000_persisted_location_reference_trusted_validator.sql','20261202010000_location_reference_fail_closed.sql',
  '20261210100000_campaignos_persisted_studio_editor.sql','20261210100100_campaignos_complete_revision_contract.sql','20261210100200_campaignos_studio_localized_revision_copy.sql','20261210100300_campaignos_cp2_delegated_access.sql','20261210100400_campaignos_cp2_feature_governance.sql','20261210100500_campaignos_cp2_lifecycle.sql'])sql(file('supabase/migrations/'+name));
 const setup=file('tests/cp2CampaignStudioCertification.sql').split('select cert.assert(not has_table_privilege')[0];sql(setup);
 for(const name of forwardMigrations())sql(file('supabase/migrations/'+name));
 sql(file('tests/cp2CampaignStudioAcceleratedCertification.sql').split('update public.voiceup_workspaces set data=')[0]);
 sql(file('tests/cp2FunctionalSmoke.sql'));
 if(process.argv.includes('--certify-service-boundary'))sql(file('tests/cp2DelegatedServiceWriteSecurity.sql'));
 if(process.argv.includes('--certify-upgrade')){
  // A second database in the same OWNED cluster certifies the old tests at
  // their original migration boundaries, then upgrades their retained data.
  sql('create database cp2_upgrade');conn[conn.length-1]='cp2_upgrade';initialize();
  const apply=name=>sql(file('supabase/migrations/'+name));
  apply('20261210100000_campaignos_persisted_studio_editor.sql');
  sql(file('tests/cp2CampaignStudioCertification.sql'));
  apply('20261210100100_campaignos_complete_revision_contract.sql');
  sql(file('tests/cp2CampaignStudioClosureCertification.sql'));
  for(const name of ['20260914000000_location_platform_canonical_schema_v1.sql','20260916010000_persisted_location_reference_contract.sql','20260916020000_persisted_location_reference_trusted_validator.sql','20261202010000_location_reference_fail_closed.sql',
   '20261210100200_campaignos_studio_localized_revision_copy.sql','20261210100300_campaignos_cp2_delegated_access.sql','20261210100400_campaignos_cp2_feature_governance.sql','20261210100500_campaignos_cp2_lifecycle.sql'])apply(name);
  sql(file('tests/cp2CampaignStudioAcceleratedCertification.sql'));
  sql(`set request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
   create table cert.upgrade_pending as select public.voiceup_campaign_studio_editor_save('w-od','odisha',
    (public.voiceup_campaign_studio_editor_state('w-od','odisha')#>>'{revisions,0,id}')::uuid,
    public.voiceup_campaign_studio_editor_state('w-od','odisha')->>'currentChecksum',
    (public.voiceup_campaign_studio_editor_state('w-od','odisha')->'current')||'{"title":"Pre-upgrade v3 draft"}') as state,
    data->'signers' as signers,data->'benefits' as benefits from public.voiceup_workspaces where id='w-od';`);
  for(const name of forwardMigrations())apply(name);
  sql(`set request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
   select public.voiceup_campaign_studio_editor_publish('w-od','odisha',(state#>>'{revisions,0,id}')::uuid,state#>>'{revisions,0,checksum}') from cert.upgrade_pending;
   select cert.assert(public.voiceup_campaign_studio_editor_state('w-od','odisha')#>>'{current,title}'='Pre-upgrade v3 draft','pre-upgrade v3 draft publishes after v4 upgrade');
   select cert.assert((select not campaign?'locationReference' and not campaign?'adminEmail' from public.voiceup_public_campaign_index where campaign_id='odisha'),'upgraded canonical publication retains private projection redaction');
   select cert.assert((select w.data->'signers'=p.signers and w.data->'benefits'=p.benefits from public.voiceup_workspaces w cross join cert.upgrade_pending p where w.id='w-od'),'v4 upgrade and v3 publication preserve exact ownership and benefits');
   select cert.assert(not has_function_privilege('anon','public.voiceup_cp2_save_campaign_draft(text,jsonb,jsonb)','execute'),'upgrade retains anonymous draft denial');`);
  const state=JSON.parse(sql("set request.jwt.claim.sub='10000000-0000-4000-8000-000000000001'; select public.voiceup_campaign_studio_editor_state('w-od','odisha')").split('\n').at(-1));
  const writes=await Promise.all(['A','B'].map(suffix=>concurrentSql(`set request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
   select public.voiceup_campaign_studio_editor_save('w-od','odisha',${quote(state.revisions[0].id)},${quote(state.currentChecksum)},${quote(JSON.stringify({...state.current,title:'Concurrent '+suffix}))}::jsonb);`)));
  assert.equal(writes.filter(r=>r.code===0).length,1,'exactly one concurrent editor save');
  assert.match(writes.find(r=>r.code!==0).stderr,/campaign_studio_stale/);
  log.push('PASS CONCURRENCY: one accepted save and one stale rejection\n');
  sql(`set request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
   update public.voiceup_workspace_members set role='platform_owner' where workspace_id='w-od' and user_id=auth.uid();
   update public.voiceup_workspaces set data=jsonb_set(data,'{organization,enabledFeatureKeys}',(data#>'{organization,enabledFeatureKeys}')||'["public_signing"]') where id='w-od';
   select public.voiceup_cp2_set_feature_policy('w-od','odisha','public_signing',true,'canonical');
   select public.voiceup_cp2_set_feature_allocation('w-od','odisha','public_signing',now()-interval '1 second',now()+interval '1 day',1);`);
  const usage=await Promise.all(['A','B'].map(key=>concurrentSql(`set request.jwt.claim.role='service_role';
   select public.voiceup_cp2_admit_feature('w-od','odisha','public_signing','canonical','concurrent-${key}',1);`)));
  assert.equal(usage.filter(r=>r.code===0).length,1,'exactly one consumer receives last quota unit');
  assert.match(usage.find(r=>r.code!==0).stderr,/cp2_(quota|feature|allocation)/);
  assert.equal(sql("select used from public.voiceup_cp2_feature_allocation where feature_key='public_signing' and workspace_id='w-od'"),'1');
  const winner=usage[0].code===0?'A':'B';
  const replay=await Promise.all([1,2].map(()=>concurrentSql(`set request.jwt.claim.role='service_role';
   select public.voiceup_cp2_admit_feature('w-od','odisha','public_signing','canonical','concurrent-${winner}',1);`)));
  assert.ok(replay.every(r=>r.code===0),'concurrent exact retries succeed after quota exhausted');
  assert.equal(sql("select count(*) from public.voiceup_cp2_feature_usage where feature_key='public_signing' and workspace_id='w-od'"),'1');
  log.push('PASS CONCURRENCY: last quota unit atomic, concurrent replay has one usage receipt\n');
 }
 console.log('PASS: actual CP2 forward migrations and bounded functional SQL assertions');
}finally{
 if(started&&fs.existsSync(path.join(data,'postmaster.pid')))run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
 fs.writeFileSync(path.join(evidence,'functional.log'),log.join(''));console.log('Evidence: '+evidence);
}
