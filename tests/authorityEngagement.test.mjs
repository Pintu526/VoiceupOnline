// Approval, acknowledgement, escalation, closing, responsibility and the campaign's own rules, on the repository's real migrations. Needs PGLITE_DIR.
import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import { startFullChain } from "./support/fullChainDb.mjs";
import { nativeSkip, startNative } from "./support/nativePg.mjs";

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const W = "ws-one", OTHER = "ws-two", C = "gau", D = "other-campaign";
const PLATFORM = uuid(1), ADMIN = uuid(2), CAMPAIGN = uuid(3), STRANGER = uuid(4), SUPPORTER = uuid(5), ADMIN2 = uuid(6), GONE = uuid(7);
const day = (n) => new Date(Date.now() + 5.5 * 3600e3 + n * 864e5).toISOString().slice(0, 10), today = day(0);
const office = (id) => ({ id, name: `Office ${id}`, department: "Law Department", position: "Secretary", email: "", phone: "", address: "" });
const FILE = { id: "a".repeat(64), name: "Receipt.pdf", size: 5000, mime: "application/pdf", alt: "" };
let phones = 0;
const signer = (i, district, status = "verified", campaignId = C) => ({ id: `${campaignId}-${district}-${status}-${i}`, campaignId, name: `Private Person ${i}`, phone: `+91 98765 4${String(phones).padStart(4, "0")}`, email: `p${phones++}@home.test`, status, district });
const many = (n, ...rest) => Array.from({ length: n }, (_, i) => signer(i, ...rest));
const workspace = (id) => ({ organization: { id: "org-" + id, name: "Gomata Seva Forum" }, campaigns: [{ id: id === W ? C : "elsewhere", title: "T", campaignMedia: [FILE] }, ...(id === W ? [{ id: D, title: "Other", authorityLockedBySaas: true }] : [])],
  authorities: ["law", "cm", "cs", "gov"].map(office), signers: id === W ? [...many(60, "Cuttack"), ...many(41, "Puri"), ...many(3, "Boudh"), ...many(5, "Cuttack", "pending"), ...many(30, "Angul", "verified", D)] : [] });

async function prepare(c) {
  assert.deepEqual(c.notApplied.filter((m) => /^2027/.test(m.name)), []);
  for (const n of [1, 2, 3, 4, 5, 6, 7]) await c.all("insert into auth.users (id, email, email_confirmed_at, aud, role) values ($1, $2, now(), 'authenticated', 'authenticated')", [uuid(n), `p${n}@example.test`]);
  for (const id of [W, OTHER]) await c.all("insert into public.voiceup_workspaces (id, data) values ($1, $2)", [id, workspace(id)]);
  for (const [w, id] of [[W, C], [W, D], [OTHER, "elsewhere"]]) await c.all("insert into public.voiceup_campaign_identity_registry (workspace_id, campaign_id, normalized_slug, organization_id) values ($1, $2, $2, 'org-' || $1) on conflict do nothing", [w, id]);
  for (const [w, user, role, active] of [[W, PLATFORM, "platform_owner", true], [W, ADMIN, "workspace_admin", true], [W, ADMIN2, "workspace_admin", true], [W, GONE, "workspace_admin", false], [W, CAMPAIGN, "campaign_admin", true], [OTHER, STRANGER, "workspace_admin", true]])
    await c.all("insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, email) values ($1, $2, $3, $4, $5)", [w, user, role, active, user.slice(-1) + "@example.test"]);
  for (const id of [C, D]) await c.all("insert into public.workspace_resource_members (workspace_id, application_key, resource_type, resource_id, user_id, role, active) values ($1, 'voiceup', 'campaign', $2, $3, 'campaign_admin', true)", [W, id, CAMPAIGN]);
}
const letter = (more = {}) => ({ authorityId: "law", channel: "physical_submission", subject: "An appeal", body: "Please consider the proposal.", locale: "en", templateVersion: "authority-letter@1", ...more });
let n = 1000; const next = () => uuid(n++);

