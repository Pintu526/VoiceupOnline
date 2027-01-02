// One list of offices with a part and an order, the same for a trial, a new campaign and an edited one.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { campaignLists, giveRole, moveOffice, readSelection, replaceOffice, roleOf, sameLists, sameOffice, selectedIds, selectionConcerns, selectionRoles, withParts } from "../src/authority/selection.ts";
import { recommendAuthorities, recommendedSelection } from "../src/authority/recommend.ts";
import { resolveTrialAuthorities, trialRulesFor } from "../src/campaignStudio/trialAuthorities.ts";
import { approveOfficeContacts, officesOfState, officeToAuthority, takeOfficeNews, withdrawOfficeContacts } from "../src/businessOs/officialOffices/officialOffices.ts";
import { updateAuthorityIntelligence } from "../src/businessOs/authorityIntelligence.ts";

const day = new Date("2027-01-02T00:00:00Z"), office = id => officeToAuthority(id, day), empty = { main: "", also: [], cc: [], later: [], parts: {} };
const roles = pairs => pairs.reduce((selection, [id, role]) => giveRole(selection, id, role), empty);
const full = roles([["od-chief-minister", "primary"], ["od-law-secretary", "supporting"], ["od-fisheries-animal-resources-development-secretary", "implementing"], ["od-governor", "information"], ["od-law-minister", "copy"], ["od-chief-secretary", "escalation"]]);

