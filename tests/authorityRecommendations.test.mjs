// Which offices are recommended and why, and what a trial may choose. The Gau Mata campaign is a fixture here and nowhere in the product.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { authorityWordRows } from "../src/authority/copy.ts";
import { institutionLevelName, institutionLevelOf, institutionLevels, routingLevelOf } from "../src/authority/levels.ts";
import { letterFromCampaign, letterPage, readTrialLetter } from "../src/authority/letter.ts";
import { partWords, recommendAuthorities, recommendedSelection } from "../src/authority/recommend.ts";
import { resolveTrialAuthorities, trialChoiceLimit, trialDistricts } from "../src/campaignStudio/trialAuthorities.ts";
import { ODISHA_ASSEMBLY_CONSTITUENCIES, constituencyToAuthorityId } from "../src/businessOs/electoral/electoralAuthorityResolver.ts";
import { contactState } from "../src/businessOs/officialOffices/officialOffices.ts";
import { getAppealAuthority, getSignerSelectedAuthority } from "../src/utils/authority.ts";

const day = new Date("2027-01-02T00:00:00Z");
const gaumata = { title: "Declare Gau Mata as Rajya Mata of Odisha", state: "Odisha", district: "",
  description: "Request recognition of Gau Mata as Rajya Mata of Odisha, consider appropriate cattle protection legislation through the constitutional legislative process and strengthen humane cattle protection and welfare arrangements." };
const FARD = "od-fisheries-animal-resources-development", part = (items, name) => items.filter(item => item.part === name).map(item => item.office.id);

