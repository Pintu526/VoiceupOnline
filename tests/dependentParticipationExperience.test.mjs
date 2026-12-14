import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as geography from '../src/dependentGeography.ts';

// Run the actual component, hooks, handlers and public geography requirements.
// Auth, catalogue and RPC facts are deterministic doubles, not native certification.
const locales=Object.fromEntries(['en','hi','or'].map(language=>[language,JSON.parse(readFileSync(new URL(`../src/i18n/locales/${language}.json`,import.meta.url),'utf8'))]));
const code=ts.transpileModule(readFileSync(new URL('../src/components/DependentCampaignParticipation.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const campaign={id:'campaign-a',slug:'campaign-a',status:'Published',screenOtpEnabled:false,smsOtpEnabled:false,requiredFields:['name'],consentText:'Campaign A consent',country:'India',geographyMode:'india_detailed',signerLocationRestrictionLevel:'none'};
const manifest=id=>({authUserId:id,accountId:'11111111-1111-4111-8111-111111111111',chosenId:id+'.login',status:'active',approvalStatus:'approved',profileComplete:true,participations:[]});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const flush=()=>new Promise(setImmediate);
function page({language='en',initialCampaign=campaign,load=async id=>manifest(id),submit=async()=> 'participation-id',identity:identityRead}={}){
  let cells=[],effects=[],cursor=0,key,lang=language,currentCampaign=initialCampaign,identity={id:'dependent-a',dependentAccount:true};
  const listeners=new Set(),calls=[];
  const t=k=>{const value=k.split('.').reduce((v,part)=>v?.[part],locales[lang]);assert.equal(typeof value,'string',`Missing ${lang}:${k}`);return value;};
  const react={
    useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return[cells[i],value=>{cells[i]=typeof value==='function'?value(cells[i]):value;}];},
    useRef(initial){const i=cursor++;return cells[i]??(cells[i]={current:initial});},
    useMemo(fn,deps){const i=cursor++,old=cells[i];if(!old||deps.some((v,n)=>!Object.is(v,old.deps[n])))cells[i]={deps,value:fn()};return cells[i].value;},
    useEffect(fn,deps){const i=cursor++,old=cells[i];if(!old||deps.some((v,n)=>!Object.is(v,old.deps[n]))){cells[i]={deps,cleanup:old?.cleanup};effects.push(()=>{cells[i].cleanup?.();cells[i].cleanup=fn();});}}
  };
  const jsx=(type,props,key)=>({type,key,props:props??{}});
  const ctx=vm.createContext({exports:{},queueMicrotask,require(name){
    if(name==='react')return react;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
    if(name.includes('useTranslation'))return{useTranslation:()=>({t,language:lang})};
    if(name.includes('dependentGeography'))return geography;
    if(name.includes('location/ui'))return{PublicCampaignCanonicalLocationPicker:'canonical-picker'};
    if(name.includes('backend'))return{invokePublicCampaignLocationCatalog:()=>{throw Error('Unexpected catalogue network access');}};
    if(name.includes('supporterAuth'))return{getCurrentSupporterIdentity:identityRead??(async()=>identity),getSupporterAuthClient:()=>({auth:{onAuthStateChange(fn){listeners.add(fn);return{data:{subscription:{unsubscribe:()=>listeners.delete(fn)}}};}}})};
    if(name.includes('dependentAccounts'))return{loadDependentAccountManifest:load,submitDependentParticipation:async input=>{calls.push(JSON.parse(JSON.stringify(input)));return submit(input);}};
    throw Error(`Unexpected dependency ${name}`);
  }});
  vm.runInContext(code,ctx);
  function cleanup(){for(const cell of cells)cell?.cleanup?.();}
  function nodes(){
    const element=ctx.exports.DependentCampaignParticipation({campaign:currentCampaign});
    if(element.key!==key){cleanup();key=element.key;cells=[];effects=[];}
    let tree;for(let i=0;i<5;i++){cursor=0;tree=element.type(element.props);if(!effects.length)break;for(const effect of effects.splice(0))effect();}
    const all=[];function visit(node){if(Array.isArray(node))return node.forEach(visit);if(!node||typeof node!=='object')return;all.push(node);visit(node.props.children);}visit(tree);return all;
  }
  return{nodes,calls,t,async ready(){nodes();await flush();nodes();},identity(value,notify=true){identity=value;if(notify)for(const fn of [...listeners])fn();},campaign(value){currentCampaign=value;},language(value){lang=value;},unmount:cleanup,
    text(){const result=[];function visit(value){if(Array.isArray(value))return value.forEach(visit);if(typeof value==='string')result.push(value);if(value&&typeof value==='object')visit(value.props?.children);}for(const node of nodes())visit(node.props.children);return result;},
    request(){return nodes().find(node=>node.type==='button'&&node.props.className==='primary-button');},
    fill(){nodes().find(node=>node.props.id==='dependent-name').props.onChange({target:{value:'Private participant name'}});nodes().find(node=>node.type==='input'&&node.props.type==='checkbox').props.onChange({target:{checked:true}});}
  };
}
for(const language of ['en','hi','or'])test(`${language}: direct dependent participation uses translated fields and pending approval without false benefits`,async()=>{
  let submitted=false;const p=page({language,load:async id=>({...manifest(id),participations:submitted?[{id:'p',campaignId:campaign.id,decision:'pending'}]:[]}),submit:async()=>{submitted=true;return'p';}});
  await p.ready();assert.ok(p.text().includes(p.t('dependentParticipation.title')));p.fill();assert.equal(p.request().props.disabled,false);p.request().props.onClick();await flush();await flush();
  assert.equal(p.calls.length,1);assert.equal(p.calls[0].consentText,campaign.consentText);assert.ok(p.text().includes(p.t('dependentParticipation.sent')));assert.ok(p.text().includes(p.t('dependentDashboard.notCounted')));assert.equal(p.request(),undefined);
});
test('delayed account A manifest cannot overwrite account B or survive sign-out',async()=>{
  const pending=deferred();const p=page({load:async id=>id==='dependent-a'?pending.promise:manifest(id)});await p.ready();
  p.identity({id:'dependent-b',dependentAccount:true});assert.equal(p.nodes().length,0);await p.ready();assert.ok(p.text().includes('dependent-b.login'));
  pending.resolve(manifest('dependent-a'));await flush();assert.ok(!p.text().includes('dependent-a.login'));
  p.identity(null);assert.equal(p.nodes().length,0);await p.ready();assert.equal(p.nodes().length,0);
});
test('manifest completion revalidates the native principal even without an auth event',async()=>{
  let reads=0;const p=page({identity:async()=>({id:++reads===1?'dependent-a':'dependent-b',dependentAccount:true})});await p.ready();assert.equal(p.nodes().length,0);
});
test('failed private manifest has explicit recovery and retry rechecks current authorization',async()=>{
  let denied=true;const p=page({load:async id=>{if(denied)throw Error('private authorization detail');return manifest(id);}});await p.ready();
  assert.ok(p.text().includes(p.t('dependentParticipation.loadUnavailable')));assert.ok(!p.text().includes('private authorization detail'));assert.equal(p.request(),undefined);
  denied=false;p.nodes().find(n=>n.type==='button').props.onClick();await p.ready();assert.ok(p.request());
});
test('pending, rejected and suspended activation cannot submit participation',async()=>{
  for(const state of [{status:'suspended',approvalStatus:'pending'},{status:'suspended',approvalStatus:'rejected'},{status:'suspended',approvalStatus:'approved'}]){
    const p=page({load:async id=>({...manifest(id),...state})});await p.ready();assert.ok(p.text().includes(p.t('dependentParticipation.activationRequired')));assert.equal(p.request(),undefined);assert.equal(p.calls.length,0);
  }
});
test('screen, SMS, both and mandatory contact policies remain unavailable to contact-free users',async()=>{
  for(const config of [{screenOtpEnabled:true},{smsOtpEnabled:true},{screenOtpEnabled:true,smsOtpEnabled:true},{requiredFields:['name','phone']},{requiredFields:['name','email']}]){
    const p=page({initialCampaign:{...campaign,...config}});await p.ready();assert.ok(p.text().includes(p.t('dependentParticipation.ineligible')));assert.equal(p.request(),undefined);assert.equal(p.calls.length,0);
  }
});
test('pre-submission principal switch denies a stale handler before invoking the writer',async()=>{
  const p=page();await p.ready();p.fill();const action=p.request().props.onClick;p.identity({id:'dependent-b',dependentAccount:true},false);action();await flush();assert.equal(p.calls.length,0);assert.equal(p.nodes().length,0);
});
test('duplicate clicks share one submission and a changed campaign cannot receive its completion',async()=>{
  const pending=deferred();const p=page({submit:async()=>pending.promise});await p.ready();p.fill();const action=p.request().props.onClick;action();action();await flush();assert.equal(p.calls.length,1);
  p.campaign({...campaign,id:'campaign-b',slug:'campaign-b',consentText:'Campaign B consent'});await p.ready();assert.equal(p.nodes().find(n=>n.props.id==='dependent-name').props.value,'');assert.equal(p.request().props.disabled,true);
  pending.resolve('p');await flush();assert.ok(!p.text().includes(p.t('dependentParticipation.sent')));assert.equal(p.calls[0].campaignId,'campaign-a');
});
test('required canonical geography and consent cannot be replaced by free text',async()=>{
  const p=page({initialCampaign:{...campaign,requiredFields:['name','district']}});await p.ready();p.fill();assert.equal(p.request().props.disabled,true);assert.equal(p.nodes().some(n=>n.props.id==='dependent-district'),false);
  const reference={fixture:'canonical-reference'};p.nodes().find(n=>n.type==='canonical-picker').props.onChange({district:'Selected district'},reference);
  assert.equal(p.request().props.disabled,false);p.request().props.onClick();await flush();assert.deepEqual(p.calls[0].locationReference,reference);
});
test('provider denial is generic, retryable and translated after language switching',async()=>{
  let fail=true;const p=page({submit:async()=>{if(fail)throw Error('private provider secret');return'p';}});await p.ready();p.fill();p.request().props.onClick();await flush();assert.ok(p.text().includes(p.t('dependentParticipation.unavailable')));assert.ok(!p.text().includes('private provider secret'));
  p.language('or');assert.ok(p.text().includes(p.t('dependentParticipation.unavailable')));fail=false;p.request().props.onClick();await flush();assert.equal(p.calls.length,2);assert.ok(p.text().includes(p.t('dependentParticipation.sent')));
});
test('unmounted completion cannot publish success or load another account manifest',async()=>{
  const pending=deferred();let reads=0;const p=page({load:async id=>{reads++;return manifest(id);},submit:async()=>pending.promise});await p.ready();p.fill();p.request().props.onClick();await flush();p.unmount();pending.resolve('p');await flush();assert.equal(reads,1);
});
test('campaign consent/configuration changes discard prior profile and consent',async()=>{
  const p=page();await p.ready();p.fill();assert.equal(p.request().props.disabled,false);p.campaign({...campaign,consentText:'Revised consent'});await p.ready();assert.equal(p.request().props.disabled,true);assert.equal(p.nodes().find(n=>n.props.id==='dependent-name').props.value,'');
});
test('participation translation contracts have exact nonempty EN/HI/OR parity',()=>{
  for(const language of ['en','hi','or']){assert.deepEqual(Object.keys(locales[language].dependentParticipation).sort(),Object.keys(locales.en.dependentParticipation).sort());assert.ok(Object.values(locales[language].dependentParticipation).every(value=>typeof value==='string'&&value.trim()));}
});
