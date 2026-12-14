import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const locales=Object.fromEntries(['en','hi','or'].map(l=>[l,JSON.parse(readFileSync(new URL(`../src/i18n/locales/${l}.json`,import.meta.url),'utf8'))]));
const codes=Object.fromEntries(['DependentAccountRegistration','AccountDependentReviews'].map(n=>[n,ts.transpileModule(readFileSync(new URL(`../src/components/${n}.tsx`,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText]));
const result={status:'activation_pending',accountId:'11111111-1111-4111-8111-111111111111',chosenId:'family.member'};
const flush=()=>new Promise(setImmediate);
function view(component,{language='en',provision=async()=>result,invite=async()=>({invitationToken:'fixture-private-token',expiresAt:'2026-12-14T00:00:00Z'}),rpc=async()=>({data:{activations:[],participations:[]},error:null})}={}){
  const cells=[],calls=[];let cursor=0,lang=language;
  const t=key=>{const value=key.split('.').reduce((value,k)=>value?.[k],locales[lang]);assert.equal(typeof value,'string',`Missing ${lang}:${key}`);return value;};
  const react={useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return[cells[i],value=>{cells[i]=typeof value==='function'?value(cells[i]):value;}];},useRef(initial){const i=cursor++;return cells[i]??(cells[i]={current:initial});}};
  const jsx=(type,props)=>({type,props:props??{}});
  const ctx=vm.createContext({exports:{},URL,window:{location:{origin:'http://localhost:5173'}},require(name){
    if(name==='react')return react;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
    if(name.includes('useTranslation'))return{useTranslation:()=>({t,language:lang})};
    if(name.includes('PasswordField'))return{PasswordField:'password-field'};
    if(name.includes('dependentAccounts'))return{provisionDependentAccount:async(...args)=>{calls.push('provision');return provision(...args);},createDependentInvitation:async id=>{calls.push('invite');assert.equal(id,'referrer');return invite(id);}};
    if(name.includes('supporterAuth'))return{getCurrentSupporterIdentity:async()=>({id:'referrer'}),getSupporterAuthClient:()=>({rpc})};
    throw Error(`Unexpected dependency ${name}`);
  }});
  vm.runInContext(codes[component],ctx);
  function nodes(){cursor=0;const tree=ctx.exports[component](component==='DependentAccountRegistration'?{invitationToken:'fixture-token'}:{authUserId:'referrer'});const all=[];function visit(node){if(Array.isArray(node))return node.forEach(visit);if(!node||typeof node!=='object')return;all.push(node);visit(node.props.children);}visit(tree);return all;}
  return{nodes,calls,t,language(value){lang=value;},submit(){return nodes().find(n=>n.type==='form').props.onSubmit({preventDefault(){}});},fill(password='dependent-private-password',confirmation=password){nodes().find(n=>n.props.id==='dependent-chosen-id').props.onChange({target:{value:'family.member'}});nodes().find(n=>n.props.id==='dependent-password').props.onChange({target:{value:password}});nodes().find(n=>n.props.id==='dependent-password-confirm').props.onChange({target:{value:confirmation}});}};
}
function hasText(nodes,text){return nodes.some(n=>n.props.children===text);}
for(const [kind,decision] of [['activation','approved'],['participation','rejected']]){
  test(`recorded ${kind} decision survives failed queue refresh and can be refreshed without repeating the write`,async()=>{
    const activation={accountId:'dependent-account',chosenId:'dependent.login'};
    const participation={id:'request',chosenId:'dependent.login',workspaceId:'workspace',campaignId:'campaign',campaignTitle:'Fixture'};
    const initial=kind==='activation'?{activations:[activation],participations:[]}:{activations:[],participations:[participation]};
    let reads=0;
    const writes=[];
    const v=view('AccountDependentReviews',{language:'or',rpc:async(name,args)=>{
      if(name==='voiceup_list_dependent_reviews'){
        reads++;
        if(reads===2)return{error:new Error('queue temporarily unavailable')};
        return{data:reads===1?initial:{activations:[],participations:[]}};
      }
      writes.push({name,args:{...args}});
      return{data:decision};
    }});
    const click=key=>v.nodes().find(n=>n.type==='button'&&n.props.children===v.t('account.dependentReviews.'+key)).props.onClick();
    click('refresh');
    await flush();
    click(decision==='approved'?'approve':'reject');
    await flush();
    assert.deepEqual(writes,[kind==='activation'
      ? {name:'voiceup_decide_dependent_activation',args:{p_dependent_id:activation.accountId,p_decision:decision}}
      : {name:'voiceup_decide_dependent_participation',args:{p_participation_id:participation.id,p_workspace_id:participation.workspaceId,p_campaign_id:participation.campaignId,p_decision:decision}}]);
    assert.ok(hasText(v.nodes(),v.t('account.dependentReviews.'+decision)));
    assert.ok(hasText(v.nodes(),v.t('account.dependentReviews.refreshFailed')));
    assert.ok(!hasText(v.nodes(),v.t('account.dependentReviews.unavailable')));
    assert.ok(!hasText(v.nodes(),v.t('account.dependentReviews.approve')));
    click('refresh');
    await flush();
    assert.equal(writes.length,1);
    assert.equal(reads,3);
    assert.ok(hasText(v.nodes(),v.t('account.dependentReviews.none')));
  });
}
for(const lang of ['en','hi','or']){
  test(`${lang}: actual registration, errors and pending approval use complete localized contracts`,async()=>{
    const v=view('DependentAccountRegistration',{language:lang});assert.ok(hasText(v.nodes(),v.t('dependentRegistration.title')));
    v.fill('dependent-private-password','does-not-match');await v.submit();assert.equal(v.calls.length,0);assert.ok(hasText(v.nodes(),v.t('dependentRegistration.passwordMismatch')));
    v.fill();await v.submit();assert.ok(hasText(v.nodes(),v.t('dependentRegistration.pending')));assert.equal(v.calls.length,1);
    assert.ok(hasText(v.nodes(),v.t('dependentRegistration.recoveryUnavailable')));
  });
  test(`${lang}: actual referrer invitation panel shows localized private-link and result copy`,async()=>{
    const v=view('AccountDependentReviews',{language:lang});
    v.nodes().find(n=>n.type==='button'&&n.props.children===v.t('dependentRegistration.createInvitation')).props.onClick();await flush();
    assert.equal(v.calls.length,1);assert.ok(hasText(v.nodes(),v.t('dependentRegistration.privateLink')));assert.ok(hasText(v.nodes(),v.t('dependentRegistration.invitationCreated')));
  });
}
test('double submit and a stale completed handler cannot provision a second dependent',async()=>{
  let resolve;const pending=new Promise(r=>{resolve=r;});const v=view('DependentAccountRegistration',{provision:async()=>pending});v.fill();
  const handler=v.nodes().find(n=>n.type==='form').props.onSubmit;
  const first=handler({preventDefault(){}});await handler({preventDefault(){}});assert.equal(v.calls.length,1);
  resolve(result);await first;await handler({preventDefault(){}});assert.equal(v.calls.length,1);
});
test('provisioning failure stays generic, permits retry, and translates after a language change',async()=>{
  let fail=true;const v=view('DependentAccountRegistration',{provision:async()=>{if(fail)throw Error('private provider diagnostic');return result;}});v.fill();await v.submit();
  assert.ok(hasText(v.nodes(),v.t('dependentRegistration.unavailable')));v.language('or');assert.ok(hasText(v.nodes(),v.t('dependentRegistration.unavailable')));
  fail=false;await v.submit();assert.ok(hasText(v.nodes(),v.t('dependentRegistration.pending')));assert.equal(v.calls.length,2);
});
test('new account-session, routing and dependent UI translation keys have exact EN/HI/OR parity',()=>{
  for(const group of ['dependentRegistration','accountSession','fieldCollectionAccess'])for(const language of ['hi','or']){
    assert.deepEqual(Object.keys(locales[language][group]).sort(),Object.keys(locales.en[group]).sort());
    assert.ok(Object.values(locales[language][group]).every(v=>typeof v==='string'&&v.trim()));
  }
});
