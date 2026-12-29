// The rules around the Odisha MLA records: what is kept with a signature, who is asked, and what the organiser hands in.
import test from "node:test";
import assert from "node:assert/strict";
import { ODISHA_ASSEMBLY_CONSTITUENCIES as all, ODISHA_BLOCK_CONSTITUENCY_MAPPINGS as blocks, constituencyToAuthorityRule, resolveConstituenciesForLocation as at } from "../src/businessOs/electoral/electoralAuthorityResolver.ts";
import { buildIndividualAppealLetter } from "../src/businessOs/individualAppeal.ts";
import { ODISHA_TOWN_CONSTITUENCIES as towns } from "../src/businessOs/electoral/odishaTownConstituencies.ts";
import { addressesOwnMla, authorityOfSigner, getAppealAuthority, getAuthorityOptionsForCampaign, getSignerSelectedAuthority, resolveElectoralAuthoritiesForSigner } from "../src/utils/authority.ts";

const campaign = { id: "c", category: "Civic", state: "Odisha", district: "", block: "", panchayat: "", authorityTargetLevel: "district", authoritySelectionMode: "public_choice", selectedAuthorityId: "" };
const rules = all.map((record) => constituencyToAuthorityRule(record, "Civic")), id = (no) => `electoral-od-ac-${String(no).padStart(3, "0")}`;
const numbers = (found) => found.candidates.map((c) => c.acNo).sort((a, b) => a - b);

test("a signature keeps the MLA that the signer was shown, never the first of the list", () => {
  assert.equal(getSignerSelectedAuthority(campaign, "", rules, { district: "Nuapada", block: "Komna" }).id, id(71));
  assert.equal(getSignerSelectedAuthority(campaign, "", rules, { district: "Koraput", block: "Kotpad" }).id, id(142));
  // Where the place allows several, or no place is known, nothing is filled in for the signer.
  for (const place of [{ district: "Bargarh", block: "Barpali" }, { district: "Khordha" }, {}]) assert.deepEqual(getSignerSelectedAuthority(campaign, "", rules, place), { id: "", name: "" });
  assert.equal(getSignerSelectedAuthority(campaign, id(3), rules, { district: "Bargarh", block: "Barpali" }).id, id(3));
});

test("a choice that belongs to another district is not kept", () => {
  assert.equal(getSignerSelectedAuthority(campaign, id(1), rules, { district: "Nuapada", block: "Komna" }).id, id(71));
  assert.equal(getSignerSelectedAuthority(campaign, id(1), rules, { district: "Khordha" }).id, "");
  // Verified single-constituency block (Komna -> OD-AC-071) overrides stale same-district selection (OD-AC-072).
  assert.equal(getSignerSelectedAuthority(campaign, id(72), rules, { district: "Nuapada", block: "Komna" }).id, id(71));
});

test("every one of the 314 blocks and every town leads to an MLA or to a question", () => {
  for (const block of blocks) {
    const found = resolveElectoralAuthoritiesForSigner(campaign, rules, { district: block.lgdDistrictName, block: block.blockName });
    for (const link of block.constituencies) assert.ok(found.options.some((o) => o.id === id(link.acNo)), `${block.blockName} ${link.acNo}`);
    assert.equal(Boolean(found.chosen), !found.requiresExplicitSelection, block.blockName);
    if (found.options.length > 1) assert.equal(found.chosen, undefined, block.blockName);
  }
  for (const town of towns) for (const kind of ["Municipal Corporation", "Municipality", "NAC", "Local Body", "(M)", "(NAC)", "(MC)", "(M.Corp)"])
  {
    const found = at({ state: "Odisha", district: town.district, block: `${town.town} ${kind}` });
    // Somebody from a town is always asked: the seats that contain it come first, every seat of the district stays open.
    assert.deepEqual([found.likely.map((c) => c.acNo).sort((x, y) => x - y), found.requiresExplicitSelection, found.resolved], [town.acNos, true, null], town.town);
    assert.ok(town.acNos.every((no) => numbers(found).includes(no)), town.town);
    const shown = resolveElectoralAuthoritiesForSigner(campaign, rules, { district: town.district, block: `${town.town} ${kind}` });
    assert.deepEqual([shown.options.map((o) => o.id).sort(), shown.chosen], [town.acNos.map(id).sort(), undefined], town.town);
  }
});

