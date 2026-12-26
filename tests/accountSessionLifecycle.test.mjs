import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as access from '../src/accountAccess.ts';

const accountId='11111111-1111-4111-8111-111111111111';
const model=(id='native-a',extra={})=>({schemaVersion:1,user:{id,email:`${id}@example.test`},platformAdmin:false,supporterOwnerships:[],volunteerAssignments:[],coordinatorBindings:[],workspaceMemberships:[],hasAuthorizedAccess:true,...extra});
test('contact-free manifest accepts only a valid permanent Account ID and native principal',async()=>{
  const input=model('native-a',{user:{id:'native-a',email:'',phone:'',permanentAccountId:accountId.toUpperCase()}});
  const result=await access.loadVoiceupAccessManifest({rpc:async()=>({data:input,error:null})});
  assert.equal(result.user.permanentAccountId,accountId);assert.equal(result.user.email,'');assert.equal(result.user.phone,undefined);
  for(const user of [{id:'native-a',email:'',permanentAccountId:'not-an-account-id'},{id:'',email:'',permanentAccountId:accountId}]){
    await assert.rejects(()=>access.loadVoiceupAccessManifest({rpc:async()=>({data:model('native-a',{user}),error:null})}),/access_manifest_unavailable/);
  }
});
test('email-only and mobile-only manifest behavior is preserved',async()=>{
  for(const user of [{id:'native-a',email:'owner@example.test'},{id:'native-a',email:'',phone:'+919876543210'}]){
    const result=await access.loadVoiceupAccessManifest({rpc:async()=>({data:model('native-a',{user}),error:null})});assert.equal(result.user.id,'native-a');
  }
});

