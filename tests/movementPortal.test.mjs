// The homepage of a customer's own web address: which addresses have one, which campaigns it shows, and what it never claims.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { formerCampaign, portalDomain, portalPlace } from "../src/movement/portalHost.ts";
import { arrange, loadPortal, readPortal } from "../src/movement/directory.ts";
import { withOrganiserSettings } from "../src/movement/organiserSettings.ts";
import { resolvePublicCampaignSlug } from "../src/utils/routing.ts";

// The shapes are those of voiceup_list_public_portal_campaigns (flat rows) and of a campaign's own page (the whole record).
const row = (id, more = {}, metrics = { total: 10 }) => ({ campaignId: id, workspaceId: `w-${id}`, organizationName: `Org ${id}`, metrics, slug: `c-${id}`, title: `Campaign ${id}`, description: "Text", startDate: "2026-12-01", endDate: "", goal: 100, featured: false, displayOrder: 100, ...more });
const page = (id, more = {}) => ({ workspaceId: `w-${id}`, organization: { name: `Org ${id}` }, metrics: { total: 10 }, campaign: { id, slug: `c-${id}`, title: `Campaign ${id}`, status: "Published", ...more } });
const answer = (campaigns, more = {}) => ({ portal: { hostname: "example.org", displayName: "Example" }, campaigns, ...more });
const ids = (portal) => portal.campaigns.map((c) => c.id);

test("only a customer's own address has a homepage of campaigns", () => {
  for (const host of ["localhost", "127.0.0.1", "voiceup.live", "www.voiceup.live", "voiceup-development.vercel.app", "voiceup-staging.pages.dev", "[::1]"]) assert.equal(portalDomain(host), "", host);
  for (const host of ["example.org", "WWW.Example.ORG.", "example.org.localhost", "www.example.org.localhost"]) assert.equal(portalDomain(host), "example.org", host);
  const at = (pathname, search = "", hostname = "example.org") => portalPlace({ hostname, pathname, search })?.place;
  assert.deepEqual([at("/"), at("/campaigns"), at("/campaigns/"), at("/c/a-b"), at("/account"), at("/admin"), at("/start"), at("/", "", "voiceup.live")], ["home", "campaigns", "campaigns", "campaign", undefined, undefined, undefined, undefined]);
});

test("an address that opened one campaign keeps every earlier link", () => {
  const domain = portalDomain("www.gaumata.cloud"), slug = formerCampaign(domain);
  assert.equal(slug, resolvePublicCampaignSlug({ hostname: "gaumata.cloud", pathname: "/" }));
  assert.equal(portalPlace({ hostname: domain, pathname: "/", search: "" }).place, "home");
  // The bare address with a personal code was made for that campaign.
  assert.equal(portalPlace({ hostname: domain, pathname: "/", search: "?ref=VU-ABC123" }), null);
  assert.equal(portalPlace({ hostname: domain, pathname: `/c/${slug}`, search: "?ref=VU-ABC123" }).place, "campaign");
  assert.equal(portalPlace({ hostname: "example.org", pathname: "/", search: "?ref=VU-ABC123" }).place, "home");
});

test("what the server releases is shown; a damaged row, and a page that is not published, never are", async () => {
  const list = [row("a"), row("e", { slug: "../admin" }), row("f", { title: " " }), row("", {}), null, {}];
  assert.deepEqual(ids(readPortal("example.org", answer(list))), ["a"]);
  assert.deepEqual(ids(readPortal("example.org", answer([...list, row("new")]))).sort(), ["a", "new"]);
  for (const status of ["Draft", "Paused", "Closed", undefined]) assert.equal(await loadPortal("example.org", "c-x", { list: async () => { throw 0; }, one: async () => page("x", { status }) }), null, String(status));
});

test("featured first, then the organiser's order, then the newest; the same answer always gives the same order", () => {
  const list = [row("old", { startDate: "2026-01-01" }), row("new", { startDate: "2026-06-20" }), row("two", { displayOrder: 2 }), row("one", { displayOrder: 1 }), row("star", { featured: true, displayOrder: 900 })];
  const want = ["star", "one", "two", "new", "old"];
  assert.deepEqual(ids(readPortal("example.org", answer(list))), want);
  assert.deepEqual(arrange(readPortal("example.org", answer([...list].reverse())).campaigns).map((c) => c.id), want);
  assert.equal(readPortal("example.org", answer([row("a"), row("a")])).campaigns.length, 1);
});

