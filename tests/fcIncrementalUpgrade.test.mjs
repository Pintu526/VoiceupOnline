// Upgrade from the DEPLOYED baseline (20261216050000/065000/080000 already applied in hosted Development) to the
// incremental migrations 090000 + 100000, with data present. Not a fresh install.
import test from "node:test";
import assert from "node:assert/strict";
import { createFixture } from "./support/pncDbFixture.mjs";
import { setupFcBaseline, applyFcIncremental } from "./support/fcOpsDb.mjs";

const fx0 = await createFixture({ migrations: false });
const skip = fx0 ? false : "PGlite not available (set PGLITE_DIR)";
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1), REV = id(2), COL = id(3), DIST = id(4);

test("baseline -> incremental upgrade keeps data, behaviour, grants and the dashboard's exact output", { skip }, async () => {
  const fx = await createFixture({ migrations: false });
  await setupFcBaseline(fx);
  const { db } = fx;
  for (const u of [ADMIN, REV, COL, DIST]) await db.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [u, `${u}@u.test`]);
  await db.exec(`INSERT INTO public.stub_campaign_roles VALUES ('${ADMIN}','w','c','campaign_admin')`);
  const asg = (u, role, path) => db.query("INSERT INTO public.voiceup_field_collection_assignments (workspace_id,campaign_id,actor_user_id,operational_role,jurisdiction_path) VALUES ('w','c',$1,$2,$3)", [u, role, path]);
  await asg(REV, "reviewer", ["India", "Odisha"]); await asg(DIST, "coordinator", ["India", "Odisha", "Khordha"]); await asg(COL, "collector", []);
  const KH = ["India", "Odisha", "Khordha"], PU = ["India", "Odisha", "Puri"];
  const batch = (await db.query("INSERT INTO public.voiceup_field_collection_batches (workspace_id,campaign_id,jurisdiction_path,total_sheets,total_rows) VALUES ('w','c',$1,2,6) RETURNING batch_id", [KH])).rows[0].batch_id;
  const rows = [];
  for (let i = 0; i < 6; i++) {
    const sheet = (await db.query("INSERT INTO public.voiceup_field_collection_sheets (batch_id,workspace_id,campaign_id,ocr_status,private_storage_path,file_sha256,byte_size,source_filename) VALUES ($1,'w','c','consensus_ready','p',repeat('a',64),1,'x.png') RETURNING sheet_id", [batch])).rows[0].sheet_id;
    const status = i === 0 ? "approved" : i === 1 ? "rejected" : "needs_review";
    const r = (await db.query("INSERT INTO public.voiceup_field_collection_rows (row_id,sheet_id,batch_id,workspace_id,campaign_id,collector_user_id,jurisdiction_path,sheet_row_index,review_status,reviewed_at,reviewed_by,supporter_id,created_at) VALUES (gen_random_uuid(),$1,$2,'w','c',$3,$4,1,$5, CASE WHEN $5 IN ('approved','rejected') THEN now() END, CASE WHEN $5 IN ('approved','rejected') THEN $6::uuid END, CASE WHEN $5='approved' THEN 'S1' END, now() - make_interval(days => $7)) RETURNING row_id", [sheet, batch, COL, i === 5 ? [] : i % 2 ? PU : KH, status, REV, i * 2])).rows[0].row_id;
    rows.push(r);
  }
  const call = (uid, sql) => fx.as("authenticated", uid, async () => (await db.query(sql)).rows[0].r);
  const sqlDash = "SELECT public.voiceup_fc_pipeline_dashboard_v1('w','c',14) r";
  const sqlRec = "SELECT public.voiceup_fc_batch_reconciliation_v1('w','c',50,null) r";
  await call(REV, "SELECT public.voiceup_fc_claim_review_work_v1('w','c',2,30,null) r");
  await call(ADMIN, `SELECT public.voiceup_fc_park_row_v1('w','c','${rows[4]}','{illegible}'::text[],'x') r`);
  const norm = (o) => JSON.parse(JSON.stringify(o), (_, v) => v);
  const before = { admin: norm(await call(ADMIN, sqlDash)), dist: norm(await call(DIST, sqlDash)), col: norm(await call(COL, sqlDash)), rec: norm(await call(ADMIN, sqlRec)) };
  const counts = async () => (await db.query("SELECT (SELECT count(*) FROM public.voiceup_field_collection_rows)::int r, (SELECT count(*) FROM public.voiceup_fc_review_leases)::int l, (SELECT count(*) FROM public.voiceup_fc_row_followups)::int f")).rows[0];
  const claimedBefore = (await call(REV, "SELECT public.voiceup_fc_claimed_rows_v1('w','c',10) r")).items.map((i) => i.rowId).sort();
  assert.ok(claimedBefore.length >= 1);
  const cBefore = await counts();

  await applyFcIncremental(fx);

  assert.deepEqual(await counts(), cBefore, "no data lost or changed by the upgrade");
  assert.deepEqual(norm(await call(ADMIN, sqlDash)), before.admin, "admin dashboard output identical");
  assert.deepEqual(norm(await call(DIST, sqlDash)), before.dist, "scoped coordinator dashboard identical");
  assert.deepEqual(norm(await call(COL, sqlDash)), before.col, "collector dashboard identical");
  assert.deepEqual(norm(await call(ADMIN, sqlRec)), before.rec, "reconciliation identical");
  // grants preserved on the replaced function; anonymous still refused
  await assert.rejects(fx.as("anon", null, async () => db.query(sqlDash)), /permission denied/);
  // existing behaviours still work after the upgrade
  assert.deepEqual((await call(REV, "SELECT public.voiceup_fc_claimed_rows_v1('w','c',10) r")).items.map((i) => i.rowId).sort(), claimedBefore, "existing leases survive");
  const leased = claimedBefore[0];
  await assert.rejects(fx.as("postgres", COL, async () => db.query(`UPDATE public.voiceup_field_collection_rows SET review_status='rejected' WHERE row_id='${leased}'`)), /fc_row_leased_by_another/, "lease trigger still active");
  // new objects present
  for (const ix of ["voiceup_fc_rows_batch_status_idx", "voiceup_fc_rows_open_queue_idx", "voiceup_fc_sheets_batch_idx", "voiceup_fc_followups_open_row_idx"])
    assert.notEqual((await db.query("SELECT to_regclass($1) r", [`public.${ix}`])).rows[0].r, null, ix);
  assert.equal((await db.query("SELECT count(*)::int n FROM pg_proc WHERE proname='voiceup_get_my_paper_certificate_status_v1'")).rows[0].n, 1);
  // re-running the incremental migrations is harmless (idempotent index/function statements)
  const afterOnce = await counts();
  await applyFcIncremental(fx);
  assert.deepEqual(await counts(), afterOnce);
  assert.deepEqual(norm(await call(ADMIN, sqlDash)), before.admin);
});
