import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ROOT, PROJECT, closure, EDGE } from './f01-native.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const save=(n,x)=>fs.writeFileSync(path.join(here,n),JSON.stringify(x,null,2)+'\n');
for(const [tag,key] of [['PREFLIGHT','f01_preflight'],['CONTRACTS','f01_contracts'],['SAFETY','f01_safety']]){
  save(`LIVE-${tag}.json`,read(path.join(here,`LIVE-${tag}-RAW.json`)).rows[0][key]);
}
// Explicit trusted workspace, per-command only; no global Git configuration write.
const git=args=>{const x=spawnSync('git',['-c',`safe.directory=${ROOT}`,...args],{cwd:ROOT,encoding:'utf8',maxBuffer:4*1024*1024});if(x.status!==0)throw Error('Read-only Git check failed');return x.stdout.trim();};
const files=closure(ROOT,EDGE.map(n=>`supabase/functions/${n}/index.ts`));
const copies=[];
for(const file of Object.keys(files)){
  if(!files[file])throw Error(`Missing source dependency: ${file}`);
  const dest=path.join(here,'reviewed-current-source',file);fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(path.join(ROOT,file),dest);copies.push({file,sha256:hash(dest)});
}
save('SOURCE-MANIFEST.json',{capturedAt:new Date().toISOString(),head:git(['rev-parse','HEAD']),branch:git(['branch','--show-current']),files:copies});
const prior=read('C:/Users/debas/Documents/Codex/F01-RESUME-20261213/FINAL-SOURCE-MANIFEST.json');
const changed=prior.files.filter(f=>hash(path.join(ROOT,f.file))!==f.sha256);
save('F01-PRESERVATION.json',{checkedAt:new Date().toISOString(),comparedTo:'F01-RESUME-20261213/FINAL-SOURCE-MANIFEST.json',filesChecked:prior.files.length,changed:changed.map(x=>x.file),unchanged:changed.length===0,sourceWritesByThisTask:0});
const old=read(path.join(here,'reused-migration-reconciliation-manifest.json'));
const wanted=[
  '20261211140000_f03_onboarding_proof_governance.sql',
  '20261210100300_campaignos_cp2_delegated_access.sql',
  '20261210101200_campaignos_delegated_service_boundary.sql',
  '20261212010000_adm04_configuration_governance.sql',
  '20261212020000_adm04_adm07_governance_extensions.sql',
  '20261212030000_security_and_governance_remediation.sql',
  '20261212040000_r14_r17_and_residual_security_closure.sql'
];
const inventory=wanted.map(file=>{
  const original=path.join(ROOT,'supabase/migrations',file);
  const entry=old.migrations.find(x=>x.file===file);
  const sha256=hash(original);
  if(file.includes('_f03_')){
    const dest=path.join(here,'proposed',file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(original,dest);
  }
  return {file,sha256,previousCP4SHA256:entry?.sha256??null,unchangedSinceCP4:entry?sha256===entry.sha256.toLowerCase():null,
    nativeExecution:'NOT EXECUTED',executionApproved:false,classification:file.includes('_f03_')?'bounded existing F03 candidate; review copy, not a new migration':'dependency reference; complete forward payload not independently reconciled here'};
});
save('MIGRATION-INVENTORY.json',{project:PROJECT,createdAt:new Date().toISOString(),files:inventory,noHistoricalMigrationEdits:true,bulkExecutionPermitted:false});
const scenarios=[
  ['N01','Schema and Edge compatibility','makePlan / compatibility','live read-only catalogs and per-function source bundles inspected; NOT READY'],
  ['N02','Synthetic isolation','fixtureEmail / workspaceId / fixtureSQL','native provisioning NOT RUN; safety guards unit-tested'],
  ['N03','Restoration and exact ownership preservation','restoration-preserves-exact-state-and-ownership','NOT RUN'],
  ['N04','Cross-account authorization and role assignment','cross-account-edge-and-rls-isolation / unauthorized-write-role-escalation-and-proof-mint-denied','NOT RUN'],
  ['N05','Concurrent proof redemption','concurrent-single-proof-consumption','NOT RUN'],
  ['N06','Concurrent workspace creation and duplicate prevention','concurrent-creation','NOT RUN'],
  ['N07','Interrupted creation/provenance','interrupted-creation-provenance-recovery / recover','NOT RUN'],
  ['N08','Revoked access and reactivation denial','revoked-membership-cannot-load-or-reactivate','NOT RUN'],
  ['N09','Expiry, customer session revocation and stale native Auth token','expired-customer-session-denied / revoked-customer-session-denied / stale-native-session-denied','NOT RUN'],
  ['N10','Scoped cleanup preserving permanent identity','retire / fixtureSQL','NOT RUN; physical removal prohibited by live guard; retention approval required']
];
save('TRACEABILITY.json',{nativeCertification:'BLOCKED / NOT RUN',harnessSafetyCertification:'See harness-tests.log; not native workflow certification',scenarios:scenarios.map(([id,requirement,executable,status])=>({id,requirement,executable,status})),pending:['CP4 object-equivalent forward dependency payloads','Separate DEV schema and Edge deployment approval','Separate synthetic fixture mutation and permanent retention approval','Adequate available physical memory','Native browser acceptance after API/database gate']});
const status=git(['status','--porcelain=v1','--untracked-files=all']);
save('CHECKPOINT.json',{capturedAt:new Date().toISOString(),project:PROJECT,head:git(['rev-parse','HEAD']),branch:git(['branch','--show-current']),gitDetailedEntries:status?status.split('\n').length:0,taskSourceWrites:0,remoteApplicationWrites:0,remoteMigrations:0,fixturesCreated:0,deployments:0,productionAccess:false,planFile:'PLAN.json',nativeCertification:'NOT RUN',nextExactTask:'Obtain independently reconciled CP4 forward payloads for the listed missing contracts. Review/authorize schema and three Edge updates separately. Refresh read-only plan; then seek exact fixture/retention approval. Do not start native run while memory is critical.'});
console.log(JSON.stringify({sourceFiles:copies.length,priorF01FilesUnchanged:changed.length===0,migrationReferences:inventory.length}));