test("a statewide declaration with a law gets the deciding, policy, implementing, escalation and copy offices, each with its reason", () => {
  const items = recommendAuthorities(gaumata);
  assert.deepEqual(part(items, "decision"), ["od-chief-minister"]);
  for (const id of ["od-law-minister", "od-law-secretary", "od-parliamentary-affairs-minister", `${FARD}-minister`]) assert.ok(part(items, "policy").includes(id), id);
  assert.deepEqual(part(items, "implementing"), [`${FARD}-secretary`]);
  assert.deepEqual(part(items, "escalation"), ["od-chief-secretary"]);
  assert.deepEqual(part(items, "copy"), ["od-governor"]);
  for (const item of items) { assert.ok(item.because.length || item.part === "copy", item.office.id); assert.match(item.office.source, /^https:\/\/(?:[a-z]+\.)?odisha\.gov\.in\//); assert.equal(item.office.district, undefined, "statewide needs no district"); }
  assert.deepEqual(recommendAuthorities(gaumata), items, "the same words give the same answer");
  assert.equal(recommendedSelection(items).main, "od-chief-minister");
});
test("the recommendation follows the subject, not one campaign", () => {
  const school = recommendAuthorities({ title: "Repair the school roof", description: "Children sit in the rain", state: "Odisha", district: "" });
  assert.match(part(school, "decision")[0], /^od-school/); assert.deepEqual(part(school, "copy"), [], "no law, no Governor");
  const road = recommendAuthorities({ title: "Repair our village road", description: "", state: "Odisha", district: "Cuttack" });
  assert.deepEqual(part(road, "decision"), ["od-collector-cuttack"]);
  assert.deepEqual(recommendAuthorities({ ...gaumata, state: "Bihar" }), [], "nothing is invented where no register is held");
  assert.deepEqual(recommendAuthorities({ title: "x", description: "", state: "Odisha", district: "" }), []);
  for (const file of fs.readdirSync("src/authority")) assert.doesNotMatch(fs.readFileSync(`src/authority/${file}`, "utf8"), /gau ?mata|rajya mata|gomata seva/i, file);
});

const choice = { main: "od-chief-minister", also: [`${FARD}-minister`, `${FARD}-secretary`, "od-law-secretary"], cc: ["od-governor"], custom: [] };
const resolve = (value, state = "Odisha", district = "", country = "India") => resolveTrialAuthorities(country, state, district, value, day);
test("the server reads every detail of a chosen office itself and leaves contacts unapproved", () => {
  const found = resolve({ ...choice, email: "x@y.in", authorities: [{ id: "od-chief-minister", email: "forged@example.org" }] });
  assert.deepEqual([found.main, found.also, found.cc, found.level], [choice.main, choice.also, choice.cc, "state"]);
  assert.equal(found.authorities.length, 5);
  for (const rule of found.authorities) { assert.deepEqual([rule.email, rule.phone, rule.address], ["", "", ""]); assert.equal(contactState(rule, day), rule.id === `${FARD}-minister` ? "none" : "toReview", rule.id); assert.ok(rule.intelligence.details.designation.evidence.sourceUrl); }
  assert.doesNotMatch(JSON.stringify(found), /forged|x@y/);
});
test("a choice that does not fit is refused as a whole", () => {
  for (const [name, bad] of Object.entries({
    unknown: { ...choice, cc: ["od-nobody"] }, twice: { ...choice, cc: ["od-chief-minister"] }, notText: { ...choice, also: [1] }, notList: { ...choice, also: "od-governor" },
    many: { ...choice, also: trialDistricts("Odisha").slice(0, trialChoiceLimit + 1).map(name => `od-collector-${name.toLowerCase()}`) }, unregistered: { ...choice, cc: ["custom-not-there"] }
  })) assert.equal(resolve(bad), undefined, name);
  assert.equal(resolve(choice, "Bihar"), undefined); assert.equal(resolve(choice, "Odisha", "Atlantis"), undefined); assert.equal(resolve(choice, "", "", "Nepal"), undefined);
  assert.equal(resolve({ main: "od-collector-cuttack" }, "Odisha", "Puri"), undefined, "another district's office");
  assert.equal(resolve({ main: "od-collector-cuttack" }, "Odisha", "Cuttack").level, "district");
  assert.deepEqual(resolve(undefined).authorities, []);
});
test("a typed office carries no contact, no source and no claim", () => {
  const own = { id: "custom-goseva-1", name: "State Gau Seva Commission", department: "", position: "Chairperson", kind: "statutory" };
  const found = resolve({ main: own.id, custom: [own] });
  assert.equal(found.authorities[0].institutionLevel, "statutory"); assert.equal(found.authorities[0].confidence, 0); assert.equal(found.authorities[0].intelligence, undefined);
  for (const wrong of [{ name: "Call 98765 43210" }, { name: "a@b.in" }, { name: "https://x.in" }, { name: " " }, { kind: "galactic" }, { id: "od-governor" }, { name: "x".repeat(201) }]) assert.equal(resolve({ main: "", custom: [{ ...own, ...wrong }] }), undefined, JSON.stringify(wrong).slice(0, 60));
});
test("an elected representative is offered by constituency code only, without unapproved contacts", () => {
  const seat = ODISHA_ASSEMBLY_CONSTITUENCIES.find(item => item.officialEmail), id = constituencyToAuthorityId(seat);
  const found = resolve({ main: id }, "Odisha", seat.lgdDistrictName);
  assert.equal(found.authorities[0].constituencyCode, seat.acCode); assert.equal(found.authorities[0].email, ""); assert.equal(found.level, "district");
  assert.equal(resolve({ main: id }, "Bihar"), undefined);
});
test("where a supporter lives changes neither the scope of a statewide campaign nor its office", () => {
  const { authorities, level } = resolve(choice);
  const campaign = { title: gaumata.title, category: "Environment", country: "India", state: "Odisha", district: "", geographyMode: "global", authorityTargetLevel: level, authoritySelectionMode: "admin_enforced", selectedAuthorityId: "od-chief-minister" };
  const before = structuredClone(campaign);
  for (const place of [{ district: "Puri" }, { district: "Koraput", block: "Koraput" }, {}]) assert.equal(getSignerSelectedAuthority(campaign, "", authorities, place).id, "od-chief-minister");
  assert.equal(getAppealAuthority(campaign, authorities).id, "od-chief-minister"); assert.deepEqual(campaign, before);
});

test("fifteen kinds of institution have a name in each language and a routing level", () => {
  assert.equal(institutionLevels.length, 15);
  for (const level of institutionLevels) { assert.equal(new Set(["en", "hi", "or"].map(lang => institutionLevelName(level, lang))).size, 3); assert.ok(["district", "state", "country"].includes(routingLevelOf(level, { state: "Odisha" }))); }
  const kinds = resolve({ main: "od-chief-minister", also: ["od-law-secretary", "od-collector-puri"] }).authorities.map(institutionLevelOf);
  assert.deepEqual(kinds, ["state", "department", "district"]);
});
test("the words of the feature are complete in Hindi and Odia", () => {
  const rows = [...Object.entries(authorityWordRows), ...Object.entries(partWords).flatMap(([name, langs]) => ["title", "why"].map(key => [`${name}.${key}`, [langs.en[key], langs.hi[key], langs.or[key]]]))];
  for (const [key, [en, hi, or]] of rows) { assert.ok(en, key); assert.match(hi, /[\u0900-\u097f]/, key); assert.match(or, /[\u0b00-\u0b7f]/, key); assert.doesNotMatch(hi, /[\u0b00-\u0b7f]/, key); assert.doesNotMatch(or, /[\u0900-\u0963\u0966-\u097f]/, key); }
});
test("a letter keeps its language, and its printed page runs nothing that somebody typed", () => {
  const letter = letterFromCampaign({ title: gaumata.title, goal: gaumata.description, organisation: "Gomata Seva Forum" }, "or");
  assert.equal(letter.subject, gaumata.title); assert.match(letter.body, /[\u0b00-\u0b7f]/); assert.match(letter.body, /Gomata Seva Forum/);
  const page = letterPage({ locale: "hi", date: "2 जनवरी 2027", subject: "<img src=x onerror=alert(1)>", body: "a\n</div><script>1</script>", organisation: "O", to: ["Chief Minister"], copies: ["Governor"] });
  assert.doesNotMatch(page, /<script|<img/); assert.match(page, /lang="hi"/); assert.match(page, /सेवा में/);
  assert.equal(readTrialLetter({ id: "1", request: "2", locale: "en", subject: "", body: "" }), undefined);
});
test("the place search names the same districts and blocks as the LGD dataset without loading it", async () => {
  const { odishaLgdDataset } = await import("../src/businessOs/geography/OdishaLgdGenerated.ts"), { placeOfCodes, quickPlaces } = await import("../src/businessOs/officialOffices/quickPlaces.ts");
  const { ODISHA_BLOCK_CONSTITUENCY_MAPPINGS } = await import("../src/businessOs/electoral/electoralAuthorityResolver.ts");
  const districts = new Map(odishaLgdDataset.nodes.filter((n) => n.level === "district" && n.active).map((n) => [n.id, n.name]));
  const blocks = odishaLgdDataset.nodes.filter((n) => n.level === "block" && n.active).map((n) => `${n.ancestorIds.map((id) => districts.get(id)).find(Boolean)}|${n.name}`).sort();
  assert.deepEqual(ODISHA_BLOCK_CONSTITUENCY_MAPPINGS.map((b) => `${b.lgdDistrictName}|${b.blockName}`).sort(), blocks);
  for (const [id, name] of districts) assert.equal(placeOfCodes("21", "ODISHA", id.split("-").at(-1))?.name, name);
  assert.equal(placeOfCodes("21", "ODISHA", "99999"), undefined); assert.equal(placeOfCodes("10", "BIHAR", "1").kind, "state"); assert.equal(quickPlaces("cuttack")[0].name, "Cuttack");
  // Nothing that /start opens may reach the dataset, not even through a second file.
  const seen = new Set(), resolve = (from, name) => { const at = new URL(name, from); return [at, new URL(at + ".ts"), new URL(at + ".tsx"), new URL(at + "/index.ts")].find((u) => fs.existsSync(u) && fs.statSync(u).isFile()); };
  (function walk(file) { if (!file || seen.has(file.href)) return; seen.add(file.href); if (!/\.tsx?$/.test(file.pathname)) return; for (const [, name] of fs.readFileSync(file, "utf8").matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?["'](\.[^"']+)["']/gm)) walk(resolve(file, name)); })(new URL("../src/authority/TrialAuthorities.tsx", import.meta.url));
  assert.ok(seen.size > 15); assert.equal([...seen].some((file) => /OdishaLgdGenerated|src\/geography\.ts/.test(file)), false);
});
