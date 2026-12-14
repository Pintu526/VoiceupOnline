import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as commercial from '../src/campaignStudio/commercial.ts';

const names=['CampaignStudioLifecyclePanel','CampaignStudioFeaturesPanel','CampaignStudioDelegationPanel'];
const code=Object.fromEntries(names.map(name=>[name,ts.transpileModule(readFileSync(new URL(`../src/pages/app/${name}.tsx`,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText]));
const flush=()=>new Promise(setImmediate);
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
// Actual panel handlers/effects, controlled backend responses. Not native DB evidence.
function panel(name,backend){
  const cells=[],effects=[],changed=[];let cursor=0,workspaceId='workspace',campaignId='A';
  const t=k=>k;
  const react={useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return[cells[i],value=>{cells[i]=typeof value==='function'?value(cells[i]):value;}];},
    useRef(initial){const i=cursor++;return cells[i]??(cells[i]={current:initial});},
    useEffect(fn,deps){const i=cursor++,old=cells[i];if(!old||deps.some((v,n)=>!Object.is(v,old.deps[n]))){cells[i]={deps,cleanup:old?.cleanup};effects.push(()=>{cells[i].cleanup?.();cells[i].cleanup=fn();});}}};
  const jsx=(type,props)=>({type,props:props??{}});
  const ctx=vm.createContext({exports:{},window:{confirm:()=>true},require(module){
    if(module==='react')return react;if(module==='react/jsx-runtime')return{jsx,jsxs:jsx};
    if(module.endsWith('/backend'))return backend;
    if(module.endsWith('/i18n'))return{useTranslation:()=>({t,language:'en'})};
    if(module.includes('commercial'))return commercial;
    if(module.includes('businessOs/location/ui'))return{WorkspaceCanonicalLocationPicker:'picker'};
    throw Error(`Unexpected dependency ${module}`);
  }});
  vm.runInContext(code[name],ctx);
  const onChanged=id=>changed.push(id);
  function nodes(){let tree;for(let i=0;i<5;i++){cursor=0;tree=ctx.exports[name]({workspaceId,campaignId,editable:true,onChanged});if(!effects.length)break;for(const f of effects.splice(0))f();}
    const all=[];function visit(node){if(Array.isArray(node))return node.forEach(visit);if(!node||typeof node!=='object')return;all.push(node);visit(node.props.children);}visit(tree);return all;}
  return{nodes,changed,async ready(){nodes();await flush();nodes();},scope(campaign,workspace='workspace'){campaignId=campaign;workspaceId=workspace;nodes();},
    open(){const b=nodes().find(n=>n.type==='button'&&n.props['aria-expanded']===false);if(b)b.props.onClick();nodes();},
    click(label){const n=nodes().find(n=>n.type==='button'&&n.props.children===label);assert.ok(n,`Missing ${label}`);assert.ok(!n.props.disabled);return n.props.onClick();},
    options(){return nodes().filter(n=>n.type==='option').map(n=>n.props.value);},
    unmount(){for(const cell of cells)cell?.cleanup?.();}
  };
}
const lifecycle=(token,status='Published')=>({token,status,availability:'active',archived:false});
test('lifecycle A→B→A ignores an old reply and preserves the newer revision token',async()=>{
  let readA=0;const pending=deferred(),tokens=[];
  const p=panel('CampaignStudioLifecyclePanel',{
    readStudioLifecycle:async(_w,c)=>lifecycle(c==='A'?`A-${++readA}`:'B-1'),
    transitionStudioLifecycle:async(_w,_c,_action,token)=>{tokens.push(token);return tokens.length===1?pending.promise:lifecycle('A-3','Paused');}
  });
  await p.ready();p.click('cp2Studio.lifecyclePause');await flush();p.scope('B');await p.ready();p.scope('A');await p.ready();
  pending.resolve(lifecycle('old-A-response','Paused'));await flush();assert.deepEqual(p.changed,[]);
  p.click('cp2Studio.lifecyclePause');await flush();assert.deepEqual(tokens,['A-1','A-2']);assert.deepEqual(p.changed,['A']);
});
test('unmounted lifecycle response cannot invoke a callback in the parent workspace',async()=>{
  const pending=deferred();const p=panel('CampaignStudioLifecyclePanel',{readStudioLifecycle:async()=>lifecycle('A'),transitionStudioLifecycle:async()=>pending.promise});
  await p.ready();p.click('cp2Studio.lifecyclePause');p.unmount();pending.resolve(lifecycle('old','Paused'));await flush();assert.deepEqual(p.changed,[]);
});
test('workspace/campaign tuple boundaries cannot collide through colon concatenation',async()=>{
  const pending=deferred();const p=panel('CampaignStudioLifecyclePanel',{readStudioLifecycle:async()=>lifecycle('current'),transitionStudioLifecycle:async()=>pending.promise});
  p.scope('c','w:x');await p.ready();p.click('cp2Studio.lifecyclePause');p.scope('x:c','w');await p.ready();pending.resolve(lifecycle('old','Paused'));await flush();assert.deepEqual(p.changed,[]);
});
function governance(featureKey){return{canSetPolicy:true,canAllocate:false,recentAudit:[],history:[],features:[{featureKey,governanceSupported:true,policyConfigured:true,enabled:true,providerKey:'fixture',providers:[{key:'fixture',operational:true}],status:'available',allocation:null}]};}
test('feature governance A→B→A cannot replace the new feature view with an old refresh',async()=>{
  let reads=0;const pending=deferred();const p=panel('CampaignStudioFeaturesPanel',{
    readStudioFeatureGovernance:async(_w,c)=>c==='A'?(++reads===2?pending.promise:governance(reads===1?'old-feature':'new-feature')):governance('B-feature'),saveStudioFeaturePolicy:async()=>{}
  });
  p.open();await p.ready();p.nodes().find(n=>n.type==='select').props.onChange({target:{value:'old-feature'}});p.click('cp2Studio.featureSavePolicy');await flush();
  p.scope('B');await p.ready();p.scope('A');await p.ready();assert.ok(p.options().includes('new-feature'));
  pending.resolve(governance('old-feature'));await flush();assert.ok(p.options().includes('new-feature'));assert.ok(!p.options().includes('old-feature'));
});
test('a committed feature save with a failed refresh can be recovered with a read only',async()=>{
  let reads=0,writes=0;
  const p=panel('CampaignStudioFeaturesPanel',{
    readStudioFeatureGovernance:async()=>{if(++reads===2)throw Error('read unavailable');return governance('feature');},
    saveStudioFeaturePolicy:async()=>{writes++;}
  });
  p.open();await p.ready();
  p.nodes().find(n=>n.type==='select').props.onChange({target:{value:'feature'}});
  p.click('cp2Studio.featureSavePolicy');await flush();
  assert.equal(writes,1);
  assert.ok(p.nodes().some(n=>n.props.children==='cp2Studio.featureSavedRefreshFailed'));
  assert.ok(!p.nodes().some(n=>n.props.children==='cp2Studio.featureSavePolicy'));
  p.click('cp2Studio.featureRetryRead');p.nodes();await p.ready();
  assert.equal(reads,3);
  assert.equal(writes,1);
  assert.ok(p.options().includes('feature'));
});
test('delegation A→B→A cannot replace freshly loaded assignments with an old mutation refresh',async()=>{
  let reads=0;const pending=deferred();const row=id=>({id,userId:'11111111-1111-4111-8111-111111111111',expiresAt:null});
  const p=panel('CampaignStudioDelegationPanel',{loadStudioDelegations:async(_w,c)=>c==='A'?(++reads===2?pending.promise:[row(reads===1?'old-assignment':'new-assignment')]):[row('B-assignment')],assignStudioExistingMember:async()=>{}});
  p.open();await p.ready();p.nodes().find(n=>n.type==='input').props.onChange({target:{value:'11111111-1111-4111-8111-111111111111'}});p.click('cp2Functional.assignMember');await flush();
  p.scope('B');await p.ready();p.scope('A');await p.ready();assert.ok(p.options().includes('new-assignment'));
  pending.resolve([row('old-assignment')]);await flush();assert.ok(p.options().includes('new-assignment'));assert.ok(!p.options().includes('old-assignment'));
});
