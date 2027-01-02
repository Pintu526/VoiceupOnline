// Signatures by constituency and block, one letter for each of several offices, and the two engagement migrations on a database that already
// holds letters. The database part runs on the repository's real migrations and needs PGLITE_DIR.
import assert from "node:assert/strict";
import fs from "node:fs";
import test, { after, before, describe } from "node:test";
import { startFullChain } from "./support/fullChainDb.mjs";
import { signaturesBySeat, seatSummaryText } from "../src/authority/constituencies.ts";
import { lettersAtOnce, prepareLetters } from "../src/authority/prepareLetters.ts";
import { letterPage, listPage } from "../src/authority/letter.ts";
import { ODISHA_BLOCK_CONSTITUENCY_MAPPINGS, ODISHA_ASSEMBLY_CONSTITUENCIES, constituencyToAuthorityId } from "../src/businessOs/electoral/electoralAuthorityResolver.ts";

const sure = ODISHA_BLOCK_CONSTITUENCY_MAPPINGS.find(block => block.constituencies.length === 1), split = ODISHA_BLOCK_CONSTITUENCY_MAPPINGS.find(block => block.constituencies.length > 1);
const seatOf = acNo => constituencyToAuthorityId(ODISHA_ASSEMBLY_CONSTITUENCIES.find(seat => seat.acNo === acNo)), none = { seats: [], seatsNotNamed: 0, blocks: [], blocksNotNamed: 0, withoutPlace: 0, individual: { agreed: 0, handedIn: 0 } };