test("what can be signed now comes before what opens later or has ended", () => {
  const list = [row("ended", { startDate: "2026-12-25", endDate: "2026-12-26" }), row("later", { startDate: "2027-01-01" }), row("open", { startDate: "2026-01-01" })];
  const read = readPortal("example.org", answer(list)).campaigns;
  assert.deepEqual(arrange(read, "2026-12-27").map((c) => c.id), ["open", "later", "ended"]);
  assert.deepEqual(arrange(read, "2026-12-26").map((c) => c.id), ["ended", "open", "later"]);
});

test("people and signatures are different figures, and people are never guessed", () => {
  const list = [row("a", {}, { total: 30 }), row("b", {}, { total: 20 })];
  const known = readPortal("example.org", answer(list, { summary: { uniqueSupporters: 41 } })), unknown = readPortal("example.org", answer(list));
  assert.deepEqual([known.participations, known.supporters], [50, 41]);
  assert.deepEqual([unknown.participations, unknown.supporters], [50, null]);
  for (const wrong of ["12", -1, 1.5, {}, null]) assert.equal(readPortal("example.org", answer(list, { summary: { uniqueSupporters: wrong } }))?.supporters, wrong === "12" ? 12 : null);
});

test("an answer for another address is not shown, and unsafe pictures are left out", () => {
  assert.equal(readPortal("example.org", { portal: { hostname: "other.org" }, campaigns: [row("a")] }), null);
  assert.equal(readPortal("example.org", { campaign: null }), null);
  const [shown] = readPortal("example.org", answer([row("a", { heroImage: "javascript:alert(1)" })])).campaigns; assert.equal(shown.image, "");
  assert.equal(readPortal("example.org", answer([row("a", { heroImage: "//evil.example/x.png" })])).campaigns[0].image, "");
});

test("while the server does not know the list, the campaign known for the address stands in; otherwise the page stays as it was", async () => {
  const no = async () => { throw new Error("portal_unavailable"); }, one = async (slug) => page("g", { slug });
  const alone = await loadPortal("gaumata.cloud", "gsaa-slug", { list: no, one });
  assert.deepEqual([ids(alone), alone.complete, alone.supporters, alone.campaigns[0].slug], [["g"], false, null, "gsaa-slug"]);
  assert.equal(await loadPortal("example.org", "", { list: no, one }), null);
  assert.equal(await loadPortal("gaumata.cloud", "gsaa-slug", { list: no, one: no }), null);
  assert.equal(await loadPortal("gaumata.cloud", "gsaa-slug", { list: no, one: async () => null }), null);
  // The server knows the address but nothing has been released for the list yet: the page people know does not turn empty.
  const empty = async () => ({ portal: { hostname: "gaumata.cloud", displayName: "Name" }, campaigns: [] });
  const waiting = await loadPortal("gaumata.cloud", "gsaa-slug", { list: empty, one }); assert.deepEqual([ids(waiting), waiting.name], [["g"], "Name"]);
  assert.deepEqual(ids(await loadPortal("gaumata.cloud", "", { list: empty, one })), []);
});

test("only homepage placement settings this organiser changed are written, and never revision-governed fields or recipients", () => {
  const opened = { id: "1", title: "T", status: "Published" }, stored = { ...opened, title: "Stored", ccAuthorityIds: ["by-somebody-else"] };
  const next = withOrganiserSettings(stored, opened, { ...opened, title: "Form", publicDirectoryVisible: true, displayOrder: 3, secondaryAuthorityIds: ["s"] });
  assert.deepEqual(next, { ...stored, publicDirectoryVisible: true, displayOrder: 3 });
  assert.equal("secondaryAuthorityIds" in next, false);
  assert.equal(withOrganiserSettings(stored, opened, { ...opened, title: "Form", secondaryAuthorityIds: ["s"], ccAuthorityIds: ["c"] }), stored);
  assert.deepEqual(withOrganiserSettings({ ...opened, displayOrder: 2 }, { ...opened, displayOrder: 2 }, opened), opened);
});

test("the homepage knows no campaign, customer or state by name", () => {
  for (const file of readdirSync("src/movement")) {
    const source = readFileSync(`src/movement/${file}`, "utf8").replace(/import \{ GAUMATA_PUBLIC_HOSTNAMES[^\n]*\n/, "").replace(/const openedDirectly[^\n]*\n/, "");
    assert.doesNotMatch(source, /gsaa|gaumata|goudhan|odisha|gau[- ]|cow/i, file);
  }
});
