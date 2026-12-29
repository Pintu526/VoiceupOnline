// A customer gets a workspace without a campaign: who may, that it is always one, that trials are not multiplied and that nobody sees another's.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeSkip } from "./support/nativePg.mjs";
import { HOME_DECOR_CATEGORIES, homeDecorDraft, rejects, startSaas } from "./support/engineSaas.mjs";

test("A workspace from Engine", { skip: nativeSkip, timeout: 170_000 }, async (t) => {
  const db = await startSaas(), one = async (sql, args = []) => (await db.admin.query(sql, args)).rows;
  const start = (p, name = "Asha Crafts") => p.rpc("voiceup_engine_start_workspace", { p_name: name });
  try {
    const voiceup = await db.person("voiceup", { platformAdmin: true }); await db.publish(voiceup, "home-decor", homeDecorDraft(), null);
    await voiceup.rpc("voiceup_engine_saas_offer_blueprint", { p_application_key: "home-decor", p_industry: "Home decor", p_categories: HOME_DECOR_CATEGORIES, p_enabled: true });
    const plan = await voiceup.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: { key: "growth", name: "Growth", priceMinor: 2499900, currency: "INR", interval: "month", trialDays: 14, limits: { marketplaces: 25 }, features: ["listings"], selfServe: true } });
    const business = (p, workspaceId, slug) => p.rpc("voiceup_engine_saas_create_business", { p_input: { blueprint: "home-decor", name: slug, slug, workspaceId, planId: plan.planId }, p_idempotency_key: `create-${slug}` });
    let asha, own;

    await t.test("registration to trial and business, with no campaign anywhere", async () => {
      asha = await db.person("asha"); const r = await start(asha); own = r.workspaceId; assert.equal(r.created, true); assert.match(own, /^workspace-engine-[0-9a-f]{32}$/);
      const [w] = await one("SELECT data FROM public.voiceup_workspaces WHERE id = $1", [own]), o = w.data.organization;
      assert.deepEqual(w.data.campaigns, []); assert.deepEqual([o.name, o.ownerEmail, o.subscriptionStatus, o.monthlySignatureLimit, o.enabledFeatureKeys, o.paymentReference], ["Asha Crafts", "asha@example.test", "Suspended", 0, [], ""]);
      assert.deepEqual(await one("SELECT user_id, role, active FROM public.voiceup_workspace_members WHERE workspace_id = $1", [own]), [{ user_id: asha.id, role: "workspace_admin", active: true }]);
      assert.equal((await business(asha, own, "asha-one")).state, "trial");
    });
    await t.test("asking again, or five times at once, gives the same one workspace", async () => {
      assert.deepEqual(await start(asha, "Other name"), { workspaceId: own, created: false }); assert.equal((await one("SELECT data #>> '{organization,name}' n FROM public.voiceup_workspaces WHERE id = $1", [own]))[0].n, "Asha Crafts");
      const bina = await db.person("bina"), lines = await Promise.all([1, 2, 3, 4, 5].map(() => db.as("authenticated", bina.id)));
      const got = (await Promise.all(lines.map((l) => l.query("SELECT public.voiceup_engine_start_workspace('Bina') r")))).map((x) => x.rows[0].r);
      assert.equal(got.filter((x) => x.created).length, 1); assert.equal(new Set(got.map((x) => x.workspaceId)).size, 1);
      assert.equal((await one("SELECT 1 FROM public.voiceup_workspace_members WHERE user_id = $1", [bina.id])).length, 1);
    });
    await t.test("one free trial per person, whichever workspace comes first; paid plans still wait for VoiceUp", async () => {
      assert.equal((await business(asha, own, "asha-two")).state, "pending"); await db.workspace("workspace-onboarding-asha", [asha]); assert.equal((await business(asha, "workspace-onboarding-asha", "asha-three")).state, "pending");
      const old = await db.person("old", { workspace: true }); assert.equal((await business(old, "ws-old", "old-one")).state, "trial"); assert.equal((await business(old, (await start(old)).workspaceId, "old-two")).state, "pending");
      // Two ordinary workspaces of the same person, the same request again, and a colleague in a workspace that had its trial.
      const two = await db.person("two", { workspace: true }), mate = await db.person("mate"); await db.workspace("ws-two-b", [two]); await one("INSERT INTO public.voiceup_workspace_members (workspace_id, user_id, role) VALUES ('ws-two', $1, 'workspace_admin')", [mate.id]);
      assert.deepEqual([(await business(two, "ws-two", "two-a")).state, (await business(two, "ws-two-b", "two-b")).state, (await business(mate, "ws-two", "mate-a")).state], ["trial", "pending", "pending"]);
      const same = await business(two, "ws-two", "two-a"); assert.equal(same.replayed, true); assert.equal((await one("SELECT 1 FROM engine.saas_business WHERE slug = 'two-a'")).length, 1);
    });
    await t.test("two businesses at the same moment in two workspaces still bring one trial", async () => {
      const p = await db.person("quick", { workspace: true }), id = (await start(p)).workspaceId, other = await db.as("authenticated", p.id);
      const sql = "SELECT public.voiceup_engine_saas_create_business($1, $2) r", input = (w, slug) => [JSON.stringify({ blueprint: "home-decor", name: slug, slug, workspaceId: w, planId: plan.planId }), `create-${slug}`];
      const got = await Promise.all([p.client.query(sql, input("ws-quick", "quick-a")), other.query(sql, input(id, "quick-b"))]); assert.deepEqual(got.map((x) => x.rows[0].r.state).sort(), ["pending", "trial"]);
    });
    await t.test("refused: not signed in, contact not confirmed, account not active, no name, access taken away", async () => {
      const anon = await db.as("anon"); await assert.rejects(anon.query("SELECT public.voiceup_engine_start_workspace('X y')"), /permission denied/); await assert.rejects((await db.as("service_role")).query("SELECT public.voiceup_engine_start_workspace('X y')"), /permission denied/);
      const fresh = await db.person("fresh"); await one("UPDATE auth.users SET email_confirmed_at = null WHERE id = $1", [fresh.id]); await rejects(start(fresh), 403, "contact_not_confirmed");
      await one("UPDATE auth.users SET phone = '919000000001', phone_confirmed_at = now() WHERE id = $1", [fresh.id]); assert.equal((await start(fresh)).created, true);
      const closed = await db.person("closed"); await one("UPDATE public.voiceup_accounts SET status = 'suspended' WHERE auth_user_id = $1", [closed.id]); await rejects(start(closed), 422, "actor_account_required");
      const nameless = await db.person("nameless"); for (const n of ["", " ", "x", "a".repeat(81), "<b>shop</b>"]) await rejects(start(nameless, n), 400, "invalid_workspace_name"); assert.equal((await one("SELECT 1 FROM public.voiceup_workspace_members WHERE user_id = $1", [nameless.id])).length, 0);
      await one("UPDATE public.voiceup_workspace_members SET active = false WHERE user_id = $1", [nameless.id]); const gone = await db.person("gone"), id = (await start(gone)).workspaceId; await one("UPDATE public.voiceup_workspace_members SET active = false WHERE workspace_id = $1", [id]); await rejects(start(gone), 403, "workspace_access_removed");
    });
    await t.test("nobody can use another's workspace, and a member elsewhere still gets an own one", async () => {
      const cara = await db.person("cara"); await one("INSERT INTO public.voiceup_workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'viewer')", [own, cara.id]);
      await rejects(business(cara, own, "cara-theft"), 403, "workspace_admin_required"); const r = await start(cara, "Cara"); assert.equal(r.created, true); assert.notEqual(r.workspaceId, own); assert.equal((await business(cara, r.workspaceId, "cara-one")).state, "trial");
      const seen = (await cara.rpc("voiceup_engine_saas_my_businesses")).map((b) => b.slug); assert.deepEqual(seen, ["cara-one"]);
    });
    await t.test("an administrator whose access was switched off starts nothing there, and an active one still does", async () => {
      const dev = await db.person("dev", { workspace: true }); await one("UPDATE public.voiceup_workspace_members SET active = false WHERE user_id = $1", [dev.id]); await rejects(business(dev, "ws-dev", "dev-one"), 403, "workspace_admin_required");
      await one("UPDATE public.voiceup_workspace_members SET active = true WHERE user_id = $1", [dev.id]); assert.equal((await business(dev, "ws-dev", "dev-one")).state, "trial");
    });
    await t.test("a failure on the way leaves nothing behind", async () => {
      const p = await db.person("half"); await one("CREATE FUNCTION public.fail_member() RETURNS trigger LANGUAGE plpgsql AS $$ begin raise exception 'late failure'; end $$; CREATE TRIGGER late BEFORE INSERT ON public.voiceup_workspace_members FOR EACH ROW EXECUTE FUNCTION public.fail_member()");
      await assert.rejects(start(p), /late failure/); await db.admin.query("DROP TRIGGER late ON public.voiceup_workspace_members"); await db.admin.query("DROP FUNCTION public.fail_member()");
      assert.equal((await one("SELECT 1 FROM public.voiceup_workspaces WHERE data #>> '{organization,ownerEmail}' = 'half@example.test'")).length, 0); assert.equal((await start(p)).created, true);
    });
    await t.test("the way back keeps the customers' workspaces and businesses", async () => {
      const count = async () => (await one("SELECT (SELECT count(*) FROM public.voiceup_workspaces)::int w, (SELECT count(*) FROM engine.saas_business)::int b"))[0], before = await count();
      await db.admin.query(readFileSync(new URL("../supabase/rollbacks/20261228132500_engine_own_workspace.rollback.sql", import.meta.url), "utf8")); assert.deepEqual(await count(), before);
      await assert.rejects(start(asha), /does not exist/); assert.equal((await business(asha, own, "asha-four")).state, "pending");
    });
  } finally { await db.stop(); }
});
