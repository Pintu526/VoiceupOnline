import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

// Actual Command Center calculations and action callbacks; unrelated catalogue/UI boundaries are controlled.
const code=ts.transpileModule(readFileSync(new URL('../src/pages/app/CommandCenterTab.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function render({campaignSigners=[],scanItems=[],activeCampaign={id:'campaign-a',status:'Published',heroImage:'fixture-image',shareUrl:'https://example.test/c/campaign-a',goal:10},total=4}={}){
  const jsx=(type,props)=>({type,props:props??{}}),calls=[],calculations=[];
  const localized=new Proxy({},{get:(_,key)=>({en:String(key)})});
  const ctx=vm.createContext({exports:{},Intl,require(name){
    if(name==='react')return{useMemo:fn=>{const result=fn();calculations.push(result);return result;}};if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
    if(name==='lucide-react')return new Proxy({},{get:(_,key)=>key});
    if(name.includes('useTranslation'))return{useTranslation:()=>({t:key=>key,language:'en'})};
    if(name.includes('utils/campaign'))return{getLocationGovernance:()=>({lockLevel:'none'})};
    if(name.includes('ui/Panel'))return{Panel:'panel'};
    if(name.includes('campaignShowcaseCatalog'))return{campaignReadinessLabels:{},campaignShowcaseCopy:localized,campaignShowcaseModules:[],campaignShowcaseTracks:[]};
    if(name.includes('campaignCompletion'))return{campaignCapabilityAssessments:[],campaignCompletionLabels:localized,getCampaignCompletionSummary:()=>({totalCapabilities:0,developmentCompletionPercent:null,productionReadinessPercent:null,productionUnassessedCapabilityCount:0,unassessedCapabilityCount:0,unassessedCriterionCount:0,statusCounts:{},trackCompletion:{}})};
    if(name.includes('ExecutiveCommandOverview'))return{ExecutiveCommandOverview:'executive-overview'};
    throw Error(`Unexpected dependency ${name}`);
  }});
  vm.runInContext(code,ctx);
  const props={activeCampaign,campaignSigners,scanItems,metrics:{total},organization:{},integrations:{smsProvider:'Not configured',emailProvider:'Not configured',whatsappProvider:'Not configured'},authorities:[],canAccessPlatformAdmin:false,canOpenModule:()=>false,showUnfinishedModules:true};
  for(const action of ['Campaigns','FieldCollection','Engagement','Authorities','Saas','Movement','Activity','Fund','Prove'])props['onOpen'+action]=()=>calls.push(action);
  const tree=ctx.exports.CommandCenterTab(props),nodes=[],strings=[];
  function visit(value){if(Array.isArray(value))return value.forEach(visit);if(typeof value==='string')strings.push(value);if(!value||typeof value!=='object')return;nodes.push(value);visit(value.props.children);}
  visit(tree);
  return{nodes,strings,calls,actions:calculations[0]};
}
const signer=(id,status,otpVerified=false,campaignId='campaign-a')=>({id,campaignId,status,otpVerified,signedAt:'2026-12-12T00:00:00Z'});
test('an OTP flag on a pending record does not suppress the low-verified-participation action',()=>{
  const v=render({campaignSigners:[signer('accepted','verified'),signer('pending-1','pending',true),signer('pending-2','pending',true)]});
  assert.ok(v.actions.some(action=>action.title==='command.actions.lowVerified'));
});
test('verified participation counts even without an OTP ownership flag',()=>{
  const v=render({campaignSigners:[signer('direct','verified',false),signer('screen','verified',false)]});assert.ok(!v.actions.some(action=>action.title==='command.actions.lowVerified'));
});
test('rejected and duplicate records never increase verified participation through OTP flags',()=>{
  const v=render({campaignSigners:[signer('rejected','rejected',true),signer('duplicate','duplicate',true)]});assert.ok(v.actions.some(action=>action.title==='command.actions.lowVerified'));
});
test('another campaign cannot increase the selected campaign verification score',()=>{
  const v=render({campaignSigners:[signer('foreign-1','verified',false,'campaign-b'),signer('foreign-2','verified',false,'campaign-b')]});assert.ok(v.actions.some(action=>action.title==='command.actions.lowVerified'));
});
test('no selected campaign does not advertise another campaign paper review queue',()=>{
  const v=render({activeCampaign:null,scanItems:[{id:'scan',campaignId:'campaign-b',status:'Needs review'}],total:0});assert.ok(!v.actions.some(action=>action.title==='command.actions.scansPending'));
});
test('the selected campaign pending review remains visible and opens the existing reviewer workflow',()=>{
  const v=render({scanItems:[{id:'own',campaignId:'campaign-a',status:'Needs review'},{id:'foreign',campaignId:'campaign-b',status:'Needs review'},{id:'done',campaignId:'campaign-a',status:'Approved'}]});
  const action=v.actions.find(action=>action.title==='command.actions.scansPending');assert.ok(action);assert.equal(action.reason,'1 command.actions.scanItemNeedsReview');
  assert.equal(v.nodes.find(n=>n.props.title==='framework.command.movement.pending').props.detail,'1 command.status.pending');
  action.action();assert.deepEqual(v.calls,['FieldCollection']);
});
