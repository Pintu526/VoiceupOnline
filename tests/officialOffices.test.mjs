import { test } from "node:test";
import assert from "node:assert/strict";
import { odishaOffices, ODISHA_OFFICES_RETRIEVED_ON } from "../src/businessOs/officialOffices/odishaOffices.ts";
import {
  approveOfficeContacts, contactState, findOffice, officeHasNews, officesOfState, officeToAuthority, searchOffices, suggestOffices, takeOfficeNews, withdrawOfficeContacts
} from "../src/businessOs/officialOffices/officialOffices.ts";
import { quickPlaces } from "../src/businessOs/officialOffices/quickPlaces.ts";
import { odishaLgdDataset } from "../src/businessOs/geography/OdishaLgdGenerated.ts";
import { INDIA_STATE_AND_UNION_TERRITORY_NAMES } from "../src/businessOs/geography/IndiaAdministrativeHierarchy.ts";
import { trialOffices } from "../src/campaignStudio/trialAuthorities.ts";
import { officePlaceName, postName, stateName } from "../src/i18n/officialNames.ts";
import { constituencyToAuthorityRule, ODISHA_ASSEMBLY_CONSTITUENCIES } from "../src/businessOs/electoral/electoralAuthorityResolver.ts";
import { getAuthorityOptionsForCampaign } from "../src/utils/authority.ts";
import { getIndividualAppealAdditionalRecipients } from "../src/businessOs/individualAppeal.ts";
import { updateAuthorityIntelligence } from "../src/businessOs/authorityIntelligence.ts";

const day = new Date("2027-01-02T00:00:00Z");
const gaumata = { title: "Declare Gau Mata as Rajya Mata of Odisha", description: "Consideration of the proposed 2024 cattle protection legislation", state: "Odisha", district: "" };

