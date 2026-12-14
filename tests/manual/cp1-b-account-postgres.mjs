// Synthetic own loopback cluster, never a project database. Serial execution.
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, realpathSync, openSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
const evidence=mkdtempSync(path.join(tmpdir(),'CP1-B-account-pg-')), data=path.join(evidence,'pgdata');
const bin='C:/Program Files/PostgreSQL/17/bin';
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^PG|SUPABASE|DATABASE_URL/i.test(key)));
const port=await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const value=server.address().port;server.close(()=>resolve(value));});});
let started=false;const logs=[];
function run(name,args,input){
  const fd=name==='pg_ctl'?openSync(path.join(evidence,'pg_ctl.log'),'a'):null;
  let r;try{r=spawnSync(path.join(bin,name+'.exe'),args,{input,encoding:'utf8',cwd:evidence,env,windowsHide:true,timeout:45000,...(fd!==null?{stdio:['ignore',fd,fd]}:{})});}finally{if(fd!==null)closeSync(fd);}
  logs.push(r.stdout??'',r.stderr??'');if(r.error||r.status!==0)throw Error(name+': '+(r.error?.message??r.stderr));return (r.stdout??'').trim();
}
const connection=['-XAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',String(port),'-U','cp1b','-d','postgres'];
const sql=input=>run('psql',connection,input);
const race=statement=>new Promise((resolve,reject)=>{const child=spawn(path.join(bin,'psql.exe'),[...connection,'-c',statement],{cwd:evidence,env,windowsHide:true});let out='',err='';const timer=setTimeout(()=>child.kill(),15000);child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b);child.once('error',e=>{clearTimeout(timer);reject(e);});child.once('exit',code=>{clearTimeout(timer);code===0?resolve(out):reject(Error(err));});});
try{
  run('initdb',['-D',data,'-U','cp1b','--auth=trust','--no-locale','--encoding=UTF8']);
  started=true;run('pg_ctl',['-D',data,'-l',path.join(evidence,'postgres.log'),'-o',`-h 127.0.0.1 -p ${port}`,'-w','start']);
  assert.equal(path.normalize(sql('show data_directory')),path.normalize(realpathSync(data)));
  const source=readFileSync(path.join(root,'supabase/migrations/20261206010000_universal_identity_package_a.sql'),'utf8').replaceAll('\r\n','\n');
  const table=name=>source.match(new RegExp(`create table if not exists public\\.${name} \\([\\s\\S]*?\\n\\);`))[0];
  const fn=name=>source.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$function\\$;`))[0];
  sql(`create role anon;create role authenticated;create role service_role;create schema auth;
    create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;
    create table auth.users(id uuid primary key,email text,phone text,email_change text,phone_change text,encrypted_password text,deleted_at timestamptz,email_confirmed_at timestamptz,phone_confirmed_at timestamptz,raw_app_meta_data jsonb default '{}',raw_user_meta_data jsonb default '{}');
    ${table('voiceup_accounts')} ${table('voiceup_account_identifiers')}
    ${fn('voiceup_normalize_universal_identifier')} ${fn('voiceup_sync_auth_user_account')}
    create trigger voiceup_sync_auth_user_account_trigger after insert or update of email,phone,email_confirmed_at,phone_confirmed_at on auth.users for each row execute function public.voiceup_sync_auth_user_account();`);
  sql(readFileSync(path.join(root,'supabase/migrations/20261208050000_account_id_password_boundary.sql'),'utf8'));
  sql(readFileSync(path.join(root,'tests/cp1BAccountIdCertification.sql'),'utf8'));
  // At a boundary of 29 accepted attempts, two concurrent transactions may
  // admit only one more request. ON CONFLICT holds the row lock until commit.
  sql("insert into public.voiceup_account_password_attempts values('00000000-0000-4000-8000-000000000003',clock_timestamp(),29)");
  const statement="begin;set local request.jwt.claim.role='service_role';select public.voiceup_admit_account_password_login('00000000-0000-4000-8000-000000000003');select pg_sleep(0.2);commit;";
  const results=await Promise.all([race(statement),race(statement)]);
  assert.equal(results.filter(r=>r.split(/\r?\n/).includes('t')).length,1);
  assert.equal(results.filter(r=>r.split(/\r?\n/).includes('f')).length,1);
  logs.push('PASS: two real PostgreSQL connections admit exactly one attempt at the boundary\n');
  console.log('PASS: actual forward migration, SQL security assertions and two-connection race');
}finally{
  if(started&&existsSync(path.join(data,'postmaster.pid')))run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
  writeFileSync(path.join(evidence,'certification.log'),logs.join(''));console.log('Evidence: '+evidence);
}
