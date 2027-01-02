// What the server refuses whatever a page sends, and the complete export, on the repository's real migrations. Needs PGLITE_DIR.
import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import { startFullChain } from "./support/fullChainDb.mjs";
import { nativeSkip, startNative } from "./support/nativePg.mjs";

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const W = "ws-one", OTHER = "ws-two", C = "gau", LOCKED = "locked", ODD = "odd-lock", ELSE = "elsewhere";
const PLATFORM = uuid(1), ADMIN = uuid(2), CAMPAIGN = uuid(3), STRANGER = uuid(4), SUPPORTER = uuid(5), ADMIN2 = uuid(6);
const office = (id) => ({ id, name: `Office ${id}`, department: "Law Department", position: "Secretary", email: "", phone: "", address: "" });
const workspace = (id) => ({ organization: { id: "org-" + id, name: "Gomata Seva Forum" }, authorities: ["law", "cm", "cs"].map(office), signers: [],
  campaigns: id === W ? [{ id: C, title: "T" }, { id: LOCKED, title: "L", authorityLockedBySaas: true }, { id: ODD, title: "O", authorityLockedBySaas: "true" }] : [{ id: ELSE, title: "E" }] });
const scopes = [[W, C], [W, LOCKED], [W, ODD], [OTHER, ELSE]];
async function prepare(c) {
  assert.deepEqual(c.notApplied.filter((m) => /^2027/.test(m.name)), []);
  for (const n of [1, 2, 3, 4, 5, 6]) await c.all("insert into auth.users (id, email, email_confirmed_at, aud, role) values ($1, $2, now(), 'authenticated', 'authenticated')", [uuid(n), `p${n}@example.test`]);
  for (const id of [W, OTHER]) await c.all("insert into public.voiceup_workspaces (id, data) values ($1, $2)", [id, workspace(id)]);
  for (const [w, id] of scopes) await c.all("insert into public.voiceup_campaign_identity_registry (workspace_id, campaign_id, normalized_slug, organization_id) values ($1, $2, $2, 'org-' || $1) on conflict do nothing", [w, id]);
  for (const [w, user, role] of [[W, PLATFORM, "platform_owner"], [W, ADMIN, "workspace_admin"], [W, ADMIN2, "workspace_admin"], [W, CAMPAIGN, "campaign_admin"], [OTHER, STRANGER, "workspace_admin"]])
    await c.all("insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, email) values ($1, $2, $3, true, $4)", [w, user, role, user.slice(-1) + "@example.test"]);
  for (const id of [C, LOCKED, ODD]) await c.all("insert into public.workspace_resource_members (workspace_id, application_key, resource_type, resource_id, user_id, role, active) values ($1, 'voiceup', 'campaign', $2, $3, 'campaign_admin', true)", [W, id, CAMPAIGN]);
}
const letter = (more = {}) => ({ authorityId: "law", channel: "physical_submission", subject: "An appeal", body: "Please consider the proposal.", locale: "en", templateVersion: "authority-letter@1", ...more });
let n = 1000; const next = () => uuid(n++);
const no = (promise, message) => assert.rejects(promise, (e) => { assert.match(e.message, new RegExp(message)); return true; });
const day = (n) => new Date(Date.now() + 5.5 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
/** Letters written straight into the table: same moment for groups of seven, so that only the id can order them. */
const fill = (c, count, { campaign = C, w = W, from = 0, appeal = null } = {}) => c.all(`insert into public.voiceup_authority_communications (id, workspace_id, campaign_id, application_key, authority_id, authority, channel, subject, body, locale, template_version, status, origin, contact_state, fingerprint, created_by, created_at, appeal_id)
  select ('10000000-0000-4000-8000-' || lpad((g + $4)::text, 12, '0'))::uuid, $1, $2, 'voiceup', case when g % 3 = 0 then 'cm' else 'law' end, '{"name":"Office"}', 'physical_submission', 'Letter ' || (g + $4), repeat('x', 200), case when g % 5 = 0 then 'or' else 'en' end, 't', 'draft', 'server', 'not_needed', md5((g + $4)::text) || md5('x'), $3, now() - make_interval(hours => (g + $4) / 7), $6::uuid from generate_series(1, $5) g`, [w, campaign, ADMIN, from, count, appeal]);

describe("authority authorization and complete export in the database", () => {
  let c, skip = false;
  const call = (name) => async (args, { as = ADMIN, w = W, campaign = C, role = "authenticated" } = {}) => (await c.as(role, as, `select public.${name}(${["$1", "$2", ...args.map((_, i) => `$${i + 3}`)].join(", ")}) r`, [w, campaign, ...args]))[0].r;
  const act = (action, id, rev, input = {}, who) => call("voiceup_manage_authority_communication")([action, id, rev, next(), input], who), step = (action, id, rev, input = {}, who) => call("voiceup_advance_authority_communication")([action, id, rev, next(), input], who);
  const list = (f, who) => call("voiceup_list_authority_communications")([f], who), get = (id, who) => call("voiceup_get_authority_communication")([id], who), overview = (who) => call("voiceup_authority_engagement_overview")([], who);
  const rules = (rev, p, who) => call("voiceup_save_authority_communication_policy")([rev, p], who), raw = async (rev, text, { as = ADMIN, campaign = C } = {}) => (await c.as("authenticated", as, "select public.voiceup_save_authority_communication_policy($1, $2, $3, $4::text::jsonb) r", [W, campaign, rev, text]))[0].r;
  const page = (id, f = {}, p = {}, who) => call("voiceup_export_authority_communications")([id, f, p], who);
  const whole = async (f = {}, size = 500, text = false, who) => { const id = next(), items = []; let p = { size, text }, pages = 0, r; do { r = await page(id, f, p, who); pages += 1; items.push(...r.items); p = { size, text, marker: r.marker, after: r.items.at(-1)?.id }; } while (r.more); return { id, items, pages, total: r.total }; };
  const fresh = () => c.db.exec("reset role; set session_replication_role = replica; delete from public.voiceup_authority_communication_events; delete from public.voiceup_authority_communications; delete from public.voiceup_authority_communication_policies; delete from public.voiceup_authority_policy_changes; set session_replication_role = origin;");
  const appealLetter = async () => { await c.db.exec("set session_replication_role = replica"); // as an earlier version could have stored one
    await c.all("insert into public.voiceup_individual_appeals (id, ownership_link_id, request_id, recipient_id, recipient_snapshot, reviewed_title, reviewed_appeal, locale, consent_version) values ($1, $1, $1, 'law', '{}', 'T', 'A', 'en', 'individual-letter-v1') on conflict do nothing", [uuid(77)]);
    await c.all("insert into public.voiceup_account_supporter_links (link_id, account_id, workspace_id, campaign_id, supporter_id, historical_campaign_slug, linked_by_auth_user_id) values ($1, $1, $2, $3, 's', $3, $4) on conflict do nothing", [uuid(77), W, C, SUPPORTER]); await fill(c, 1, { from: 900000, appeal: uuid(77) }); await c.db.exec("set session_replication_role = origin"); return "10000000-0000-4000-8000-000000900001"; };
  before(async () => { c = await startFullChain({}); if (!c) { skip = true; return; } await prepare(c); }, { timeout: 600000 });
  after(async () => { await c?.db.close(); });
  const it = (name, run) => test(name, async (t) => { if (skip) return t.skip("PGLITE_DIR is not set"); await fresh(); await run(t); });

  it("takes only real true and false: a campaign administrator cannot grant anything with a text or a number", async () => {
    for (const bad of ['"true"', '"t"', '"yes"', '"on"', '"1"', "1", "0", "null", "[true]", '{"a":true}', '""', '"false"'])
      for (const key of ["individualAllowed", "secondPerson", "byLocation"]) for (const as of [CAMPAIGN, ADMIN]) await no(raw(0, `{"${key}":${bad}}`, { as }), "authority_policy_invalid");
    await no(raw(0, '{"individualAllowed":true}', { as: CAMPAIGN }), "individual_denied"); await no(raw(0, '{"individualAllowed":false,"individualAllowed":true}', { as: CAMPAIGN }), "individual_denied"); // the last one counts
    assert.equal((await overview()).policy.revision, 0, "nothing was saved");
  });
  it("refuses every other value of the wrong type, out of range or unknown", async () => {
    for (const bad of ["null", "[]", '"x"', "1", '{"role":"workspace_admin"}', '{"individual_allowed":true}', '{"mode":1}', '{"mode":null}', '{"mode":"Manual"}', '{"minimumDays":"5"}', '{"minimumDays":-1}', '{"minimumDays":1.5}', '{"minimumDays":1e9}', '{"minimumDays":null}', '{"minimumDays":99999999999}',
      '{"everyDays":"30"}', '{"startsOn":"tomorrow"}', '{"startsOn":"2027-02-31"}', '{"startsOn":"now"}', '{"milestones":{}}', '{"milestones":null}', '{"milestones":["100"]}', '{"milestones":[1.5]}', '{"milestones":[999999999999]}', `{"mode":"${"x".repeat(5000)}"}`]) await no(raw(0, bad), "authority_policy_invalid");
  });
  it("keeps what was not sent, and lets a campaign administrator make rules stricter but not take a check away", async () => {
    await rules(0, { secondPerson: true, minimumDays: 7, mode: "milestone", milestones: [10] });
    const p = await rules(1, { byLocation: true }, { as: CAMPAIGN }); assert.deepEqual([p.secondPerson, p.minimumDays, p.mode, p.milestones, p.byLocation], [true, 7, "milestone", [10], true]);
    await no(rules(2, { secondPerson: false }, { as: CAMPAIGN }), "loosening_denied"); await no(rules(2, { minimumDays: 6 }, { as: CAMPAIGN }), "loosening_denied");
    assert.equal((await rules(2, { minimumDays: 20 }, { as: CAMPAIGN })).minimumDays, 20); assert.equal((await rules(3, { secondPerson: false, minimumDays: 0 })).secondPerson, false);
    const kept = await c.all("select revision, actor_role, before_rules->'minimumDays' was, after_rules->'minimumDays' now from public.voiceup_authority_policy_changes order by revision"); assert.deepEqual(kept.map((k) => [k.revision, k.actor_role, k.was, k.now]), [[1, "workspace_admin", null, 7], [2, "campaign_admin", 7, 7], [3, "campaign_admin", 7, 20], [4, "workspace_admin", 20, 0]]);
    for (const sql of ["update public.voiceup_authority_policy_changes set revision = 9", "delete from public.voiceup_authority_policy_changes"]) await no(c.db.exec(sql), "permanent");
    for (const role of ["anon", "authenticated", "service_role"]) await no(c.as(role, role === "authenticated" ? ADMIN : null, "select * from public.voiceup_authority_policy_changes"), "permission denied");
  });
  it("a lock of the SaaS administrator holds, also when its value cannot be read as false", async () => {
    for (const campaign of [LOCKED, ODD]) { await no(rules(0, { byLocation: true }, { as: CAMPAIGN, campaign }), "policy_locked"); assert.equal((await rules(0, { byLocation: true }, { campaign })).byLocation, true); }
  });
  it("only people of this workspace and campaign get anywhere, and an outdated page changes nothing", async () => {
    for (const who of [{ as: STRANGER }, { as: SUPPORTER }, { as: ADMIN, w: OTHER, campaign: ELSE }, { as: CAMPAIGN, campaign: "no-such" }, { as: STRANGER, campaign: ELSE }]) { await no(rules(0, {}, who), "denied"); await no(page(next(), {}, {}, who), "denied"); }
    await no(call("voiceup_save_authority_communication_policy")([0, {}, "other-app"]), "denied"); await no(call("voiceup_export_authority_communications")([next(), {}, {}, "other-app"]), "denied");
    for (const role of ["anon", "service_role"]) await no(page(next(), {}, {}, { as: null, role }), "permission denied");
    await rules(0, { secondPerson: true }); for (const rev of [0, 2, null]) await no(rules(rev, { secondPerson: false }), "policy_changed");
  });
  it("nobody hands in a letter of a single supporter for them: no role, no rule, no step", async () => {
    for (const allowed of [false, true]) {
      await fresh(); if (allowed) await rules(0, { individualAllowed: true });
      const id = await appealLetter();
      for (const as of [CAMPAIGN, ADMIN, PLATFORM]) { for (const more of [{}, { appealId: uuid(77) }]) for (const what of ["approve", "save_draft"]) await no(act(what, id, 1, letter(more), { as }), "individual_not_allowed"); await no(act("approve", next(), 0, letter({ appealId: uuid(77) }), { as }), "individual_not_allowed"); await no(step("request_approval", id, 1, {}, { as }), "individual_not_allowed"); }
      await c.db.exec("set session_replication_role = replica; update public.voiceup_authority_communications set status = 'approved', approved_by = created_by, approved_at = now(), revision = 2 where appeal_id is not null; set session_replication_role = origin");
      for (const [what, input] of [["open_app", {}], ["record_sent", { on: day(0) }]]) await no(act(what, id, 2, input), "individual_not_allowed");
      const after = await get(id); assert.equal(after.status, "approved"); assert.equal(after.events.length, 0, "nothing was done");
    }
  });
  it("a letter of a single supporter is counted and never shown, searched or exported with its words", async () => {
    const id = await appealLetter(); await fill(c, 2);
    const all = JSON.stringify([await list({}), await get(id), await whole({}, 10, true)]); assert.doesNotMatch(all, /Letter 900001/); assert.equal((await list({ search: "900001" })).total, 0); assert.equal((await list({})).total, 3);
    const shown = (await get(id)); assert.deepEqual([shown.subject, shown.body, shown.contact, shown.individual], ["", "", null, true]);
  });
  it("a second person, days between letters and the destination are checked by the server", async () => {
    await rules(0, { secondPerson: true, minimumDays: 10 }); const id = next(); await act("save_draft", id, 0, letter(), { as: CAMPAIGN });
    await no(act("approve", id, 1, letter(), { as: CAMPAIGN }), "second_person"); assert.equal((await act("approve", id, 1, letter(), { as: ADMIN })).status, "approved");
    await act("record_sent", id, 2, { on: day(0) }); const two = next(); await act("save_draft", two, 0, letter({ subject: "Two" }), { as: CAMPAIGN }); await no(act("approve", two, 1, letter({ subject: "Two" })), "too_soon|days|minimum");
    await fresh(); const portal = next(); await act("save_draft", portal, 0, letter({ channel: "government_portal" })); await no(act("approve", portal, 1, letter({ channel: "government_portal" })), "contact_invalid"); assert.equal((await get(portal)).status, "draft");
    assert.equal((await act("approve", portal, 1, letter({ channel: "government_portal", contact: "https://cm.odisha.gov.in/" }))).status, "approved");
  });

  for (const count of [0, 1, 9, 10, 1999, 2000, 2001, 5000]) it(`exports ${count} records completely, once each and in order`, async () => {
    await fill(c, count); const out = await whole(); assert.equal(out.total, count); assert.equal(out.items.length, count); assert.equal(out.pages, Math.max(1, Math.ceil(count / 500)));
    assert.equal(new Set(out.items.map((i) => i.id)).size, count); const key = (i) => i.createdAt + i.id; for (let i = 1; i < out.items.length; i += 1) assert.ok(key(out.items[i - 1]) > key(out.items[i]));
    assert.ok(out.items.every((i) => !("body" in i)), "a list carries no letters");
    const log = await c.all("select detail->>'step' s, detail->>'records' r, actor_id from public.voiceup_authority_communication_events where kind = 'exported' order by created_at, 1"); assert.deepEqual(log.map((l) => l.s).sort(), ["begun", "finished"]); assert.ok(log.every((l) => +l.r === count && l.actor_id === ADMIN));
  });
  it("keeps the filters on every page, and gives the text only when asked, in smaller pages", async () => {
    await fill(c, 450); const expected = (await c.all("select count(*)::int n from public.voiceup_authority_communications where authority_id = 'cm' and locale = 'or'"))[0].n;
    const out = await whole({ authority: "cm", locale: "or" }, 7); assert.equal(out.items.length, expected); assert.ok(out.pages > 2 && out.items.every((i) => i.authorityId === "cm" && i.locale === "or"));
    const text = await whole({}, 9999, true); assert.equal(text.pages, 5); assert.ok(text.items.every((i) => i.body.length === 200)); assert.doesNotMatch(JSON.stringify(text), /participantConsent|appeal_?id/i);
  });
  it("stops instead of mixing two states when something is added or changed in between, and a stopped export says so", async () => {
    await fill(c, 30); const id = next(), first = await page(id, {}, { size: 10 }); const go = { size: 10, marker: first.marker, after: first.items.at(-1).id };
    await act("save_draft", next(), 0, letter()); await no(page(id, {}, go), "export_changed"); await no(page(id, {}, { ...go, marker: undefined }), "export_changed");
    const again = await page(id, {}, { size: 10 }); assert.equal(again.total, 31); await step("assign", again.items[0].id, 1, { person: CAMPAIGN }); await no(page(id, {}, { size: 10, marker: again.marker, after: again.items.at(-1).id }), "export_changed");
    assert.deepEqual((await c.all("select detail->>'step' s from public.voiceup_authority_communication_events where kind = 'exported'")).map((r) => r.s), ["begun"], "begun once, never finished");
    for (const bad of [{ after: "x" }, { size: "many" }, { after: uuid(5), marker: again.marker }]) await no(page(next(), {}, bad), "export_changed|invalid");
  });
  it("losing the right to see the campaign ends an export at the next page", async () => {
    await fill(c, 20); const id = next(), first = await page(id, {}, { size: 5 }, { as: CAMPAIGN }); await c.db.exec("update public.workspace_resource_members set active = false, revoked_at = now() where role = 'campaign_admin'");
    await no(page(id, {}, { size: 5, marker: first.marker, after: first.items.at(-1).id }, { as: CAMPAIGN }), "denied"); await c.db.exec("update public.workspace_resource_members set active = true, revoked_at = null where role = 'campaign_admin'");
  });
  it("the earlier way to export refuses a part, and other campaigns never mix in", async () => {
    await fill(c, 2001); await fill(c, 5, { campaign: LOCKED, from: 700000 }); await no(list({ export: true }), "export_too_large"); assert.equal((await whole({}, 500, false, { campaign: LOCKED })).items.length, 5); assert.equal((await list({ export: true, locale: "or" })).items.length, 400);
  });
  it("rolls back with every record and rule, and applies twice", async () => {
    await rules(0, { secondPerson: true }); await act("save_draft", next(), 0, letter()); const text = async () => (await c.all("select string_agg(pg_get_functiondef(p.oid), '' order by p.proname) t from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname like 'voiceup%authority%' and p.prokind = 'f'"))[0].t, before = await text();
    const down = c.file("rollbacks/20270102130000_authority_authorization_and_export.rollback.sql"), up = c.file("migrations/20270102130000_authority_authorization_and_export.sql");
    await c.db.exec("reset role"); await c.db.exec(down); await no(page(next()), "does not exist"); assert.equal((await list({})).total, 1); assert.equal((await overview()).policy.secondPerson, true); assert.equal((await c.all("select count(*)::int n from public.voiceup_authority_policy_changes"))[0].n, 1);
    const earlier = /create or replace function public\.voiceup_save_authority_communication_policy[\s\S]*?\nend \$\$;/.exec(c.file("migrations/20270102100000_authority_engagement.sql"))[0], now = await text(); await c.db.exec(earlier); assert.equal(await text(), now, "word for word the earlier function");
    await c.db.exec(up); await c.db.exec(up); assert.equal(await text(), before); await no(raw(1, '{"individualAllowed":"true"}', { as: CAMPAIGN }), "invalid");
  });
});

test("native PostgreSQL: rules saved at once, and an export while letters are written", { skip: nativeSkip, timeout: 900000 }, async () => {
  const pg = await startNative({ prefix: "authority-auth-" }); try {
    const main = await pg.connect(); main.on("notice", () => {}); const c = await startFullChain({ native: main }); await prepare(c); await fill(c, 5000); await main.query("analyze");
    const person = async (id) => { const db = await pg.connect(); await db.query(`set request.jwt.claim.sub = '${id}'; set request.jwt.claim.role = 'authenticated'; set role authenticated;`); return db; }, [a, b] = [await person(ADMIN), await person(ADMIN2)];
    const save = (db) => db.query("select public.voiceup_save_authority_communication_policy($1, $2, 0, $3)", [W, C, { minimumDays: 3 }]), both = await Promise.allSettled([save(a), save(b)]);
    assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]); assert.match(both.find((r) => r.status === "rejected").reason.message, /policy_changed/);
    const page = async (id, p) => (await a.query("select public.voiceup_export_authority_communications($1, $2, $3, '{}', $4) r", [W, C, id, p])).rows[0].r; let tries = 0, items; const writer = (async () => { for (let i = 0; i < 3; i += 1) await b.query("select public.voiceup_manage_authority_communication($1, $2, 'save_draft', $3, 0, $4, $5)", [W, C, next(), next(), letter({ subject: `W${i}` })]); })();
    for (let done = false; !done;) { tries += 1; assert.ok(tries < 20); const id = next(); items = []; let p = { size: 500 }; try { for (;;) { const r = await page(id, p); items.push(...r.items); if (!r.more) { assert.equal(items.length, r.total); done = true; break; } p = { size: 500, marker: r.marker, after: r.items.at(-1).id }; } } catch (e) { assert.match(e.message, /export_changed/); } }
    await writer; assert.equal(new Set(items.map((i) => i.id)).size, items.length); assert.ok(items.length >= 5000 && items.length <= 5003);
  } finally { await pg.stop(); }
});
