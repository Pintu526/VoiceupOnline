// Customer-scale readiness on NATIVE PostgreSQL (opt-in via NATIVE_PG_DIR): a large paper-signature backlog.
// Uses the REAL rows DDL and the REAL rows indexes from the repository migration; sheets/batches use stand-ins with the
// same indexes. Measures the operations a customer-scale go-live depends on and fails if any exceeds its budget.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeSkip, startNative } from "./support/nativePg.mjs";
import { buildFixture } from "./support/pncDbFixture.mjs";
import { setupFcBaseline, applyFcIncremental } from "./support/fcOpsDb.mjs";

const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1), REV = id(2), COL = id(3);
const BATCHES = 3000, SHEETS_PER_BATCH = 4, ROWS_PER_SHEET = 25; // 300,000 rows
const BUDGET_MS = Number(process.env.FC_SCALE_BUDGET_MS ?? 2000);

test("300,000-row backlog: claim, parked list, reconciliation, dashboard and reassignment stay within budget", { skip: nativeSkip, timeout: 170000 }, async () => {
  const native = await startNative();
  try {
    const admin = await native.connect();
    const fx = await buildFixture({ exec: (s) => admin.query(s), query: (s, p) => admin.query(s, p) }, { migrations: false });
    await setupFcBaseline(fx); // what hosted Development already has; the incremental upgrade is applied after the data is loaded
    const mig = readFileSync(new URL("../supabase/migrations/20261213010000_fc15_20_scale_sheets_and_direct_access.sql", import.meta.url), "utf8");
    for (const m of mig.matchAll(/create index if not exists (voiceup_fc_rows_[a-z_]+_idx)\s+on public\.voiceup_field_collection_rows[^;]+;/g)) await admin.query(m[0]);
    await admin.query("CREATE INDEX batches_cursor_idx ON public.voiceup_field_collection_batches (workspace_id, campaign_id, updated_at DESC, batch_id)");
    for (const u of [ADMIN, REV, COL]) await admin.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [u, `${u}@u.test`]);
    await admin.query(`INSERT INTO public.stub_campaign_roles VALUES ('${ADMIN}','w','c','campaign_admin')`);
    await admin.query("INSERT INTO public.voiceup_field_collection_assignments (workspace_id,campaign_id,actor_user_id,operational_role,jurisdiction_path) VALUES ('w','c',$1,'reviewer','{India,Odisha}')", [REV]);

    await admin.query(`INSERT INTO public.voiceup_field_collection_batches (batch_id, workspace_id, campaign_id, jurisdiction_path, total_sheets, total_rows, updated_at)
      SELECT ('10000000-0000-0000-0000-' || lpad(b::text, 12, '0'))::uuid, 'w','c', CASE WHEN b % 2 = 0 THEN '{India,Odisha,Khordha}'::text[] ELSE '{India,Odisha,Puri}'::text[] END, ${SHEETS_PER_BATCH}, ${SHEETS_PER_BATCH * ROWS_PER_SHEET}, now() - make_interval(secs => b)
      FROM generate_series(1, ${BATCHES}) b`);
    await admin.query(`INSERT INTO public.voiceup_field_collection_sheets (sheet_id, batch_id, workspace_id, campaign_id, ocr_status, private_storage_path, file_sha256, byte_size, source_filename)
      SELECT ('20000000-0000-0000-' || lpad(b::text, 4, '0') || '-' || lpad(s::text, 12, '0'))::uuid, ('10000000-0000-0000-0000-' || lpad(b::text, 12, '0'))::uuid, 'w','c','consensus_ready','w/c/x.png', repeat('a',64), 1000, 'x.png'
      FROM generate_series(1, ${BATCHES}) b, generate_series(1, ${SHEETS_PER_BATCH}) s`);
    await admin.query(`INSERT INTO public.voiceup_field_collection_rows (row_id, sheet_id, batch_id, workspace_id, campaign_id, collector_user_id, jurisdiction_path, sheet_row_index, review_status, created_at)
      SELECT gen_random_uuid(), ('20000000-0000-0000-' || lpad(b::text, 4, '0') || '-' || lpad(s::text, 12, '0'))::uuid, ('10000000-0000-0000-0000-' || lpad(b::text, 12, '0'))::uuid, 'w','c',$1,
        CASE WHEN b % 2 = 0 THEN '{India,Odisha,Khordha}'::text[] ELSE '{India,Odisha,Puri}'::text[] END, r,
        CASE WHEN r % 10 = 0 THEN 'approved' ELSE 'needs_review' END, now() - make_interval(secs => b * 10 + r)
      FROM generate_series(1, ${BATCHES}) b, generate_series(1, ${SHEETS_PER_BATCH}) s, generate_series(1, ${ROWS_PER_SHEET}) r`, [COL]);
    await admin.query("ANALYZE");
    const total = (await admin.query("SELECT count(*)::int n FROM public.voiceup_field_collection_rows")).rows[0].n;
    assert.equal(total, BATCHES * SHEETS_PER_BATCH * ROWS_PER_SHEET);

    const conn = await native.connect();
    await conn.query("SET ROLE authenticated");
    const timed = async (label, who, sql) => {
      await conn.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [who]);
      const t = Date.now();
      const r = await conn.query(sql);
      const ms = Date.now() - t;
      console.log(`  [scale] ${label}: ${ms} ms`);
      return { ms, v: r.rows[0].r };
    };
    const measure = async (phase) => {
      console.log(`  [scale] --- ${phase} ---`);
      const claim = await timed("claim 25 rows (reviewer)", REV, "SELECT public.voiceup_fc_claim_review_work_v1('w','c',25,30,null) r");
      const recon = await timed("reconciliation, newest 50 batches", ADMIN, "SELECT public.voiceup_fc_batch_reconciliation_v1('w','c',50,null) r");
      const dash = await timed("pipeline dashboard (14 days)", ADMIN, "SELECT public.voiceup_fc_pipeline_dashboard_v1('w','c',14) r");
      const parked = await timed("parked list", ADMIN, "SELECT public.voiceup_fc_parked_rows_v1('w','c',100) r");
      return { claim, recon, dash, parked };
    };
    let baselineDash = null;
    if (process.env.FC_SCALE_MEASURE_BASELINE === "1") {
      const b = await measure("BASELINE (deployed, before incremental)");
      baselineDash = b.dash.v;
      await conn.query("RESET ROLE");
      await conn.query("DELETE FROM public.voiceup_fc_review_leases");
      await conn.query("SET ROLE authenticated");
    }
    await conn.query("RESET ROLE");
    await applyFcIncremental(fx);
    await admin.query("ANALYZE");
    await conn.query("SET ROLE authenticated");
    const m = await measure("AFTER INCREMENTAL UPGRADE");
    assert.equal(m.claim.v.items.length, 25);
    assert.equal(m.recon.v.items.length, 50);
    assert.ok(m.dash.v.backlog.open > 200000);
    assert.equal(m.parked.v.items.length, 0);
    if (baselineDash) assert.deepEqual(JSON.parse(JSON.stringify(m.dash.v)), JSON.parse(JSON.stringify(baselineDash)), "dashboard output unchanged by the upgrade");
    const reassign = await timed("reassign one batch (4 sheets)", ADMIN, `SELECT public.voiceup_fc_reassign_work_v1('w','c','10000000-0000-0000-0000-000000000002'::uuid, null, '${REV}'::uuid, false, null) r`);
    assert.equal(reassign.v.sheetsUpdated, 4);
    for (const [label, r] of Object.entries({ ...m, reassign })) assert.ok(r.ms <= BUDGET_MS, `${label} took ${r.ms} ms (budget ${BUDGET_MS} ms)`);
  } finally {
    await native.stop();
  }
});
