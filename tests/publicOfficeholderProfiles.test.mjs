import assert from "node:assert/strict";
import test from "node:test";
import { discoverPublicOfficeholderProfile } from "../supabase/functions/_shared/publicOfficeholderProfiles.ts";
import { createOdishaProfileSourceReader } from "../supabase/functions/_shared/odishaAuthorityDiscovery.ts";
import { applyOdishaAuthorityDraft } from "../src/businessOs/odishaAuthorityDraft.ts";

const at = new Date("2026-12-13T10:00:00Z");
const input = {
  name: "Shri Demo Mallick", role: "Minister of State (Independent Charge)",
  department: "Fisheries & Animal Resources Development Department",
  departmentSource: "https://fard.odisha.gov.in/en",
  departmentPhone: { value: "0674-2340000", sourceUrl: "https://fard.odisha.gov.in/en/contact-us" }
};
const council = "<h4>Shri Demo Mallik</h4> Tenure To: Continuing... <strong>Portfolio:</strong> Fisheries &amp; Animal Resources Development"
  + "<a href='Details.aspx?page=CouncilOfMinister/Shri Demo Mallik.HTML'>Read More</a>";
const member = "<h2>Shri Demo Mallik</h2><h4>Legislative Assembly Constituency</h4><p>Fixture Seat</p>"
  + "<h4>Mobile No:</h4><p>9999999999</p><h4>Email</h4><p>demo(dot)mallik(at)gov(dot)in</p>"
  + "<h4>Personal Information</h4><p>Private home address marker</p>"
  + "<h4>Office Held</h4><table><tr><td>Minister of State, Fisheries &amp; Animal Resources Development</td><td>Continuing</td></tr></table>";
const district = "<a href='MemberofAssembly.aspx?filterType=constituency&filterValue=fixture'>Fixture Seat - ( Fixture District , Odisha )</a>";
const claim = value => ({ mainsnak: { datavalue: { value } } });
const q = id => ({ datavalue: { value: { id } } });
const entity = (seat, extras = {}) => ({
  labels: { en: { value: "Demo Mallik" }, or: { value: "ପରୀକ୍ଷା ମଲ୍ଲିକ" } },
  aliases: { en: [{ value: "Demo Mallick" }], hi: [{ value: "डेमो मल्लिक" }] },
  claims: { P39: [{ ...claim({ id: "Q2" }), qualifiers: { P768: [q(seat)] } }], ...extras }
});
function fixture({ directory = council, page = member, entities = {}, calls = [] } = {}) {
  return async (url, type) => {
    calls.push([url.hostname, url.pathname, type]);
    if (url.pathname === "/CouncilOfMinister.aspx") return directory;
    if (url.pathname === "/Details.aspx") return page;
    if (url.pathname === "/MemberofAssembly.aspx") return district;
    if (url.searchParams.get("action") === "wbsearchentities") return JSON.stringify({ search: Object.keys(entities).map(id => ({ id })) });
    if (url.searchParams.get("ids")?.includes("Q2")) return JSON.stringify({ entities: {
      Q2: { labels: { en: { value: "Member of the Odisha Legislative Assembly" } } },
      Q3: { labels: { en: { value: "Fixture Seat Vidhan Sabha constituency" } } },
      Q4: { labels: { en: { value: "Different Seat" } } }
    } });
    return JSON.stringify({ entities });
  };
}

test("official identity records corroborate alternate spellings and exclude generic mobile and personal details", async () => {
  const result = await discoverPublicOfficeholderProfile(input, fixture(), at);
  assert.deepEqual(result.gaps, []);
  assert.equal(result.constituency, "Fixture Seat");
  assert.equal(result.district.name, "Fixture District");
  assert.equal(result.fields.assemblyProfile.status, "institutional");
  assert.equal(result.fields.officeTelephone.values[0], input.departmentPhone.value);
  assert.equal(result.fields.officialEmail.values[0], "demo.mallik@gov.in");
  assert.equal(result.fields.constituentMobile.status, "notFound");
  assert.ok(!JSON.stringify(result).includes("9999999999"));
  assert.ok(!JSON.stringify(result).includes("Private home"));
});

test("candidate must have the current Odisha Assembly position and the matching official constituency", async () => {
  const result = await discoverPublicOfficeholderProfile(input, fixture({ entities: {
    Q100: entity("Q3", { P2002: [claim("fixture-profile"), claim("FIXTURE-PROFILE")] }),
    Q101: entity("Q4", { P2002: [claim("wrong-constituency")] })
  } }), at);
  assert.deepEqual(result.fields.x.values, ["https://x.com/fixture-profile"]);
  assert.equal(result.fields.x.status, "unconfirmed");
  assert.equal(result.fields.x.evidence[0].url, "https://www.wikidata.org/wiki/Q100");
  assert.deepEqual(result.names.hi, ["डेमो मल्लिक"]);
  assert.deepEqual(result.names.or, ["ପରୀକ୍ଷା ମଲ୍ଲିକ"]);
  assert.ok(!JSON.stringify(result).includes("wrong-constituency"));
});

