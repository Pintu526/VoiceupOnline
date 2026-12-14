// Local component acceptance only. RPC doubles do NOT certify native Auth/RLS.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';import {fileURLToPath,pathToFileURL} from 'node:url';import {build} from 'vite';
const root=fileURLToPath(new URL('../../',import.meta.url)),area=process.env.CP2_BROWSER_EVIDENCE_DIR||path.join(os.tmpdir(),'voiceup-cp2-browser-acceptance');
fs.mkdirSync(area,{recursive:true});
const virtual=path.join(root,'cp2-closure-browser-entry.tsx'),stub='\0cp2-closure-backend';
const backend=`
const states=new Map();
const fixture=window.cp2Fixture={holdNext:false,release:null,records:[]};
function state(id){if(!states.has(id))states.set(id,{current:{title:'Campaign '+id,description:'Synthetic local acceptance',appealContent:'Appeal',consentText:'Consent',screenOtpEnabled:true,smsOtpEnabled:false,studioVerificationUsesCampaignFlags:true},currentChecksum:'base-'+id,published:true,versionedVerification:false,canManageDelegations:false,context:{slug:id,organizationName:'Synthetic tenant',authorities:[]},revisions:[]});return states.get(id)}
const clone=value=>JSON.parse(JSON.stringify(value));
export async function loadCampaignStudioEditor(id){return{workspaceId:'synthetic-tenant',state:clone(state(id))}}
export async function saveCampaignStudioEditor(workspace,id,expected,configuration){if(workspace!=='synthetic-tenant')throw Error('campaign_studio_forbidden');if(fixture.holdNext){fixture.holdNext=false;await new Promise(resolve=>fixture.release=resolve)}const row=state(id),sequence=row.revisions.length+1;row.revisions.unshift({id:'revision-'+sequence,sequence,status:'draft',checksum:'checksum-'+sequence,createdAt:new Date().toISOString(),configuration:clone(configuration)});fixture.records.push({id,configuration});return clone(row)}
export async function publishCampaignStudioEditor(){throw Error('campaign_studio_forbidden')}
export async function loadCampaignStudioPreview(){throw Error('fixture_preview_not_certified')}
export async function loadMoreCampaignStudioRevisions(){return[]}
export async function readStudioLifecycle(){return{status:'Published',availability:'active',token:'fixture',archived:false}}
export async function transitionStudioLifecycle(){throw Error('fixture_transition_not_certified')}
export async function invokeWorkspaceLocationCatalog(){throw Error('fixture_catalogue_unavailable')}
export async function readStudioFeatureGovernance(){return{features:[],history:[],recentAudit:[],canSetPolicy:false,canAllocate:false}}
export async function saveStudioFeatureAllocation(){throw Error('campaign_studio_forbidden')}
export async function saveStudioFeaturePolicy(){throw Error('campaign_studio_forbidden')}
export async function saveStudioCommercialAllocation(){throw Error('campaign_studio_forbidden')}
export async function loadStudioDelegations(){return[]}
export async function assignStudioExistingMember(){throw Error('campaign_studio_forbidden')}
export async function updateStudioDelegation(){throw Error('campaign_studio_forbidden')}
`;
const entry=`import React,{useState}from'react';import{createRoot}from'react-dom/client';
import{LanguageProvider}from'./src/i18n/provider';import{campaignStudioEditorTranslations}from'./src/i18n/campaignStudioEditorTranslations';
import{CampaignStudioRevisionEditor}from'./src/pages/app/CampaignStudioRevisionEditor';
window.cp2Labels=campaignStudioEditorTranslations;
function Fixture(){const[id,setId]=useState('a');window.cp2Select=setId;return <LanguageProvider><CampaignStudioRevisionEditor campaignId={id} onPublished={()=>{}}/></LanguageProvider>}
createRoot(document.getElementById('root')).render(<Fixture/>);`;
for(const key of Object.keys(process.env))if(key.startsWith('VITE_'))delete process.env[key];
await build({root,configFile:false,envFile:false,logLevel:'warn',oxc:{jsx:{runtime:'automatic'}},
 define:{'import.meta.env.VITE_SUPABASE_URL':JSON.stringify(''),'import.meta.env.VITE_SUPABASE_ANON_KEY':JSON.stringify('')},
 plugins:[{name:'cp2-local-acceptance',enforce:'pre',resolveId(id,importer){if(id===virtual)return virtual;if(id==='../../backend'&&/CampaignStudio[^/]+\.tsx$/.test(importer??''))return stub;},load(id){if(id===virtual)return entry;if(id===stub)return backend;}}],
 build:{outDir:path.join(area,'app'),emptyOutDir:true,rollupOptions:{input:virtual,output:{format:'iife',inlineDynamicImports:true,entryFileNames:'fixture.js'}}}});
