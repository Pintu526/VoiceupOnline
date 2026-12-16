// Parallel review on NATIVE PostgreSQL: many reviewers claim at the same instant on separate connections.
// Proves no row is ever handed to two reviewers and no row is lost. Opt-in via NATIVE_PG_DIR (see support/nativePg.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { nativeSkip, startNative } from "./support/nativePg.mjs";
import { buildFixture } from "./support/pncDbFixture.mjs";
import { setupFcOps } from "./support/fcOpsDb.mjs";

const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1), COL = id(2), REVIEWERS = [11, 12, 13, 14, 15, 16, 17, 18].map(id);
const TOTAL = 600;

test("concurrent reviewers claim disjoint work; every open row is leased exactly once", { skip: nativeSkip, timeout: 150000 }, async () => {
  const native = await startNative();
  try {
    const admin = await native.connect();
    const fx = await buildFixture({ exec: (s) => admin.query(s), query: (s, p) => admin.query(s, p) }, { migrations: false });
    await setupFcOps(fx);
    for (const u of [ADMIN, COL, ...REVIEWERS]) await admin.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [u, `${u}@u.test`]);
    await admin.query(`INSERT INTO public.stub_campaign_roles VALUES ('${ADMIN}','w','c','campaign_admin')`);
    for (const r of REVIEWERS) await admin.query("INSERT INTO public.voiceup_field_collection_assignments (workspace_id,campaign_id,actor_user_id,operational_role,jurisdiction_path) VALUES ('w','c',$1,'reviewer','{India,Odisha}')", [r]);
    await admin.query(`INSERT INTO public.voiceup_field_collection_rows (row_id,sheet_id,batch_id,workspace_id,campaign_id,collector_user_id,jurisdiction_path,sheet_row_index,review_status,created_at)
      SELECT gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'w','c',$1, CASE WHEN g % 2 = 0 THEN '{India,Odisha,Khordha}'::text[] ELSE '{India,Odisha,Puri}'::text[] END, 1, 'needs_review', now() - make_interval(secs => g)
      FROM generate_series(1, $2) g`, [COL, TOTAL]);

    const conns = [];
    for (const r of REVIEWERS) { const c = await native.connect(); await c.query("SET ROLE authenticated"); await c.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [r]); conns.push(c); }

    // Everyone claims in lock-step rounds of 25 until no one gets anything.
    const got = REVIEWERS.map(() => []);
    for (let round = 0; round < 40; round++) {
      const res = await Promise.all(conns.map((c) => c.query("SELECT public.voiceup_fc_claim_review_work_v1('w','c',25,30,null) r")));
      let any = false;
      const roundIds = [];
      res.forEach((r, i) => { const items = r.rows[0].r.items; if (items.length) any = true; got[i].push(...items.map((x) => x.rowId)); roundIds.push(...items.map((x) => x.rowId)); });
      assert.equal(new Set(roundIds).size, roundIds.length, `round ${round}: simultaneous claims never overlap`);
      // reviewers finish what they were given (a reviewed row leaves the queue); their leases stay as history until expiry
      if (roundIds.length) await admin.query("UPDATE public.voiceup_field_collection_rows SET review_status='approved' WHERE row_id = ANY($1::uuid[])", [roundIds]);
      if (!any) break;
    }
    const all = got.flat();
    assert.equal(all.length, TOTAL, "every open row was handed out");
    assert.equal(new Set(all).size, TOTAL, "no row was handed to two reviewers");
    assert.ok(got.filter((g) => g.length > 0).length >= 4, "work was genuinely spread across reviewers");
    // Closing a row releases its lease (trigger), so after review nothing is left leased; no row was ever leased twice
    // (the per-round overlap assertion above) and the audit of what each reviewer was told is `got`.
    const [{ n }] = (await admin.query("SELECT count(*)::int n FROM public.voiceup_fc_review_leases")).rows;
    assert.equal(n, 0, "reviewed rows no longer hold leases");
    const [{ open }] = (await admin.query("SELECT count(*)::int open FROM public.voiceup_field_collection_rows WHERE review_status='needs_review'")).rows;
    assert.equal(open, 0);
    assert.equal(got.reduce((a, g) => a + g.length, 0), TOTAL);
  } finally {
    await native.stop();
  }
});
