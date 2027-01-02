import * as offices from '../src/campaignStudio/trialAuthorities.ts';
import * as authorityCopy from '../src/authority/copy.ts';
import * as authorityLetter from '../src/authority/letter.ts';
import * as officialNames from '../src/i18n/officialNames.ts';
import * as countries from '../src/onboarding/countries.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as civicCopy from '../src/pages/civicInkCopy.ts';
import * as civicUtils from '../src/pages/civicInkUtils.ts';
import * as otpPolicy from '../src/onboardingOtpPolicy.ts';
import * as foundation from '../src/onboardingF03.ts';
import {createOnboardingOperationScope} from '../src/onboardingOperationScope.ts';

// Actual component/event handlers; deterministic React/provider boundaries.
// This is functional component evidence, not native Auth or browser certification.
const code=ts.transpileModule(readFileSync(new URL('../src/pages/OnboardingWizard.tsx',import.meta.url),'utf8'),{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}
}).outputText;
const draft={campaignName:'Safe fixture',campaignGoal:'Protect our community',businessName:'Fixture owner',email:'owner@example.test',mobileNumber:'',country:'India',language:'English'};
const person={id:'owner-1',email:draft.email};
const completion={userId:person.id,workspaceId:'fixture-w',tenantId:'fixture-t',restored:false,trialEndsAt:'2026-12-14',
  organization:{id:'fixture-org'},campaign:{id:'fixture-c',title:'Fixture campaign',description:'Fixture description',slug:'fixture-c'},shareUrl:'',shortUrl:'',qrValue:''};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
