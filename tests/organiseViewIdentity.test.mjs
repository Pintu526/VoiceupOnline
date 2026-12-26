import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import ts from 'typescript';

const source=readFileSync(new URL('../src/pages/app/CoordinatorNetworkTab.tsx',import.meta.url),'utf8');
const tree=ts.createSourceFile('organise.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const node=tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='OrganiseRoleGovernancePanel');assert.ok(node);
// Substitute build-time environment facts only. Execute the actual component,
// handlers and effects; server policy/provider behavior remains controlled.
const code=ts.transpileModule(node.getText(tree)+'\nexports.Panel = OrganiseRoleGovernancePanel;',{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},
  transformers:{before:[context=>root=>{function visit(n){
    if(ts.isPropertyAccessExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==='env'&&ts.isMetaProperty(n.expression.expression))return ts.factory.createStringLiteral('fixture-configuration');
    return ts.visitEachChild(n,visit,context);
  }return ts.visitNode(root,visit);}]} }).outputText;
const flush=()=>new Promise(setImmediate);
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
const qualified=(id='snapshot',validUntil='2099-01-01T00:00:00Z')=>({eligibilitySnapshotId:id,eligible:true,profileComplete:true,qualificationCount:3,qualificationRequired:3,validUntil,evidence:[]});
const empty={policy:null,invitations:[],applications:[],assignments:[],relationships:[],proposals:[]};
function panel(overrides={}){
  const cells=[],effects=[],submitted=[],decisions=[];let cursor=0,campaign='A',workspace='workspace';
  const service={loadSnapshot:async()=>empty,computeEligibilitySnapshot:async()=>qualified(),submitApplication:async x=>submitted.push(x),revalidateApplicationEligibility:async()=>qualified(),decideApplication:async x=>decisions.push(x),...overrides};
  const react={useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return[cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},useRef(initial){const i=cursor++;return cells[i]??(cells[i]={current:initial});},
    useMemo(fn){const i=cursor++;return i in cells?cells[i]:(cells[i]=fn());},useEffect(fn,deps){const i=cursor++,old=cells[i];if(!old||deps.some((v,n)=>!Object.is(v,old.deps[n]))){cells[i]={deps,cleanup:old?.cleanup};effects.push(()=>{cells[i].cleanup?.();cells[i].cleanup=fn();});}}};
  const jsx=(type,props)=>({type,props:props??{}});
  const ctx=vm.createContext({exports:{},...react,crypto:{randomUUID},getCurrentWorkspaceId:()=>workspace,getVoiceupSupabaseClient:()=>({}),createSupabaseRoleManagementService:()=>service,
    useTranslation:()=>({t:k=>k}),Panel:'panel',ShieldCheck:'shield',RoleApplicantStatus:'applicant',RoleReviewerDecision:'reviewer',InvitePeople:'invite-people',require(name){assert.equal(name,'react/jsx-runtime');return{jsx,jsxs:jsx};}});
  vm.runInContext(code,ctx);
  function nodes(){let out;for(let i=0;i<5;i++){cursor=0;out=ctx.exports.Panel({activeCampaign:{id:campaign,country:'India',state:'Odisha',district:'Fixture'},language:'en'});if(!effects.length)break;for(const fn of effects.splice(0))fn();}
    const all=[];function visit(n){if(Array.isArray(n))return n.forEach(visit);if(!n||typeof n!=='object')return;all.push(n);visit(n.props.children);}visit(out);return all;
  }
  return{nodes,submitted,decisions,async ready(){nodes();await flush();nodes();},scope(c,w='workspace'){campaign=c;workspace=w;nodes();},
    changeRole(role){nodes().find(n=>n.type==='select').props.onChange({target:{value:role}});nodes();},
    button(text){const n=nodes().find(n=>n.type==='button'&&typeof n.props.children==='string'&&n.props.children.trim()===text);assert.ok(n,`Missing ${text}`);return n;},
    async check(){this.button('Check qualification').props.onClick();await flush();nodes();},
    unmount(){for(const cell of cells)cell?.cleanup?.();}
  };
}
test('changing target role immediately invalidates the previous eligibility snapshot',async()=>{
  const p=panel();await p.ready();await p.check();assert.equal(p.button('Apply for role').props.disabled,false);
  p.changeRole('coordinator');await p.ready();assert.equal(p.button('Apply for role').props.disabled,true);
  p.button('Apply for role').props.onClick();await flush();assert.equal(p.submitted.length,0);
});
test('late qualification cannot become usable after campaign A→B→A',async()=>{
  const pending=deferred();const p=panel({computeEligibilitySnapshot:async()=>pending.promise});await p.ready();p.button('Check qualification').props.onClick();
  p.scope('B');await p.ready();p.scope('A');await p.ready();pending.resolve(qualified('old-A'));await flush();assert.equal(p.button('Apply for role').props.disabled,true);assert.equal(p.submitted.length,0);
});
test('expired or malformed qualification never submits an application',async()=>{
  for(const deadline of ['2000-01-01T00:00:00Z','invalid']){
    const p=panel({computeEligibilitySnapshot:async()=>qualified('expired',deadline)});await p.ready();await p.check();p.button('Apply for role').props.onClick();await flush();assert.equal(p.submitted.length,0);assert.equal(p.button('Apply for role').props.disabled,true);
  }
});
test('valid current qualification still submits the exact server snapshot for manual review',async()=>{
  const p=panel();await p.ready();await p.check();p.button('Apply for role').props.onClick();await flush();assert.equal(p.submitted.length,1);assert.equal(p.submitted[0].eligibilitySnapshotId,'snapshot');
});
test('accepted in-scope invitation binds both the qualification and the application RPCs',async()=>{
  const invite={invitation_id:'invite',workspace_id:'workspace',campaign_id:'A',role_id:'volunteer',status:'accepted',
    jurisdiction_id:'India',jurisdiction_path:['India','Odisha'],expires_at:'2099-01-01T00:00:00Z'};
  const requests=[];
  const p=panel({
    loadSnapshot:async()=>({...empty,invitations:[
      invite,{...invite,invitation_id:'expired',expires_at:'2000-01-01T00:00:00Z'},
      {...invite,invitation_id:'foreign',campaign_id:'B'},
      {...invite,invitation_id:'consumed',consumed_by_application_id:'existing'}
    ]}),
    computeEligibilitySnapshot:async input=>{requests.push(input);return qualified();}
  });
  await p.ready();
  const select=p.nodes().filter(n=>n.type==='select')[1];
  assert.ok(select);
  for(const denied of ['expired','foreign','consumed'])assert.ok(!p.nodes().some(n=>n.type==='option'&&n.props.value===denied));
  select.props.onChange({target:{value:'invite'}});
  await p.check();
  assert.equal(requests[0].invitationId,'invite');
  assert.deepEqual(Array.from(requests[0].jurisdictionPath),['India','Odisha']);
  p.button('Apply for role').props.onClick();
  await flush();
  assert.equal(p.submitted[0].invitationId,'invite');
  assert.equal(p.submitted[0].eligibilitySnapshotId,'snapshot');
});
test('removing the invitation selection invalidates its qualification before submission',async()=>{
  const invite={invitation_id:'invite',workspace_id:'workspace',campaign_id:'A',role_id:'volunteer',status:'accepted',
    jurisdiction_id:'India',jurisdiction_path:['India'],expires_at:'2099-01-01T00:00:00Z'};
  const p=panel({loadSnapshot:async()=>({...empty,invitations:[invite]})});
  await p.ready();
  const select=()=>p.nodes().filter(n=>n.type==='select')[1];
  select().props.onChange({target:{value:'invite'}});
  await p.check();
  assert.equal(p.button('Apply for role').props.disabled,false);
  select().props.onChange({target:{value:''}});
  assert.equal(p.button('Apply for role').props.disabled,true);
  p.button('Apply for role').props.onClick();
  assert.equal(p.submitted.length,0);
});
test('an older same-view qualification reply cannot replace a more recent denial',async()=>{
  const first=deferred(),second=deferred();let calls=0;
  const p=panel({computeEligibilitySnapshot:async()=>++calls===1?first.promise:second.promise});await p.ready();
  const check=p.button('Check qualification').props.onClick;check();check();
  second.resolve({...qualified('latest'),eligible:false});await flush();assert.equal(p.button('Apply for role').props.disabled,true);
  first.resolve(qualified('old'));await flush();assert.equal(p.button('Apply for role').props.disabled,true);
});
test('a failed recheck does not leave the previous eligibility available for application',async()=>{
  let calls=0;
  const p=panel({computeEligibilitySnapshot:async()=>{if(++calls===1)return qualified();throw new Error('qualification unavailable');}});
  await p.ready();
  await p.check();
  assert.equal(p.button('Apply for role').props.disabled,false);
  await p.check();
  assert.equal(p.button('Apply for role').props.disabled,true);
  p.button('Apply for role').props.onClick();
  assert.equal(p.submitted.length,0);
});
test('double application submission sends one native service request',async()=>{
  const pending=deferred();let calls=0;const p=panel({submitApplication:async()=>{calls++;await pending.promise;}});await p.ready();await p.check();
  const submit=p.button('Apply for role').props.onClick;submit();submit();assert.equal(calls,1);pending.resolve();await flush();assert.equal(calls,1);
});
test('campaign change during reviewer revalidation cancels the later approval call',async()=>{
  const pending=deferred();const raw={application_id:'app-A',role_id:'volunteer',workspace_id:'workspace',campaign_id:'A',jurisdiction_id:'India',jurisdiction_path:['India'],status:'submitted',version:3};
  const p=panel({loadSnapshot:async(_w,c)=>({...empty,applications:c==='A'?[raw]:[]}),revalidateApplicationEligibility:async()=>pending.promise});await p.ready();
  const review=p.nodes().find(n=>n.type==='reviewer').props.onDecision('app-A','approved','Reviewed current evidence');
  p.scope('B');await p.ready();pending.resolve(qualified('fresh-A'));await review;assert.equal(p.decisions.length,0);
});
test('unmounted role view cannot approve after an outstanding revalidation finishes',async()=>{
  const pending=deferred();const raw={application_id:'app-A',role_id:'volunteer',jurisdiction_path:['India'],status:'submitted',version:3};
  const p=panel({loadSnapshot:async()=>({...empty,applications:[raw]}),revalidateApplicationEligibility:async()=>pending.promise});await p.ready();
  const review=p.nodes().find(n=>n.type==='reviewer').props.onDecision('app-A','approved','Reviewed');p.unmount();pending.resolve(qualified());await review;assert.equal(p.decisions.length,0);
});
