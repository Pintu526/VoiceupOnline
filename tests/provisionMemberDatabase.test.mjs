// Giving somebody a campaign, on the repository's real schema and migrations, where the address of a member must be filled. Needs PGLITE_DIR.
import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import { startFullChain } from "./support/fullChainDb.mjs";
import { nativeSkip, startNative } from "./support/nativePg.mjs";

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, W = "ws-one", FN = "public.voiceup_provision_workspace_member_atomic";
const PLATFORM = uuid(1), ADMIN = uuid(2), NEW = uuid(3), SECOND = uuid(4), STRANGER = uuid(5), PHONE_ONLY = uuid(6), FORMER = uuid(7);
const no = (promise, message) => assert.rejects(promise, (e) => { assert.match(e.message, new RegExp(message)); return true; });
async function prepare(c) {
  assert.deepEqual(c.notApplied.filter((m) => /^2027/.test(m.name)), []);
  for (const [id, email] of [[PLATFORM, "owner@example.test"], [ADMIN, "admin@example.test"], [NEW, "New.Person@Example.test"], [SECOND, "second@example.test"], [STRANGER, "stranger@example.test"], [PHONE_ONLY, null], [FORMER, "former@example.test"]]) await c.all("insert into auth.users (id, email, aud, role) values ($1, $2, 'authenticated', 'authenticated')", [id, email]);
  for (const id of [W, "ws-two"]) await c.all("insert into public.voiceup_workspaces (id, data) values ($1, $2)", [id, { organization: { id: "org-" + id, name: "O" }, campaigns: [{ id: id + "-gau", title: "T" }, { id: id + "-two", title: "T" }], authorities: [], signers: [] }]);
  for (const [w, user, role, active] of [[W, PLATFORM, "platform_owner", true], [W, ADMIN, "workspace_admin", true], ["ws-two", STRANGER, "workspace_admin", true], [W, FORMER, "workspace_admin", false]]) await c.all("insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, email) values ($1, $2, $3, $4, $5)", [w, user, role, active, "kept@example.test"]);
}
const args = (o = {}) => { const a = { actor: ADMIN, w: W, user: NEW, role: "campaign_admin", type: "campaign", id: "ws-one-gau", expected: null, ...o }; return [a.actor, a.w, a.user, "voiceup", a.role, a.type, a.id, a.id, a.expected]; };
const sql = `select ${FN}(p_actor_user_id => $1, p_workspace_id => $2, p_target_user_id => $3, p_application_key => $4, p_role => $5, p_resource_type => $6, p_resource_id => $7, p_resource_slug => $8, p_expected_previous_assignment_id => $9) r`;

