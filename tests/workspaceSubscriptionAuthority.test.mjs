// Plan, state, limits, credits and features of a workspace are VoiceUp's: an ordinary save keeps them, only billing and VoiceUp's platform
// administration change them. The database part runs on the repository's real migrations (PGlite, PGLITE_DIR) and is skipped without it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after, before, describe } from "node:test";
import { PROTECTED_SUBSCRIPTION_FIELDS, preserveSubscriptionTerms } from "../supabase/functions/_shared/subscriptionAuthority.ts";
import { subscriptionPlans } from "../src/data.ts";
import { startFullChain } from "./support/fullChainDb.mjs";

const VERSION = "20261228141500", read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const edge = read("supabase/functions/voiceup-workspace-state/index.ts");
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

test("the save function keeps the commercial terms of the server and leaves everything else as asked", () => {
  const held = { organization: { id: "o", name: "Old", plan: "Starter", subscriptionStatus: "Suspended", monthlySignatureLimit: 1000 }, campaigns: [] };
  const asked = { organization: { id: "o", name: "New", billingEmail: "a@example.test", plan: "Enterprise", subscriptionStatus: "Active", monthlySignatureLimit: 500000, seats: 99, customBranding: true }, campaigns: [{ id: "c" }] };
  const result = preserveSubscriptionTerms(held, asked);
  assert.deepEqual(result, { organization: { id: "o", name: "New", billingEmail: "a@example.test", plan: "Starter", subscriptionStatus: "Suspended", monthlySignatureLimit: 1000 }, campaigns: [{ id: "c" }] });
  assert.equal(asked.organization.plan, "Enterprise", "the request itself is not changed");
  assert.equal("plan" in preserveSubscriptionTerms({}, asked).organization, false, "without a stored plan nobody gets one from the browser");
});

test("the save function checks limits against the preserved terms, and only the verified platform route is let through", () => {
  const save = edge.slice(edge.indexOf("async function saveVersionedWorkspace"), edge.indexOf("Deno.serve"));
  const at = (text) => { const i = save.indexOf(text); assert.ok(i > 0, text); return i; };
  assert.ok(at('authorization.route === "platform_admin"') < at("preserveSubscriptionTerms(snapshot.state, merged.state)"));
  assert.ok(at("preserveSubscriptionTerms(snapshot.state, merged.state)") < at("validateStateChange(snapshot.state, nextState, platformAdmin)"));
  assert.ok(at("validateStateChange(snapshot.state, nextState, platformAdmin)") < at("commitWorkspaceStateAtomic(admin"));
  assert.doesNotMatch(save, /nextState: merged\.state/);
});

