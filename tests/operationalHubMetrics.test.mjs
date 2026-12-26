import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,existsSync} from 'node:fs';
import {registerHooks} from 'node:module';
import ts from 'typescript';
import * as figures from '../src/metrics/campaignFigures.ts';
import {campaignAvailability} from '../src/campaignStudio/lifecycle.ts';
import {campaignStudioFunctionalTranslations} from '../src/i18n/campaignStudioFunctionalTranslations.ts';

// Match the application's TS extension resolution without replacing its helper.
registerHooks({resolve(specifier,context,next){
  try{return next(specifier,context);}catch(error){
    if(error.code==='ERR_MODULE_NOT_FOUND'&&specifier.startsWith('.')&&context.parentURL?.startsWith('file:')){
      for(const extension of ['.ts','.tsx']){const candidate=new URL(specifier+extension,context.parentURL);if(existsSync(candidate))return next(candidate.href,context);}
    }
    throw error;
  }
}});
const {getAuthorityOptionsForCampaign, getConfiguredAppealAuthority, getPublicAuthorityOptions, getSignerSelectedAuthority}=await import('../src/utils/authority.ts');

test('public petitions never turn an unconfigured, stale or out-of-scope recipient into a delivery target',()=>{
  const campaign={category:'Civic',authorityTargetLevel:'district',district:'Khordha',state:'Odisha',authoritySelectionMode:'admin_enforced'};
  const office={id:'qa',name:'QA District Office',category:'Civic',level:'district',district:'Khordha',state:'Odisha'};
  const outside={...office,id:'other',district:'Puri'};
  const rules=[office,outside,{...office,id:'draft',name:'New Authority'}];
  assert.deepEqual(getPublicAuthorityOptions(campaign,[]),[]);
  assert.deepEqual(getPublicAuthorityOptions(campaign,rules),[office]);
  assert.equal(getConfiguredAppealAuthority({...campaign,selectedAuthorityId:'other'},rules),undefined);
  assert.equal(getSignerSelectedAuthority(campaign,'other',rules),office);
  assert.deepEqual(getSignerSelectedAuthority(campaign,'',[]),{id:'',name:''});
  const choice={...campaign,authoritySelectionMode:'public_choice'};
  assert.equal(getSignerSelectedAuthority(choice,'qa',rules),office);
  assert.equal(getSignerSelectedAuthority(choice,'other',rules).id,'');
});

