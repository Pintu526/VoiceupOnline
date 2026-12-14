import test from 'node:test';import assert from 'node:assert/strict';
import { extendedStudioConfigurationKeys, sameStudioConfiguration, studioConfigurationFromCampaign } from '../src/campaignStudio/editor.ts';
import { configuredMoneyMinor } from '../src/campaignStudio/commercial.ts';
import { campaignAvailability } from '../src/campaignStudio/lifecycle.ts';
import { requireFeatureAdmission } from '../supabase/functions/_shared/featureAdmission.ts';
import { campaignStudioFunctionalTranslations } from '../src/i18n/campaignStudioFunctionalTranslations.ts';
const base={title:'Campaign',description:'Description',appealContent:'Appeal',consentText:'Consent',screenOtpEnabled:false,smsOtpEnabled:false};
test('all extended approved settings participate in dirty detection and saved configuration',()=>{
 for(const key of extendedStudioConfigurationKeys) assert.equal(sameStudioConfiguration(base,{...base,[key]:key==='heroImageZoom'?1:key==='locationReference'?{canonicalNodeId:'official'}:'changed'}),false,key);
 const campaign={...base,id:'permanent',slug:'canonical',status:'Published',adminPasscode:'never-copy',adminEmail:'private@example.invalid',
  requiredFields:['name','phone'],heroImage:'https://example.invalid/image.png',objectives:'Recorded objective',authorityTargetLevel:'state',locationReference:null};
 const configuration=studioConfigurationFromCampaign(campaign);
 assert.equal(configuration.objectives,campaign.objectives);assert.equal(configuration.heroImage,campaign.heroImage);
 for(const key of ['id','slug','status','adminEmail','adminPasscode']) assert.equal(Object.hasOwn(configuration,key),false,key);
 assert.equal(configuration.screenOtpEnabled,false);assert.equal(configuration.smsOtpEnabled,false);
});
test('commercial configuration uses exact minor units and rejects rounding, overflow and negative inputs',()=>{
 for(const[value,minor]of[['0',0],['0.01',1],['1.1',110],['125.09',12509]])assert.equal(configuredMoneyMinor(value),minor);
 for(const value of ['-1','1.005','1e3','Infinity','NaN','','9007199254740991.00','1,000'])assert.equal(configuredMoneyMinor(value),null,value);
});
test('lifecycle boundaries do not reactivate expired, paused, suspended or completed campaigns',()=>{
 const campaign={status:'Published',startDate:'2026-12-01',endDate:'2026-12-09'};
 assert.equal(campaignAvailability(campaign,undefined,'2026-12-09'),'active');
 assert.equal(campaignAvailability(campaign,undefined,'2026-12-10'),'expired');
 assert.equal(campaignAvailability({...campaign,startDate:'2026-12-15'},undefined,'2026-12-09'),'scheduled');
 assert.equal(campaignAvailability({...campaign,status:'Paused'},undefined,'2026-12-09'),'paused');
 assert.equal(campaignAvailability(campaign,{subscriptionStatus:'Suspended'},'2026-12-09'),'suspended');
 for(const subscriptionStatus of ['Past due','Cancelled'])assert.equal(campaignAvailability(campaign,{subscriptionStatus},'2026-12-09'),'suspended');
 assert.equal(campaignAvailability(campaign,{subscriptionStatus:'Trial',trialEndsAt:'2026-12-08'},'2026-12-09'),'suspended');
 assert.equal(campaignAvailability(campaign,{subscriptionStatus:'Trial',trialEndsAt:'2026-12-09T23:59:00Z'},'2026-12-09'),'active');
 assert.equal(campaignAvailability({...campaign,status:'Closed'},undefined,'2026-12-09'),'completed');
 assert.equal(campaignAvailability({...campaign,status:'Draft'},undefined,'2026-12-09'),'draft');
 for(const endDate of ['2026-02-30','12/31/2099','not-a-date'])assert.equal(campaignAvailability({...campaign,endDate},undefined,'2026-12-09'),'expired');
 for(const startDate of ['2026-02-30','12/01/2000','not-a-date'])assert.equal(campaignAvailability({...campaign,startDate},undefined,'2026-12-09'),'scheduled');
});
test('provider admission fails closed on quota/RPC/unconfigured responses before dispatch',async()=>{
 const input={p_workspace_id:'tenant',p_campaign_id:'campaign',p_feature:'communication_hub',p_provider:'resend',p_idempotency_key:'job-1',p_units:1};
 let sent=0;
 for(const result of [{data:null,error:{code:'quota'}},{data:{},error:null},{data:null,error:null}]){
  await assert.rejects(async()=>{await requireFeatureAdmission(async()=>result,input);sent++;},/unavailable/);
 }
 assert.equal(sent,0);
 for(const managed of [false,true])assert.deepEqual(await requireFeatureAdmission(async parameters=>{assert.deepEqual(parameters,input);return{data:{managed},error:null};},input),{managed});
 await assert.rejects(requireFeatureAdmission(async()=>{throw Error('must not invoke');},{...input,p_units:0}),/invalid/);
});
test('all new functional labels have complete English Hindi and Odia parity',()=>{
 const keys=Object.keys(campaignStudioFunctionalTranslations.en).sort();
 for(const lang of ['hi','or']){
  assert.deepEqual(Object.keys(campaignStudioFunctionalTranslations[lang]).sort(),keys);
  for(const key of keys)assert.ok(campaignStudioFunctionalTranslations[lang][key].trim(),lang+':'+key);
 }
});
