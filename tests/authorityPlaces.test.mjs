// Places below the district and what they lead to. The files are compared with the LGD dataset they come from.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bodiesOfPlace, findLocalPlaces, listPlaces, placesOfDistrict, readPlaces, seatsOfPlace } from "../src/authority/places.ts";
import { ODISHA_PARLIAMENTARY_SEATS, parliamentaryRule, parliamentarySeatsOf } from "../src/businessOs/electoral/odishaParliament.ts";
import { ODISHA_ASSEMBLY_CONSTITUENCIES, ODISHA_BLOCK_CONSTITUENCY_MAPPINGS } from "../src/businessOs/electoral/electoralAuthorityResolver.ts";
import { readCustomOffice } from "../src/campaignStudio/trialAuthorities.ts";
import { officesOfState } from "../src/businessOs/officialOffices/officialOffices.ts";

const dir = "public/geography/odisha-places", read = name => JSON.parse(fs.readFileSync(`${dir}/${name}.json`, "utf8")), index = read("index");
const disk = async url => { const file = `public/${String(url).replace(/^\//, "")}`; return { ok: fs.existsSync(file), json: async () => JSON.parse(fs.readFileSync(file, "utf8")) }; };
const district = name => listPlaces(read(index.districts.find(([, known]) => known === name)[0]));

test("the files hold exactly what the dataset holds", async () => {
  const { odishaPlaceFiles } = await import("../scripts/buildOdishaPlaces.mjs"), made = odishaPlaceFiles();
  assert.deepEqual(fs.readdirSync(dir).sort(), Object.keys(made).sort());
  for (const [name, value] of Object.entries(made)) assert.deepEqual(read(name.replace(".json", "")), JSON.parse(JSON.stringify(value)), name);
  const count = { block: 0, panchayat: 0, village: 0, town: 0, ward: 0 };
  for (const [, name] of index.districts) for (const place of district(name)) count[place.kind] += 1;
  assert.deepEqual(count, { block: 314, panchayat: 6794, village: 51800, town: 115, ward: 2119 }, "nothing is lost on the way");
  for (const name of fs.readdirSync(dir)) assert.ok(fs.statSync(`${dir}/${name}`).size < 200_000, `${name} stays small enough for a telephone`);
});
test("a district is read once, a failed reading can be repeated, and an unknown district has no places", async () => {
  let calls = 0; const counting = url => { calls += 1; return disk(url); };
  await assert.rejects(readPlaces("index", async () => ({ ok: false })), /places_unavailable/);
  assert.equal((await placesOfDistrict("Puri", counting)).district[1], "Puri"); await placesOfDistrict("Puri", counting); assert.equal(calls, 2);
  assert.equal(await placesOfDistrict("Atlantis", counting), undefined);
});
test("a few letters find a place, and the same name in several blocks is listed each time", () => {
  const puri = district("Puri"); assert.equal(findLocalPlaces(puri, "p").length, 0);
  const names = puri.filter(place => place.kind === "village").map(place => place.name), twice = names.find((name, i) => names.indexOf(name) !== i && name.length > 4);
  const hits = findLocalPlaces(puri, twice).filter(place => place.name === twice); assert.ok(hits.length > 1, twice); assert.equal(new Set(hits.map(place => place.code)).size, hits.length);
  assert.equal(findLocalPlaces(puri, "zzzz").length, 0);
});
test("one constituency is named only where the official extents settle it", () => {
  const sure = ODISHA_BLOCK_CONSTITUENCY_MAPPINGS.find(block => block.constituencies.length === 1), split = ODISHA_BLOCK_CONSTITUENCY_MAPPINGS.find(block => block.constituencies.length > 1);
  const place = block => ({ kind: "village", name: "x", district: block.lgdDistrictName, block: block.blockName, panchayat: "y", placed: true });
  const one = seatsOfPlace("Odisha", place(sure)); assert.equal(one.state, "sure"); assert.equal(one.parliament, "sure"); assert.equal(one.seats[0].acNo, sure.constituencies[0].acNo);
  const many = seatsOfPlace("Odisha", place(split)); assert.equal(many.state, "choose"); assert.ok(many.seats.length > 1);
  const open = seatsOfPlace("Odisha", { ...place(sure), block: undefined, placed: false }); assert.notEqual(open.state, "sure", "without a certain block the district's seats stay open");
  assert.notEqual(seatsOfPlace("Odisha", { ...place(sure), typed: true }).state, "sure", "a typed place settles nothing");
  for (const town of district("Khordha").filter(item => item.kind === "ward").slice(0, 3)) assert.notEqual(seatsOfPlace("Odisha", town).state, "sure", "wards move between seats");
  assert.deepEqual(seatsOfPlace("Bihar", { ...place(sure), district: "Patna" }), { state: "unknown", seats: [], parliament: "unknown", parliamentSeats: [] });
});
test("local bodies are named as institutions, without a person or a contact", () => {
  const gp = district("Ganjam").find(place => place.kind === "village" && place.panchayat && place.block), ward = district("Khordha").find(place => place.kind === "ward");
  assert.deepEqual(bodiesOfPlace(gp).map(body => body.kind), ["panchayat", "block"]); assert.deepEqual(bodiesOfPlace(ward).map(body => body.kind), ["ward", "municipal"]);
  for (const body of [...bodiesOfPlace(gp), ...bodiesOfPlace(ward)]) { assert.deepEqual(Object.keys(body).sort(), ["department", "kind", "name"]); assert.ok(readCustomOffice({ id: "custom-test", position: "", ...body }), body.name); assert.ok(officesOfState("Odisha").some(office => office.department === body.department), body.department); }
  assert.deepEqual(bodiesOfPlace({ kind: "village", name: "x", district: "Puri", placed: false, typed: true }), [], "nothing is made up for a typed place");
});
test("21 parliamentary constituencies hold each of the 147 Assembly constituencies once, as the register of constituencies says too", () => {
  assert.equal(ODISHA_PARLIAMENTARY_SEATS.length, 21); const all = ODISHA_PARLIAMENTARY_SEATS.flatMap(seat => seat.acNos); assert.equal(all.length, 147); assert.equal(new Set(all).size, 147);
  for (const seat of ODISHA_ASSEMBLY_CONSTITUENCIES) assert.equal(parliamentarySeatsOf([seat.acNo])[0].name, seat.lokSabha.replace("Bhubaneshwar", "Bhubaneswar"), seat.constituencyName);
  for (const seat of ODISHA_PARLIAMENTARY_SEATS) { const rule = parliamentaryRule(seat); assert.deepEqual([rule.email, rule.phone, rule.address, rule.constituencyCode, rule.intelligence.details.officeholder], ["", "", "", undefined, undefined]); assert.match(rule.intelligence.details.designation.evidence.sourceUrl, /^https:\/\/magazines\.odisha\.gov\.in\//); }
});
