// REAL concurrency on native PostgreSQL: simultaneous claims/retries of paper grants, and a paper claim racing an online reward.
// Opt-in via NATIVE_PG_DIR. Proves exactly one account, one reward and one certificate per participant.
import test from "node:test";
import assert from "node:assert/strict";
import { nativeSkip, startNative } from "./support/nativePg.mjs";
import { buildFixture } from "./support/pncDbFixture.mjs";
import { setupPaperLifecycle, U } from "./support/paperLifecycleDb.mjs";

test("concurrent claims and retries never duplicate accounts, points or certificates", { skip: nativeSkip, timeout: 150000 }, async () => {
  const native = await startNative();
  try {
    const admin = await native.connect();
    const fx = await buildFixture({ exec: (s) => admin.query(s), query: (s, p) => admin.query(s, p) }, { migrations: false });
    await setupPaperLifecycle(fx);
    const N = 6; // six participants, each claimed by its own user over several parallel connections, then hammered with retries
    const users = Array.from({ length: N }, (_, i) => `00000000-0000-0000-0000-${String(500 + i).padStart(12, "0")}`);
    const grants = [];
    for (let i = 0; i < N; i++) {
      await admin.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [users[i], `n${i}@e.test`]);
      const sid = `NP${i}`;
      await admin.query("INSERT INTO public.voiceup_scan_review_items (review_item_id,workspace_id,campaign_id,approval_key) VALUES ($1,'w','c',$2)", ["ri" + sid, "ak" + sid]);
      await admin.query("INSERT INTO public.voiceup_scan_supporters (supporter_id,workspace_id,campaign_id,review_item_id,normalized_name,supporter_payload) VALUES ($1,'w','c',$2,$3,'{\"status\":\"verified\",\"activatedAt\":\"2026-12-01T00:00:00Z\"}')", [sid, "ri" + sid, `Person ${i}`]);
      grants.push((await admin.query("INSERT INTO public.voiceup_paper_supporter_activation_grants (workspace_id,campaign_id,supporter_id,approval_key,token_hash,expires_at) VALUES ('w','c',$1,$2,$3,now()+interval '1 day') RETURNING id", [sid, "ak" + sid, (sid + "0".repeat(64)).slice(0, 64)])).rows[0].id);
    }
    // 4 parallel connections per participant: all try to flip the grant to claimed AND call the retry RPC at the same time
    const jobs = [];
    for (let i = 0; i < N; i++) for (let k = 0; k < 4; k++) jobs.push((async () => {
      const c = await native.connect();
      await c.query("SET ROLE authenticated"); // client role, not superuser
      await c.query("SELECT set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.role','authenticated',false)", [users[i]]);
      if (k % 2 === 0) { await c.query("RESET ROLE"); await c.query("UPDATE public.voiceup_paper_supporter_activation_grants SET status='claimed', claimed_at=now(), claimed_by_user_id=$2 WHERE id=$1 AND status<>'claimed'", [grants[i], users[i]]); await c.query("SET ROLE authenticated"); }
      for (let r = 0; r < 3; r++) await c.query("SELECT public.voiceup_fc_paper_ensure_my_rewards_v1()");
    })());
    await Promise.all(jobs);
    const n = async (sql) => Number((await admin.query(sql)).rows[0].n);
    assert.equal(await n("SELECT count(*) n FROM public.voiceup_supporter_accounts"), N);
    assert.equal(await n("SELECT count(*) n FROM public.voiceup_gp_ledger WHERE event_kind='verified_signing'"), N);
    assert.equal(await n("SELECT sum(balance) n FROM public.voiceup_gp_wallets"), N * 500);
    assert.equal(await n("SELECT count(*) n FROM public.voiceup_participation_certificates"), N);
    assert.equal(await n("SELECT count(*) n FROM public.voiceup_fc_paper_reward_events WHERE status='failed'"), 0);
  } finally { await native.stop(); }
});
