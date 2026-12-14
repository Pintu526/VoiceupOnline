// Actual native Auth + actual SQL ledger + controlled Resend adapter. No external delivery.
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { randomBytes, createHmac } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { freemem } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
// Never reproduce the earlier Windows memory exhaustion. This fixture is
// intentionally blocked before container creation when shared headroom is low.
assert.ok(freemem() >= 1536 * 1024 * 1024, 'BLOCKED: coordinate a serial resource window with Desktop Codex; at least 1.5 GiB free RAM required');
const evidence = mkdtempSync(path.join(tmpdir(), 'CP1-email-cert-'));
const network = 'cp1-mail-' + randomBytes(6).toString('hex');
const names = { db: network + '-db', auth: network + '-auth', hook: network + '-hook' };
const images = { db: 'postgres:17-alpine', auth: 'public.ecr.aws/supabase/gotrue:v2.194.0', hook: 'denoland/deno:2.9.6', client: 'denoland/deno:2.9.6' };
const secret = randomBytes(48).toString('hex'); const hookSecret = 'v1,whsec_' + randomBytes(32).toString('base64');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG|SUPABASE|DATABASE_URL|RESEND|VOICEUP_RECEIPT/i.test(key)));
const noProxy = ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy'].flatMap(key => ['-e', key + '=']).concat(['-e','NO_PROXY=*','-e','no_proxy=*']);
const output = []; const started = []; let madeNetwork = false;
function docker(args, input) {
  const r = spawnSync('docker', args, { input, encoding: 'utf8', env, windowsHide: true, timeout: 60000 });
  if (r.error || r.status !== 0) throw Error(`fixture ${args[0]} failed: ${r.error?.message ?? r.stderr}`);
  return r.stdout.trim();
}
function sql(statement) { return docker(['exec','-i',names.db,'psql','-XAt','-v','ON_ERROR_STOP=1','-U','cp1cert','-d','cp1'], statement); }
function jwt(role) { const enc = x => Buffer.from(JSON.stringify(x)).toString('base64url'); const raw = enc({alg:'HS256',typ:'JWT'}) + '.' + enc({role,aud:'authenticated',exp:Math.floor(Date.now()/1000)+3600}); return raw + '.' + createHmac('sha256',secret).update(raw).digest('base64url'); }
function request(route, { method='GET', body, token=jwt('service_role'), target='auth' }={}) {
  const url = `http://auth:${target === 'auth' ? 9999 : 8080}${route}`;
  const script = `const r=await fetch(${JSON.stringify(url)},{...${JSON.stringify({method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})})},signal:AbortSignal.timeout(12000)});console.log(JSON.stringify({status:r.status,body:await r.json()}));`;
  return JSON.parse(docker(['run','--init','--pull=never','--rm','--network',network,...noProxy,images.client,'eval',script]));
}
function pass(message) { output.push('PASS: '+message); console.log(output.at(-1)); }
function start(key, vars, command=[]) {
  docker(['run','--init','--pull=never','--memory',key==='db'?'192m':'128m','-d','--network',network,'--network-alias',key,'--name',names[key],...noProxy,...Object.entries(vars).flatMap(([k,v])=>['-e',`${k}=${v}`]),images[key],...command]); started.push(names[key]);
  assert.equal(docker(['inspect','--format','{{len .HostConfig.PortBindings}}',names[key]]),'0');
}
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
try {
  assert.match(docker(['context','inspect','--format','{{.Endpoints.docker.Host}}']),/^(npipe:|unix:)/);
  for (const image of new Set(Object.values(images))) docker(['image','inspect',image]);
  docker(['network','create','--internal',network]); madeNetwork=true;
  assert.equal(docker(['network','inspect','--format','{{.Internal}}',network]),'true');
  start('db',{POSTGRES_USER:'cp1cert',POSTGRES_DB:'cp1',POSTGRES_HOST_AUTH_METHOD:'trust'});
  let ready=false;
  for (let n=0;n<70;n++) { const r=spawnSync('docker',['exec',names.db,'pg_isready','-U','cp1cert'],{env,windowsHide:true}); if(r.status===0 && docker(['logs',names.db]).includes('PostgreSQL init process complete; ready for start up.')) { ready=true; break; } await wait(200); }
  assert.ok(ready);
  sql('create role anon; create role authenticated; create role service_role; create role postgres; create schema auth; alter role cp1cert set search_path=auth,public; create function auth.role() returns text language sql as $$ select current_setting(\'request.jwt.claim.role\',true) $$;');
  sql(readFileSync(path.join(root,'supabase/migrations/20261208040000_business_os_auth_email_delivery.sql'),'utf8'));
  sql(readFileSync(path.join(root,'tests/cp1AuthEmailLedgerCertification.sql'),'utf8'));
  const race = () => new Promise((resolve,reject) => {
    const statement = "begin; set local request.jwt.claim.role='service_role'; select public.voiceup_reserve_auth_delivery(repeat('f',64),repeat('0',64)); select pg_sleep(0.2); commit;";
    const child=spawn('docker',['exec',names.db,'psql','-XAt','-v','ON_ERROR_STOP=1','-U','cp1cert','-d','cp1','-c',statement],{env,windowsHide:true});
    let result='',error='';const timer=setTimeout(()=>child.kill(),15000);
    child.stdout.on('data',b=>result+=b);child.stderr.on('data',b=>error+=b);
    child.once('error',e=>{clearTimeout(timer);reject(e);});child.once('exit',code=>{clearTimeout(timer);code===0?resolve(result):reject(Error('fixture race failed: '+error));});
  });
  const races=await Promise.all([race(),race()]);assert.equal(races.filter(result=>result.includes('"reserved"')).length,1);assert.equal(races.filter(result=>result.includes('"busy"')).length,1);
  sql("set request.jwt.claim.role='service_role'; select public.voiceup_finish_auth_delivery(repeat('f',64),(select lease_id from public.voiceup_auth_email_deliveries where delivery_key=repeat('f',64)),true);");
  pass('actual PostgreSQL ledger access, rollback, expiry and stale-lease assertions plus a two-connection race');
  // Native Auth only permits plain HTTP hook URLs on loopback. Share its
  // network namespace rather than publishing any host port or weakening TLS.
  start('auth',{GOTRUE_API_HOST:'0.0.0.0',GOTRUE_API_PORT:'9999',API_EXTERNAL_URL:'https://auth.example.invalid',GOTRUE_SITE_URL:'https://app.example.invalid',GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_DATABASE_URL:'postgres://cp1cert@db:5432/cp1?sslmode=disable',GOTRUE_DB_NAMESPACE:'auth',GOTRUE_JWT_SECRET:secret,GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_ADMIN_ROLES:'service_role',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_EXTERNAL_PHONE_ENABLED:'false',GOTRUE_MAILER_AUTOCONFIRM:'false',GOTRUE_MAILER_SECURE_EMAIL_CHANGE_ENABLED:'true',GOTRUE_HOOK_SEND_EMAIL_ENABLED:'true',GOTRUE_HOOK_SEND_EMAIL_URI:'http://localhost:8080/hook',GOTRUE_HOOK_SEND_EMAIL_SECRETS:hookSecret,GOTRUE_RATE_LIMIT_EMAIL_SENT:'1000',GOTRUE_SMTP_MAX_FREQUENCY:'1s'});
  docker(['create','--init','--pull=never','--memory','128m','--network','container:'+names.auth,'--name',names.hook,...noProxy,'-e','SEND_EMAIL_HOOK_SECRET='+hookSecret,images.hook,'run','--allow-net','--allow-env','--allow-read','/server.ts']); started.push(names.hook);
  docker(['exec',names.db,'true']);
  for (const [file,destination] of [['tests/manual/cp1-email-hook-server.ts','server.ts'],['supabase/functions/voiceup-auth-email/logic.ts','logic.ts'],['supabase/functions/voiceup-auth-email/provider.ts','provider.ts']]) {
    docker(['cp',path.join(root,file),names.hook+':/'+destination]);
  }
  // Use root-level files so no host mount or dependency download is necessary.
  docker(['start',names.hook]);
  for (let n=0;n<10;n++) { try { if(request('/health').status===200) { ready=true; break; } } catch {} await wait(200); }
  assert.equal(request('/health').status,200); assert.equal(request('/health',{target:'hook'}).status,200);
  pass('native GoTrue and actual HTTP hook start on an internal network without external delivery');
  const password='Synthetic-email-fixture-password-43!';
  const mailbox=()=>request('/mailbox',{target:'hook'}).body;
  const adminCreate=email=>{const r=request('/admin/users',{method:'POST',body:{email,password,email_confirm:true}});assert.equal(r.status,200);return r.body.id;};
  async function rejectedInternal(email) {
    const before=mailbox().length;
    for (const route of ['/recover','/otp','/magiclink']) { const r=request(route,{method:'POST',token:jwt('anon'),body:{email,create_user:false}});assert.notEqual(r.status,504); assert.notEqual(r.status,200,route); await wait(1100); }
    assert.equal(mailbox().length,before);
  }
  async function ordinaryRecovery(email, expectedId) {
    const r=request('/recover',{method:'POST',token:jwt('anon'),body:{email}});assert.equal(r.status,200);
    const mail=mailbox().filter(mail=>mail.to[0]===email).at(-1);assert.ok(mail);assert.match(mail.text,/verification code: \d{6}/);
    const hash=new URL(mail.text.match(/Continue: (.+)/)[1]).searchParams.get('token');
    const recovered=request('/verify',{method:'POST',token:jwt('anon'),body:{type:'recovery',token_hash:hash}});assert.equal(recovered.status,200);assert.equal(recovered.body.user.id,expectedId);
    assert.notEqual(request('/verify',{method:'POST',token:jwt('anon'),body:{type:'recovery',token_hash:hash}}).status,200);
  }
  for (const order of ['ordinary-first','internal-first']) {
    const ordinary=order+'@example.invalid', internal=order+'@cp1-auth.internal.invalid'; const id=adminCreate(ordinary), internalId=adminCreate(internal);
    const logged=request('/token?grant_type=password',{method:'POST',token:jwt('anon'),body:{email:internal,password}});assert.equal(logged.status,200);assert.equal(logged.body.user.id,internalId);
    const refreshed=request('/token?grant_type=refresh_token',{method:'POST',token:jwt('anon'),body:{refresh_token:logged.body.refresh_token}});assert.equal(refreshed.status,200);assert.equal(refreshed.body.user.id,internalId);
    if(order==='ordinary-first') {await ordinaryRecovery(ordinary,id);await rejectedInternal(internal);} else {await rejectedInternal(internal);await ordinaryRecovery(ordinary,id);}
    pass(order+': native password/refresh preserved; all three internal delivery paths rejected; ordinary recovery delivered, redeemed and replay rejected without HTTP504');
  }
  const ordinary='ordinary-first@example.invalid';
  const otp=request('/otp',{method:'POST',token:jwt('anon'),body:{email:ordinary,create_user:false}});assert.equal(otp.status,200);
  const otpMail=mailbox().filter(mail=>mail.to[0]===ordinary).at(-1);assert.ok(otpMail);
  const otpCode=otpMail.text.match(/verification code: (\d+)/)[1];
  const otpVerified=request('/verify',{method:'POST',token:jwt('anon'),body:{type:'email',email:ordinary,token:otpCode}});assert.equal(otpVerified.status,200);
  assert.notEqual(request('/verify',{method:'POST',token:jwt('anon'),body:{type:'email',email:ordinary,token:otpCode}}).status,200);
  await wait(1100);
  assert.equal(request('/magiclink',{method:'POST',token:jwt('anon'),body:{email:ordinary}}).status,200);
  const magicMail=mailbox().filter(mail=>mail.to[0]===ordinary).at(-1);assert.ok(magicMail);
  const magicHash=new URL(magicMail.text.match(/Continue: (.+)/)[1]).searchParams.get('token');
  const magicVerified=request('/verify',{method:'POST',token:jwt('anon'),body:{type:'magiclink',token_hash:magicHash}});assert.equal(magicVerified.status,200);assert.equal(magicVerified.body.user.id,otpVerified.body.user.id);
  assert.notEqual(request('/verify',{method:'POST',token:jwt('anon'),body:{type:'magiclink',token_hash:magicHash}}).status,200);
  pass('ordinary email OTP code and magic-link token deliver, authenticate the same principal and reject replay');
  const signupEmail='signup@example.invalid';assert.equal(request('/signup',{method:'POST',token:jwt('anon'),body:{email:signupEmail,password}}).status,200);
  const signupMail=mailbox().find(mail=>mail.to[0]===signupEmail);assert.ok(signupMail);
  const signupCode=signupMail.text.match(/verification code: (\d+)/)[1];const confirmed=request('/verify',{method:'POST',token:jwt('anon'),body:{type:'signup',email:signupEmail,token:signupCode}});assert.equal(confirmed.status,200);
  const principal=confirmed.body.user.id;
  const changing=request('/user',{method:'PUT',token:confirmed.body.access_token,body:{email:'changed@example.invalid'}});assert.equal(changing.status,200);
  const changeMails=mailbox().filter(mail=>mail.subject==='VoiceUp: Confirm your email change');assert.equal(changeMails.length,2);
  for(const mail of changeMails) {const r=request('/verify',{method:'POST',token:jwt('anon'),body:{type:'email_change',token_hash:new URL(mail.text.match(/Continue: (.+)/)[1]).searchParams.get('token')}});assert.equal(r.status,200);}
  const changed=request('/token?grant_type=password',{method:'POST',token:jwt('anon'),body:{email:'changed@example.invalid',password}});assert.equal(changed.status,200);assert.equal(changed.body.user.id,principal);
  pass('ordinary signup code and both secure email-change tokens preserve the same native principal');
  assert.equal(sql("select count(*) from public.voiceup_auth_email_deliveries where lease_id is not null"),'0');
  pass('all completed delivery leases cleared; native session authority unchanged');
} finally {
  for(const key of ['hook','auth','db']) {if(!started.includes(names[key]))continue;try { const r=spawnSync('docker',['logs',names[key]],{env,encoding:'utf8',timeout:15000,windowsHide:true});writeFileSync(path.join(evidence,key+'.log'),`${r.stdout??''}${r.stderr??''}`.replaceAll(secret,'[synthetic-secret-redacted]').replaceAll(hookSecret,'[synthetic-hook-secret-redacted]')); } catch {} try{assert.match(names[key],/^cp1-mail-[a-f0-9]{12}-(auth|hook|db)$/);docker(['rm','-f','-v',names[key]]);}catch{output.push('CLEANUP FAILED '+names[key]);}}
  if(madeNetwork)try{docker(['network','rm',network]);}catch{output.push('NETWORK CLEANUP FAILED '+network);}
  writeFileSync(path.join(evidence,'certification.log'),output.join('\n')+'\n');console.log('Evidence: '+evidence);
}
