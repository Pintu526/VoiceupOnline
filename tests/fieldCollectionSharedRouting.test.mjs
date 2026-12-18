import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {resolveFieldCollectionRoute} from '../src/utils/routing.ts';
import {getAuthorizedDestinations,getCampaignAuthorizedDestinations,getDestinationWorkspaceSelection,loadVoiceupAccessManifest} from '../src/accountAccess.ts';

const manifest=overrides=>({schemaVersion:1,user:{id:'actor',email:'owner@example.test'},platformAdmin:false,supporterOwnerships:[],volunteerAssignments:[],coordinatorBindings:[],workspaceMemberships:[],hasAuthorizedAccess:true,...overrides});
const volunteer=overrides=>({requestId:'request',accountId:'account',workspaceId:'own-workspace',campaignId:'campaign',supporterId:'signer',role:'volunteer',status:'approved',geographicScope:{},approvedAt:'now',...overrides});
const context={campaignId:'campaign',campaignSlug:'own-campaign'};

test('direct route accepts only exact path and a complete, single scope pair',()=>{
  assert.deepEqual(resolveFieldCollectionRoute('/field-collection'),{invalid:false});
  assert.deepEqual(resolveFieldCollectionRoute('/field-collection/','?workspaceId=one&campaignId=two'),{invalid:false,initialWorkspaceId:'one',initialCampaignId:'two'});
  for(const path of ['/field-collection-fake','/field-collection/campaign','/m/field-collection'])assert.equal(resolveFieldCollectionRoute(path),null);
  for(const search of ['?workspaceId=one','?campaignId=two','?workspaceId=','?workspaceId=&campaignId=','?campaignId=','?workspaceId=a&workspaceId=b&campaignId=c','?workspaceId=a&campaignId=b&campaignId=c','?workspaceId=%00&campaignId=c','?workspaceId=%20a&campaignId=c'])assert.equal(resolveFieldCollectionRoute('/field-collection',search).invalid,true);
});
test('a volunteer link uses its own workspace even when a foreign supporter ownership is first',()=>{
  const value=manifest({volunteerAssignments:[volunteer({})],supporterOwnerships:[{accountId:'foreign',workspaceId:'foreign-workspace',campaignId:'campaign',campaignSlug:'own-campaign'}]});
  const target=getCampaignAuthorizedDestinations(value,context).find(d=>d.kind==='field_collection');
  assert.equal(new URL(target.path,'http://localhost').searchParams.get('workspaceId'),'own-workspace');
  assert.deepEqual(target.campaignRoles,['approved_volunteer']);
  assert.equal(getDestinationWorkspaceSelection(target),undefined);
});
test('pending, rejected and revoked operational rows never become approved during parsing',async()=>{
  for(const status of ['pending','rejected','revoked','expired',undefined]){
    const value=manifest({volunteerAssignments:[volunteer({status})],coordinatorBindings:[{coordinatorId:'c',workspaceId:'w',campaignIds:['campaign'],status}]});
    const parsed=await loadVoiceupAccessManifest({rpc:async()=>({data:value,error:null})});
    assert.equal(parsed.volunteerAssignments.length,0);assert.equal(parsed.coordinatorBindings.length,0);
    assert.equal(getAuthorizedDestinations(parsed).some(d=>d.kind==='field_collection'),false);
  }
});
test('active coordinator can reach operational portal without acquiring administrative workspace authority',()=>{
  const value=manifest({coordinatorBindings:[{coordinatorId:'c',workspaceId:'w',campaignIds:['campaign'],status:'active',canOpenBusinessOs:false}]});
  const destinations=getCampaignAuthorizedDestinations(value,context);
  assert.deepEqual(destinations.map(d=>d.kind),['field_collection']);assert.equal(getDestinationWorkspaceSelection(destinations[0]),undefined);
  assert.equal(getCampaignAuthorizedDestinations(value,{...context,campaignId:'other'}).length,0);
  assert.equal(getDestinationWorkspaceSelection({kind:'workspace',workspaceId:'w'}),'w');
});
test('a volunteer assignment does not label another workspace or campaign ownership as approved volunteer',()=>{
  for(const overrides of [{workspaceId:'foreign-workspace'},{campaignId:'foreign-campaign'}]){
    const value=manifest({supporterOwnerships:[{accountId:'account',workspaceId:'own-workspace',campaignId:'campaign',campaignSlug:'own-campaign'}],volunteerAssignments:[volunteer(overrides)]});
    const supporter=getAuthorizedDestinations(value).find(d=>d.kind==='supporter');assert.equal(supporter.detail,'Supporter');
    const contextual=getCampaignAuthorizedDestinations(value,context).find(d=>d.kind==='supporter');assert.deepEqual(contextual.campaignRoles,['supporter']);
  }
});
test('same scope deduplicates, distinct scopes remain separate and URLs encode identifiers',()=>{
  const value=manifest({volunteerAssignments:[volunteer({workspaceId:'w&x',campaignId:'c?x'}),volunteer({workspaceId:'w&x',campaignId:'c?x'}),volunteer({workspaceId:'other',campaignId:'c?x'})]});
  const destinations=getAuthorizedDestinations(value).filter(d=>d.kind==='field_collection');assert.equal(destinations.length,2);
  const u=new URL(destinations[0].path,'http://localhost');assert.equal(u.searchParams.get('workspaceId'),'w&x');assert.equal(u.searchParams.get('campaignId'),'c?x');
});