async function settle(){for(let i=0;i<12;i++)await Promise.resolve();}
function wizard({initialUser=person,storedOwner='user:owner-1',confirmClear=true,auth:authOverrides={},backend:backendOverrides={},onComplete=async()=>structuredClone(completion),storageDenied=false,keepLetter=async()=>{},kept={},policy={...otpPolicy.DEFAULT_ONBOARDING_OTP_POLICY,enabledChannels:['email'],operationalChannels:['email'],verificationRequired:true}}={}){
  const cells=[],effects=[],listeners=new Set(),timers=new Map(),calls=[];
  let cursor=0,open=true,timerId=0;
  const storage=new Map([['voiceup-onboarding-draft-v1',JSON.stringify(draft)]]);
  const key='voiceup-onboarding-tab-draft-v2';
  const tab=new Map([[key,JSON.stringify({owner:storedOwner,draft:{...draft,...kept}})]]);
  const authObservers=new Set();
  const browser={confirm:()=>confirmClear,
    sessionStorage:{getItem:k=>tab.get(k)??null,setItem(k,v){if(storageDenied)throw Error('storage denied');tab.set(k,v);},removeItem(k){if(storageDenied)throw Error('storage denied');tab.delete(k);}},
    localStorage:{getItem:k=>storage.get(k)??null,setItem(k,v){if(storageDenied)throw Error('storage denied');storage.set(k,v);},removeItem(k){if(storageDenied)throw Error('storage denied');storage.delete(k);}},
    location:{pathname:'/start',search:'',origin:'http://localhost:5173'},screen:{width:390,height:844},
    addEventListener(){},removeEventListener(){},setInterval(fn){timers.set(++timerId,fn);return timerId;},clearInterval(id){timers.delete(id);}};
  const auth={getSupporterAuthClient:()=>({auth:{onAuthStateChange(fn){
    authObservers.add(fn);fn('INITIAL_SESSION',initialUser?{user:initialUser}:null);
    return {data:{subscription:{unsubscribe:()=>authObservers.delete(fn)}}};
  }}}),getCurrentSupporterIdentity:async()=>person,verifySupporterEmailOtp:async()=>{calls.push('verify');return person;},
    requestSupporterEmailOtp:async()=>{calls.push('send');},ensureSupporterOtpSession:async()=>{},...authOverrides};
  const backend={reviewTrialCampaign:async()=>({revision:completion,principal:person.id,expires:Date.now()+60000,signature:'test-review'}),getOnboardingOtpPolicy:async()=>policy,issueOnboardingEmailProof:async()=>{calls.push('proof');return'proof';},
    requestCommunicationOtp:async()=>({challengeId:'challenge',resendAfterSeconds:30}),verifyCommunicationOtp:async()=>({verificationMethod:'phone_otp',phoneOwnershipVerified:true,verificationToken:'phone-proof'}),
    subscribeWorkspaceEditingContextInvalidation(fn){listeners.add(fn);return()=>listeners.delete(fn);},...backendOverrides};
  const jsx=(type,props)=>({type,props:props??{}});
  const react={
    useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return[cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
    useRef(initial){const i=cursor++;return cells[i]??(cells[i]={current:initial});},
    useMemo(fn,deps){const i=cursor++;if(!cells[i])cells[i]=fn();return cells[i];},
    useEffect(fn,deps){const i=cursor++,old=cells[i];if(!old||deps.some((v,n)=>!Object.is(v,old.deps[n]))){cells[i]={deps,cleanup:old?.cleanup};effects.push(()=>{cells[i].cleanup?.();cells[i].cleanup=fn();});}}
  };
  react.useLayoutEffect=react.useEffect;react.Suspense='suspense';react.lazy=()=>'lazy-part';
  const context=vm.createContext({exports:{},Error,HTMLElement:class {},window:browser,document:{referrer:''},navigator:{language:'en-IN',maxTouchPoints:0,userAgent:'fixture'},URLSearchParams,
    require(name){
      if(name.endsWith('/IndiaAdministrativeHierarchy'))return {INDIA_STATE_AND_UNION_TERRITORY_NAMES:['Odisha']};
      if(name.endsWith('/trialAuthorities'))return offices;
      if(name.endsWith('/authority/copy'))return authorityCopy;if(name.endsWith('/authority/letter'))return authorityLetter;
      if(name.endsWith('/authority/keepTrialLetter'))return {keepTrialLetter:async(...args)=>{calls.push('letter');return keepLetter(...args);}};
      if(name.endsWith('/CampaignMedia'))return {CampaignMedia:'media',CampaignDownloads:'downloads'};
      if(name.endsWith('/mediaClient'))return {};
      if(name.endsWith('/PreviewModes'))return {PreviewModes:'modes'};
      if(name.endsWith('/TrialAiBrief'))return {TrialAiBrief:'ai-brief'};
      if(name.endsWith('/i18n/officialNames'))return officialNames;
      if(name.endsWith('/TrialTemplatePicker'))return {TrialTemplatePicker:'templates'};
      if(name.endsWith('/campaignStudioPublicPreview'))return {renderCampaignStudioPublicPreview:async()=>'<main>Preview</main>'};
      if(name==='./campaignBrief.css')return {};
      if(name==='react')return react;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
      if(name==='framer-motion')return{AnimatePresence:'animate',motion:new Proxy({},{get:(_,k)=>`motion.${k}`})};
      if(name==='lucide-react')return new Proxy({},{get:(_,k)=>k});
      if(name.includes('useTranslation'))return{useTranslation:()=>({t:k=>k,language:'en'})};
      if(name==='./civicInkCopy')return civicCopy;
      if(name==='./civicInkUtils')return civicUtils;if(name.endsWith('/countries'))return countries;
      if(name.includes('onboardingOperationScope'))return{createOnboardingOperationScope};
      if(name.includes('onboardingF03'))return foundation;if(name.includes('onboardingOtpPolicy'))return otpPolicy;
      if(name.endsWith('/backend'))return backend;if(name.includes('supporterAuth'))return auth;
      if(name.includes('utils/campaign'))return{getCampaignPublicUrl:(_o,c)=>`http://localhost:5173/c/${c.slug}`,getCampaignAdminUrl:(_o,c)=>`http://localhost:5173/admin/${c.slug}`};
      if(name.includes('utils/referrals'))return{downloadQrPosterSvg(){}};if(name.includes('utils/qr'))return{downloadQrPng(){}};
      if(name.includes('QrCodeGraphic'))return{QrCodeGraphic:'qr'};
      if (name.endsWith('/i18n/phrases')) return { here: x => x, tell: x => x, phrase: (_, x) => x };
      // VOICEUP_AI_PRESENTATION_BOUNDARY
      if(name==="../components/CampaignAIUpload")return {
        CampaignAIContext:{Provider:"campaign-ai-context"},
        CampaignAIUpload:"campaign-ai-upload"
      };
      // VOICEUP_GOAL_WORDS_BOUNDARY
      if(name==="../components/GoalNumberWords")return {
        __esModule:true,
        default:"goal-number-words",
        GoalNumberWords:"goal-number-words"
      };
      throw Error(`Unexpected dependency ${name}`);
    }});
  vm.runInContext(code,context);
  const close=()=>{open=false;};
  const complete=async p=>{calls.push('complete');return onComplete(p);};
  function render(){let tree;for(let i=0;i<6;i++){cursor=0;tree=context.exports.OnboardingWizard({open,onClose:close,onComplete:complete});if(!effects.length)return tree;for(const fn of effects.splice(0))fn();}throw Error('Unstable effects');}
  function nodes(){const result=[];function visit(n){if(Array.isArray(n))return n.forEach(visit);if(!n||typeof n!=='object')return;result.push(n);visit(n.props?.children);}visit(render());return result;}
  function action(name){const n=nodes().find(n=>n.props?.onClick?.name===name);assert.ok(n,`Missing ${name}`);return n;}
  // Existing lifecycle journeys include the creator's explicit approval after verification.
  async function approveIfReady(){
    const approve=nodes().find(n=>n.props?.onClick?.name==='confirmPublication');
    if(approve)await approve.props.onClick();
  }
  const api={calls,storage,tab,key,authEvent(user,event=user?'SIGNED_IN':'SIGNED_OUT'){
      for(const fn of [...authObservers])fn(event,user?{user}:null);render();
    },nodes,render,action,
    async ready(){render();await settle();render();},
    async brief(){const form=nodes().find(n=>n.type==='form');await form.props.onSubmit({preventDefault(){}});render();await approveIfReady();},
    async send(){await action('sendOtp').props.onClick();render();},
    code(value='12345678'){nodes().find(n=>n.type==='input'&&n.props.autoComplete==='one-time-code').props.onChange({target:{value}});render();},
    async verify(approve=true){await action('verifyOtp').props.onClick();if(approve)await approveIfReady();},
    setOpen(value){open=value;render();},
    invalidate(reason){for(const listener of [...listeners])listener(reason);render();},
    ticks(n){for(let i=0;i<n;i++){for(const fn of [...timers.values()])fn();render();}},
    success(){return nodes().some(n=>n.props?.className==='onboarding-success');}
  };
  return api;
}

test('lease invalidation cannot let an old finalizer release a new request',()=>{
  const s=createOnboardingOperationScope(),old=s.begin();assert.equal(s.begin(),null);s.invalidate();const current=s.begin();
  assert.equal(s.isCurrent(old),false);assert.equal(s.finish(old),false);assert.equal(s.begin(),null);assert.equal(s.finish(current),true);
});
test('double verification executes Auth and provisioning once',async()=>{
  const pending=deferred();const w=wizard({auth:{verifySupporterEmailOtp:async()=>{w.calls.push('verify');return pending.promise;}}});
  await w.ready();await w.brief();await w.send();w.code();
  const first=w.verify(),second=w.verify();await second;
  assert.equal(w.action('verifyOtp').props.disabled,true);assert.equal(w.calls.filter(x=>x==='verify').length,1);
  pending.resolve(person);await first;assert.equal(w.calls.filter(x=>x==='complete').length,1);assert.equal(w.success(),true);
});
test('closing and reopening discards a delayed send and cannot unlock a newer send',async()=>{
  const old=deferred(),current=deferred();let calls=0;
  const w=wizard({auth:{requestSupporterEmailOtp:async()=>++calls===1?old.promise:current.promise}});
  await w.ready();await w.brief();const first=w.action('sendOtp').props.onClick();
  w.setOpen(false);w.setOpen(true);await w.ready();await w.brief();const second=w.action('sendOtp').props.onClick();
  old.resolve();await first;assert.equal(w.action('sendOtp').props.disabled,true);
  current.resolve();await second;w.code();assert.equal(w.action('verifyOtp').props.disabled,false);
});
test('a delayed verification from a closed journey cannot issue proof or provision',async()=>{
  const pending=deferred();const w=wizard({auth:{verifySupporterEmailOtp:async()=>pending.promise}});
  await w.ready();await w.brief();await w.send();w.code();const verifying=w.verify();
  w.setOpen(false);w.setOpen(true);await w.ready();pending.resolve(person);await verifying;
  assert.equal(w.calls.includes('proof'),false);assert.equal(w.calls.includes('complete'),false);assert.equal(w.success(),false);
});
test('storage write denial does not turn a confirmed server result into failure',async()=>{
  const w=wizard({storageDenied:true});await w.ready();await w.brief();await w.send();w.code();await w.verify();
  assert.equal(w.success(),true);assert.equal(w.calls.filter(x=>x==='complete').length,1);
});
test('failed server callback remains recoverable through a fresh verification',async()=>{
  let attempts=0;const w=wizard({onComplete:async()=>{if(++attempts===1)throw Error('temporary server failure');return structuredClone(completion);}});
  await w.ready();await w.brief();await w.send();w.code();await w.verify();assert.equal(w.success(),false);
  await w.send();w.code();await w.verify();assert.equal(w.success(),true);assert.equal(attempts,2);
});
test('account switching during completion withholds success and recovery hints',async()=>{
  let identity=person;const w=wizard({auth:{getCurrentSupporterIdentity:async()=>identity},onComplete:async()=>{identity={...person,id:'other-account'};return structuredClone(completion);}});
  await w.ready();await w.brief();await w.send();w.code();await w.verify();
  assert.equal(w.success(),false);assert.equal(w.storage.has('voiceup-onboarding-session-v1'),false);
});
test('success is cleared when closed or when account/workspace authorization changes',async()=>{
  for(const reason of ['authentication_changed','workspace_selection_changed','close']){
    const w=wizard();await w.ready();await w.brief();await w.send();w.code();await w.verify();assert.equal(w.success(),true);
    if(reason==='close'){w.setOpen(false);w.setOpen(true);await w.ready();}else w.invalidate(reason);
    assert.equal(w.success(),false);assert.ok(w.nodes().some(n=>n.type==='form'));
  }
});
test('optional OTP retains authenticated identity and records no fabricated OTP timestamp',async()=>{
  let payload;const w=wizard({policy:{...otpPolicy.DEFAULT_ONBOARDING_OTP_POLICY,enabledChannels:['email'],operationalChannels:['email'],verificationRequired:false},onComplete:async p=>{payload=p;return structuredClone(completion);}});
  await w.ready();await w.brief();assert.equal(w.success(),true);assert.equal(payload.otpVerifiedAt,'');assert.equal(payload.otpVerificationToken,'');
  assert.equal(w.calls.includes('verify'),false);
});
test('optional verification does not falsely block a verified account when no OTP channel is operational',async()=>{
  const w=wizard({policy:{...otpPolicy.DEFAULT_ONBOARDING_OTP_POLICY,enabledChannels:[],operationalChannels:[],verificationRequired:false}});
  await w.ready();assert.equal(w.nodes().some(n=>n.props.role==='alert'),false);await w.brief();assert.equal(w.success(),true);assert.equal(w.calls.includes('send'),false);assert.equal(w.calls.includes('verify'),false);
});
test('optional verification retries failed provisioning from the brief without requesting an OTP',async()=>{
  let attempts=0;
  const w=wizard({
    policy:{...otpPolicy.DEFAULT_ONBOARDING_OTP_POLICY,enabledChannels:[],operationalChannels:[],verificationRequired:false},
    onComplete:async()=>{if(++attempts===1)throw Error('Workspace temporarily unavailable');return structuredClone(completion);}
  });
  await w.ready();
  await w.brief();
  assert.equal(w.success(),false);
  assert.ok(w.nodes().some(n=>n.props.role==='alert'&&n.props.children==='Workspace temporarily unavailable'));
  await w.brief();
  assert.equal(w.success(),true);
  assert.equal(attempts,2);
  assert.equal(w.calls.includes('send'),false);
  assert.equal(w.calls.includes('verify'),false);
});
test('SMS verification remains a single selected channel and requires ownership evidence',async()=>{
  for(const ownership of [true,false]){
    let verificationCalls=0;
    const w=wizard({policy:{...otpPolicy.DEFAULT_ONBOARDING_OTP_POLICY,enabledChannels:['sms'],operationalChannels:['sms'],defaultChannel:'sms',verificationRequired:true},
      backend:{verifyCommunicationOtp:async()=>{verificationCalls++;return{verificationMethod:ownership?'phone_otp':'screen',phoneOwnershipVerified:ownership,verificationToken:'phone-proof'};}}});
    await w.ready();w.nodes().find(n=>n.type==='input'&&n.props.inputMode==='tel').props.onChange({target:{value:'+919876543210'}});
    await w.brief();await w.send();w.code('123456');await w.verify();
    assert.equal(verificationCalls,1);assert.equal(w.success(),ownership);assert.equal(w.calls.includes('proof'),false);
    assert.equal(w.calls.includes('complete'),ownership);
  }
});
test('changing the draft invalidates an optional-verification operation before provisioning',async()=>{
  const pending=deferred();
  const w=wizard({policy:{...otpPolicy.DEFAULT_ONBOARDING_OTP_POLICY,enabledChannels:['email'],operationalChannels:['email'],verificationRequired:false},auth:{getCurrentSupporterIdentity:async()=>pending.promise}});
  await w.ready();const first=w.nodes().find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
  w.nodes().find(n=>n.type==='input'&&n.props.type==='email').props.onChange({target:{value:'different@example.test'}});
  pending.resolve(person);await first;assert.equal(w.calls.includes('complete'),false);assert.equal(w.success(),false);
});

test('Brief reports whether storage accepted or rejected the draft',async()=>{
  for(const storageDenied of [false,true]){
    const w=wizard({storageDenied});await w.ready();
    const status=w.nodes().find(n=>n.props?.role==='status' && n.type==='span');
    assert.ok(status);
    const text=JSON.stringify(status.props.children);
    assert.ok(text.includes(storageDenied?'Could not save draft':'Draft saved in this tab'));
    assert.ok(!text.includes(storageDenied?'Draft saved in this tab':'Could not save draft'));
  }
});

const nameField=w=>w.nodes().find(n=>n.props.id==='onboarding-campaign-name').props.value;
test('other accounts and guests cannot restore a prior owner or legacy browser draft',async()=>{
  for(const initialUser of [{id:'other'},null]){
    const w=wizard({initialUser});await w.ready();
    assert.equal(nameField(w),'');
    assert.equal(w.nodes().find(n=>n.props.type==='email').props.value,'');
    assert.equal(w.storage.get('voiceup-onboarding-draft-v1'),JSON.stringify(draft));
  }
});
test('draft survives token refresh but not account changes or sign out',async()=>{
  for(const next of [null,{id:'other'}]){
    const w=wizard();await w.ready();w.authEvent(person,'TOKEN_REFRESHED');
    assert.equal(nameField(w),draft.campaignName);
    w.authEvent(next);assert.equal(nameField(w),'');assert.equal(w.tab.has(w.key),false);
  }
});
test('guest draft reload and clear cancellation, confirmation and reopen',async()=>{
  for(const confirmClear of [true,false]){
    const w=wizard({confirmClear,initialUser:null,storedOwner:'guest'});await w.ready();
    assert.equal(nameField(w),draft.campaignName);
    // Asking changes nothing. Only the answer clears, and the browser's own blocking question is not used.
    w.action('askToClear').props.onClick();w.render();
    assert.equal(w.tab.has(w.key),true);assert.equal(nameField(w),draft.campaignName);
    assert.ok(w.nodes().some(n=>n.props.role==='alertdialog'));
    w.action(confirmClear?'clearBrief':'keepBrief').props.onClick();w.render();
    assert.equal(w.nodes().some(n=>n.props.role==='alertdialog'),false);
    assert.equal(w.tab.has(w.key),!confirmClear);
    w.setOpen(false);w.setOpen(true);await w.ready();
    assert.equal(nameField(w),confirmClear?'':draft.campaignName);
  }
});
test('failed clear warns and clears visible fields',async()=>{
  const w=wizard({storageDenied:true});await w.ready();w.action('askToClear').props.onClick();w.render();w.action('clearBrief').props.onClick();
  assert.equal(nameField(w),'');assert.ok(w.nodes().some(n=>n.props.role==='status'&&JSON.stringify(n.props.children).includes('Could not clear saved draft')));
});
test('matching OTP sign-in preserves active verification and clears the tab on success',async()=>{
  const w=wizard({initialUser:null,storedOwner:'guest',auth:{verifySupporterEmailOtp:async()=>{w.authEvent(person);return person;}}});
  await w.ready();await w.brief();await w.send();w.code();await w.verify();
  assert.equal(w.success(),true);assert.equal(w.tab.has(w.key),false);
});
test('unrelated sign-in during verification cancels provision and removes draft',async()=>{
  const w=wizard({initialUser:null,storedOwner:'guest',auth:{verifySupporterEmailOtp:async()=>{w.authEvent({id:'other',email:'other@example.test'});return person;}}});
  await w.ready();await w.brief();await w.send();w.code();await w.verify();
  assert.equal(w.calls.includes('complete'),false);assert.equal(nameField(w),'');assert.equal(w.tab.has(w.key),false);
});

test('verification alone cannot publish, editing discards approval and double confirmation commits once',async()=>{
  const w=wizard();await w.ready();await w.brief();await w.send();w.code();await w.verify(false);
  assert.equal(w.calls.includes('complete'),false);
  assert.equal(w.nodes().find(n=>n.type==='iframe').props.sandbox,'');
  w.action('goBack').props.onClick();
  assert.equal(w.nodes().some(n=>n.props.onClick?.name==='confirmPublication'),false);
  assert.equal(w.calls.includes('complete'),false);
  const v=wizard();await v.ready();await v.brief();await v.send();v.code();await v.verify(false);
  const publish=v.action('confirmPublication').props.onClick;
  await Promise.all([publish(),publish()]);
  assert.equal(v.calls.filter(x=>x==='complete').length,1);
  assert.equal(v.success(),true);
});

const chosenOffices={main:'od-chief-minister',also:['od-law-secretary'],cc:['od-governor'],custom:[]};
const keptLetter={id:'00000000-0000-4000-8000-000000000001',request:'00000000-0000-4000-8000-000000000002',locale:'or',subject:'ବିଷୟ',body:'ପତ୍ର'};
const authorityPart=w=>w.nodes().find(n=>n.type==='lazy-part'&&n.props.onChange);
test('chosen offices, place and letter return after a reload, and a tampered choice does not',async()=>{
  const w=wizard({kept:{trialState:'Odisha',authorityChoice:chosenOffices,letter:keptLetter}});await w.ready();
  assert.deepEqual(JSON.parse(JSON.stringify(authorityPart(w).props.choice)),chosenOffices);
  assert.equal(authorityPart(w).props.letter.subject,'ବିଷୟ');
  const bad=wizard({kept:{trialState:'Odisha',authorityChoice:{...chosenOffices,cc:['somebody-else']},letter:{...keptLetter,id:'x'}}});await bad.ready();
  assert.equal(authorityPart(bad).props.choice,undefined);assert.equal(authorityPart(bad).props.letter,undefined);
});
test('another state clears the offices of the old one, and the browser sends ids only',async()=>{
  let sent;const w=wizard({kept:{trialState:'Odisha',authorityChoice:chosenOffices,letter:keptLetter},backend:{reviewTrialCampaign:async d=>{sent=d;return{revision:completion,principal:person.id,expires:Date.now()+60000,signature:'s'};}}});
  await w.ready();await w.brief();await w.send();w.code();await w.verify(false);
  assert.deepEqual(JSON.parse(JSON.stringify(sent.authorityChoice)),chosenOffices);assert.equal(sent.letter,undefined,'a letter is no part of what is published');
  const v=wizard({kept:{trialState:'Odisha',authorityChoice:chosenOffices}});await v.ready();
  authorityPart(v).props.onChange({trialState:'Bihar'});v.render();assert.equal(authorityPart(v).props.choice,undefined);
});
test('the letter is kept once after creation, never in a restored trial, and a failure can be repeated without undoing the campaign',async()=>{
  const kept={trialState:'Odisha',authorityChoice:chosenOffices,letter:keptLetter};
  const go=async options=>{const w=wizard({kept,...options});await w.ready();await w.brief();await w.send();w.code();await w.verify();await settle();return w;};
  let seen;const a=await go({keepLetter:async(...args)=>{seen=args;}});assert.equal(a.success(),true);assert.equal(seen[0],'fixture-w');assert.equal(seen[2].request,keptLetter.request);
  assert.equal(a.calls.filter(x=>x==='letter').length,1);
  const b=await go({onComplete:async()=>({...structuredClone(completion),restored:true})});assert.equal(b.success(),true);assert.equal(b.calls.includes('letter'),false);
  let fail=true;const c=await go({keepLetter:async()=>{if(fail)throw Error('offline');}});assert.equal(c.success(),true);
  const alert=c.nodes().find(n=>n.props.className==='vu-trial-kept');assert.equal(alert.props.role,'alert');
  fail=false;const again=c.nodes().filter(n=>n.type==='button'&&n.props.children==='Try again').at(-1);again.props.onClick();await settle();
  assert.equal(c.nodes().find(n=>n.props.className==='vu-trial-kept').props.role,'status');
});
test('without an account service the brief is kept for this tab and comes back',async()=>{
  const broken={getSupporterAuthClient:()=>{throw Error('not configured');}};
  const w=wizard({auth:broken,storedOwner:'guest'});await w.ready();assert.equal(nameField(w),draft.campaignName);assert.equal(JSON.parse(w.tab.get(w.key)).owner,'guest');
  const other=wizard({auth:broken,storedOwner:'user:somebody'});await other.ready();assert.equal(nameField(other),'','the brief of a signed-in person is not shown');
});
test('a goal outside its limits is named, and zero participants stays zero',async()=>{
  const w=wizard();await w.ready();const goals=()=>w.nodes().filter(n=>n.type==='input'&&n.props.type==='number');
  goals()[1].props.onChange({target:{value:'0'}});w.render();assert.equal(goals()[1].props.value,0);assert.equal(goals()[1].props['aria-invalid'],undefined);
  goals()[0].props.onChange({target:{value:''}});w.render();assert.equal(goals()[0].props['aria-invalid'],true);assert.equal(goals()[0].props['aria-describedby'],'onboarding-error-goals');
});
