// The lasting history of communication with authorities, on the repository's real migrations. Needs PGLITE_DIR, and NATIVE_PG_DIR for two writers at once.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after, before, describe } from "node:test";
import { startFullChain } from "./support/fullChainDb.mjs";
import { nativeSkip, startNative } from "./support/nativePg.mjs";

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const W = "ws-one", OTHER = "ws-two", C = "gau", D = "other-campaign";
const PLATFORM = uuid(1), ADMIN = uuid(2), CAMPAIGN = uuid(3), STRANGER = uuid(4), SUPPORTER = uuid(5), ADMIN2 = uuid(6);
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10), day = (n) => new Date(Date.now() + 5.5 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const office = (id, more = {}) => ({ id, name: `Office ${id}`, department: "Law Department", position: "Secretary", email: `${id}@odisha.gov.in`, phone: "", address: "Lok Seva Bhavan", ...more });
const reviewed = (id, on = today) => office(id, { intelligence: { details: { email: { value: `${id}@odisha.gov.in`, evidence: { sourceUrl: "https://odisha.gov.in/x", retrievedOn: today } } }, officeholderHistory: [], review: { reviewedOn: on, email: `${id}@odisha.gov.in`, phone: "", address: "Lok Seva Bhavan" } } });
const FILE = { id: "a".repeat(64), name: "Bill.docx", size: 52397, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", alt: "" };
const workspace = (id) => ({ organization: { id: "org-" + id, name: "Gomata Seva Forum", ownerEmail: "office@forum.test", phone: "9437000000" }, campaigns: [{ id: id === W ? C : "elsewhere", title: "T", campaignMedia: [FILE] }, ...(id === W ? [{ id: D, title: "Other" }] : [])],
  authorities: [reviewed("law"), reviewed("old", "2026-01-01"), office("mla"), reviewed("cm")], signers: [{ id: "s1", campaignId: C, name: "Sunita Mohanty", phone: "+91 98765 43210", email: "sunita@home.test", status: "verified" }] });

async function prepare(c) {
  assert.deepEqual(c.notApplied.filter((m) => m.name.startsWith("20270101")), []);
  for (const n of [1, 2, 3, 4, 5, 6]) await c.all("insert into auth.users (id, email, email_confirmed_at, aud, role) values ($1, $2, now(), 'authenticated', 'authenticated')", [uuid(n), `p${n}@example.test`]);
  for (const id of [W, OTHER]) await c.all("insert into public.voiceup_workspaces (id, data) values ($1, $2)", [id, workspace(id)]);
  for (const [w, id] of [[W, C], [W, D], [OTHER, "elsewhere"]]) await c.all("insert into public.voiceup_campaign_identity_registry (workspace_id, campaign_id, normalized_slug, organization_id) values ($1, $2, $2, 'org-' || $1) on conflict do nothing", [w, id]);
  for (const [w, user, role] of [[W, PLATFORM, "platform_owner"], [W, ADMIN, "workspace_admin"], [W, ADMIN2, "workspace_admin"], [W, CAMPAIGN, "campaign_admin"], [OTHER, STRANGER, "workspace_admin"]])
    await c.all("insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, email) values ($1, $2, $3, true, $4)", [w, user, role, user.slice(-1) + "@example.test"]);
  await c.all("insert into public.workspace_resource_members (workspace_id, application_key, resource_type, resource_id, user_id, role, active) values ($1, 'voiceup', 'campaign', $2, $3, 'campaign_admin', true)", [W, C, CAMPAIGN]);
}
const letter = (more = {}) => ({ authorityId: "law", channel: "official_email", contact: "law@odisha.gov.in", subject: "An appeal", body: "Please consider the proposal.", locale: "en", templateVersion: "authority-letter@1", ...more });
let n = 1000; const next = () => uuid(n++);
const MANAGE = "select public.voiceup_manage_authority_communication($1, $2, $3, $4, $5, $6, $7) r";

describe("authority communication history in the database", () => {
  let c, skip = false;
  const act = async (action, id, revision, input = {}, { as = ADMIN, w = W, campaign = C, request = next(), role = "authenticated" } = {}) => (await c.as(role, as, MANAGE, [w, campaign, action, id, revision, request, input]))[0].r;
  const list = async (filters = {}, { as = ADMIN, w = W, campaign = C } = {}) => (await c.as("authenticated", as, "select public.voiceup_list_authority_communications($1, $2, $3) r", [w, campaign, filters]))[0].r;
  const get = async (id, { as = ADMIN, w = W, campaign = C } = {}) => (await c.as("authenticated", as, "select public.voiceup_get_authority_communication($1, $2, $3) r", [w, campaign, id]))[0].r;
  const deliver = async (id, key, outcome, reference = null, failure = null, { role = "service_role", as = null, provider = "controlled" } = {}) => (await c.as(role, as, "select public.voiceup_record_authority_delivery($1, $2, $3, $4, $5, $6) r", [id, key, outcome, provider, reference, failure]))[0].r;
  const no = (promise, message) => assert.rejects(promise, (e) => { assert.match(e.message, new RegExp(message)); return true; });
  // The limit per minute is tested on its own; elsewhere earlier actions are moved out of that minute.
  const calm = () => c.db.exec("reset role; alter table public.voiceup_authority_communication_events disable trigger user; update public.voiceup_authority_communication_events set created_at = created_at - interval '2 minutes'; alter table public.voiceup_authority_communication_events enable trigger user;");
  before(async () => { c = await startFullChain({}); if (!c) { skip = true; return; } await prepare(c); }, { timeout: 600000 });
  after(async () => { await c?.db.close(); });
  const it = (name, run) => test(name, async (t) => { if (skip) return t.skip("PGLITE_DIR is not set"); await calm(); await run(t); });

  it("keeps a letter from draft to reply, with who did what, readable by another person and after a new sign-in", async () => {
    const id = next();
    let r = await act("save_draft", id, 0, letter({ copyIds: ["mla", "law"], attachmentIds: [FILE.id] }));
    assert.equal(r.status, "draft"); assert.equal(r.contactState, "verified"); assert.equal(r.authority.source, "https://odisha.gov.in/x"); assert.equal(r.authority.reviewedOn, today);
    assert.deepEqual(r.copies.map((x) => x.id), ["mla"]); assert.equal(r.attachments[0].name, "Bill.docx");
    r = await act("approve", id, 1, letter({ body: "ମାନ୍ୟବର, ଦୟାକରି ବିଚାର କରନ୍ତୁ।", locale: "or", copyIds: ["mla"], attachmentIds: [FILE.id] }));
    assert.equal(r.status, "approved"); assert.equal(r.locale, "or"); assert.match(r.body, /ମାନ୍ୟବର/);
    r = await act("open_app", id, 2); assert.equal(r.status, "approved", "opening an app is not sending"); assert.equal(r.sentOn, null);
    r = await act("record_sent", id, 3, { on: day(-1), note: "By post" }); assert.equal(r.status, "recorded_manually"); assert.equal(r.sentOn, day(-1));
    r = await act("record_reply", id, 4, { on: today, note: "Diary number 12" });
    r = await act("follow_up", id, 5, { on: day(10), note: "Ask again" }); assert.equal(r.followUpOn, day(10));
    r = await act("follow_up_done", id, 6); assert.equal(r.followUpOn, null);
    const seen = await get(id, { as: PLATFORM });
    assert.deepEqual(seen.events.map((e) => e.kind), ["draft_saved", "approved", "app_opened", "sent_recorded", "reply_recorded", "follow_up_set", "follow_up_done"]);
    assert.equal(seen.events[0].by, "2@example.test"); assert.equal(seen.events[0].you, false);
    assert.equal((await get(id, { as: CAMPAIGN })).body, seen.body);
  });

  it("is closed to other workspaces, other campaigns, supporters, visitors and direct table access", async () => {
    const id = next(); await act("approve", id, 0, letter({ subject: "Closed" }));
    for (const as of [STRANGER, SUPPORTER]) { await no(list({}, { as }), "denied"); await no(get(id, { as }), "denied"); await no(act("withdraw", id, 1, {}, { as }), "denied"); }
    await no(list({}, { as: CAMPAIGN, campaign: D }), "denied");
    await no(get(id, { as: STRANGER, w: OTHER, campaign: "elsewhere" }), "denied");
    await no(act("withdraw", id, 1, {}, { as: STRANGER, w: OTHER, campaign: "elsewhere" }), "denied");
    await no(act("withdraw", id, 1, {}, { campaign: D }), "denied");
    for (const role of ["anon", "authenticated", "service_role"]) for (const table of ["voiceup_authority_communications", "voiceup_authority_communication_events"])
      for (const sql of [`select * from public.${table}`, `delete from public.${table}`]) await no(c.as(role, ADMIN, sql), "permission denied");
    await no(c.as("anon", null, "select public.voiceup_list_authority_communications($1, $2)", [W, C]), "permission denied");
    await no(c.as("authenticated", ADMIN, "select public.voiceup_list_authority_communications($1, $2, '{}', 'another_app')", [W, C]), "denied");
    await c.all("update public.workspace_resource_members set active = false where user_id = $1", [CAMPAIGN]);
    await no(list({}, { as: CAMPAIGN }), "denied");
    await c.all("update public.workspace_resource_members set active = true where user_id = $1", [CAMPAIGN]);
  });

  it("answers a repeated click once, refuses an outdated page and a second identical letter within a day", async () => {
    const id = next(), request = next(), words = letter({ subject: "Once" });
    const first = await act("approve", id, 0, words, { request }), again = await act("approve", id, 0, words, { request });
    assert.deepEqual(again, first); assert.equal((await get(id)).events.length, 1);
    await no(act("withdraw", next(), 0, {}, { request }), "replay_mismatch");
    await no(act("open_app", id, 9), "changed");
    await no(act("approve", next(), 0, words), "duplicate");
    const repeated = await act("approve", next(), 0, { ...words, repeat: true }); assert.equal(repeated.status, "approved");
  });

  it("nobody in a browser can claim that something was queued, handed over or delivered", async () => {
    const id = next(); await act("approve", id, 0, letter({ subject: "Claims" }));
    for (const action of ["queued", "submitted_to_provider", "delivered", "failed"]) await no(act(action, id, 1), "invalid");
    await no(deliver(id, "k", "queued", null, null, { role: "authenticated", as: ADMIN }), "permission denied");
    assert.equal((await act("open_app", id, 1, { status: "delivered" })).status, "approved");
    await no(deliver(id, "early", "delivered", "m1"), "out_of_order");
    await deliver(id, "q", "queued"); await deliver(id, "s", "submitted_to_provider", "m1");
    await no(deliver(id, "d", "delivered", "another"), "out_of_order"); await no(deliver(id, "d", "delivered", "m1", null, { provider: "somebody" }), "out_of_order");
    assert.equal((await deliver(id, "d", "delivered", "m1")).status, "delivered");
    await deliver(id, "d", "delivered", "m1"); assert.equal((await get(id)).events.filter((e) => e.kind === "delivered").length, 1);
  });

  it("a failure needs a reason, a retry is counted and limited, and a changed address stops it", async () => {
    const id = next(); let r = await act("approve", id, 0, letter({ subject: "Bounce" }));
    await no(act("record_failure", id, 1), "reason_needed"); await no(act("retry", id, 1), "not_possible");
    for (let i = 1; i <= 5; i++) { r = await act("record_failure", id, r.revision, { note: "Mailbox full" }); assert.equal(r.failure, "Mailbox full"); r = await act("retry", id, r.revision); assert.equal(r.attempts, i); }
    r = await act("record_failure", id, r.revision, { note: "Again" }); await no(act("retry", id, r.revision), "no_more_attempts");
    await calm();
    const moved = next(); r = await act("approve", moved, 0, letter({ authorityId: "cm", contact: "cm@odisha.gov.in", subject: "Moved" })); r = await act("record_failure", moved, 1, { note: "Unknown address" });
    await c.all("update public.voiceup_workspaces set data = jsonb_set(data, '{authorities,3,email}', '\"new@odisha.gov.in\"') where id = $1", [W]);
    await no(act("retry", moved, r.revision), "contact_changed");
  });

  it("says honestly how far an address is verified, and only a verified one can ever be queued", async () => {
    const states = {};
    for (const [key, more] of Object.entries({ verified: {}, review_due: { authorityId: "old", contact: "old@odisha.gov.in" }, in_use: { authorityId: "mla", contact: "mla@odisha.gov.in" }, typed: { contact: "someone@else.test" }, free: { authorityId: "", authority: { name: "Typed office", intelligence: { review: { reviewedOn: today } } }, contact: "x@y.test" }, not_needed: { channel: "whatsapp", contact: "" } })) {
      const id = next(), r = await act("approve", id, 0, letter({ subject: "State " + key, ...more })); states[key] = r.contactState; assert.equal(key === "free" ? r.authority.reviewedOn : undefined, undefined);
      if (key !== "verified") await no(deliver(id, "q", "queued"), "not_allowed");
    }
    assert.deepEqual(states, { verified: "verified", review_due: "review_due", in_use: "in_use", typed: "typed", free: "typed", not_needed: "not_needed" });
    const id = next(); await act("approve", id, 0, letter({ subject: "Opted out" }));
    await c.all("insert into public.voiceup_participant_communication_suppressions (workspace_id, channel, destination_hash) values ($1, 'email', encode(sha256(convert_to('law@odisha.gov.in','UTF8')),'hex'))", [W]);
    await no(deliver(id, "q", "queued"), "not_allowed");
    await c.all("delete from public.voiceup_participant_communication_suppressions");
  });

  it("keeps supporters' contacts out of letters and their names out without consent", async () => {
    for (const body of ["Call 98765-43210", "Call +91 9876543210 now", "Write to SUNITA@home.test"]) { await no(act("approve", next(), 0, letter({ body })), "private_contact"); await no(act("approve", next(), 0, letter({ body, namesAgreed: true })), "private_contact"); }
    await no(act("approve", next(), 0, letter({ body: "As Sunita  Mohanty, said." })), "name_needs_consent");
    const ok = next(); await act("approve", ok, 0, letter({ body: "As Sunita Mohanty said.", namesAgreed: true })); assert.equal((await get(ok)).events[0].detail.namesAgreed, true);
    assert.equal((await act("approve", next(), 0, letter({ body: "Our office: 9437000000, office@forum.test" }))).status, "approved");
    await no(act("approve", next(), 0, letter({ appealId: next() })), "no_consent");
  });

  it("refuses wrong input and leaves nothing behind", async () => {
    const before = (await list()).all;
    for (const more of [{ contact: "" }, { contact: "a@b.test,c@d.test" }, { subject: " " }, { body: "x".repeat(12001) }, { locale: "fr" }, { channel: "fax" }, { authorityId: "nobody" }, { copyIds: ["nobody"] }, { attachmentIds: ["b".repeat(64)] }, { copyIds: "law" }, { channel: "government_portal", contact: "javascript:alert(1)" }])
      await assert.rejects(act("approve", next(), 0, letter(more)), /authority_communication_/, JSON.stringify(more).slice(0, 80));
    const id = next(); await act("approve", id, 0, letter({ subject: "Dates" }));
    for (const on of ["", "2027-02-31", day(2), "1999-01-01"]) await no(act("record_sent", id, 1, { on }), "date|invalid");
    await no(act("follow_up", id, 1, { on: day(-1) }), "date"); await no(act("save_draft", id, 1, letter()), "not_a_draft");
    assert.equal((await list()).all, before + 1);
  });

  it("history cannot be rewritten or erased, not even by the table's owner", async () => {
    const id = next(); await act("approve", id, 0, letter({ subject: "Fixed words" }));
    await c.db.exec("reset role");
    for (const sql of ["update public.voiceup_authority_communications set body = 'x' where id = $1", "update public.voiceup_authority_communications set workspace_id = 'ws-two' where id = $1", "delete from public.voiceup_authority_communications where id = $1",
      "update public.voiceup_authority_communication_events set kind = 'delivered' where communication_id = $1", "delete from public.voiceup_authority_communication_events where communication_id = $1"]) await no(c.all(sql, [id]), "permanent");
  });

  it("filters, searches, pages and counts exactly; the export is recorded and carries no participant data", async () => {
    const before = await list(); await calm();
    for (let i = 0; i < 7; i++) await act("approve", next(), 0, letter({ subject: `Paging 100%_${i}`, locale: i % 2 ? "hi" : "en", channel: "physical_submission", contact: "" }));
    const all = await list({ limit: 100 }); assert.equal(all.all, before.all + 7); assert.equal(all.total, all.items.length); assert.equal(Object.values(all.counts).reduce((a, b) => a + b, 0), all.all);
    assert.equal((await list({ search: "100%_" })).total, 7); assert.equal((await list({ search: "100x" })).total, 0); assert.equal((await list({ search: "Paging", locale: "hi" })).total, 3);
    const seen = []; let after; do { const page = await list({ search: "Paging", limit: 3, after }); seen.push(...page.items.map((i) => i.id)); after = page.more ? page.items.at(-1).id : undefined; } while (after);
    assert.equal(new Set(seen).size, 7); assert.equal(all.items[0].body, undefined);
    assert.equal((await list({ from: day(1) })).total, 0); assert.equal((await list({ status: "delivered" })).total, all.counts.delivered); assert.equal((await list({ authority: "mla" })).items.every((i) => i.authorityId === "mla"), true);
    const out = await list({ search: "Paging", export: true }); assert.equal(out.items.length, 7); assert.ok(out.items[0].body); assert.doesNotMatch(JSON.stringify(out), /participantConsent|appeal_?id|Sunita/i);
    assert.equal((await c.all("select count(*)::int n from public.voiceup_authority_communication_events where kind = 'exported'"))[0].n, 1);
    await no(list({ export: true }, { as: STRANGER }), "denied");
  });

  it("takes over device records once, marks them, and never turns them into delivery", async () => {
    const at = new Date(Date.now() - 5 * 864e5).toISOString(), a = next(), b = next();
    const records = [{ id: a, channel: "official_email", recipient: "law@odisha.gov.in", subject: "Old", body: "Old words", at }, { id: b, channel: "whatsapp", recipient: "Office", subject: "Old 2", body: "Words", at, reportedSent: true, sentAt: at, status: "delivered" }, { id: "bad", channel: "whatsapp", recipient: "x", subject: "s", body: "b", at }, { id: next(), channel: "whatsapp", recipient: "x", subject: "s", body: "b", at: "2999-01-01" }];
    const bring = async (as = ADMIN, w = W, campaign = C) => (await c.as("authenticated", as, "select public.voiceup_import_authority_communications($1, $2, $3) r", [w, campaign, JSON.stringify(records)]))[0].r;
    const first = await bring(); assert.equal(first.added, 2); assert.equal(first.refused.length, 2);
    const second = await bring(); assert.equal(second.added, 0); assert.equal(second.known, 2);
    const x = await get(a), y = await get(b); assert.equal(x.origin, "device"); assert.equal(x.status, "approved"); assert.equal(x.contactState, "typed"); assert.equal(x.sentOn, null); assert.equal(x.approvedAt, null); assert.equal(y.status, "recorded_manually"); assert.ok(y.sentOn);
    await no(deliver(a, "q", "queued"), "not_allowed"); await no(bring(STRANGER), "denied");
    assert.equal((await bring(STRANGER, OTHER, "elsewhere")).added, 0);
  });

  it("one person cannot flood it", async () => {
    const id = next(); let r = await act("approve", id, 0, letter({ subject: "Fast" }));
    await assert.rejects((async () => { for (let i = 0; i < 25; i++) r = await act("open_app", id, r.revision); })(), /too_fast/);
  });

  it("the rollback keeps records, and the migration takes them up again", async () => {
    const before = (await list()).all; await c.db.exec("reset role");
    // Rollbacks run in the opposite order of the migrations: the ones that build on this history go first.
    await c.db.exec(c.file("rollbacks/20270102130000_authority_authorization_and_export.rollback.sql"));
    await c.db.exec(c.file("rollbacks/20270102100000_authority_engagement.rollback.sql"));
    await c.db.exec(c.file("rollbacks/20270101010000_authority_communication_history.rollback.sql"));
    await no(list(), "does not exist");
    await c.db.exec(c.file("migrations/20270101010000_authority_communication_history.sql"));
    assert.equal((await list()).all, before);
    await c.db.exec("reset role; drop trigger voiceup_authority_communication_guard on public.voiceup_authority_communication_events; drop trigger voiceup_authority_communication_guard on public.voiceup_authority_communications; delete from public.voiceup_authority_communication_events; delete from public.voiceup_authority_communications;");
    await c.db.exec(c.file("rollbacks/20270102100000_authority_engagement.rollback.sql")); // now that no record is left, its columns and table go too
    await c.db.exec(c.file("rollbacks/20270101010000_authority_communication_history.rollback.sql"));
    assert.equal((await c.all("select count(*)::int n from pg_class where relname like 'voiceup_authority_communication%'"))[0].n, 0);
    assert.equal((await c.all("select count(*)::int n from pg_proc where proname like 'voiceup%authority_communication%' or proname = 'voiceup_record_authority_delivery'"))[0].n, 0);
  });
});

test("native PostgreSQL: of two people who approve the same letter at once, exactly one succeeds", { skip: nativeSkip, timeout: 600000 }, async () => {
  const pg = await startNative({ prefix: "authority-history-" });
  try {
    const main = await pg.connect(); main.on("notice", () => {});
    const c = await startFullChain({ native: main }); await prepare(c);
    const person = async (id) => { const db = await pg.connect(); await db.query(`set request.jwt.claim.sub = '${id}'; set request.jwt.claim.role = 'authenticated'; set role authenticated;`); return db; };
    const people = [await person(ADMIN), await person(ADMIN2)], words = letter({ subject: "Same moment" });
    for (let round = 0; round < 5; round++) {
      const body = "Round " + round, results = await Promise.allSettled(people.map((db) => db.query(MANAGE, [W, C, "approve", next(), 0, next(), { ...words, body }])));
      assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]); assert.match(results.find((r) => r.reason).reason.message, /duplicate/);
      const id = results.find((r) => r.value).value.rows[0].r.id, steps = await Promise.allSettled(people.map((db, i) => db.query(MANAGE, [W, C, i ? "withdraw" : "record_sent", id, 1, next(), i ? {} : { on: today }])));
      assert.deepEqual(steps.map((r) => r.status).sort(), ["fulfilled", "rejected"]); assert.match(steps.find((r) => r.reason).reason.message, /changed/);
      const request = next(), same = next(), twice = await Promise.all([0, 0].map((i) => people[i].query(MANAGE, [W, C, "approve", same, 0, request, { ...words, body: body + " again" }]))); assert.equal(twice.length, 2);
      assert.equal((await main.query("reset role; select 1")) && (await main.query("select count(*)::int n from public.voiceup_authority_communication_events where communication_id = $1", [same])).rows[0].n, 1);
    }
  } finally { await pg.stop(); }
});
