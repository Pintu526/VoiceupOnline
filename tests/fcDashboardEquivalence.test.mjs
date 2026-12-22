// The optimized pipeline dashboard (20261222150000) returns exactly what 20261216100000 returned, for every role, scope and
// data shape. Both definitions run in one statement, so they see the same rows and the same now(). Native PostgreSQL.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeSkip, startNative } from "./support/nativePg.mjs";
import { buildFixture } from "./support/pncDbFixture.mjs";
import { setupFcOps } from "./support/fcOpsDb.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const NAME = "voiceup_fc_pipeline_dashboard_v1";

test("DEF-01: the optimized dashboard equals the previous one for every role, scope and window", { skip: nativeSkip, timeout: 120000 }, async () => {
  const native = await startNative();
  try {
    const admin = await native.connect();
    const fx = await buildFixture({ exec: (s) => admin.query(s), query: (s, p) => admin.query(s, p) }, { migrations: false });
    await setupFcOps(fx);
    const old = read("supabase/migrations/20261216100000_fc_scale_indexes_and_pipeline_dashboard.sql");
    await admin.query(old.slice(old.indexOf("create or replace function")).replaceAll(NAME, "previous_dashboard"));

    const people = { admin: 1, wideCoordinator: 2, coordinator: 3, reviewer: 4, narrow: 5, elsewhere: 6, collector: 7, volunteer: 8, stranger: 9, otherCampaign: 10 };
    for (const [name, n] of Object.entries(people)) await admin.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [id(n), `${name}@u.test`]);
    await admin.query("INSERT INTO public.stub_campaign_roles VALUES ($1,'w','c','campaign_admin')", [id(1)]);
    const assign = (n, role, path, wide = false, campaign = "c") => admin.query("INSERT INTO public.voiceup_field_collection_assignments (workspace_id,campaign_id,actor_user_id,operational_role,jurisdiction_path,campaign_wide) VALUES ('w',$5,$1,$2,$3,$4)", [id(n), role, path, wide, campaign]);
    await assign(2, "coordinator", [], true);
    await assign(3, "coordinator", ["India", "Odisha"]);
    await assign(4, "reviewer", ["India", "Odisha", "Khordha"]);
    await assign(5, "reviewer", ["India", "Odisha", "Khordha", "Balianta", "Benupur"]);
    await assign(6, "reviewer", ["India", "Bihar"]);
    await assign(7, "collector", ["India", "Odisha"]);
    await assign(8, "volunteer", ["India", "Odisha"]);
    await assign(10, "reviewer", ["India"], false, "c2");

    // Rows of every shape: all statuses, missing geography, deep paths, Odia names, old and recent dates near the day limit in
    // India, nine reviewers with distinct totals, shared supporters, other campaigns and workspaces.
    await admin.query("SELECT setseed(0.42)");
    await admin.query(`INSERT INTO public.voiceup_field_collection_rows (row_id, sheet_id, batch_id, workspace_id, campaign_id, collector_user_id, jurisdiction_path, sheet_row_index, review_status, created_at, reviewed_at, reviewed_by, supporter_id)
      SELECT gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), CASE WHEN n % 41 = 0 THEN 'w2' ELSE 'w' END, CASE WHEN n % 13 = 0 THEN 'c2' ELSE 'c' END,
        ('00000000-0000-0000-0000-' || lpad((7 + n % 2)::text, 12, '0'))::uuid,
        CASE n % 8 WHEN 0 THEN '{}'::text[] WHEN 1 THEN '{India,Odisha,Khordha}' WHEN 2 THEN '{India,Odisha,Khordha,Balianta,Benupur}' WHEN 3 THEN '{India,Odisha,Puri}'
          WHEN 4 THEN '{India,Bihar,Patna}' WHEN 5 THEN '{India}' WHEN 6 THEN '{India,ଓଡ଼ିଶା,ଖୋର୍ଦ୍ଧା}' ELSE '{India,Odisha,Khordha,Balianta}' END,
        1, (ARRAY['pending','needs_review','approved','rejected'])[1 + (random() * 3.99)::int % 4],
        now() - random() * CASE WHEN n % 3 = 0 THEN interval '120 days' WHEN n % 3 = 1 THEN interval '8 days' ELSE interval '26 hours' END,
        CASE WHEN n % 5 < 3 THEN now() - random() * interval '40 days' END,
        CASE WHEN n % 5 < 3 AND n % 17 <> 0 THEN ('00000000-0000-0000-0000-' || lpad((100 + floor(sqrt(n % 81)))::text, 12, '0'))::uuid END,
        CASE WHEN n % 4 = 0 THEN 'S' || (n % 700) END
      FROM generate_series(1, 12000) n`);
    await admin.query(`INSERT INTO public.voiceup_fc_row_followups (row_id, workspace_id, campaign_id, reasons, status, parked_by)
      SELECT row_id, workspace_id, campaign_id, '{illegible}', CASE WHEN random() < 0.7 THEN 'open' ELSE 'resolved' END, $1 FROM public.voiceup_field_collection_rows WHERE random() < 0.1`, [id(1)]);
    // Grants for supporters inside and outside the scope (parents are not needed here, so foreign keys are skipped).
    await admin.query(`SET session_replication_role = replica;
      INSERT INTO public.voiceup_paper_supporter_activation_grants (workspace_id, campaign_id, supporter_id, approval_key, token_hash, status, expires_at)
      SELECT 'w', c, 'S' || n, 'k', encode(sha256((c || ':' || n)::bytea), 'hex'), CASE WHEN n % 3 = 0 THEN 'claimed' ELSE 'active' END, now()
      FROM generate_series(1, 900) n, unnest(ARRAY['c','c2']) c WHERE n % 5 <> 0;
      SET session_replication_role = DEFAULT`);
    await admin.query("ANALYZE");

    await admin.query("REVOKE ALL ON FUNCTION public.previous_dashboard(text, text, integer) FROM public; GRANT EXECUTE ON FUNCTION public.previous_dashboard(text, text, integer) TO authenticated");
    const conn = await native.connect();
    await conn.query("SET ROLE authenticated");
    const outcome = async (who, campaign, days) => {
      await conn.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id(people[who])]);
      const run = (sql) => conn.query(sql, ["w", campaign, days]).then((r) => r.rows[0], (e) => ({ error: `${e.code} ${e.message}` }));
      const both = await run(`SELECT public.previous_dashboard($1, $2, $3)::text AS before, public.${NAME}($1, $2, $3)::text AS after`);
      if (!both.error) return both;
      return { before: (await run("SELECT public.previous_dashboard($1, $2, $3)")).error, after: (await run(`SELECT public.${NAME}($1, $2, $3)`)).error, refused: true };
    };
    const seen = {};
    for (const who of Object.keys(people)) for (const [campaign, days] of [["c", 14], ["c", 1], ["c", null], ["c", 1000], ["c2", 14], ["missing", 14]]) {
      const r = await outcome(who, campaign, days);
      if (r.refused) assert.equal(r.after, r.before, `${who} ${campaign} ${days}`);
      else {
        // Reviewers with equal approvals have no defined order in either version; everything else is compared exactly.
        const [before, after] = [r.before, r.after].map((text) => JSON.parse(text));
        for (const v of [before, after]) {
          assert.deepEqual(v.reviewers.map((x) => x.approved), v.reviewers.map((x) => x.approved).sort((x, y) => y - x));
          v.reviewers.sort((x, y) => x.reviewerUserId.localeCompare(y.reviewerUserId));
        }
        assert.deepEqual(after, before, `${who} ${campaign} ${days}`);
      }
      if (campaign === "c" && days === 14) seen[who] = r;
    }
    // The comparison is meaningful: scopes differ, unauthorized people are refused, all sections carry data.
    for (const who of ["stranger", "otherCampaign"]) assert.ok(seen[who].refused, `${who} refused`);
    const total = (who) => Object.values(JSON.parse(seen[who].after).statusCounts).reduce((a, b) => a + b, 0);
    assert.ok(total("admin") > total("coordinator") && total("coordinator") > total("reviewer") && total("reviewer") > total("narrow") && total("narrow") > 0);
    assert.equal(total("wideCoordinator"), total("admin"));
    assert.ok(total("elsewhere") > 0 && total("collector") > 0 && total("volunteer") > 0);
    const full = JSON.parse(seen.admin.after);
    assert.ok(full.backlog.parkedIncomplete > 0 && full.backlog.withoutGeography > 0 && full.backlog.ageOver7Days > 0);
    assert.ok(full.reviewers.length === 9 && full.byGeography.some((g) => g.geography.includes("ଖୋର୍ଦ୍ଧା")) && full.throughput.length === 14);
    assert.ok(full.conversion.activationGrantsIssued > full.conversion.activationsClaimed && full.conversion.activationsClaimed > 0);

    // Privileges are unchanged; the rollback restores the previous definition.
    const acl = async () => (await admin.query("SELECT proacl::text a, prosecdef d, provolatile v FROM pg_proc WHERE proname = $1", [NAME])).rows[0];
    const now = await acl();
    assert.ok(now.d && now.v === "s" && /authenticated=X/.test(now.a) && !/anon=/.test(now.a) && !/[{,]=X/.test(now.a), now.a);
    const body = async (name) => (await admin.query("SELECT prosrc || coalesce(proconfig::text, '') b FROM pg_proc WHERE proname = $1", [name])).rows[0].b;
    assert.notEqual(await body(NAME), await body("previous_dashboard"));
    await admin.query(read("supabase/rollbacks/20261222150000_fc_dashboard_single_scan.rollback.sql"));
    assert.equal(await body(NAME), await body("previous_dashboard"));
    assert.deepEqual(await acl(), now);
  } finally { await native.stop(); }
});
