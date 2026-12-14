import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

// Actual dashboard output and callbacks, with only React/icons/i18n boundaries controlled.
// This does not certify native activation, ownership, eligibility or a browser session.
const locales=Object.fromEntries(['en','hi','or'].map(language=>[language,JSON.parse(readFileSync(new URL(`../src/i18n/locales/${language}.json`,import.meta.url),'utf8'))]));
const code=ts.transpileModule(readFileSync(new URL('../src/components/DependentAccountDashboard.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const fixture={authUserId:'native-dependent',accountId:'11111111-1111-4111-8111-111111111111',chosenId:'my.account',status:'active',approvalStatus:'approved',profileComplete:false,participations:[]};
function view(language='en',override={},refresh=true){
  const t=key=>{const value=key.split('.').reduce((v,k)=>v?.[k],locales[language]);assert.equal(typeof value,'string',`Missing ${language}:${key}`);return value;};
  const calls=[];
  const jsx=(type,props)=>({type,props:props??{}});
  const ctx=vm.createContext({exports:{},require(name){
    if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
    if(name==='lucide-react')return{LogOut:'sign-out-icon',Megaphone:'brand-icon',ShieldCheck:'shield-icon'};
    if(name==='../i18n')return{LanguageSwitcher:'language-switcher',useTranslation:()=>({t,language})};
    throw Error(`Unexpected dependency ${name}`);
  }});
  vm.runInContext(code,ctx);
  const tree=ctx.exports.DependentAccountDashboard({manifest:{...fixture,...override},onSignOut:()=>calls.push('logout'),...(refresh?{onRefresh:()=>calls.push('refresh')}:{})});
  const nodes=[],strings=[];
  function visit(node){if(Array.isArray(node))return node.forEach(visit);if(typeof node==='string')strings.push(node);if(!node||typeof node!=='object')return;nodes.push(node);visit(node.props.children);}
  visit(tree);
  return{nodes,strings,calls,t};
}
for(const language of ['en','hi','or'])test(`${language}: dependent dashboard localizes activation, privacy and independent participation decisions`,()=>{
  const v=view(language,{approvalStatus:'pending',participations:[{id:'p',campaignId:'campaign-pending',decision:'pending'},{id:'a',campaignId:'campaign-approved',decision:'approved'},{id:'r',campaignId:'campaign-rejected',decision:'rejected'}]});
  for(const key of ['title','contactFree','permanentId','security','privacy','restrictedRecovery','participation','requestHelp','pending','approved','rejected'])assert.ok(v.strings.includes(v.t('dependentDashboard.'+key)),key);
  assert.equal(v.strings.filter(value=>value===v.t('dependentDashboard.notCounted')).length,2);
  assert.ok(v.strings.includes(fixture.accountId));assert.ok(v.strings.includes(fixture.chosenId));
  for(const campaign of ['campaign-pending','campaign-approved','campaign-rejected'])assert.ok(v.strings.includes(campaign));
  v.nodes.find(node=>node.type==='button'&&node.props.children===v.t('account.dependentReviews.refresh')).props.onClick();
  v.nodes.find(node=>node.type==='button'&&Array.isArray(node.props.children)).props.onClick();
  assert.deepEqual(v.calls,['refresh','logout']);
});
test('activation approval never implies campaign approval or signature/benefit eligibility',()=>{
  const v=view('en',{approvalStatus:'approved',participations:[{id:'p',campaignId:'campaign-pending',decision:'pending'}]});
  assert.ok(v.strings.includes(v.t('dependentDashboard.approved')));assert.ok(v.strings.includes(v.t('dependentDashboard.pending')));assert.ok(v.strings.includes(v.t('dependentDashboard.notCounted')));
});
test('unknown server status has a neutral localized label and never an approval label',()=>{
  const v=view('or',{approvalStatus:'unknown-server-status',participations:[]});
  assert.ok(v.strings.includes(v.t('dependentDashboard.unknown')));assert.ok(!v.strings.includes('unknown-server-status'));assert.ok(!v.strings.includes(v.t('dependentDashboard.approved')));
});
test('empty dashboard remains useful when an embedding does not provide refresh',()=>{
  const v=view('hi',{},false);assert.ok(v.strings.includes(v.t('dependentDashboard.empty')));assert.equal(v.nodes.filter(node=>node.type==='button').length,1);
});
test('dashboard translation contract has exact language parity and no empty values',()=>{
  for(const language of ['en','hi','or']){
    assert.deepEqual(Object.keys(locales[language].dependentDashboard).sort(),Object.keys(locales.en.dependentDashboard).sort());
    assert.ok(Object.values(locales[language].dependentDashboard).every(value=>typeof value==='string'&&value.trim()));
  }
});