test("every office names an official page, and only official contacts are kept", () => {
  assert.equal(new Set(odishaOffices.map(office => office.id)).size, odishaOffices.length);
  for (const office of odishaOffices) {
    for (const link of [office.source, office.holderSource, office.website].filter(Boolean)) assert.match(link, /^https:\/\/(?:[a-z]+\.)?odisha\.gov\.in\//, office.id);
    if (office.email) assert.match(office.email, /@(?:[a-z]+\.)?(?:nic|gov)\.in$/, office.id);
    // A landline has an area code that begins with 0. Ten digits that begin with 6 to 9 are somebody's mobile.
    if (office.phone) assert.match(office.phone, /^0\d{3,4}-\d{6,7}$/, office.id);
    const rule = officeToAuthority(office.id, day);
    for (const detail of Object.values(rule.intelligence.details)) assert.equal(detail.evidence.retrievedOn, ODISHA_OFFICES_RETRIEVED_ON);
  }
  const districts = odishaLgdDataset.nodes.filter(node => node.level === "district").map(node => node.name).sort();
  assert.deepEqual(odishaOffices.filter(office => office.district).map(office => office.district).sort(), districts);
  assert.equal(findOffice("od-collector-kendrapara").office.phone, undefined, "the page prints a mobile number there");
  assert.equal(findOffice("od-governor").office.holder, undefined, "a name that was not read stays missing");
});

test("an added office gives no contact to letters until somebody approves it, and loses it again on withdrawal", () => {
  const rule = officeToAuthority("od-chief-minister", day);
  assert.deepEqual([rule.email, rule.phone, rule.address, rule.submissionMethod, contactState(rule, day)], ["", "", "", "Physical office", "toReview"]);
  assert.equal(getIndividualAppealAdditionalRecipients([rule], [rule.id])[0].email, undefined);
  const approved = approveOfficeContacts(rule, day);
  assert.deepEqual([approved.email, approved.submissionMethod, contactState(approved, day)], ["cmo@nic.in", "Email", "approved"]);
  assert.equal(getIndividualAppealAdditionalRecipients([approved], [rule.id])[0].email, "cmo@nic.in");
  assert.equal(contactState(approved, new Date("2027-09-01T00:00:00Z")), "reviewDue");
  const withdrawn = withdrawOfficeContacts(approved);
  assert.deepEqual([withdrawn.email, withdrawn.phone, contactState(withdrawn, day)], ["", "", "toReview"]);
  assert.equal(contactState({ ...approved, email: "someone@example.org" }, day), "changed");
  assert.equal(contactState(officeToAuthority("od-commerce-transport-minister", day), day), "none");
  assert.throws(() => approveOfficeContacts(updateAuthorityIntelligence(rule, { email: { value: "typed@example.org" } }, day), day), /without_source/);
});

test("an MLA entry made earlier is shown as used without a comparison, and passes the same gate", () => {
  const member = constituencyToAuthorityRule(ODISHA_ASSEMBLY_CONSTITUENCIES.find(seat => seat.officialEmail && seat.officialPhone), "Any");
  assert.equal(contactState(member, day), "inUse");
  const waiting = withdrawOfficeContacts(member);
  assert.deepEqual([waiting.email, contactState(waiting, day), waiting.constituencyCode], ["", "toReview", member.constituencyCode]);
  const approved = approveOfficeContacts(waiting, day);
  assert.deepEqual([approved.email, approved.phone, approved.address], [member.email, member.phone, member.address]);
});

test("a new officeholder keeps the old one as history and asks for a new comparison of changed contacts", () => {
  const old = { sourceUrl: "https://odisha.gov.in/", retrievedOn: "2026-06-01" };
  const earlier = approveOfficeContacts(updateAuthorityIntelligence(officeToAuthority("od-collector-puri", day), {
    officeholder: { value: "Earlier Collector", evidence: old }, email: { value: "old-puri@nic.in", evidence: old }
  }, day), new Date("2026-06-02T00:00:00Z"));
  assert.equal(officeHasNews(earlier), true);
  const fresh = takeOfficeNews(earlier, day);
  assert.equal(fresh.intelligence.details.officeholder.value, "Shri Dibya Jyoti Parida, IAS");
  assert.ok(fresh.intelligence.officeholderHistory.some(item => item.officeholder.value === "Earlier Collector"));
  assert.equal(contactState(fresh, day), "changed");
  assert.equal(fresh.email, "old-puri@nic.in", "the address in use changes only with an approval");
  assert.equal(contactState(approveOfficeContacts(fresh, day), day), "approved");
  assert.equal(officeHasNews(fresh), false);
  // A detail that somebody corrected after the register was read is not overwritten.
  const corrected = updateAuthorityIntelligence(fresh, { phone: { value: "06752-222000", evidence: { sourceUrl: "https://puri.odisha.gov.in/", retrievedOn: "2027-01-02" } } }, day);
  assert.equal(officeHasNews(corrected), false);
});

test("the Odisha cow protection campaign is led to the offices that can decide, each with its reason", () => {
  const ids = suggestOffices(gaumata).map(item => item.office.id);
  for (const id of ["od-chief-minister", "od-law-secretary", "od-law-minister", "od-parliamentary-affairs-minister", "od-fisheries-animal-resources-development-secretary"]) assert.ok(ids.includes(id), id);
  assert.equal(ids[0], "od-chief-minister");
  assert.ok(suggestOffices(gaumata).every(item => item.because.length > 0));
  assert.deepEqual(suggestOffices({ title: "Repair our school", description: "", state: "Odisha", district: "Puri" }).map(item => item.office.id).sort(), ["od-collector-puri", "od-school-and-mass-education-secretary"]);
  assert.deepEqual(suggestOffices({ ...gaumata, state: "Kerala" }), []);
  assert.equal(officesOfState("Kerala").length, 0);
});

test("search finds a post, a department or a name, and a place keeps other districts out", () => {
  assert.deepEqual(searchOffices("Odisha", "collector khordha").map(office => office.id), ["od-collector-khordha"]);
  assert.equal(searchOffices("Odisha", "collector", "Puri").length, 1);
  assert.deepEqual(searchOffices("Odisha", ""), []);
});

test("a chosen office is a valid main recipient in its own area only", () => {
  const campaign = { ...gaumata, category: "Civic", authorityTargetLevel: "state", authoritySelectionMode: "admin_enforced", selectedAuthorityId: "", country: "India", block: "", panchayat: "", postalCode: "" };
  const rules = [officeToAuthority("od-chief-minister", day), officeToAuthority("od-collector-puri", day)];
  assert.deepEqual(getAuthorityOptionsForCampaign(campaign, rules).map(rule => rule.id), ["od-chief-minister"]);
  assert.deepEqual(getAuthorityOptionsForCampaign({ ...campaign, authorityTargetLevel: "district", district: "Puri" }, rules).map(rule => rule.id), ["od-collector-puri"]);
  assert.deepEqual(getAuthorityOptionsForCampaign({ ...campaign, authorityTargetLevel: "district", district: "Khordha" }, rules), []);
});

test("a few letters find states, districts, towns, blocks and constituencies", () => {
  assert.deepEqual(quickPlaces("odis").map(place => [place.kind, place.name])[0], ["state", "Odisha"]);
  assert.deepEqual(quickPlaces("khor").map(place => [place.kind, place.name])[0], ["district", "Khordha"]);
  assert.ok(quickPlaces("bhubaneswar").some(place => place.kind === "constituency" && place.acCode && place.district === "Khordha"));
  assert.ok(quickPlaces("bhubaneswar").some(place => place.kind === "town"));
  assert.deepEqual(quickPlaces("x"), []);
});

test("states and trial offices are shown in Hindi and Odia, and their saved names do not change", () => {
  const offices = [...trialOffices("India", ""), ...trialOffices("India", "Odisha")];
  for (const [show, names] of [[stateName, INDIA_STATE_AND_UNION_TERRITORY_NAMES], [postName, offices.map(office => office.designation)], [officePlaceName, offices.map(office => office.department)]]) {
    for (const name of names) {
      assert.match(show("hi", name), /^[\u0900-\u097f\s]+$/u, name);
      assert.match(show("or", name), /^[\u0b00-\u0b7f\s]+$/u, name);
      assert.equal(show("en", name), name);
    }
  }
});