test("conflicting claims stay separate and an explicit member-card cross-link can resolve them", async () => {
  const entities = { Q100: entity("Q3", { P2002: [claim("one-profile"), claim("second-profile")] }) };
  const conflict = await discoverPublicOfficeholderProfile(input, fixture({ entities }), at, "x");
  assert.deepEqual(Object.keys(conflict.fields), ["x"]);
  assert.equal(conflict.fields.x.status, "conflicting");
  assert.equal(conflict.fields.x.values.length, 2);
  const page = member.replace('<h4>Personal Information', '<a href="https://twitter.com/one-profile">Official X profile</a><h4>Personal Information');
  const resolved = await discoverPublicOfficeholderProfile(input, fixture({ entities, page }), at, "x");
  assert.equal(resolved.fields.x.status, "verifiedIndividual");
  assert.deepEqual(resolved.fields.x.values, ["https://x.com/one-profile"]);
});

test("explicit official constituent contact label is required, and a field search does not fetch unrelated public databases", async () => {
  const calls = [];
  const page = member.replace("<h4>Mobile No:</h4>", "<h4>Official Constituent Services WhatsApp:</h4>");
  const result = await discoverPublicOfficeholderProfile(input, fixture({ page, calls }), at, "whatsapp");
  assert.equal(result.fields.whatsapp.status, "verifiedIndividual");
  assert.equal(result.fields.whatsapp.values[0], "+919999999999");
  assert.equal(result.fields.constituentMobile, undefined);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(([host]) => host === "assembly.odisha.gov.in"));
});

test("a non-current official record or non-government search scope fails closed", async () => {
  const calls = [];
  const retired = await discoverPublicOfficeholderProfile(input, fixture({ directory: council.replace("Continuing", "Ended"), calls }), at);
  assert.deepEqual(retired.gaps, []);
  assert.equal(retired.fields.officialEmail.status, "notFound");
  assert.deepEqual(retired.fields.x.checks.map(check => check.outcome), ["notFound", "notAttempted", "notAttempted"]);
  assert.equal(calls.length, 1);
  const read = createOdishaProfileSourceReader(() => assert.fail("Off-domain call forbidden"));
  await assert.rejects(read(new URL("https://www.facebook.com/test"), "html"), /profile_source_not_allowed/);
  await assert.rejects(read(new URL("https://www.wikidata.org/w/api.php?action=wbeditentity"), "json"), /profile_source_not_allowed/);
  await assert.rejects(read(new URL("https://assembly.odisha.gov.in/Details.aspx?page=OtherPrivatePath"), "html"), /profile_source_not_allowed/);
});

test("a failed source is visibly different from a successful search with no candidate", async () => {
  const failed = await discoverPublicOfficeholderProfile(input, async () => { throw new Error("HTTP 503"); }, at, "x");
  assert.equal(failed.fields.x.status, "sourceUnavailable");
  assert.deepEqual(failed.fields.x.checks.map(check => check.outcome), ["sourceUnavailable", "notAttempted", "notAttempted"]);
  const empty = await discoverPublicOfficeholderProfile(input, fixture(), at, "x");
  assert.equal(empty.fields.x.status, "notFound");
  assert.deepEqual(empty.fields.x.checks.map(check => check.outcome), ["notFound", "notFound", "notAttempted"]);
});

test("confirmed partial refresh preserves other results and a new officeholder keeps the former holder in history", async () => {
  const profile = await discoverPublicOfficeholderProfile(input, fixture(), at);
  const loc = { verificationState: "canonical_verified", sourceDataset: "india-lgd", level: "state", officialCode: "21",
    labelSnapshot: "Odisha", canonicalNodeId: "in-state-odisha" };
  const sourced = value => ({ value, evidence: { sourceUrl: input.departmentSource, retrievedOn: "2026-12-13" } });
  const base = { institutionKey: "odisha-fard-minister", fields: { officeholder: sourced(input.name),
    designation: sourced(input.role), department: sourced(input.department), website: sourced(input.departmentSource) }, publicProfile: profile };
  const prior = applyOdishaAuthorityDraft([], base, loc, "Civic", at);
  const partial = await discoverPublicOfficeholderProfile(input, fixture(), at, "officialEmail");
  const updated = applyOdishaAuthorityDraft(prior, { ...base, publicProfile: partial }, loc, "Civic", at);
  assert.equal(updated.length, 1);
  assert.ok(updated[0].intelligence.publicProfile.fields.assemblyProfile);
  const successor = applyOdishaAuthorityDraft(updated,
    { ...base, publicProfile: undefined, fields: { ...base.fields, officeholder: sourced("Successor") } }, loc, "Civic", at);
  assert.equal(successor[0].intelligence.publicProfile, undefined);
  assert.equal(successor[0].intelligence.officeholderHistory[0].publicProfile.name, input.name);
});
