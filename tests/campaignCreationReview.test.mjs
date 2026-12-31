import test from "node:test";
import assert from "node:assert/strict";
import { campaignTemplates } from "../src/campaignTemplates.ts";
import { matchingTemplates, templateBrief } from "../src/campaignStudio/templateBrief.ts";
import { validTrialTargets, reviewSignature } from "../supabase/functions/_shared/trialReview.ts";
import { readFileSync } from "node:fs";

const draft = { country:"India", trialState:"Odisha", supporterGoal:1000000, activeParticipantGoal:100000, language:"English", otpChannel:"email", email:"example@example.invalid" };
const revision = { campaign:{title:"Declare Gau Mata as Rajya Mata of Odisha",goal:1000000,activeParticipantGoal:100000,state:"Odisha"},organization:{name:"Gomata Seva Forum"} };
test("shared template selection leaves authority, campaign identity and quota decisions separate", () => {
  const choices = matchingTemplates(campaignTemplates, "Animal Welfare", "  COW PROTECTION ");
  const t = choices.find(t => t.id === "animal-welfare-cow-protection");
  assert.ok(t);
  assert.deepEqual(templateBrief(t), { title:t.campaignTitle, description:t.summary, category:t.suggestedCategory });
  assert.equal(matchingTemplates(campaignTemplates,"Utilities","Cow Protection").length,0);
  assert.equal(matchingTemplates(campaignTemplates,"All","").length,campaignTemplates.length);
});
test("state scope and trial goals are explicit and validated independently of a legislative year", () => {
  assert.ok(validTrialTargets(draft));
  for(const delta of [{country:"Canada"},{trialState:"Atlantis"},{supporterGoal:"100"},{supporterGoal:0},{activeParticipantGoal:1.5},{activeParticipantGoal:-1}])
    assert.equal(validTrialTargets({...draft,...delta}),false);
  assert.ok(validTrialTargets({...draft,trialState:""}));
});
test("an approved revision cannot be reused for another principal, contact, scope, target, organization or changed content",async()=>{
  const key = crypto.randomUUID();
  const expires = Date.now()+60000;
  const sign = (who, d, r, until, mac) => reviewSignature(key,who,d,r,until,mac);
  const token = await sign("a",draft,revision,expires);
  assert.equal(await sign("a",draft,revision,expires,token),true);
  assert.equal(await sign("b",draft,revision,expires,token),false);
  assert.equal(await sign("a",{...draft,email:"b@example.invalid"},revision,expires,token),false);
  for(const patch of [{state:""},{title:"edited"},{goal:2024},{activeParticipantGoal:1},{heroImage:"changed"}])
    assert.equal(await sign("a",draft,{...revision,campaign:{...revision.campaign,...patch}},expires,token),false);
  assert.equal(await sign("a",draft,{...revision,organization:{name:"Other"}},expires,token),false);
  assert.equal(await sign("a",draft,revision,expires+1,token),false);
  const expired = await sign("a",draft,revision,1);
  assert.equal(await sign("a",draft,revision,1,expired),false);
});
test("review precedes proof redemption and atomic persistence, which remain mandatory on publish",()=>{
  const edge=readFileSync(new URL("../supabase/functions/voiceup-trial-onboarding/index.ts",import.meta.url),"utf8");
  assert.match(edge,/if \(reviewing\)[\s\S]+return jsonResponse\(\{ revision, expires, signature[\s\S]+approval\?\.confirmed !== true[\s\S]+consumedProof[\s\S]+await commitWorkspaceStateAtomic/);
  assert.match(edge,/maxSignersAllowed: Math.min\(goal, 100\)/);
  assert.match(edge,/signerLocationRestrictionLevel: "none"/);
});

test("state office suggestions use the existing directory and never supply invented contact or constituency data",async()=>{
  const {trialOffices,trialOfficeRule}=await import("../src/campaignStudio/trialAuthorities.ts");
  const [choice]=trialOffices("India","Odisha","Cow Protection");
  assert.equal(choice.designation,"Chief Minister");
  assert.equal(choice.suggested,true);
  assert.equal(trialOfficeRule("India","",choice.id),undefined);
  assert.equal(trialOfficeRule("Nepal","Odisha",choice.id),undefined);
  const rule=trialOfficeRule("India","Odisha",choice.id);
  assert.equal(rule.level,"state");
  assert.equal(rule.email,"");
  assert.equal(rule.phone,"");
  assert.equal(rule.constituencyCode,undefined);
});