test("the four constituencies that are only a city can be reached", () => {
  assert.ok(numbers(at({ state: "Odisha", district: "Khordha", block: "Bhubaneswar" })).includes(112));
  assert.deepEqual(at({ state: "Odisha", district: "Khordha", block: "Bhubaneswar Municipal Corporation" }).likely.map((c) => c.acNo), [112, 113, 114]);
  assert.ok(numbers(at({ state: "Odisha", district: "Cuttack", block: "Cuttack Municipal Corporation" })).includes(90));
  assert.ok(numbers(at({ state: "Odisha", district: "Ganjam", block: "Berhampur Municipal Corporation" })).includes(133));
  assert.deepEqual(numbers(at({ state: "Odisha", district: "Sambalpur", block: "Sambalpur" })), [17]);
  const reached = new Set([...blocks.flatMap((b) => b.constituencies.map((c) => c.acNo)), ...towns.flatMap((t) => t.acNos)]);
  assert.equal(reached.size, 147);
});

test("the towns agree with the official extents and the districts of their constituencies", () => {
  for (const town of towns) for (const no of town.acNos) assert.equal(all.find((c) => c.acNo === no).lgdDistrictId, town.lgdDistrictId, town.town);
});

test("a block name that two districts share counts only in its own district", () => {
  assert.deepEqual(numbers(at({ state: "Odisha", district: "Rayagada", block: "Rayagada" })), [140]);
  assert.ok(!numbers(at({ state: "Odisha", district: "Gajapati", block: "Rayagada" })).includes(140));
  assert.equal(at({ state: "Odisha", block: "Rayagada" }).resolved, null);
  assert.equal(at({ state: "Odisha", district: "Nowhere", block: "Paikmal" }).resolved, null);
});

test("offices that are not MLAs keep the rule they always had", () => {
  const office = { id: "o", name: "Collector", category: "Civic", level: "district", state: "Odisha", district: "Puri", confidence: 1 };
  assert.deepEqual(getAuthorityOptionsForCampaign(campaign, [office]), []);
  assert.deepEqual(getAuthorityOptionsForCampaign({ ...campaign, district: "Puri" }, [office]), [office]);
  const choice = { ...campaign, district: "Puri" }, second = { ...office, id: "p", name: "Second" };
  assert.equal(getSignerSelectedAuthority(choice, "", [office, second]).id, "o");
  assert.equal(getSignerSelectedAuthority(choice, "gone", [office, second]).id, "");
});

test("the campaign as a whole is not addressed to one MLA out of many", () => {
  assert.equal(addressesOwnMla(campaign, rules), true);
  assert.equal(getAppealAuthority(campaign, rules).id, "electoral-own-mla");
  assert.equal(getAppealAuthority({ ...campaign, authoritySelectionMode: "admin_enforced", selectedAuthorityId: id(71) }, rules).id, id(71));
});

test("a paper signature gets its MLA from its place, or none", () => {
  const signer = (more) => ({ selectedAuthorityId: "", district: "", block: "", ...more });
  assert.equal(authorityOfSigner(campaign, signer({ district: "Nuapada", block: "Komna" }), rules, undefined).id, id(71));
  assert.equal(authorityOfSigner(campaign, signer({ district: "Bargarh", block: "Barpali" }), rules, undefined), undefined);
  assert.equal(authorityOfSigner(campaign, signer({}), rules, undefined), undefined);
  assert.equal(authorityOfSigner(campaign, signer({ selectedAuthorityId: id(9), district: "Bargarh" }), rules, undefined).id, id(9));
});

test("constituency names are complete and the reserved seats add up to the delimitation order", () => {
  for (const c of all) assert.doesNotMatch(c.constituencyName, /[-,\s]$/, String(c.acNo));
  assert.deepEqual([91, 103, 114, 139].map((no) => all.find((c) => c.acNo === no).constituencyName), ["Choudwar-Cuttack", "Balikuda-Erasama", "Ekamra-Bhubaneswar", "Bissam Cuttack"]);
  assert.equal(all.filter((c) => c.reservation === "SC").length, 24); assert.equal(all.filter((c) => c.reservation === "ST").length, 33);
});

test("a personal letter names the MLA, the constituency and the Assembly once each", () => {
  const letter = buildIndividualAppealLetter({ recipient: rules[70], campaignTitle: "T", appeal: "A" }).split("\n");
  assert.deepEqual(letter.slice(0, 3), ["Shri Jay Dholakia — MLA, Nuapada", "Odisha Legislative Assembly", rules[70].address]);
  assert.deepEqual(buildIndividualAppealLetter({ recipient: { name: "Collector", position: "District Collector", department: "Administration" }, campaignTitle: "T", appeal: "A" }).split("\n").slice(0, 3), ["Collector", "District Collector", "Administration"]);
});
