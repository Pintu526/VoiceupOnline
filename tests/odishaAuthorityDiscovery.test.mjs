import assert from "node:assert/strict";
import test from "node:test";
import { discoverOdishaAnimalWelfareAuthority } from "../supabase/functions/_shared/odishaAuthorityDiscovery.ts";
import { applyOdishaAuthorityDraft } from "../src/businessOs/odishaAuthorityDraft.ts";

const locationReference = { verificationState: "canonical_verified", sourceDataset: "india-lgd", level: "state", officialCode: "21", labelSnapshot: "Odisha", canonicalNodeId: "in-state-odisha" };
const campaign = { title: "Animal welfare", locationReference };
const today = new Date("2026-12-13T12:00:00Z");
const department = "Fisheries &amp; Animal Resources Development Department";
const home = `<title>Home | ${department}</title><img src="/sites/default/files/photo.png" alt="Fixture Holder" />
  <h3><a href="/en/honble-minister-state-indcharge/fixture">Fixture Holder</a></h3><p>Minister of State</p>
  <a href="/en/contact-us">Office</a><a href="/en/about-us/objectivess">Objectives</a>`;
const directory = `<tr><td>1</td><td>Fixture Holder</td><td>Minister of State</td><td>${department}</td><td>private@example.org</td></tr>`;
const makeResponse = (text) => new Response(text, { headers: { "Content-Type": "text/html" } });
function transport(overrides = {}) {
  return async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.ok(["fard.odisha.gov.in", "odisha.gov.in"].includes(url.hostname));
    const pages = { "/en": home, "/index.php/en/about-us/whos-who/department": directory,
      "/en/contact-us": `Address: ${department}, Fixture, Odisha 751001 Phone: (0674) 2536985,2322960 Fax: (0674) 2390681 Official Email: fixture@nic.in`,
      "/en/about-us/objectivess": "<main><li>Expansion of livestock sector activities.</li></main>", ...overrides };
    return makeResponse(pages[url.pathname]);
  };
}

test("discovery extracts institutional evidence, ignores directory contact cells and only populates on confirmation", async () => {
  const existing = [];
  const result = await discoverOdishaAnimalWelfareAuthority(campaign, transport(), today);
  assert.equal(existing.length, 0);
  assert.equal(result.fields.email.value, "fixture@nic.in");
  assert.equal(result.fields.responsibilities.value, "Expansion of livestock sector activities.");
  assert.ok(!JSON.stringify(result).includes("private@example.org"));
  const saved = applyOdishaAuthorityDraft(existing, result, locationReference, "Civic", today);
  assert.equal(saved[0].intelligence.details.officeholder.value, "Fixture Holder");
  assert.equal(saved[0].email, result.fields.email.value);
  assert.equal(applyOdishaAuthorityDraft(saved, result, locationReference, "Civic", today).length, 1);
  const existingEquivalent = { ...saved[0], id: "existing-authority" };
  assert.equal(applyOdishaAuthorityDraft([existingEquivalent], result, locationReference, "Civic", today)[0].id, existingEquivalent.id);
  assert.throws(() => applyOdishaAuthorityDraft([...saved, existingEquivalent], result, locationReference, "Civic", today), /authority_office_ambiguous/);
});

test("wrong jurisdiction, geography depth, or purpose rejects before any retrieval", async () => {
  const fail = () => assert.fail("no external request expected");
  for (const input of [
    { ...campaign, locationReference: { ...locationReference, officialCode: "20" } },
    { ...campaign, locationReference: { ...locationReference, level: "district" } },
    { ...campaign, title: "Road widening" }
  ]) await assert.rejects(discoverOdishaAnimalWelfareAuthority(input, fail, today), /authority_scope_unsupported/);
});

test("source disagreement blocks a draft even when the department page has a named holder", async () => {
  await assert.rejects(discoverOdishaAnimalWelfareAuthority(campaign,
    transport({ "/index.php/en/about-us/whos-who/department": directory.replace("Fixture Holder", "Other Holder") }), today),
    /authority_sources_disagree/);
});

test("no personal or cross-origin source is substituted for missing official contact or photo fields", async () => {
  const result = await discoverOdishaAnimalWelfareAuthority(campaign, transport({
    "/en": home.replace("/sites/default/files/photo.png", "https://unlisted.example.org/photo.png"),
    "/en/contact-us": "Personal Email: person@example.org"
  }), today);
  assert.equal(result.fields.photograph, undefined);
  assert.equal(result.fields.email, undefined);
  assert.equal(result.fields.phone, undefined);
});
