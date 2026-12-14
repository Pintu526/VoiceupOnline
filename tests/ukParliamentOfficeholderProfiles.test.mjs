import assert from "node:assert/strict";
import test from "node:test";
import { discoverUkParliamentOfficeholderProfiles } from "../supabase/functions/_shared/ukParliamentOfficeholderProfiles.ts";
import { resolvePublicProfileFinding } from "../supabase/functions/_shared/publicOfficeholderProfiles.ts";

const identity = { name: "Fixture Member", constituency: "Fixture West", constituencyId: 1234 };
const date = new Date("2026-12-13T12:00:00Z");
const member = { id: 987, nameDisplayAs: identity.name,
  latestHouseMembership: { house: 1, membershipFrom: identity.constituency, membershipFromId: identity.constituencyId,
    membershipEndDate: null, membershipStatus: { statusIsActive: true } } };
function fixture(contacts, { record = member, calls = [], unavailable = false } = {}) {
  return async (url, options) => {
    assert.equal(url.origin, "https://members-api.parliament.uk");
    assert.equal(options.redirect, "error");
    calls.push(url.pathname);
    const search = url.pathname.endsWith("/Search");
    return new Response(JSON.stringify(search ? { items: [{ value: record }] } : { value: contacts }),
      { status: !search && unavailable ? 503 : 200, headers: { "content-type": "application/json" } });
  };
}

test("published Commons contact links supply field-level evidence through the same resolver as Odisha", async () => {
  const result = await discoverUkParliamentOfficeholderProfiles(identity, fixture([
    { type: "Facebook", isWebAddress: true, website: null, line1: "https://www.facebook.com/FixtureMP" },
    { type: "Website", website: "http://www.fixture.example.org" },
    { type: "Parliamentary office", phone: "0207 219 3905", email: "fixture.mp@parliament.uk" },
    { type: "Mobile", phone: "+447999000000" }
  ]), date);
  assert.equal(result.jurisdiction, "uk-parliament-constituency:1234");
  assert.equal(result.fields.facebook.status, "verifiedIndividual");
  assert.equal(result.fields.facebook.values[0], "https://www.facebook.com/fixturemp");
  assert.equal(result.fields.professionalWebsite.status, "unconfirmed");
  assert.equal(result.fields.officeTelephone.status, "institutional");
  assert.equal(result.fields.constituentMobile.status, "notFound");
  assert.ok(!JSON.stringify(result).includes("+447999000000"));
});

test("exact constituency ID and an active Commons membership are mandatory before retrieving contact details", async () => {
  for (const changes of [{ membershipFromId: 999 }, { membershipStatus: { statusIsActive: false } }, { house: 2 }]) {
    const calls = [];
    const record = { ...member, latestHouseMembership: { ...member.latestHouseMembership, ...changes } };
    await assert.rejects(discoverUkParliamentOfficeholderProfiles(identity, fixture([], { record, calls }), date), /parliament_identity_unconfirmed/);
    assert.deepEqual(calls, ["/api/Members/Search"]);
  }
});

test("a 503 contact response is not labeled as a search with no candidates", async () => {
  const result = await discoverUkParliamentOfficeholderProfiles(identity, fixture([], { unavailable: true }), date, "facebook");
  assert.deepEqual(Object.keys(result.fields), ["facebook"]);
  assert.equal(result.fields.facebook.status, "sourceUnavailable");
  assert.equal(resolvePublicProfileFinding("facebook", [], []).status, "notAttempted");
});