const locales=Object.fromEntries(['en','hi','or'].map(l=>[l,{...JSON.parse(readFileSync(new URL(`../src/i18n/locales/${l}.json`,import.meta.url),'utf8')),cp2Functional:campaignStudioFunctionalTranslations[l]}]));
const code=Object.fromEntries(['PlanHubTab','ActHubTab'].map(name=>[name,ts.transpileModule(readFileSync(new URL(`../src/pages/app/${name}.tsx`,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText]));
const campaign={id:'campaign',title:'Fixture',goal:10,maxSignersAllowed:0,status:'Published',startDate:'2000-01-01',endDate:'2099-01-01',campaignScope:'national',category:'Health',authorityTargetLevel:'district',state:'State',district:'District',block:'',panchayat:''};
function view(name,props,language='en'){
  const t=key=>{const value=key.split('.').reduce((value,k)=>value?.[k],locales[language]);assert.equal(typeof value,'string',`Missing ${language}:${key}`);return value;};
  const jsx=(type,props)=>({type,props:props??{}});
  const ctx=vm.createContext({exports:{},require(module){
    if(module==='react/jsx-runtime')return{jsx,jsxs:jsx};if(module==='lucide-react')return new Proxy({},{get:(_,key)=>key});
    if(module.endsWith('/i18n'))return{useTranslation:()=>({t,language})};
    if(module.endsWith('/authority'))return{getAuthorityOptionsForCampaign};if(module.endsWith('/lifecycle'))return{campaignAvailability};
    if(module.endsWith('/MetricCard'))return{MetricCard:'metric'};if(module.endsWith('/Panel'))return{Panel:'panel'};
    if(module.endsWith('/campaignFigures'))return figures;if(module.endsWith('/HowCounted'))return{HowCounted:'how-counted',WaysOfSigning:'ways-of-signing'};
    if(module==='./PlanWorkAllocation')return{PlanWorkAllocation:'plan-work-allocation'};
    throw Error(`Unexpected dependency ${module}`);
  }});
  vm.runInContext(code[name],ctx);const result=ctx.exports[name](props);const all=[];
  function visit(n){if(Array.isArray(n))return n.forEach(visit);if(!n||typeof n!=='object')return;all.push(n);visit(n.props.children);}visit(result);
  return{nodes:all,t,metrics:all.filter(n=>n.type==='metric').map(n=>n.props)};
}
const noop=()=>{};
function act(extra={}){return{activeCampaign:campaign,signers:[],scanItems:[],canUseFieldCollection:true,canUsePublicSigning:true,canUseCommunicationHub:true,canUseGrowth:true,onOpenFieldCollection:noop,onOpenPublicSigning:noop,onOpenEngagement:noop,onOpenGrowthActionCenter:noop,...extra};}
function plan(extra={}){return{campaigns:[campaign],activeCampaign:campaign,organization:{subscriptionStatus:'Active'},publicSigningAvailable:true,signers:[],authorities:[],onOpenConfigurationWizard:noop,onOpenOrganise:noop,onOpenAct:noop,...extra};}
test('Act metrics exclude pending/duplicate/rejected participation and count only the selected campaign review queue',()=>{
  const signers=[['online','verified'],['online','pending'],['online','duplicate'],['scan','verified'],['scan','pending'],['import','verified']].map(([source,status],i)=>({id:String(i),campaignId:campaign.id,source,status}));
  signers.push({id:'foreign',campaignId:'other',source:'online',status:'verified'});
  const scanItems=['Needs review','Approved','Rejected'].map((status,i)=>({id:String(i),campaignId:campaign.id,status}));scanItems.push({id:'foreign',campaignId:'other',status:'Needs review'});
  assert.deepEqual(view('ActHubTab',act({signers,scanItems})).metrics.map(m=>m.value),[1,1,1,3]);
  // Signatures collected by the field team belong beside the paper ones: without them the parts do not add up to the verified total.
  assert.deepEqual(view('ActHubTab',act({signers:[...signers,{id:'team',campaignId:campaign.id,source:'field',status:'verified'}],scanItems})).metrics.map(m=>m.value),[1,2,1,4]);
  assert.deepEqual(view('ActHubTab',act({activeCampaign:undefined,signers,scanItems})).metrics.map(m=>m.value),[0,0,0,0]);
});
test('Plan authority count reuses category, target-level and geography matching',()=>{
  const base={id:'one',category:'Health',level:'district',state:'State',district:'District',block:'',panchayat:''};
  const authorities=[base,{...base,id:'wrong-category',category:'Education'},{...base,id:'wrong-level',level:'state'},{...base,id:'wrong-district',district:'Other'}];
  const v=view('PlanHubTab',plan({authorities}));assert.equal(v.metrics[3].value,1);
});
test('Plan mounts work allocation for the selected campaign only',()=>{
  const work = view('PlanHubTab',plan()).nodes.filter(node=>node.type==='plan-work-allocation');
  assert.equal(work.length,1);
  assert.equal(work[0].props.campaignId,campaign.id);
  assert.equal(view('PlanHubTab',plan({activeCampaign:undefined})).nodes.some(node=>node.type==='plan-work-allocation'),false);
});
test('Plan distinguishes canonical jurisdictions even when their human-readable names match',()=>{
  const reference=id=>({schemaVersion:'voiceup.location-reference/v1',verificationState:'canonical_verified',canonicalNodeId:id,officialCode:null,labelSnapshot:'District',level:'district',entityKind:'district',authority:'LGD',sourceDataset:'india-lgd',datasetVersion:'fixture-v1',parents:[],lineageSnapshot:[{canonicalNodeId:id,officialCode:null,labelSnapshot:'District',level:'district',entityKind:'district'}],validation:{validatedAt:'2026-12-13T00:00:00Z',validatorVersion:'fixture'}});
  const activeCampaign={...campaign,locationReference:reference('district-a')};
  const rule={id:'one',category:'Health',level:'district',state:'State',district:'District',block:'',panchayat:''};
  const authorities=[{...rule,jurisdictionLocationReference:reference('district-a')},{...rule,id:'foreign',jurisdictionLocationReference:reference('district-b')}];
  assert.equal(view('PlanHubTab',plan({activeCampaign,authorities})).metrics[3].value,1);
});
test('Plan cannot advertise online participation when the campaign, subscription or feature blocks it',()=>{
  for(const extra of [{publicSigningAvailable:false},{activeCampaign:{...campaign,status:'Paused'}},{activeCampaign:{...campaign,startDate:'2999-01-01'}},{organization:{subscriptionStatus:'Suspended'}},{organization:{subscriptionStatus:'Trial',trialEndsAt:'2000-01-01'}}]){
    const v=view('PlanHubTab',plan(extra));assert.ok(v.nodes.some(n=>n.type==='p'&&n.props.children.includes?.(v.t('operationalHub.plan.unavailable'))));
  }
  const v=view('PlanHubTab',plan());assert.ok(v.nodes.some(n=>n.type==='p'&&n.props.children.includes?.(v.t('operationalHub.plan.enabled'))));
});
for(const language of ['en','hi','or'])test(`${language}: actual Plan/Act controls resolve localized copy and retain callbacks and capability gates`,()=>{
  const calls=[];const a=view('ActHubTab',act({canUseFieldCollection:false,onOpenPublicSigning:()=>calls.push('public')}),language);
  const buttons=a.nodes.filter(n=>n.type==='button');assert.equal(buttons[0].props.disabled,true);buttons[1].props.onClick();assert.deepEqual(calls,['public']);
  const p=view('PlanHubTab',plan({onOpenOrganise:()=>calls.push('organise')}),language);p.nodes.filter(n=>n.type==='button')[1].props.onClick();assert.deepEqual(calls,['public','organise']);
  assert.ok(p.nodes.some(n=>Array.isArray(n.props.children)&&n.props.children.includes(p.t('operationalHub.plan.scope_national'))));
});
test('operational hub translation trees have complete EN/HI/OR key parity',()=>{
  for(const group of ['plan','act'])for(const language of ['hi','or'])assert.deepEqual(Object.keys(locales[language].operationalHub[group]).sort(),Object.keys(locales.en.operationalHub[group]).sort());
});