const html=path.join(area,'fixture.html');fs.writeFileSync(html,'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="connect-src \'none\'; img-src data:; object-src \'none\'"><title>CP2 local component acceptance</title><div id="root"></div><script src="app/fixture.js"></script></html>');
const profile=fs.mkdtempSync(path.join(area,'chrome-')),fd=fs.openSync(path.join(area,'chrome.log'),'w');
const child=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--no-sandbox','--disable-gpu','--renderer-process-limit=1','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--disable-background-networking','--proxy-server=http://127.0.0.1:9','--disable-component-update','--disable-sync','--no-first-run','--disable-extensions','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:['ignore',fd,fd]});
let spawnError;child.on('error',error=>spawnError=error);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label){for(let n=0;n<100;n++){if(spawnError)throw spawnError;const value=await fn();if(value)return value;await wait(150)}throw Error('Timed out: '+label)}
let ws;const evidence=[];
try{
 const port=await until(()=>{const p=path.join(profile,'DevToolsActivePort');return fs.existsSync(p)&&fs.readFileSync(p,'utf8').split(/\r?\n/)[0]},'owned Chrome');
 const target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})});
 let sequence=0;const pending=new Map();ws.addEventListener('message',event=>{const r=JSON.parse(event.data),p=pending.get(r.id);if(!p)return;clearTimeout(p.timer);pending.delete(r.id);r.error?p.reject(Error(r.error.message)):p.resolve(r.result)});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>reject(Error('CDP timeout: '+method)),10000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}))});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value};
 await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['http://*','https://*']});
 await send('Page.navigate',{url:pathToFileURL(html).href});await until(()=>evaluate("!!document.querySelector('input[maxlength=\"200\"]')"),'initial editor');
 const click=key=>evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent===window.cp2Labels[document.documentElement.lang][${JSON.stringify(key)}])?.click()`);
 const setTitle=value=>evaluate(`(()=>{const e=document.querySelector('input[maxlength="200"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 for(const lang of ['en','hi','or']){
  await evaluate(`localStorage.setItem('voiceup-language',${JSON.stringify(lang)})`);await send('Page.reload',{ignoreCache:true});
  await until(()=>evaluate(`document.documentElement.lang===${JSON.stringify(lang)}&&!!document.querySelector('input[maxlength="200"]')`),'locale '+lang);
  await click('advanced');await until(()=>evaluate(`!!Array.from(document.querySelectorAll('select')).find(e=>Array.from(e.options).some(o=>o.value==='direct'))`),'advanced mode');
  for(const mode of ['screen','sms','both','direct']){
   await evaluate(`(()=>{const s=Array.from(document.querySelectorAll('select')).find(e=>Array.from(e.options).some(o=>o.value==='direct'));Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,${JSON.stringify(mode)});s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
   const before=await evaluate('cp2Fixture.records.length');await click('save');await until(()=>evaluate('cp2Fixture.records.length>'+before),'save '+mode);
   const configuration=await evaluate('cp2Fixture.records.at(-1).configuration');
   assert.equal(configuration.screenOtpEnabled,['screen','both'].includes(mode));assert.equal(configuration.smsOtpEnabled,['sms','both'].includes(mode));
   evidence.push({type:'actual editor, RPC double',lang,mode,saved:true});
  }
  const ax=await send('Accessibility.getFullAXTree');assert.ok(ax.nodes.some(n=>n.role?.value==='textbox'&&n.name?.value));
  assert.equal(await evaluate(`/cp2(?:Studio|Functional)\./.test(document.body.textContent)`),false);
  evidence.push({type:'localized accessible controls',lang,pass:true});
 }
 await evaluate('localStorage.setItem("voiceup-language","en")');await send('Page.reload',{ignoreCache:true});await until(()=>evaluate("!!document.querySelector('input[maxlength=\"200\"]')"),'reload');
 await setTitle('Delayed old campaign');await evaluate('cp2Fixture.holdNext=true');await click('save');await until(()=>evaluate('typeof cp2Fixture.release==="function"'),'pending save');
 await evaluate('cp2Select("b")');await until(()=>evaluate("document.querySelector('input[maxlength=\"200\"]')?.value==='Campaign b'"),'new campaign');
 await evaluate('cp2Fixture.release()');await until(()=>evaluate('cp2Fixture.records.length===1'),'old save completion');
 assert.equal(await evaluate("document.querySelector('input[maxlength=\"200\"]').value"),'Campaign b');evidence.push({type:'delayed save cannot overwrite switched campaign',pass:true});
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 fs.writeFileSync(path.join(area,'editor-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 fs.writeFileSync(path.join(area,'evidence.json'),JSON.stringify({scope:'Component acceptance with RPC doubles; native Auth and full RLS NOT certified',checks:evidence},null,2));
 console.log('PASS '+evidence.length+' Chromium component checks; native authenticated E2E remains separate.');
}finally{ws?.close();child.kill();fs.closeSync(fd)}