// Actual core-owned boundary with deterministic React/native-identity facts.
// Does not import or alter Antigravity modules and does not claim native/browser certification.
const code=ts.transpileModule(readFileSync(new URL('../src/components/FieldCollectionRoute.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
async function settle(){for(let i=0;i<10;i++)await Promise.resolve();}
function boundary({identity=async()=>({id:'one'}),purge=async()=>{},logout=async()=>{},initialRoute={invalid:false}}={}){
  const cells=[],effects=[],listeners=new Set(),navigations=[];let cursor=0,route=initialRoute;
  const react={lazy:()=> 'fc-portal',Suspense:'suspense',
    useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return[cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
    useRef(initial){const i=cursor++;return cells[i]??(cells[i]={current:initial});},
    useEffect(fn,deps){const i=cursor++,old=cells[i];if(!old||deps.some((v,j)=>!Object.is(v,old.deps[j]))){cells[i]={deps,cleanup:old?.cleanup};effects.push(()=>{cells[i].cleanup?.();cells[i].cleanup=fn();});}}
  };
  const jsx=(type,props,key)=>({type,props:props??{},key});
  const c=vm.createContext({exports:{},window:{location:{assign:p=>navigations.push(p)}},require(name){
    if(name==='react')return react;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
    if(name.includes('useTranslation'))return{useTranslation:()=>({t:k=>k})};
    if(name.includes('supporterAuth'))return{getCurrentSupporterIdentity:identity,logoutSupporter:logout};
    if(name.endsWith('/backend'))return{subscribeWorkspaceEditingContextInvalidation(fn){listeners.add(fn);return()=>listeners.delete(fn);}};
    if(name.includes('fieldCollectionRecovery'))return{clearAccountFieldCollectionRecovery:purge};
    if(name.includes('GuestLocalPreparation'))return{GuestLocalPreparation:'guest-preparation'};
    if(name.includes('fieldCollection/portalClient'))return{resolvePublicUploadScope:async()=>null};
    throw Error(`Unexpected dependency ${name}`);
  }});
  vm.runInContext(code,c);
  function nodes(){cursor=0;const tree=c.exports.FieldCollectionRoute({route});for(const f of effects.splice(0))f();const result=[];function visit(n){if(Array.isArray(n))return n.forEach(visit);if(!n||typeof n!=='object')return;result.push(n);visit(n.props.children);}visit(tree);return result;}
  return{nodes,navigations,async ready(){nodes();await settle();nodes();},portal(){return nodes().find(n=>n.type==='fc-portal');},invalidate(reason='authentication_changed'){for(const f of listeners)f(reason);},route(value){route=value;},retry(){nodes().find(n=>n.type==='button').props.onClick();}};
}
test('anonymous and invalid-link visitors never mount the operational portal',async()=>{
  for(const options of [{identity:async()=>null},{initialRoute:{invalid:true}}]){const b=boundary(options);await b.ready();assert.equal(b.portal(),undefined);}
});
test('account changes synchronously withhold old portal and reject delayed old identity',async()=>{
  const old=deferred(),current=deferred();let calls=0;
  const b=boundary({identity:async()=>++calls===1?old.promise:current.promise});await b.ready();b.invalidate();assert.equal(b.portal(),undefined);
  current.resolve({id:'two'});await settle();const key=b.portal().key;assert.ok(key.includes('two'));
  old.resolve({id:'one'});await settle();assert.equal(b.portal().key,key);
});
test('changing requested campaign remounts the portal scope without selecting an administrative workspace',async()=>{
  const b=boundary({initialRoute:{invalid:false,initialWorkspaceId:'one',initialCampaignId:'c1'}});await b.ready();const key=b.portal().key;
  b.route({invalid:false,initialWorkspaceId:'two',initialCampaignId:'c2'});assert.notEqual(b.portal().key,key);assert.equal(b.portal().props.initialWorkspaceId,'two');
});
test('logout invalidation unmounts the portal even before native sign-out completes',async()=>{
  const b=boundary();await b.ready();assert.ok(b.portal());b.invalidate('logout');await b.ready();assert.equal(b.portal(),undefined);
  b.invalidate('authentication_changed');await b.ready();assert.ok(b.portal(),'A separately revalidated native session may re-enter');
});
test('failed identity lookup shows retry and never falls back to retained portal state',async()=>{
  let fails=true;const b=boundary({identity:async()=>{if(fails)throw Error('unavailable');return{id:'one'};}});await b.ready();assert.equal(b.portal(),undefined);
  fails=false;b.retry();await b.ready();assert.ok(b.portal());
});
test('logout privacy cleanup failure hides portal and does not falsely redirect to login',async()=>{
  let purges=0,logouts=0;
  const b=boundary({purge:async()=>{purges++;throw Error('private data cleanup failed');},logout:async()=>{logouts++;}});await b.ready();await b.portal().props.onSignOut();
  assert.equal(purges,1);assert.equal(logouts,0);assert.equal(b.portal(),undefined);assert.deepEqual(b.navigations,[]);
});
test('confirmed logout clears private recovery once before redirecting',async()=>{
  const events=[];let signedOut=false;
  const b=boundary({identity:async()=>signedOut?null:{id:'one'},purge:async()=>events.push('purge'),logout:async()=>{events.push('logout');signedOut=true;}});
  await b.ready();await b.portal().props.onSignOut();
  assert.deepEqual(events,['purge','logout']);assert.deepEqual(b.navigations,['/login']);assert.equal(b.portal(),undefined);
});
test('provider-backed permanent Account ID scopes portal recovery cleanup',async()=>{
  let options,signedOut=false;const permanentAccountId='11111111-1111-4111-8111-111111111111';
  const b=boundary({identity:async()=>signedOut?null:{id:'one',permanentAccountId},purge:async value=>{options=value;},logout:async()=>{signedOut=true;}});
  await b.ready();await b.portal().props.onSignOut();assert.equal(options.accountKey,permanentAccountId);
});
