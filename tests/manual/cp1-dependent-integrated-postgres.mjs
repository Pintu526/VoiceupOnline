// Own loopback-only temporary PostgreSQL cluster; never uses project credentials.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
const evidence=mkdtempSync(path.join(tmpdir(),'CP1-integrated-pg-')),data=path.join(evidence,'pgdata');
const bin='C:/Program Files/PostgreSQL/17/bin';
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^PG|SUPABASE|DATABASE_URL/i.test(k)));
const port=await new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
const database=`voiceup_cert_cp1_${crypto.randomUUID().replaceAll('-','').slice(0,12)}`;let started=false;const logs=[];
function run(name,args,input){const fd=name==='pg_ctl'?openSync(path.join(evidence,'pg_ctl.log'),'a'):null;let r;try{r=spawnSync(path.join(bin,name+'.exe'),args,{input,encoding:'utf8',cwd:evidence,env,windowsHide:true,timeout:60000,...(fd===null?{}:{stdio:['ignore',fd,fd]})});}finally{if(fd!==null)closeSync(fd);}logs.push(r.stdout??'',r.stderr??'');if(r.error||r.status!==0)throw Error(`${name}: ${r.error?.message??r.stderr}`);return (r.stdout??'').trim();}
const address=['-h','127.0.0.1','-p',String(port)];
const psql=(input)=>run('psql',['-X','-v','ON_ERROR_STOP=1',...address,'-U','cp1','-d',database],input);
try{
  run('initdb',['-D',data,'-U','cp1','--auth=trust','--no-locale','--encoding=UTF8']);
  run('pg_ctl',['-D',data,'-l',path.join(evidence,'postgres.log'),'-o',`-h 127.0.0.1 -p ${port}`,'-w','start']);started=true;
  run('createdb',[...address,'-U','cp1',database]);
  assert.equal(path.normalize(run('psql',['-XAt',...address,'-U','cp1','-d',database,'-c','show data_directory'])),path.normalize(realpathSync(data)));
  const source=readFileSync(path.join(root,'supabase/migrations/20261206010000_universal_identity_package_a.sql'),'utf8').replaceAll('\r\n','\n');
  const table=name=>source.match(new RegExp(`create table if not exists public\\.${name} \\([\\s\\S]*?\\n\\);`))[0];
  const fn=name=>source.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$function\\$;`))[0];
  // This managed Windows host blocks loading pgcrypto.dll. The fixture-only
  // byte functions let PostgreSQL exercise transaction/trigger semantics; the
  // production primitive and WebCrypto HMAC have separate unit coverage.
  psql(`create role anon;create role authenticated;create role service_role;create schema auth;
    create function public.digest(value text,algorithm text) returns bytea language sql immutable as $$select decode(md5(value)||md5('cp1-fixture:'||value),'hex')$$;
    create function public.gen_random_bytes(size integer) returns bytea language sql volatile as $$select decode(substr(repeat(md5(random()::text||clock_timestamp()::text),greatest(1,ceil(size*2.0/32)::integer)),1,size*2),'hex')$$;
    create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;
    create function auth.uid() returns uuid language plpgsql as $$begin return nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;exception when others then return null;end$$;
    create table auth.users(id uuid primary key,email text,phone text,email_change text,phone_change text,encrypted_password text,deleted_at timestamptz,email_confirmed_at timestamptz,phone_confirmed_at timestamptz,raw_app_meta_data jsonb not null default '{}',raw_user_meta_data jsonb not null default '{}');
    create table auth.identities(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id),provider text not null,provider_id text not null);
    create table public.voiceup_workspaces(id text primary key,data jsonb not null default '{}',updated_at timestamptz not null default now());
    create table public.voiceup_public_campaign_index(workspace_id text not null references public.voiceup_workspaces(id),campaign_id text not null,slug text not null,status text not null,campaign jsonb not null,organization jsonb,authorities jsonb,metrics jsonb not null default '{}',updated_at timestamptz not null default now(),primary key(workspace_id,campaign_id));
    create table public.voiceup_campaign_identity_registry(campaign_id text primary key,normalized_slug text not null unique,workspace_id text not null references public.voiceup_workspaces(id),organization_id text not null);
    ${table('voiceup_accounts')} ${table('voiceup_account_identifiers')} ${table('voiceup_account_supporter_links')}
    ${fn('voiceup_normalize_universal_identifier')} ${fn('voiceup_sync_auth_user_account')}
    create trigger voiceup_sync_auth_user_account_trigger after insert or update of email,phone,email_confirmed_at,phone_confirmed_at on auth.users for each row execute function public.voiceup_sync_auth_user_account();
    create function public.voiceup_has_confirmed_login_identifier(p_user_id uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$select exists(select 1 from auth.users u where u.id=p_user_id and u.deleted_at is null and ((u.email_confirmed_at is not null and nullif(btrim(u.email),'') is not null) or (u.phone_confirmed_at is not null and nullif(btrim(u.phone),'') is not null)))$$;`);
  for(const file of ['20260914000000_location_platform_canonical_schema_v1.sql','20260916010000_persisted_location_reference_contract.sql','20261202010000_location_reference_fail_closed.sql']){
    psql(readFileSync(path.join(root,'supabase/migrations',file),'utf8'));
  }
  for(const file of ['20261208050000_account_id_password_boundary.sql','20261208030000_campaignos_dependent_authorization.sql','20261209010000_cp1_dependent_internal_alias.sql','20261209020000_cp1_dependent_canonical_participation.sql','20261209030000_cp1_fix_07b_dependent_canonical_geography.sql']){
    psql(readFileSync(path.join(root,'supabase/migrations',file),'utf8'));
  }
  psql(readFileSync(path.join(root,'tests/cp1DependentIntegratedCertification.sql'),'utf8'));
  console.log('PASS: dependent provisioning, Auth containment, activation and canonical participation on real PostgreSQL');
}finally{
  if(started&&existsSync(path.join(data,'postmaster.pid')))run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
  writeFileSync(path.join(evidence,'certification.log'),logs.join(''));console.log('Evidence: '+evidence);
}