describe("authority engagement in the database", () => {
  let c, skip = false;
  const rpc = (name) => async (action, id, revision, input = {}, { as = ADMIN, w = W, campaign = C, request = next(), role = "authenticated" } = {}) =>
    (await c.as(role, as, `select public.${name}($1, $2, $3, $4, $5, $6, $7) r`, [w, campaign, action, id, revision, request, input]))[0].r;
  const act = rpc("voiceup_manage_authority_communication"), step = rpc("voiceup_advance_authority_communication");
  const read = (name) => async (args, { as = ADMIN, w = W, campaign = C, role = "authenticated" } = {}) => (await c.as(role, as, `select public.${name}(${["$1", "$2", ...args.map((_, i) => `$${i + 3}`)].join(", ")}) r`, [w, campaign, ...args]))[0].r;
  const list = (filters, who) => read("voiceup_list_authority_communications")([filters], who), get = (id, who) => read("voiceup_get_authority_communication")([id], who);
  const overview = (who) => read("voiceup_authority_engagement_overview")([], who), rules = (revision, policy, who) => read("voiceup_save_authority_communication_policy")([revision, policy], who);
  const no = (promise, message) => assert.rejects(promise, (e) => { assert.match(e.message, new RegExp(message)); return true; });
  const calm = () => c.db.exec("reset role; alter table public.voiceup_authority_communication_events disable trigger user; update public.voiceup_authority_communication_events set created_at = created_at - interval '2 minutes'; alter table public.voiceup_authority_communication_events enable trigger user;");
  const fresh = async () => { await calm(); await c.db.exec("alter table public.voiceup_authority_communication_events disable trigger user; alter table public.voiceup_authority_communications disable trigger user; delete from public.voiceup_authority_communication_events; delete from public.voiceup_authority_communications; delete from public.voiceup_authority_communication_policies; alter table public.voiceup_authority_communication_events enable trigger user; alter table public.voiceup_authority_communications enable trigger user;"); };
  const sent = async (more) => { const id = next(); await act("approve", id, 0, letter(more)); const r = await act("record_sent", id, 1, { on: day(-3) }); return { id, rev: r.revision }; };
  before(async () => { c = await startFullChain({}); if (!c) { skip = true; return; } await prepare(c); }, { timeout: 600000 });
  after(async () => { await c?.db.close(); });
  const it = (name, run) => test(name, async (t) => { if (skip) return t.skip("PGLITE_DIR is not set"); await fresh(); await run(t); });

  it("walks a letter through every stage, and the stage always follows from the facts", async () => {
    const id = next(); let r = await act("save_draft", id, 0, letter()); assert.equal(r.stage, "draft");
    r = await step("request_approval", id, 1, { note: "Please read" }); assert.equal(r.stage, "awaiting_approval"); assert.equal(r.status, "draft");
    r = await step("decline_approval", id, 2, { note: "Name the Act" }, { as: ADMIN2 }); assert.equal(r.stage, "draft");
    r = await step("request_approval", id, 3); r = await act("approve", id, 4, letter(), { as: ADMIN2 }); assert.equal(r.stage, "approved");
    await no(step("acknowledge", id, 5, { on: today, reference: "D-1" }), "step_not_possible"); // nobody can acknowledge what was not handed over
    r = await act("record_sent", id, 5, { on: day(-5) }); assert.equal(r.stage, "manually_submitted");
    await no(step("acknowledge", id, 6, { on: today }), "evidence_needed"); await no(step("acknowledge", id, 6, { on: today, note: "They said yes" }), "evidence_needed");
    await no(step("acknowledge", id, 6, { on: day(-9), reference: "D-1" }), "date"); await no(step("acknowledge", id, 6, { on: day(1), reference: "D-1" }), "date");
    r = await step("acknowledge", id, 6, { on: day(-4), reference: "LAW/2027/118" }); assert.equal(r.stage, "acknowledged"); assert.equal(r.officeReference, "LAW/2027/118");
    r = await act("record_reply", id, 7, { on: day(-1) }); assert.equal(r.stage, "response_received");
    r = await act("follow_up", id, 8, { on: today }); assert.equal(r.stage, "follow_up_due"); assert.equal((await overview()).stages.follow_up_due, 1);
    r = await step("escalate", id, 9, { on: today, authorityId: "cs", note: "No decision" }); assert.equal(r.stage, "escalated"); assert.equal(r.escalatedTo.name, "Office cs"); assert.equal(r.followUpOn, null);
    r = await step("close", id, 10, { on: today, outcome: "partly_accepted" }); assert.equal(r.stage, "closed"); assert.equal(r.status, "recorded_manually", "closing says nothing about delivery");
    for (const later of [["record_reply", { on: today }], ["follow_up", { on: day(3) }], ["record_failure", { note: "x" }]]) await no(act(later[0], id, 11, later[1]), "authority_communication_closed");
    await no(step("escalate", id, 11, { on: today, authorityId: "gov" }), "closed");
    r = await step("reopen", id, 11); assert.equal(r.stage, "escalated");
    const seen = await get(id); assert.deepEqual(seen.events.map((e) => e.kind), ["draft_saved", "approval_requested", "approval_declined", "approval_requested", "approved", "sent_recorded", "acknowledged", "reply_recorded", "follow_up_set", "escalated", "closed", "reopened"]);
    assert.equal(seen.events[6].detail.reference, "LAW/2027/118"); assert.equal(seen.events[9].detail.to, "Office cs");
  });
  it("other words need another look, and with the rule a second person approves", async () => {
    await rules(0, { secondPerson: true });
    const id = next(); await act("save_draft", id, 0, letter()); await step("request_approval", id, 1);
    await no(act("approve", id, 2, letter()), "second_person");
    let r = await act("save_draft", id, 2, letter({ body: "Other words." })); assert.equal(r.stage, "draft", "the request ends with the text it was for");
    await no(act("approve", id, 3, letter({ body: "Words of the approver." }), { as: ADMIN2 }), "second_person"); // changing and approving in one step
    assert.equal((await get(id)).body, "Other words.");
    r = await act("approve", id, 3, letter({ body: "Other words." }), { as: ADMIN2 }); assert.equal(r.stage, "approved");
    await no(act("approve", next(), 0, letter({ subject: "Alone" })), "second_person"); assert.equal((await list({})).total, 1);
  });
  it("is closed to other workspaces, other campaigns, supporters, visitors and direct table access", async () => {
    const { id, rev } = await sent();
    for (const who of [{ as: SUPPORTER }, { as: STRANGER }, { as: GONE }, { as: STRANGER, w: OTHER, campaign: "elsewhere" }, { campaign: D }]) await no(step("close", id, rev, { on: today, outcome: "other" }, who), "denied");
    for (const who of [{ as: SUPPORTER }, { as: STRANGER }, { as: GONE }]) { await no(overview(who), "denied"); await no(rules(0, {}, who), "denied"); }
    for (const role of ["anon", "service_role"]) { await no(step("close", id, rev, {}, { as: null, role }), "permission denied"); await no(read("voiceup_authority_engagement_overview")([], { as: null, role }), "permission denied"); await no(read("voiceup_save_authority_communication_policy")([0, {}], { as: null, role }), "permission denied"); }
    for (const role of ["anon", "authenticated", "service_role"]) for (const sql of ["select * from public.voiceup_authority_communication_policies", "update public.voiceup_authority_communications set closed_on = now()", "select public.voiceup_authority_signature_summary('ws-one', 'gau')", "select * from public.voiceup_authority_communication_team('ws-one', 'gau')"])
      await no(c.as(role, role === "authenticated" ? ADMIN : null, sql), "permission denied");
    assert.equal((await step("set_reference", id, rev, { reference: "PORTAL-77" }, { as: CAMPAIGN })).officeReference, "PORTAL-77", "a campaign admin works in the own campaign");
  });
  it("answers a repeated click once and refuses an outdated page", async () => {
    const { id, rev } = await sent(), request = next();
    const a = await step("set_reference", id, rev, { reference: "X1" }, { request }), b = await step("set_reference", id, rev, { reference: "X1" }, { request });
    assert.equal(a.revision, b.revision); assert.equal((await get(id)).events.filter((e) => e.kind === "reference_recorded").length, 1);
    await no(step("close", id, rev, { on: today, outcome: "other" }), "changed"); const second = await sent({ subject: "Two" }); await no(step("set_reference", second.id, second.rev, { reference: "X1" }, { request }), "replay_mismatch");
  });
  it("assigns only people who may open the history, and shows each their own letters", async () => {
    const { id, rev } = await sent();
    for (const person of [STRANGER, SUPPORTER, GONE]) await no(step("assign", id, rev, { person }), "person_unknown");
    const r = await step("assign", id, rev, { person: CAMPAIGN }); assert.equal(r.assignedName, "p3@example.test");
    assert.equal((await list({ mine: true }, { as: CAMPAIGN })).total, 1); assert.equal((await list({ mine: true })).total, 0); assert.equal((await overview({ as: CAMPAIGN })).mine, 1);
    assert.deepEqual((await overview()).team.map((t) => t.name), ["p1@example.test", "p2@example.test", "p3@example.test", "p6@example.test"]);
    assert.equal((await step("assign", id, rev + 1, {})).assignedTo, null);
  });
  it("keeps evidence as a campaign document or a secure address, and nothing else", async () => {
    const { id, rev } = await sent();
    for (const bad of [{ link: "http://x.in/a" }, { link: "javascript:alert(1)" }, { link: "https://user@x.in/" }]) await no(step("add_evidence", id, rev, bad), "evidence_invalid");
    await no(step("add_evidence", id, rev, {}), "evidence_needed"); await no(step("add_evidence", id, rev, { documentId: "nope" }), "document_unknown");
    let r = await step("add_evidence", id, rev, { documentId: FILE.id }); assert.equal(r.evidence[0].name, "Receipt.pdf"); assert.equal(r.stage, "manually_submitted", "evidence alone claims nothing");
    r = await step("acknowledge", id, rev + 1, { on: today, link: "https://cm.odisha.gov.in/receipt/9", note: "Receipt page" }); assert.equal(r.evidence.length, 2); assert.equal(r.stage, "acknowledged");
  });
  it("finds by stage and reference, and counts the stages", async () => {
    const a = await sent(), b = await sent({ subject: "Two", authorityId: "cm" }); await act("save_draft", next(), 0, letter({ subject: "Three" }));
    await step("acknowledge", a.id, a.rev, { on: today, reference: "DIARY-5" }); await step("close", b.id, b.rev, { on: today, outcome: "rejected" });
    const all = await list({}); assert.deepEqual(all.stages, { draft: 1, closed: 1, acknowledged: 1 });
    assert.deepEqual((await list({ stage: "closed" })).items.map((i) => i.subject), ["Two"]); assert.equal((await list({ search: "diary-5" })).total, 1); assert.equal((await list({ stage: "nonsense" })).total, 0);
    const offices = (await overview()).offices; assert.deepEqual(offices.map((o) => [o.id, o.letters, o.sent, o.acknowledged, o.open]).sort(), [["cm", 1, 1, 0, 0], ["law", 1, 1, 1, 1]]);
  });
  it("counts signatures without naming anybody or a small place", async () => {
    const s = (await overview()).signatures;
    assert.deepEqual(s, { verified: 104, waiting: 5, districts: [{ name: "Cuttack", count: 60 }, { name: "Puri", count: 41 }], districtsNotNamed: 1, on: today });
    assert.doesNotMatch(JSON.stringify(await overview()), /Private Person|home\.test|98765|Boudh|Angul/);
  });
  it("keeps the campaign's rules with a revision, and refuses rules that make no sense or that the role may not set", async () => {
    assert.deepEqual((await overview()).policy, { mode: "manual", milestones: [], everyDays: null, startsOn: null, byLocation: false, secondPerson: false, minimumDays: 0, individualAllowed: false, revision: 0 });
    for (const bad of [{ mode: "blast" }, { mode: "milestone" }, { mode: "scheduled", everyDays: 30 }, { milestones: [0] }, { milestones: ["x"] }, { minimumDays: 999 }, { milestones: Array.from({ length: 21 }, (_, i) => i + 1) }]) await no(rules(0, bad), "authority_policy_invalid");
    await no(rules(0, { individualAllowed: true }, { as: CAMPAIGN }), "individual_denied"); await no(rules(0, {}, { as: CAMPAIGN, campaign: D }), "policy_locked");
    const p = await rules(0, { mode: "milestone", milestones: [1000, 100, 100] }, { as: CAMPAIGN }); assert.deepEqual(p.milestones, [100, 1000]); assert.equal(p.revision, 1);
    await no(rules(0, { mode: "manual" }), "policy_changed"); assert.equal((await rules(1, { individualAllowed: true })).individualAllowed, true); assert.equal((await overview({ campaign: D })).policy.revision, 0);
  });
  it("asks for a summary at each milestone or date once, and two people cannot both begin it", async () => {
    await rules(0, { mode: "milestone", milestones: [50, 100, 1000] }); assert.deepEqual((await overview()).summariesDue.map((d) => d.key), ["milestone:50", "milestone:100"]);
    const id = next(); await act("save_draft", id, 0, letter({ subject: "Summary" })); await no(step("link_summary", id, 1, { key: "milestone:1000" }), "not_due");
    assert.equal((await step("link_summary", id, 1, { key: "milestone:100" })).summaryKey, "milestone:100"); assert.deepEqual((await overview()).summariesDue.map((d) => d.key), ["milestone:50"]);
    const other = next(); await act("save_draft", other, 0, letter({ subject: "Again" }), { as: ADMIN2 }); await no(step("link_summary", other, 1, { key: "milestone:100" }, { as: ADMIN2 }), "not_due");
    await act("withdraw", id, 2); assert.deepEqual((await overview()).summariesDue.map((d) => d.key), ["milestone:50", "milestone:100"]);
    await rules(1, { mode: "scheduled", everyDays: 30, startsOn: day(-65) }); assert.deepEqual((await overview()).summariesDue, [{ key: `schedule:${day(-5)}`, on: day(-5) }]);
    await rules(2, { mode: "scheduled", everyDays: 30, startsOn: day(2) }); assert.deepEqual((await overview()).summariesDue, []);
  });
  it("holds back a second letter to the same office within the days the campaign has set", async () => {
    await sent(); await rules(0, { minimumDays: 14 });
    await no(act("approve", next(), 0, letter({ subject: "Two" })), "too_soon"); await no(act("approve", next(), 0, letter({ subject: "Two", repeat: true })), "too_soon");
    assert.equal((await act("approve", next(), 0, letter({ subject: "Two", authorityId: "cm" }))).status, "approved", "another office is another matter");
  });
  it("the rollback gives the earlier functions back word for word, keeps records, and the migration can come again", async () => {
    const text = async () => (await c.all("select string_agg(pg_get_functiondef(p.oid), '' order by p.proname) t from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('voiceup_authority_communication_json', 'voiceup_list_authority_communications')"))[0].t;
    const columns = async () => (await c.all("select count(*)::int n from information_schema.columns where table_name = 'voiceup_authority_communications'"))[0].n;
    const before = await text(), wide = await columns(), { id, rev } = await sent(); await step("acknowledge", id, rev, { on: today, reference: "KEEP" });
    // the migration that corrects this one goes first on the way down and last on the way up
    const down = ["rollbacks/20270102130000_authority_authorization_and_export.rollback.sql", "rollbacks/20270102100000_authority_engagement.rollback.sql"].map(c.file).join("\n"), up = ["migrations/20270102100000_authority_engagement.sql", "migrations/20270102130000_authority_authorization_and_export.sql"].map(c.file).join("\n");
    await c.db.exec(down); assert.equal(await columns(), wide, "records keep their columns"); assert.doesNotMatch(await text(), /stage/);
    await no(step("close", id, rev + 1, { on: today, outcome: "other" }), "does not exist"); assert.equal((await list({})).total, 1, "the earlier history goes on");
    await c.db.exec(up); assert.equal(await text(), before); assert.equal((await get(id)).officeReference, "KEEP"); await c.db.exec(up); // a second time changes nothing
    await fresh(); await c.db.exec(down); assert.equal(await columns(), wide - 12); const original = /create or replace function public\.voiceup_list_authority[\s\S]*?\$\$;/.exec(c.file("migrations/20270101010000_authority_communication_history.sql"))[0];
    const now = await text(); await c.db.exec(original); assert.equal(await text(), now, "the same text as before this migration"); await c.db.exec(up); assert.equal(await text(), before);
  });
});

