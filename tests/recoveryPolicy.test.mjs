import test from "node:test";
import assert from "node:assert/strict";
import { recoveryCheck, receiptHash } from "../scripts/release-guard/recovery.mjs";

const at = n => new Date(1700000000000 + n*1000).toISOString();
const keys = ["encryptedManifest","keyRecovery","isolatedRestore","dataAndLedger",
  "permissionsAndIsolation","objectRecovery","runtimeRollback","postCaptureActivityGuard",
  "writeFence","liveContinuity","operatorAuthority","rollbackDecision"];
const extra = ["independentCopy","keyContinuity","rpoRtoDrill","effectiveAccessParity","cutoverAndFailback","independentReview"];
const context = {environment:"development",target:"local-project",scope:"database+edge",commit:"a".repeat(40)};
function make() {
  return {...context,version:1,operator:"backup custodian",method:"encrypted logical",
    capturedAt:at(1),verifiedAt:at(2),frozenAt:at(0),reviewedAt:at(3),expiresAt:at(5),
    writersPaused:true,deliveryPaused:true,driftDetected:false,residualRisks:[],unresolvedCriticalRisks:0,
    evidence:Object.fromEntries(keys.map(k=>[k,receiptHash(k)]))};
}
const run = (r,overrides={}) => recoveryCheck(r,{...context,phase:"window",expectedSha256:receiptHash(r),...overrides},Date.parse(at(4))).ok;
test("Independent Development recovery needs no provider, plan or hosted backup",()=>{
  const r=make();
  assert.ok(run(r));
  for(const k of keys){const x=make();delete x.evidence[k];assert.equal(run(x),false,k);}
});
test("A fresh rehearsal gives no authority to write",()=>{
  const r=make();r.writersPaused=false;delete r.frozenAt;
  assert.ok(run(r,{phase:"rehearsal"}));assert.equal(run(r),false);
});
test("Fail closed on substitution, drift, invalid time, active writers or unreviewed risks",()=>{
  for(const delta of [{capturedAt:at(-1)},{driftDetected:true},{deliveryPaused:false},{verifiedAt:at(7)},
    {reviewedAt:"bad"},{expiresAt:at(4)},{operator:" "},{unresolvedCriticalRisks:1},{scope:"other"},
    {commit:"b".repeat(40)},{environment:"production"},{target:"other"}]){
    assert.equal(run({...make(),...delta}),false,JSON.stringify(delta));
  }
  assert.equal(run(make(),{expectedSha256:"b".repeat(64)}),false);
  assert.equal(run(make(),{phase:"unknown"}),false);
});
test("Production enforces continuity and independent evidence",()=>{
  const r=make(),prod={environment:"production",target:"different-project"};
  Object.assign(r,prod);assert.equal(run(r,prod),false);
  for(const k of extra)r.evidence[k]=receiptHash(k);
  assert.ok(run(r,prod));
  for(const k of extra){const x=structuredClone(r);delete x.evidence[k];assert.equal(run(x,prod),false,k);}
});