// Execute the actual page and its effects with controlled React/provider facts.
// Native Auth, PostgreSQL and browser behavior are not certified by these fixtures.
const code=ts.transpileModule(readFileSync(new URL('../src/pages/VoiceupAccountPage.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
const flush=()=>new Promise(setImmediate);
function page({identity:identityRead,loadManifest=async()=>model(),loadDependent=async id=>({authUserId:id,accountId}),loadDashboard=async()=>({account:{accountId:'owned'},supporter:{location:{}}}),logout:logoutHandler,purge=async()=>{},supporterAccountId,search=''}={}){
  const cells=[],effects=[],listeners=new Set(),focus=new Set(),navigation=[],selections=[],events=[];
  let cursor=0,identity={id:'native-a',email:'native-a@example.test'};
  const t=k=>k;
  const react={useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return[cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
    useRef(initial){const i=cursor++;return cells[i]??(cells[i]={current:initial});},
    useMemo(fn,deps){const i=cursor++,old=cells[i];if(!old||deps.some((v,n)=>!Object.is(v,old.deps[n])))cells[i]={deps,value:fn()};return cells[i].value;},
    useEffect(fn,deps){const i=cursor++,old=cells[i];if(!old||deps.some((v,n)=>!Object.is(v,old.deps[n]))){cells[i]={deps,cleanup:old?.cleanup};effects.push(()=>{cells[i].cleanup?.();cells[i].cleanup=fn();});}}
  };
  const jsx=(type,props)=>({type,props:props??{}});
  const ctx=vm.createContext({exports:{},URLSearchParams,window:{location:{search,replace:p=>navigation.push(p),assign:p=>navigation.push(p)},addEventListener:(name,fn)=>{if(name==='focus')focus.add(fn);},removeEventListener:(name,fn)=>focus.delete(fn)},require(name){
    if(name==='react')return react;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};if(name==='lucide-react')return new Proxy({},{get:(_,key)=>key});
    if(name.includes('/organise/InvitationCard'))return{InvitationCard:'invitation-card'};if(name.includes('/organise/invitation'))return{invitationHere:()=>undefined,forgetInvitation(){}};if(name.includes('supabaseRoleService'))return{createSupabaseRoleManagementService:()=>({})};if(name.endsWith('/support/SupportContact'))return{SupportContactLine:'support-contact'};if(name.endsWith('/i18n/phrases'))return{here:x=>x,tell:x=>x,phrase:(_,x)=>x};if(name.endsWith('/i18n'))return{LanguageSwitcher:'languages'};if(name.includes('useTranslation'))return{useTranslation:()=>({t})};
    if(name.includes('accountAccess'))return{...access,loadVoiceupAccessManifest:loadManifest,loadAccountEntryAccessManifest:loadManifest,loadOwnedSupporterDashboard:loadDashboard,selectVoiceupWorkspace:id=>selections.push(id),writeUnifiedLoginHandoff(){}};
    if(name.includes('supporterAuth'))return{getCurrentSupporterIdentity:identityRead??(async()=>identity),logoutSupporter:async()=>{events.push('logout');if(logoutHandler)await logoutHandler();else identity=null;}};
    if(name.includes('dependentAccounts'))return{loadDependentAccountManifest:loadDependent};
    if(name.endsWith('/backend'))return{subscribeWorkspaceEditingContextInvalidation(fn){listeners.add(fn);return()=>listeners.delete(fn);}};
    if(name.includes('fieldCollectionRecovery'))return{clearAccountFieldCollectionRecovery:async options=>{events.push('purge');await purge(options);}};
    for(const component of ['AccountLoginIdentifiers','SupporterDashboardV2','DependentAccountDashboard','AccountDependentReviews','ParticipantProfileCompletion'])if(name.includes(component))return{[component]:component};
    throw Error(`Unexpected dependency ${name}`);
  }});
  vm.runInContext(code,ctx);
  function nodes(){let tree;for(let i=0;i<5;i++){cursor=0;tree=ctx.exports.VoiceupAccountPage({supporterAccountId});if(!effects.length)break;for(const fn of effects.splice(0))fn();}
    const all=[];function visit(n){if(Array.isArray(n))return n.forEach(visit);if(!n||typeof n!=='object')return;all.push(n);visit(n.props.children);}visit(tree);return all;
  }
  return{nodes,navigation,selections,events,async ready(){nodes();await flush();nodes();},identity(value){identity=value;},invalidate(reason='authentication_changed'){for(const fn of [...listeners])fn(reason);},focus(){for(const fn of focus)fn();},ids(){return nodes().find(n=>n.type==='AccountLoginIdentifiers');},dependent(){return nodes().find(n=>n.type==='DependentAccountDashboard');},signOut(){return nodes().find(n=>n.type==='button'&&n.props.onClick?.name==='signOut').props.onClick();}};
}
test('delayed account A manifest cannot overwrite the verified account B view',async()=>{
  let id='native-a';const pending=deferred();const p=page({identity:async()=>({id}),loadManifest:async()=>id==='native-a'?pending.promise:model('native-b')});
  await p.ready();id='native-b';p.invalidate();assert.equal(p.ids(),undefined);await p.ready();assert.equal(p.ids().props.authUserId,'native-b');
  pending.resolve(model('native-a'));await flush();assert.equal(p.ids().props.authUserId,'native-b');
});
test('ordinary account switch clears private identifiers immediately before reloading',async()=>{
  let id='native-a';const p=page({identity:async()=>({id}),loadManifest:async()=>model(id)});await p.ready();assert.equal(p.ids().props.authUserId,'native-a');
  id='native-b';p.invalidate();assert.equal(p.ids(),undefined);await p.ready();assert.equal(p.ids().props.authUserId,'native-b');
});
test('logout invalidation cannot rehydrate the old account while native sign-out is still pending',async()=>{
  const p=page();await p.ready();assert.ok(p.ids());p.invalidate('logout');await p.ready();assert.equal(p.ids(),undefined);
  p.focus();await p.ready();assert.equal(p.ids(),undefined);
  p.identity({id:'native-b'});p.invalidate('authentication_changed');await p.ready();assert.equal(p.ids(),undefined,'An unrelated manifest must still fail principal revalidation');
});
test('native principal change without a matching manifest withholds the private view',async()=>{
  let calls=0;const p=page({identity:async()=>({id:++calls===1?'native-a':'native-b'})});await p.ready();assert.equal(p.ids(),undefined);assert.deepEqual(p.navigation,[]);
});
test('dependent manifest completion is also principal- and generation-bound',async()=>{
  const pending=deferred();let id='dependent-a';const p=page({identity:async()=>({id,dependentAccount:true}),loadDependent:async owner=>owner==='dependent-a'?pending.promise:{authUserId:owner,accountId}});
  await p.ready();id='dependent-b';p.invalidate();await p.ready();assert.equal(p.dependent().props.manifest.authUserId,'dependent-b');
  pending.resolve({authUserId:'dependent-a',accountId});await flush();assert.equal(p.dependent().props.manifest.authUserId,'dependent-b');
});

test('dependent dashboard refresh reloads current authorization and withholds the view on denial',async()=>{
  let denied=false,reads=0;
  const p=page({identity:async()=>({id:'dependent-a',dependentAccount:true}),loadDependent:async id=>{reads++;if(denied)throw new Error('access_revoked');return{authUserId:id,accountId};}});
  await p.ready();assert.ok(p.dependent());assert.equal(reads,1);
  denied=true;p.dependent().props.onRefresh();await p.ready();assert.equal(reads,2);assert.equal(p.dependent(),undefined);assert.deepEqual(p.navigation,[]);
});
test('focus revalidation revokes the retained private view when authority is denied',async()=>{
  let denied=false;const p=page({loadManifest:async()=>{if(denied)throw new access.AccountAccessError('authentication_required');return model();}});
  await p.ready();assert.ok(p.ids());denied=true;p.focus();assert.equal(p.ids(),undefined);await p.ready();assert.equal(p.ids(),undefined);
});
test('private dashboard failure is explicit and cannot fall back to a partially loaded account view',async()=>{
  const p=page({supporterAccountId:'owned',loadDashboard:async()=>{throw new access.AccountAccessError('supporter_dashboard_not_authorized');}});await p.ready();assert.equal(p.ids(),undefined);assert.equal(p.nodes().some(n=>n.type==='SupporterDashboardV2'),false);
});
test('automatic operational destination never selects an administrative workspace',async()=>{
  const value=model('native-a',{volunteerAssignments:[{requestId:'v',accountId:'a',workspaceId:'collector-w',campaignId:'campaign',supporterId:'s',status:'approved'}]});
  const p=page({loadManifest:async()=>value});await p.ready();assert.deepEqual(p.selections,[]);assert.equal(p.navigation.length,1);assert.match(p.navigation[0],/^\/field-collection\?workspaceId=collector-w/);
});
test('explicit identifier management remains available to single-workspace administrators',async()=>{
  const value=model('native-a',{workspaceMemberships:[{workspaceId:'own-workspace',workspaceName:'Own workspace',role:'workspace_admin',permissions:[],campaignAssignments:[]}]});
  const managed=page({search:'?manage=identifiers',loadManifest:async()=>value});await managed.ready();assert.ok(managed.ids());assert.deepEqual(managed.navigation,[]);assert.deepEqual(managed.selections,[]);
  const ordinary=page({loadManifest:async()=>value});await ordinary.ready();assert.deepEqual(ordinary.navigation,['/app']);assert.deepEqual(ordinary.selections,['own-workspace']);
});
test('privacy cleanup failure does not claim successful logout or leave private data visible',async()=>{
  const p=page({purge:async()=>{throw Error('cleanup failed');}});await p.ready();await p.signOut();assert.equal(p.ids(),undefined);assert.deepEqual(p.navigation,[]);assert.deepEqual(p.events,['purge']);
});
test('confirmed account logout clears recovery data before native logout and redirect',async()=>{
  const p=page();await p.ready();await p.signOut();assert.deepEqual(p.events,['purge','logout']);assert.deepEqual(p.navigation,['/login']);assert.equal(p.ids(),undefined);
});
test('known permanent account identity scopes recovery cleanup to that account',async()=>{
  let options;const p=page({loadManifest:async()=>model('native-a',{user:{id:'native-a',email:'owner@example.test',permanentAccountId:accountId}}),purge:async value=>{options=value;}});
  await p.ready();await p.signOut();assert.equal(options.accountKey,accountId);
});

const loginSource=readFileSync(new URL('../src/pages/VoiceupLoginPage.tsx',import.meta.url),'utf8');
const loginTree=ts.createSourceFile('login.tsx',loginSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let finishNode,mountNode;
function visitLogin(node){
  if(ts.isFunctionDeclaration(node)&&node.name?.text==='finishAuthentication')finishNode=node;
  if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='useEffect'&&!mountNode)mountNode=node.arguments[0];
  ts.forEachChild(node,visitLogin);
}
visitLogin(loginTree);assert.ok(finishNode);assert.ok(mountNode);
function dependentLogin(identity, invitation=''){
  const navigation=[];let ordinaryManifestReads=0;
  const noop=()=>{};
  const ctx=vm.createContext({AccountAccessError:access.AccountAccessError,campaignContext:null,paperActivationToken:'',dependentInvitation:invitation,campaignPath:'/',window:{location:{assign:p=>navigation.push(p)}},
    getCurrentSupporterIdentity:identity,setMessage:noop,setEmail:noop,setBusy:noop,setResume:noop,setMode:noop,t:k=>k,
    loadVoiceupAccessManifest:async()=>{ordinaryManifestReads++;throw Error('contact-free resume must not require an ordinary contact manifest');},
    readSupporterEnrollmentContinuation:()=>null,routeAuthenticatedManifest:noop});
  const source=finishNode.getText(loginTree)+`\nconst mount = ${mountNode.getText(loginTree)};`;
  vm.runInContext(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,ctx);
  return{navigation,reads:()=>ordinaryManifestReads,mount:()=>vm.runInContext('mount()',ctx),finish:expected=>ctx.finishAuthentication(expected)};
}
test('actual login mount resumes a native dependent session without requiring personal contact',async()=>{
  const fixture=dependentLogin(async()=>({id:'dependent',dependentAccount:true,permanentAccountId:accountId}));fixture.mount();await flush();
  assert.equal(fixture.reads(),0);assert.deepEqual(fixture.navigation,['/account']);
});
test('dependent login handoff denies a different current principal',async()=>{
  const fixture=dependentLogin(async()=>({id:'different-account'}));
  await assert.rejects(()=>fixture.finish({id:'dependent',dependentAccount:true}),/authentication_required/);assert.deepEqual(fixture.navigation,[]);
});
test('unmounted login cannot redirect after a delayed dependent-principal check',async()=>{
  let calls=0;const pending=deferred();const fixture=dependentLogin(async()=>++calls===1?{id:'dependent',dependentAccount:true}:pending.promise);
  const cleanup=fixture.mount();await flush();assert.equal(calls,2);cleanup();pending.resolve({id:'dependent',dependentAccount:true});await flush();assert.deepEqual(fixture.navigation,[]);
});
test('explicit dependent invitation is not replaced by referrer session auto-resume',async()=>{
  let identityReads=0;const fixture=dependentLogin(async()=>{identityReads++;return{id:'referrer'};},'private-invitation');
  fixture.mount();await flush();assert.equal(identityReads,0);assert.equal(fixture.reads(),0);assert.deepEqual(fixture.navigation,[]);
});