test("a constituency is credited only with what its supporters or the official extents settle", () => {
  const id = seatOf(sure.constituencies[0].acNo), block = (item, count) => ({ district: item.lgdDistrictName, block: item.blockName, count });
  const { seats, open } = signaturesBySeat({ ...none, seats: [{ authorityId: id, count: 30 }], blocks: [block(sure, 12), block(split, 40), { district: "Nowhere", block: "X", count: 11 }] }, "Odisha");
  assert.deepEqual(seats.map(item => [item.authorityId, item.count]), [[id, 42]]); assert.deepEqual(open.map(item => item.count), [40, 11]); assert.ok(open[0].possible.length > 1); assert.deepEqual(open[1].possible, []);
  assert.deepEqual(signaturesBySeat({ ...none, blocks: [block(sure, 12)] }, "Bihar").seats, [], "no extents are held for another state");
  for (const [locale, words] of [["en", /^Checked signatures from .* up to 2 January 2027: 42\.$/], ["hi", /विधानसभा क्षेत्र/], ["or", /ବିଧାନସଭା/]]) { const line = seatSummaryText(seats[0], "2027-01-02", locale); assert.match(line, words); assert.ok(!line.includes(seats[0].seat.mlaName)); }
});
test("several offices get one draft each, repeated presses change the same drafts, and a letter that exists is not written twice", async () => {
  const saved = new Map(), calls = []; let n = 0;
  const service = { list: async ({ authority, search }) => ({ items: [...saved.values()].filter(item => item.authorityId === authority && item.subject.includes(search)) }),
    act: async (action, id, revision, input) => { calls.push(action); if (input.authorityId === "broken") throw new Error("authority_communication_office_unknown"); if ((saved.get(id)?.revision ?? 0) !== revision) throw new Error("authority_communication_changed"); const next = { ...input, id, revision: revision + 1, status: "draft" }; saved.set(id, next); return next; } };
  const letters = ["a", "broken", "b"].map(officeId => ({ officeId, input: { authorityId: officeId, subject: "S", body: "one", locale: "en", channel: "physical_submission", templateVersion: "t" } })), known = new Map(), make = list => prepareLetters(service, list, known, () => `id-${n++}`);
  assert.deepEqual((await make(letters)).map(item => item.result), ["kept", "failed", "kept"], "one failure does not stop the others");
  await make(letters.map(item => ({ ...item, input: { ...item.input, body: "two" } }))); assert.deepEqual([...saved.values()].map(item => [item.authorityId, item.body, item.revision]), [["a", "two", 2], ["b", "two", 2]]);
  assert.deepEqual((await prepareLetters(service, [letters[0]], new Map())).map(item => item.result), ["already"], "another device finds the draft"); assert.equal(saved.size, 2);
  assert.deepEqual([...new Set(calls)], ["save_draft"], "nothing is approved or sent");
  const many = Array.from({ length: 30 }, (_, i) => ({ officeId: `o${i}`, input: { ...letters[0].input, authorityId: `o${i}`, subject: "Many" } })); assert.equal((await make(many)).length, lettersAtOnce);
  const fast = { list: async () => ({ items: [] }), act: async () => { throw new Error("authority_communication_too_fast"); } }; assert.equal((await prepareLetters(fast, letters, new Map())).length, 1, "it stops when the server asks for a pause");
});
test("the printed list and the printed steps run nothing that somebody typed", () => {
  const bad = "<img src=x onerror=alert(1)>", list = listPage({ language: "or", title: bad, organisation: bad, note: bad, head: [bad], rows: [[bad]] }), letter = letterPage({ locale: "en", date: "d", subject: "s", body: "b", organisation: "o", to: [], copies: [], history: { title: bad, lines: [bad] } });
  for (const page of [list, letter]) { assert.doesNotMatch(page, /<img|<script/); assert.match(page, /&#60;img/); }
  assert.match(list, /thead\{display:table-header-group\}/); assert.doesNotMatch(letterPage({ locale: "en", date: "d", subject: "s", body: "b", organisation: "o", to: [], copies: [] }), /class="steps"/);
});

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, ADMIN = uuid(2), OUTSIDER = uuid(4), SUPPORTER = uuid(5), W = "ws-one", C = "gau";
const office = id => ({ id, name: `Office ${id}`, department: "Law Department", position: "Secretary", email: "", phone: "", address: "" });
const people = (n, more, campaignId = C) => Array.from({ length: n }, (_, i) => ({ id: `${JSON.stringify(more)}${campaignId}${i}`, campaignId, name: `Private Person ${i}`, phone: "", email: "", status: "verified", district: "", block: "", ...more }));
const signers = [...people(25, { selectedAuthorityId: "electoral-od-ac-001", district: "Bargarh", block: "Padampur" }), ...people(9, { selectedAuthorityId: "electoral-od-ac-002" }), ...people(11, { district: "Puri", block: "Gop" }), ...people(4, { district: "Puri", block: "Nimapara" }),
  ...people(3, {}), ...people(50, { district: "Puri", block: "Gop", status: "pending" }), ...people(50, { district: "Puri", block: "Gop" }, "other"), ...people(12, { selectedAuthorityId: "x'); drop table voiceup_workspaces; --", district: "Puri", block: "Satyabadi" })];
const seed = async all => {
  for (const n of [2, 4, 5]) await all("insert into auth.users (id, email, email_confirmed_at, aud, role) values ($1, $2, now(), 'authenticated', 'authenticated')", [uuid(n), `p${n}@example.test`]);
  for (const [id, data] of [[W, { organization: { id: "org-ws-one", name: "Gomata Seva Forum" }, campaigns: [{ id: C, title: "T" }, { id: "other", title: "O" }], authorities: ["law", "cs"].map(office), signers }], ["ws-two", { organization: { id: "org-ws-two" }, campaigns: [{ id: "elsewhere" }], authorities: [], signers: [] }]]) await all("insert into public.voiceup_workspaces (id, data) values ($1, $2)", [id, data]);
  for (const [w, id] of [[W, C], [W, "other"], ["ws-two", "elsewhere"]]) await all("insert into public.voiceup_campaign_identity_registry (workspace_id, campaign_id, normalized_slug, organization_id) values ($1, $2, $2, 'org-' || $1) on conflict do nothing", [w, id]);
  for (const [w, user] of [[W, ADMIN], ["ws-two", OUTSIDER]]) await all("insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, email) values ($1, $2, 'workspace_admin', true, $3)", [w, user, `${user.slice(-1)}@example.test`]);
};
describe("on a database that already holds letters", () => {
  let c, kept, skip = false; const L = uuid(901);
  const letters = async () => (await c.all("select id, authority_id, subject, body, status, revision, approved_at, sent_on, created_at, updated_at from public.voiceup_authority_communications order by id")), events = async () => c.all("select id, kind, occurred_on, created_at from public.voiceup_authority_communication_events order by created_at, id");
  const places = (who = ADMIN, w = W, campaign = C, role = "authenticated") => c.as(role, who, "select public.voiceup_authority_signature_places($1, $2) r", [w, campaign]).then(rows => rows[0].r);
  before(async () => {
    c = await startFullChain({ before: async (version, db) => {
      if (version !== "20270102100000") return; // the state of a database that has only the earlier history
      const all = async (sql, args) => (await db.query(sql, args)).rows; await db.exec("reset role"); await seed(all);
      const call = async (action, revision, request, input) => { await db.exec("begin"); await db.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [ADMIN, JSON.stringify({ sub: ADMIN, role: "authenticated" })]); await db.exec("set local role authenticated"); await db.query("select public.voiceup_manage_authority_communication($1, $2, $3, $4, $5, $6, $7)", [W, C, action, L, revision, uuid(request), input]); await db.exec("commit"); };
      const letter = { authorityId: "law", channel: "physical_submission", subject: "Before the migration", body: "Kept words.", locale: "en", templateVersion: "authority-letter@1" };
      await call("approve", 0, 801, letter); await call("record_sent", 1, 802, { on: "2026-12-30" }); kept = { letters: await all("select id, authority_id, subject, body, status, revision, approved_at, sent_on, created_at, updated_at from public.voiceup_authority_communications order by id"), events: await all("select id, kind, occurred_on, created_at from public.voiceup_authority_communication_events order by created_at, id") };
    } });
    if (!c) skip = true;
  }, { timeout: 600000 });
  after(async () => { await c?.db.close(); });
  const it = (name, run) => test(name, async t => skip ? t.skip("PGLITE_DIR is not set") : run(t));

  it("both migrations apply and leave every earlier letter and step as it was", async () => {
    assert.deepEqual(c.notApplied.filter(m => /^2027/.test(m.name)), []); assert.equal(kept.letters.length, 1); assert.deepEqual(await letters(), kept.letters); assert.deepEqual(await events(), kept.events);
    const [{ r }] = await c.as("authenticated", ADMIN, "select public.voiceup_get_authority_communication($1, $2, $3) r", [W, C, L]); assert.equal(r.stage, "manually_submitted"); assert.equal(r.body, "Kept words.");
  });
  it("counts verified signatures by constituency and block, and names no place under ten and no person", async () => {
    const found = await places(); assert.deepEqual(found.seats, [{ count: 25, authorityId: "electoral-od-ac-001" }]); assert.equal(found.seatsNotNamed, 1);
    assert.deepEqual(found.blocks, [{ block: "Satyabadi", count: 12, district: "Puri" }, { block: "Gop", count: 11, district: "Puri" }], "a made-up constituency counts as none"); assert.equal(found.blocksNotNamed, 1); assert.equal(found.withoutPlace, 3);
    assert.deepEqual(found.individual, { agreed: 0, handedIn: 0 }); assert.doesNotMatch(JSON.stringify(found), /Private Person|drop table|Nimapara|ac-002/);
  });
  it("is closed to other workspaces, supporters, visitors and the service role", async () => {
    for (const [who, w, campaign] of [[OUTSIDER, W, C], [SUPPORTER, W, C], [ADMIN, "ws-two", "elsewhere"]]) await assert.rejects(places(who, w, campaign), /denied/);
    for (const role of ["anon", "service_role"]) await assert.rejects(places(null, W, C, role), /permission denied/);
  });
  it("rolls back in the right order with every record kept, and applies again", async () => {
    const run = file => c.db.exec("reset role;").then(() => c.db.exec(c.file(file)));
    await run("rollbacks/20270102110000_authority_signature_places.rollback.sql"); await assert.rejects(places(), /does not exist/); await run("rollbacks/20270102100000_authority_engagement.rollback.sql");
    assert.deepEqual(await letters(), kept.letters); assert.deepEqual(await events(), kept.events);
    for (let twice = 0; twice < 2; twice += 1) for (const file of ["20270102100000_authority_engagement", "20270102110000_authority_signature_places"]) await run(`migrations/${file}.sql`);
    assert.deepEqual(await letters(), kept.letters); assert.equal((await places()).seats[0].count, 25);
  });
  it("the migration changes no table and no record by its text either", () => assert.doesNotMatch(fs.readFileSync("supabase/migrations/20270102110000_authority_signature_places.sql", "utf8").replace(/^--.*$/gm, ""), /\b(?:insert|update|delete|alter|drop|create table)\b/i));
});