describe("provisioning in the database", () => {
  let c, skip = false; const give = async (o, role = "service_role") => (await c.as(role, null, sql, args(o)))[0].r;
  const member = async (user, w = W) => (await c.all("select email, role, active from public.voiceup_workspace_members where workspace_id = $1 and user_id = $2", [w, user])), places = (user) => c.all("select resource_id, active from public.workspace_resource_members where user_id = $1 order by 1, 2", [user]);
  const reset = () => c.db.exec(`reset role; set session_replication_role = replica; delete from public.workspace_resource_members; delete from public.voiceup_workspace_members where user_id not in ('${PLATFORM}', '${ADMIN}', '${STRANGER}', '${FORMER}'); update public.voiceup_workspace_members set active = false, role = 'workspace_admin' where user_id = '${FORMER}'; set session_replication_role = origin;`);
  before(async () => { c = await startFullChain({}); if (!c) { skip = true; return; } await prepare(c); }, { timeout: 600000 });
  after(async () => { await c?.db.close(); });
  const it = (name, run) => test(name, async (t) => { if (skip) return t.skip("PGLITE_DIR is not set"); await reset(); await run(t); });

  it("the earlier function failed here with the reported error; the correction gives the campaign and keeps the person's own address", async () => {
    assert.equal((await c.all("select attnotnull from pg_attribute where attrelid = 'public.voiceup_workspace_members'::regclass and attname = 'email'"))[0].attnotnull, true);
    await c.db.exec(c.file("rollbacks/20270102140000_provision_member_email.rollback.sql")); await no(give(), 'null value in column "email"'); assert.deepEqual([await member(NEW), await places(NEW)], [[], []], "nothing half done");
    await c.db.exec(c.file("migrations/20270102140000_provision_member_email.sql")); const r = await give(); assert.equal(r.transition, "create"); assert.deepEqual(await member(NEW), [{ email: "new.person@example.test", role: "campaign_admin", active: true }]); assert.deepEqual(await places(NEW), [{ resource_id: "ws-one-gau", active: true }]);
  });
  it("the same request again changes nothing and adds nobody twice", async () => {
    const a = await give(), b = await give(); assert.equal(b.transition, "already_active"); assert.equal(a.assignmentId, b.assignmentId); assert.equal((await member(NEW)).length, 1); assert.equal((await places(NEW)).length, 1);
    await give({ id: "ws-one-two" }); assert.equal((await member(NEW)).length, 1); assert.equal((await places(NEW)).length, 2);
  });
  it("never makes up an address: an account without one is refused with a clear reason, and nothing is stored", async () => {
    await no(give({ user: PHONE_ONLY }), "voiceup:member_email_required"); await no(give({ user: uuid(99) }), "voiceup:member_account_unknown"); assert.deepEqual([await member(PHONE_ONLY), await places(PHONE_ONLY)], [[], []]);
  });
  it("raises nobody: administrators keep their role, and a former one does not come back as one", async () => {
    await give({ user: ADMIN }); assert.deepEqual(await member(ADMIN), [{ email: "kept@example.test", role: "workspace_admin", active: true }]);
    await give({ user: FORMER, id: "ws-one-two" }); assert.deepEqual(await member(FORMER), [{ email: "kept@example.test", role: "campaign_admin", active: true }]);
    for (const actor of [STRANGER, NEW, FORMER]) await no(give({ actor, user: SECOND }), "forbidden"); await no(give({ role: "platform_owner", type: "workspace", id: W }), "platform_privilege_required"); await no(give({ actor: PLATFORM, role: "platform_owner" }), "platform_privilege_required");
    for (const role of ["anon", "authenticated"]) await no(give({}, role), "permission denied");
  });
  it("replaces one person by another only from the state that was seen", async () => {
    const first = await give(); await no(give({ user: SECOND, expected: uuid(50) }), "assignment_version_conflict"); assert.deepEqual(await member(SECOND), [], "the refused change left no member behind");
    assert.equal((await give({ user: SECOND, expected: first.assignmentId })).transition, "replace"); assert.deepEqual(await places(NEW), [{ resource_id: "ws-one-gau", active: false }]);
  });
  it("works where the address is optional or has no column, and applies and rolls back repeatedly", async () => {
    await c.db.exec("begin; alter table public.voiceup_workspace_members alter column email drop not null;"); await c.db.exec("set local request.jwt.claim.role = 'service_role'");
    await c.all(sql, args({ user: PHONE_ONLY })); assert.deepEqual(await member(PHONE_ONLY), [{ email: null, role: "campaign_admin", active: true }]); await c.db.exec("rollback");
    await c.db.exec("begin; alter table public.voiceup_workspace_members drop column email cascade; set local request.jwt.claim.role = 'service_role'"); await c.all(sql, args()); assert.equal((await c.all("select role from public.voiceup_workspace_members where user_id = $1", [NEW]))[0].role, "campaign_admin"); await c.db.exec("rollback");
    const text = async () => (await c.all("select pg_get_functiondef(p.oid) t from pg_proc p where proname = 'voiceup_provision_workspace_member_atomic'"))[0].t, now = await text(), down = c.file("rollbacks/20270102140000_provision_member_email.rollback.sql"), up = c.file("migrations/20270102140000_provision_member_email.sql");
    await c.db.exec(up); assert.equal(await text(), now); await c.db.exec(down); const before = await text(); assert.doesNotMatch(before, /v_member_email/); await c.db.exec(down); assert.equal(await text(), before);
    const source = c.file("migrations/20261212030000_security_and_governance_remediation.sql"), at = source.indexOf("create or replace function public.voiceup_provision_workspace_member_atomic("); await c.db.exec(source.slice(at, source.indexOf("\n$$;", at) + 4)); assert.equal(await text(), before, "word for word the earlier function");
    await c.db.exec(up); assert.equal(await text(), now);
  });
});

test("native PostgreSQL: two administrators give the same new person the same campaign at once: one member, one assignment", { skip: nativeSkip, timeout: 900000 }, async () => {
  const pg = await startNative({ prefix: "provision-" }); try {
    const main = await pg.connect(); main.on("notice", () => {}); const c = await startFullChain({ native: main }); await prepare(c);
    const clients = await Promise.all([1, 2, 3, 4].map(async () => { const db = await pg.connect(); await db.query("set request.jwt.claim.role = 'service_role'; set role service_role"); return db; }));
    const out = await Promise.all(clients.map((db, i) => db.query(sql, args({ actor: i % 2 ? ADMIN : PLATFORM })).then((r) => r.rows[0].r))); assert.equal(new Set(out.map((r) => r.assignmentId)).size, 1); assert.equal(out.filter((r) => r.transition === "create").length, 1);
    assert.deepEqual((await c.all("select count(*)::int n, max(email) e from public.voiceup_workspace_members where user_id = $1", [NEW]))[0], { n: 1, e: "new.person@example.test" });
  } finally { await pg.stop(); }
});