test("six parts, one for each office, and the whole selection returns after saving and opening again", () => {
  assert.deepEqual(selectedIds(full).map(id => roleOf(full, id)), ["primary", "supporting", "implementing", "information", "copy", "escalation"]);
  const campaign = { id: "cmp-1", ...campaignLists(full) }, rules = withParts(selectedIds(full).map(office), "cmp-1", full);
  const stored = JSON.parse(JSON.stringify({ campaign, rules })); // as the workspace keeps it
  assert.deepEqual(readSelection(stored.campaign, stored.rules), full);
  assert.equal(withParts(stored.rules, "cmp-1", full), stored.rules, "nothing changed, nothing is written");
  assert.deepEqual(readSelection({ ...campaign, id: "cmp-2" }, stored.rules).later, [], "another campaign has its own plan");
  for (const role of selectionRoles) assert.equal(roleOf(giveRole(full, "od-governor", role), "od-governor"), role);
  for (const id of selectedIds(full)) assert.equal(selectedIds(giveRole(full, id)).includes(id), false);
});
test("what the public page receives names nobody's next step", () => {
  const rules = withParts(selectedIds(full).map(office), "cmp-1", full);
  const projected = rules.map(({ intelligence: _private, ...rule }) => rule); // migration 20261213041000
  assert.doesNotMatch(JSON.stringify(projected), /escalation|"parts"|implementing/);
  assert.equal(JSON.stringify(campaignLists(full)).includes("od-chief-secretary"), false);
});
test("a campaign from before keeps its meaning", () => {
  const old = { id: "old", selectedAuthorityId: "a", secondaryAuthorityIds: ["b", "a", "b"], ccAuthorityIds: ["c", "b"] };
  assert.deepEqual(readSelection(old, []), { main: "a", also: ["b"], cc: ["c"], later: [], parts: {} });
  assert.deepEqual(readSelection({ id: "x", selectedAuthorityId: "" }, []), empty);
});
test("order, replacement and a new main office lose nobody", () => {
  const list = roles([["m", "primary"], ["a", "supporting"], ["b", "implementing"], ["c", "supporting"]]);
  assert.deepEqual(moveOffice(list, "c", -1).also, ["a", "c", "b"]); assert.deepEqual(moveOffice(list, "a", -1), list); assert.deepEqual(moveOffice(list, "c", 1), list); assert.deepEqual(moveOffice(list, "m", 1), list);
  const swapped = replaceOffice(list, "b", "z"); assert.deepEqual(swapped.also, ["a", "z", "c"]); assert.equal(roleOf(swapped, "z"), "implementing"); assert.equal(roleOf(swapped, "b"), undefined);
  assert.deepEqual(replaceOffice(list, "a", "c").also, ["c", "b"], "an office that was already there is not listed twice");
  assert.equal(replaceOffice(list, "m", "c").main, "c"); assert.deepEqual(replaceOffice(list, "nobody", "c"), list);
  const main = giveRole(list, "c", "primary"); assert.equal(main.main, "c"); assert.deepEqual(main.also, ["m", "a", "b"]);
  for (const selection of [swapped, main]) assert.equal(new Set(selectedIds(selection)).size, selectedIds(selection).length);
  const input = structuredClone(list); moveOffice(list, "c", -1); giveRole(list, "a", "copy"); replaceOffice(list, "a", "y"); assert.deepEqual(list, input, "the old selection is never changed");
});
test("the plan of a campaign survives every later change of the office's details", () => {
  const [rule] = withParts([office("od-chief-secretary")], "c", roles([["od-chief-secretary", "escalation"]])), parts = rule.intelligence.parts;
  const later = new Date("2027-02-01T00:00:00Z");
  assert.deepEqual(approveOfficeContacts(rule, later).intelligence.parts, parts); assert.deepEqual(withdrawOfficeContacts(approveOfficeContacts(rule, later)).intelligence.parts, parts); assert.deepEqual(takeOfficeNews(rule, later).intelligence.parts, parts);
  const other = updateAuthorityIntelligence(rule, { officeholder: { value: "Somebody Else" } }, later);
  assert.deepEqual(other.intelligence.parts, parts); assert.equal(other.intelligence.officeholderHistory.length, rule.intelligence.details.officeholder ? 1 : 0);
});
test("the same office typed again is recognised, a different one is not", () => {
  const known = officesOfState("Odisha").map(item => office(item.id));
  const same = (name, rest = {}) => sameOffice(known, { name, ...rest })?.id;
  assert.equal(same("chief minister", { department: known.find(rule => rule.id === "od-chief-minister").department }), "od-chief-minister");
  assert.equal(same(known.find(rule => rule.id === "od-law-secretary").name.toUpperCase()), "od-law-secretary");
  const collector = known.find(rule => rule.district === "Puri"); assert.equal(same(`${collector.position}, Puri`), collector.id);
  assert.equal(same("State Gau Seva Commission"), undefined); assert.equal(same(""), undefined);
  assert.equal(sameOffice([{ id: "custom-1", name: "Block Office", position: "", department: "", district: "" }], { id: "custom-1", name: "Block office" }), undefined, "itself");
});
test("the check before publication names what is open and stops nothing", () => {
  const read = rule => ({ contact: rule.id === "stale" ? "reviewDue" : rule.id === "new" ? "toReview" : "approved", stale: false, sourced: rule.id !== "typed" });
  const rules = ["fine", "stale", "new", "typed"].map(id => ({ ...office("od-governor"), id })).concat({ ...office("od-collector-puri"), id: "far" });
  const at = (selection, campaign = { state: "Odisha", district: "Cuttack" }) => Object.fromEntries(selectionConcerns({ ...empty, ...selection }, rules, campaign, read).map(item => [item.concern, item.ids]));
  assert.deepEqual(at({ main: "fine" }), {}); assert.deepEqual(at({}), { noMain: [] });
  assert.deepEqual(at({ main: "stale", also: ["new", "typed", "gone", "far"] }), { stale: ["stale"], notCompared: ["new"], typed: ["typed"], missing: ["gone"], elsewhere: ["far"] });
  assert.deepEqual(at({ main: "far" }, { state: "Odisha", district: "" }), {}, "a statewide campaign may write to any district");
});
test("the recommended selection carries out, informs and plans the next step as well", () => {
  const gaumata = { title: "Declare Gau Mata as Rajya Mata of Odisha", state: "Odisha", district: "", description: "Consider cattle protection legislation and humane cattle welfare." };
  const taken = recommendedSelection(recommendAuthorities(gaumata));
  assert.deepEqual(taken.implementing, ["od-fisheries-animal-resources-development-secretary"]); assert.deepEqual(taken.later, ["od-chief-secretary"]); assert.deepEqual(taken.cc, ["od-governor"]);
});
test("a trial sends the whole selection, and the server refuses a part that does not fit", () => {
  const choice = { ...full, custom: [] }, resolve = value => resolveTrialAuthorities("India", "Odisha", "", value, day);
  const found = resolve(choice); assert.deepEqual(found.later, ["od-chief-secretary"]);
  const rules = trialRulesFor("cmp-trial", found); assert.deepEqual(readSelection({ id: "cmp-trial", ...campaignLists(found) }, rules), full);
  assert.ok(resolve({ main: "od-chief-minister", also: [], cc: [], custom: [] }), "an earlier kept choice stays valid");
  for (const bad of [{ parts: { "od-governor": "implementing" } }, { parts: { "od-law-secretary": "king" } }, { parts: [] }, { later: "od-chief-secretary" }, { later: ["od-chief-minister"] }, { later: ["od-nobody"] }]) assert.equal(resolve({ ...choice, ...bad }), undefined, JSON.stringify(bad));
  assert.equal(resolve({ ...empty, custom: [], main: "parliament-od-pc-17" }).authorities[0].name, "Member of Parliament, Puri");
});
test("what a trial signs at the review is the same when it is created, although the campaign has a new id each time", () => {
  const found = resolveTrialAuthorities("India", "Odisha", "", { ...full, custom: [] }, day), source = fs.readFileSync("supabase/functions/voiceup-trial-onboarding/index.ts", "utf8");
  assert.equal(JSON.stringify(trialRulesFor("reviewed", found)), JSON.stringify(trialRulesFor("reviewed", resolveTrialAuthorities("India", "Odisha", "", { ...full, custom: [] }, day))));
  assert.notEqual(JSON.stringify(trialRulesFor("cmp-a", found)), JSON.stringify(trialRulesFor("cmp-b", found)), "why the signed offices need a fixed name");
  assert.match(source, /const revision = \{ authorities: trialRulesFor\("reviewed", chosen\)/);
});
test("saved and unsaved are told apart by what is sent, not by object", () => {
  const a = campaignLists(full); assert.ok(sameLists({ id: "1", ...a }, { id: "1", ...structuredClone(a) })); assert.ok(sameLists({ id: "1", selectedAuthorityId: "x" }, { id: "1", selectedAuthorityId: "x", secondaryAuthorityIds: [], ccAuthorityIds: [] }));
  assert.equal(sameLists({ id: "1", ...a }, { id: "1", ...campaignLists(moveOffice(roles([["a", "supporting"], ["b", "supporting"]]), "b", -1)) }), false);
});
test("the authority step can be reached from the menu, the dashboard, the command centre and the communication screens", () => {
  const shell = fs.readFileSync("src/layouts/AppShell.tsx", "utf8");
  assert.match(shell, /onClick=\{openAuthorities\}><Landmark \/>/); assert.equal(shell.match(/onOpenAuthorities=\{openAuthorities\}/g).length, 3);
  const studio = fs.readFileSync("src/pages/app/CampaignsTab.tsx", "utf8"); assert.match(studio, /authorityFocusKey > 0\) setActiveStep\(wizardSteps\.indexOf\("authorities"\)\)/); assert.match(studio, /<SelectionReview /);
});