test("native PostgreSQL: of two people who begin the same summary at once, exactly one succeeds", { skip: nativeSkip, timeout: 900000 }, async () => {
  const pg = await startNative({ prefix: "authority-engagement-" }); try {
    const admin = await pg.connect(); admin.on("notice", () => {}); const c = await startFullChain({ native: admin }); await prepare(c);
    await admin.query("insert into public.voiceup_authority_communication_policies (workspace_id, campaign_id, mode, milestones, updated_by) values ($1, $2, 'milestone', '{100}', $3)", [W, C, ADMIN]);
    const people = await Promise.all([ADMIN, ADMIN2].map(async (who) => { const client = await pg.connect(); await client.query(`set request.jwt.claim.sub = '${who}'; set request.jwt.claim.role = 'authenticated'; set role authenticated;`); return client; }));
    const ids = [next(), next()];
    for (const [i, client] of people.entries()) await client.query("select public.voiceup_manage_authority_communication($1, $2, 'save_draft', $3, 0, $4, $5)", [W, C, ids[i], next(), letter({ subject: `S${i}` })]);
    const results = await Promise.allSettled(people.map((client, i) => client.query("select public.voiceup_advance_authority_communication($1, $2, 'link_summary', $3, 1, $4, $5)", [W, C, ids[i], next(), { key: "milestone:100" }])));
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]); assert.match(results.find((r) => r.status === "rejected").reason.message, /summary_not_due/);
  } finally { await pg.stop(); }
});