describe("in the database, on the real migrations", () => {
  let c, terms, previous; const W = "ws-one", OTHER = "ws-two", ADMIN = uuid(1), CAMPAIGN_ADMIN = uuid(2), PLATFORM = uuid(3), STRANGER = uuid(4), SESSION = uuid(50);
  const organization = (id, more = {}) => ({ id: "org-" + id, name: "Name " + id, ownerEmail: "a@example.test", plan: "Starter", subscriptionStatus: "Active", trialEndsAt: "", monthlySignatureLimit: 1000, monthlyScanLimit: 100, monthlyMessageLimit: 500, seats: 2, enabledFeatureKeys: ["public_signing"], entitlementAuditLog: [], customBranding: false, ...more });
  const stored = async (id = W) => (await c.all("select data, updated_at::text at from public.voiceup_workspaces where id = $1", [id]))[0];
  const held = async (id = W) => (await c.all("select terms, version, source, updated_by from public.voiceup_workspace_subscriptions where workspace_id = $1", [id]))[0];
  const events = (id = W) => c.all("select version, source, previous_terms, terms, actor_user_id, reason, reference from public.voiceup_workspace_subscription_events where workspace_id = $1 order by event_id", [id]);
  /** What the save function sends to the database; route, person and role as the function verified them. */
  const save = async (change, { id = W, route = "workspace_member", user = ADMIN, role = "workspace_admin", session = null } = {}) => {
    const now = await stored(id), next = structuredClone(now.data); change(next);
    const [row] = await c.as("service_role", null, "select public.voiceup_cp2_commit_authorized_workspace($1, $2::timestamptz, $3, $4, '[]', false, $5, 'workspace_save', $6, $7, $8) r", [id, now.at, now.data, next, user, route, role, session]);
    return row.r;
  };
  const steal = (s) => Object.assign(s.organization, { plan: "Enterprise", subscriptionStatus: "Active", monthlySignatureLimit: 500000, monthlyScanLimit: 50000, bonusSignatureCredits: 1000000, seats: 500, trialEndsAt: "2099-01-01", renewsAt: "2099-01-01", enabledFeatureKeys: ["everything"], customBranding: true, signatureWalletBalanceInr: 999999, addOns: [{ id: "x" }] });
  const platform = { route: "platform_admin", user: PLATFORM, role: "platform_owner" };
  const set = async (changes, { id = W, version, source = "billing", actor = null, reason = null, reference = null, as = "service_role" } = {}) =>
    (await c.as(as, as === "service_role" ? null : ADMIN, "select public.voiceup_set_workspace_subscription($1, $2, $3, $4, $5, $6, $7) r", [id, changes, version ?? (await held(id))?.version ?? null, source, actor, reason, reference]))[0].r;

  before(async () => {
    c = await startFullChain({ before: async (version, db) => {
      if (version !== VERSION) return; // customers that exist before the correction
      previous = (await db.query("select pg_get_functiondef('public.voiceup_cp2_commit_authorized_workspace'::regproc) f")).rows[0].f;
      for (const [id, more] of [[W, {}], [OTHER, { plan: "Free Trial", subscriptionStatus: "Trial", trialEndsAt: day(1), monthlySignatureLimit: 100 }]]) await db.query("insert into public.voiceup_workspaces (id, data) values ($1, $2)", [id, { organization: organization(id, more), campaigns: [], signers: [] }]);

    } });
    if (!c) return;
    for (const n of [1, 2, 3, 4]) await c.all("insert into auth.users (id, email, email_confirmed_at, aud, role) values ($1, $2, now(), 'authenticated', 'authenticated')", [uuid(n), `p${n}@example.test`]);
    for (const [id, user, role] of [[W, ADMIN, "workspace_admin"], [W, CAMPAIGN_ADMIN, "campaign_admin"], [OTHER, STRANGER, "workspace_admin"], [OTHER, PLATFORM, "platform_owner"]]) await c.all("insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, email) values ($1, $2, $3, true, $4)", [id, user, role, user + "@example.test"]);
    terms = (await held()).terms;
  });
  after(() => c?.db.close());
  const it = (name, fn) => test(name, async (t) => { if (!c) return t.skip("PGLITE_DIR is not set"); await fn(t); });

  it("the migration applies on the real chain, adopts every workspace and changes none of them", async () => {
    assert.equal(c.notApplied.some((n) => n.name.startsWith(VERSION)), false, JSON.stringify(c.notApplied.filter((n) => n.name.startsWith(VERSION))));
    for (const id of [W, OTHER]) { const h = await held(id), s = await stored(id); assert.equal(h.source, "adopted"); for (const [k, v] of Object.entries(h.terms)) assert.deepEqual(v, s.data.organization[k], k); assert.equal("name" in h.terms || "ownerEmail" in h.terms, false); }
    assert.equal((await events()).length, 1);
  });

  it("the list of protected fields and the plan limits are the same everywhere", async () => {
    assert.deepEqual((await c.all("select public.voiceup_subscription_fields() f"))[0].f, [...PROTECTED_SUBSCRIPTION_FIELDS]);
    for (const p of subscriptionPlans) assert.deepEqual((await c.all("select public.voiceup_subscription_plan_limits($1) l", [p.name]))[0].l, { monthlyScanLimit: p.monthlyScanLimit, monthlyMessageLimit: p.monthlyMessageLimit, monthlySignatureLimit: p.monthlySignatureLimit });
  });

  it("an administrator of the workspace saves a name and cannot save a plan", async () => {
    const r = await save((s) => { steal(s); s.organization.name = "New name"; s.organization.billingEmail = "bill@example.test"; });
    const s = await stored(); assert.equal(s.data.organization.name, "New name"); assert.equal(s.data.organization.billingEmail, "bill@example.test");
    for (const f of PROTECTED_SUBSCRIPTION_FIELDS) assert.deepEqual(s.data.organization[f], terms[f], f);
    assert.deepEqual(r.state.organization, s.data.organization, "the answer shows what counts");
    assert.deepEqual((await held()).terms, terms); assert.equal((await events()).length, 1, "an ordinary save writes no commercial event");
  });

  it("taking terms away is no way around it either", async () => {
    await save((s) => { for (const f of PROTECTED_SUBSCRIPTION_FIELDS) delete s.organization[f]; });
    assert.deepEqual(Object.fromEntries(Object.entries((await stored()).data.organization).filter(([k]) => PROTECTED_SUBSCRIPTION_FIELDS.includes(k))), terms);
  });

  it("a customer session and a campaign administrator cannot change them", async () => {
    await c.all("insert into public.voiceup_customer_sessions (id, workspace_id, campaign_id, role, mobile_hash, token_hash, expires_at) values ($1, $2, 'c-1', 'organization_admin', 'm', $3, now() + interval '1 hour')", [SESSION, W, "a".repeat(64)]);
    await save((s) => { steal(s); s.organization.name = "By session"; }, { route: "customer_session", user: null, role: "organization_admin", session: SESSION });
    assert.equal((await stored()).data.organization.name, "By session"); assert.deepEqual((await held()).terms, terms);
    await assert.rejects(save(steal, { user: CAMPAIGN_ADMIN, role: "campaign_admin" })); assert.deepEqual((await held()).terms, terms);
  });

  it("nobody becomes a platform administrator by saying so", async () => {
    await assert.rejects(save(steal, { ...platform, user: ADMIN }), /cp2_platform_authority_lost/);
    await assert.rejects(save(steal, { user: ADMIN, role: "platform_owner" }), /cp2_role_changed/);
    await assert.rejects(save(steal, { user: STRANGER }), /no rows|query returned/i); assert.deepEqual((await held()).terms, terms);
  });

  it("a direct write into the document is corrected too, and the new functions and tables are closed to browsers", async () => {
    await c.as("service_role", null, "update public.voiceup_workspaces set data = jsonb_set(data, '{organization,plan}', '\"Enterprise\"') where id = $1", [W]);
    assert.equal((await stored()).data.organization.plan, "Starter");
    for (const role of ["anon", "authenticated"]) {
      await assert.rejects(set({ plan: "Enterprise" }, { as: role, version: 1, reference: "pay-1" }), /permission denied/);
      await assert.rejects(c.as(role, ADMIN, "select public.voiceup_permit_subscription_change($1, 'billing', $2)", [W, ADMIN]), /permission denied/);
      for (const t of ["voiceup_workspace_subscriptions", "voiceup_workspace_subscription_events", "voiceup_subscription_permits"]) { await assert.rejects(c.as(role, ADMIN, `select * from public.${t}`), /permission denied/); }
      await c.as(role, ADMIN, "update public.voiceup_workspaces set data = jsonb_set(data, '{organization,plan}', '\"Enterprise\"') where id = $1", [W]).catch((e) => assert.match(String(e.message), /permission denied|policy|prerequisite/));
    }
    for (const sql of ["update public.voiceup_workspace_subscriptions set terms = '{}'", "insert into public.voiceup_subscription_permits values (pg_current_xact_id(), 'ws-one', 'billing')", "delete from public.voiceup_workspace_subscription_events"]) await assert.rejects(c.as("service_role", null, sql), /permission denied/);
    assert.equal((await stored()).data.organization.plan, "Starter"); assert.deepEqual((await held()).terms, terms);
  });

  it("VoiceUp's platform administrator changes the plan with an ordinary save, also to a stopped state, and it is written down", async () => {
    await save((s) => Object.assign(s.organization, { subscriptionStatus: "Suspended", suspendedReason: "Not paid" }), platform);
    assert.equal((await stored()).data.organization.subscriptionStatus, "Suspended");
    await save((s) => Object.assign(s.organization, { plan: "Growth", subscriptionStatus: "Active", suspendedReason: "", monthlySignatureLimit: 25000 }), platform);
    const h = await held(), e = await events(); assert.equal(h.terms.plan, "Growth"); assert.equal(h.version, 3); assert.equal(h.updated_by, PLATFORM);
    assert.deepEqual(e.map((x) => [x.version, x.source, x.actor_user_id]), [[1, "adopted", null], [2, "platform_admin_save", PLATFORM], [3, "platform_admin_save", PLATFORM]]); assert.equal(e[1].previous_terms.subscriptionStatus, "Active"); assert.equal(e[1].terms.subscriptionStatus, "Suspended");
    await save((s) => { s.organization.name = "Later"; steal(s); }); assert.deepEqual((await held()).terms, h.terms, "the permission does not outlive the save");
    await assert.rejects(save((s) => { s.organization.plan = "Everything"; }, platform), /subscription_value_invalid/);
    await assert.rejects(save((s) => { s.organization.monthlySignatureLimit = -5; }, platform), /subscription_value_invalid/);
  });

  it("billing and administration on the server: checked, versioned, once for each reference", async () => {
    const version = (await held()).version;
    await assert.rejects(set({ plan: "Starter" }), /billing_reference_required/); await assert.rejects(set({ plan: "Starter" }, { source: "customer", reference: "abc" }), /subscription_authority_required/);
    await assert.rejects(set({ name: "x" }, { reference: "pay-1" }), /subscription_field_unknown/); await assert.rejects(set({}, { reference: "pay-1" }), /subscription_change_required/);
    await assert.rejects(set({ subscriptionStatus: "Free forever" }, { reference: "pay-1" }), /subscription_value_invalid/); await assert.rejects(set({ renewsAt: "soon" }, { reference: "pay-1" }), /subscription_value_invalid/);
    await assert.rejects(set({ plan: "Starter" }, { reference: "pay-1", version: version - 1 }), /subscription_stale/); await assert.rejects(set({ plan: "Starter" }, { id: "ws-none", reference: "pay-1", version: 1 }), /workspace_not_found/);
    await assert.rejects(set({ plan: "Starter" }, { source: "platform_admin", actor: ADMIN }), /subscription_authority_required/);
    assert.equal((await held()).version, version, "none of these changed anything");
    const paid = await set({ subscriptionStatus: "Active", renewsAt: day(30), paymentReference: "pay-1" }, { reference: "pay-1", reason: "Invoice 1" }); assert.equal(paid.version, version + 1); assert.equal(paid.replayed, false);
    const again = await set({ subscriptionStatus: "Active", renewsAt: day(60), paymentReference: "pay-1" }, { reference: "pay-1" }); assert.equal(again.replayed, true); assert.equal((await held()).terms.renewsAt, day(30));
    await set({ seats: 7 }, { source: "platform_admin", actor: PLATFORM, reason: "Agreed" }); const s = await stored(); assert.equal(s.data.organization.seats, 7); assert.equal(s.data.organization.renewsAt, day(30)); assert.equal(s.data.organization.name, "Later");
    assert.deepEqual((await events()).slice(-2).map((x) => [x.source, x.reason, x.reference]), [["billing", "Invoice 1", "pay-1"], ["platform_admin", "Agreed", null]]);
    await assert.rejects(c.db.exec("update public.voiceup_workspace_subscription_events set reason = 'x'"), /subscription_history_is_final/);
  });

  it("two changes at the same time: the second one is told that it is late", async () => {
    const { version } = await held(); await set({ seats: 8 }, { version, reference: "pay-2" }); await assert.rejects(set({ seats: 9 }, { version, reference: "pay-3" }), /subscription_stale/); assert.equal((await held()).terms.seats, 8);
  });

  it("another customer is untouched by all of this", async () => {
    const h = await held(OTHER); assert.equal(h.version, 1); assert.equal(h.terms.plan, "Free Trial"); assert.equal((await events(OTHER)).length, 1);
    await assert.rejects(save(steal, { id: OTHER, user: ADMIN })); assert.equal((await stored(OTHER)).data.organization.plan, "Free Trial");
  });

  it("a trial stays a trial: it ends on its date, and only a trial without a date can start to run", async () => {
    await save((s) => { s.organization.trialEndsAt = day(300); }, { id: OTHER, user: STRANGER }); assert.equal((await stored(OTHER)).data.organization.trialEndsAt, day(1));
    await save((s) => { s.organization.trialEndsAt = ""; }, { id: OTHER, user: STRANGER }); assert.equal((await stored(OTHER)).data.organization.trialEndsAt, day(1));
    await c.all("insert into public.voiceup_workspaces (id, data) values ('ws-new', $1)", [{ organization: organization("new", { plan: "Free Trial", subscriptionStatus: "Trial" }), campaigns: [], signers: [] }]);
    const start = (d) => c.all("update public.voiceup_workspaces set data = jsonb_set(data, '{organization,trialEndsAt}', to_jsonb($1::text)) where id = 'ws-new'", [d]);
    assert.equal((await held("ws-new")).source, "workspace_created");
    await start(day(200)); assert.equal((await stored("ws-new")).data.organization.trialEndsAt, "");
    await start(day(1)); assert.equal((await stored("ws-new")).data.organization.trialEndsAt, day(1)); assert.equal((await events("ws-new")).at(-1).source, "trial_started");
    await start(day(2)); assert.equal((await stored("ws-new")).data.organization.trialEndsAt, day(1), "once");
  });

  it("a planned change of plan takes effect on its date, whoever saves next, and not before", async () => {
    const plan = (d) => ({ id: "s1", fromPlan: "Growth", toPlan: "Starter", effectiveAt: d, createdAt: day(-9), reason: "Smaller" });
    await set({ scheduledPlanChange: plan(day(5)) }, { reference: "plan-1" }); await save((s) => { s.organization.name = "A"; }); assert.equal((await held()).terms.plan, "Growth");
    await set({ scheduledPlanChange: plan(day(-2)) }, { reference: "plan-2" }); await save((s) => { s.organization.name = "B"; steal(s); });
    const { terms: t } = await held(); assert.equal(t.plan, "Starter"); assert.equal(t.monthlySignatureLimit, 1000); assert.equal(t.scheduledPlanChange, null); assert.equal((await events()).at(-1).source, "scheduled_change");
  });

  it("rollback restores the earlier function word for word and keeps the evidence; a second installation adopts what is there then", async () => {
    const functions = () => c.all("select proname from pg_proc where pronamespace = 'public'::regnamespace and proname like 'voiceup%subscription%' order by 1"), before = await functions(), n = (await events()).length, data = await c.all("select id, data, updated_at from public.voiceup_workspaces order by id");
    await c.db.exec(c.file(`rollbacks/${VERSION}_workspace_subscription_authority.rollback.sql`));
    assert.equal((await c.all("select pg_get_functiondef('public.voiceup_cp2_commit_authorized_workspace'::regproc) f"))[0].f, previous);
    assert.deepEqual(await functions(), [{ proname: "voiceup_keep_subscription_events" }]); assert.equal((await events()).length, n); assert.deepEqual(await c.all("select id, data, updated_at from public.voiceup_workspaces order by id"), data);
    await save((s) => { s.organization.plan = "Growth"; }); // the version before allowed this
    await c.db.exec(c.file(`migrations/${VERSION}_workspace_subscription_authority.sql`));
    assert.deepEqual(await functions(), before); assert.equal((await held()).terms.plan, "Growth"); assert.equal((await events()).at(-1).source, "adopted");
    await save(steal); assert.equal((await stored()).data.organization.plan, "Growth");
  });
});
