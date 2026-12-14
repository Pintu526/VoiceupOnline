// Own native PostgreSQL cluster only. Never reads project connection settings.
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync, realpathSync, readFileSync, openSync, closeSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
const evidence=mkdtempSync(path.join(tmpdir(),'CP1-email-pg-'));
const data=path.join(evidence,'pgdata'); const bin='C:/Program Files/PostgreSQL/17/bin';
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^PG|SUPABASE|DATABASE_URL/i.test(key)));
const port=await new Promise((resolve,reject)=>{const socket=net.createServer();socket.once('error',reject);socket.listen(0,'127.0.0.1',()=>{const port=socket.address().port;socket.close(()=>resolve(port));});});
const output=[];let startAttempted=false;
function run(name,args,input){
  // Windows postgres can inherit pg_ctl pipe handles after pg_ctl itself exits.
  // File-backed diagnostics avoid a false startup timeout on those open pipes.
  const fd=name==='pg_ctl'?openSync(path.join(evidence,'pg_ctl.log'),'a'):null;
  let result;try{result=spawnSync(path.join(bin,name+'.exe'),args,{input,cwd:evidence,env,encoding:'utf8',windowsHide:true,timeout:45000,...(fd!==null?{stdio:['ignore',fd,fd]}:{})});}finally{if(fd!==null)closeSync(fd);}
  output.push(result.stdout??'',result.stderr??'');if(result.error||result.status!==0)throw Error(name+' failed: '+(result.error?.message??result.stderr));return (result.stdout??'').trim();
}
const connect=['-XAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',String(port),'-U','cp1mail','-d','postgres'];
const sql=statement=>run('psql',connect,statement);
const query=statement=>new Promise((resolve,reject)=>{const child=spawn(path.join(bin,'psql.exe'),[...connect,'-c',statement],{cwd:evidence,env,windowsHide:true});let out='',err='';const timer=setTimeout(()=>child.kill(),15000);child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b);child.once('error',error=>{clearTimeout(timer);reject(error);});child.once('exit',code=>{clearTimeout(timer);code===0?resolve(out):reject(Error('race failed: '+err));});});
try{
  run('initdb',['-D',data,'-U','cp1mail','--auth=trust','--no-locale','--encoding=UTF8']);
  startAttempted=true;run('pg_ctl',['-D',data,'-l',path.join(evidence,'postgres.log'),'-o',`-h 127.0.0.1 -p ${port}`,'-w','start']);
  assert.equal(path.normalize(sql('show data_directory')),path.normalize(realpathSync(data)),'never use another database');
  sql("create role anon;create role authenticated;create role service_role;create schema auth;create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;");
  sql(readFileSync(path.join(root,'supabase/migrations/20261208040000_business_os_auth_email_delivery.sql'),'utf8'));
  sql(readFileSync(path.join(root,'tests/cp1AuthEmailLedgerCertification.sql'),'utf8'));
  const key=randomBytes(32).toString('hex'), digest=randomBytes(32).toString('hex');
  const statement=`begin;set local request.jwt.claim.role='service_role';select public.voiceup_reserve_auth_delivery('${key}','${digest}');select pg_sleep(0.2);commit;`;
  const race=await Promise.all([query(statement),query(statement)]);
  assert.equal(race.filter(value=>value.includes('"reserved"')).length,1);
  assert.equal(race.filter(value=>value.includes('"busy"')).length,1);
  output.push('PASS: two actual PostgreSQL connections admit exactly one delivery lease\n');
  console.log('PASS: actual delivery migration, 16 SQL assertions and two-connection reservation race');
}finally{
  if(startAttempted && existsSync(path.join(data,'postmaster.pid')))run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
  writeFileSync(path.join(evidence,'certification.log'),output.join(''));
  console.log('Evidence: '+evidence);
}
