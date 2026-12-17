// Paper participant -> shared account / GauPoints / certificate engines. REAL: gp wallets/ledger/config DDL, certificate DDL,
// supporter_accounts DDL, the original certificate issuer and original claim guard, and migration 20261216110000.
// STAND-IN: claim-grant and signing-provenance tables (online claim system), auth helpers from the bootstrap.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFixture } from "./support/pncDbFixture.mjs";

import { setupPaperLifecycle, U, MIG } from "./support/paperLifecycleDb.mjs";
const read = (f) => readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), "utf8");
const probe = await createFixture({ migrations: false });
const skip = probe ? false : "PGlite not available (set PGLITE_DIR)";

async function setup(o = {}) { const fx = await createFixture({ migrations: false }); await setupPaperLifecycle(fx, o); return fx; }
async function paperGrant(fx, sid, { signedAt = null } = {}) {
  const { db } = fx;
  await db.query("INSERT INTO public.voiceup_scan_review_items (review_item_id,workspace_id,campaign_id,approval_key) VALUES ($1,'w','c',$2)", ["ri" + sid, "ak" + sid]);
  await db.query("INSERT INTO public.voiceup_scan_supporters (supporter_id,workspace_id,campaign_id,review_item_id,normalized_name,supporter_payload) VALUES ($1,'w','c',$2,$3,$4)",
    [sid, "ri" + sid, "Ramesh Kumar", JSON.stringify(signedAt ? { status: "pending", signedAt } : { status: "pending" })]);
  return (await db.query("INSERT INTO public.voiceup_paper_supporter_activation_grants (workspace_id,campaign_id,supporter_id,approval_key,token_hash,expires_at) VALUES ('w','c',$1,$2,$3,now()+interval '1 day') RETURNING id",
    [sid, "ak" + sid, (sid + "0".repeat(64)).slice(0, 64)])).rows[0].id;
}
// Same effect as the shipped claim RPC's final steps: payload verified+activated, then grant -> claimed (trigger fires).
async function claim(fx, gid, sid, user) {
  const { db } = fx;
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.role','authenticated',false)", [user]);
  await db.query("UPDATE public.voiceup_scan_supporters SET supporter_payload = supporter_payload || jsonb_build_object('status','verified','activatedAt',now()::text) WHERE supporter_id=$1", [sid]);
  await db.query("UPDATE public.voiceup_paper_supporter_activation_grants SET status='claimed', claimed_at=now(), claimed_by_user_id=$2 WHERE id=$1", [gid, user]);
}
const count = async (fx, sql) => Number((await fx.db.query(sql)).rows[0].n);
const ev = async (fx, kind) => (await fx.db.query("SELECT status,reason FROM public.voiceup_fc_paper_reward_events WHERE kind=$1", [kind])).rows[0];

test("verified paper claim creates ONE provenance-backed account, credits configured points once and issues the certificate", { skip }, async () => {
  const fx = await setup(); const gid = await paperGrant(fx, "SP1");
  await claim(fx, gid, "SP1", U[0]);
  const a = (await fx.db.query("SELECT claim_grant_id, paper_activation_grant_id, supporter_id FROM public.voiceup_supporter_accounts")).rows;
  assert.equal(a.length, 1); assert.equal(a[0].claim_grant_id, null); assert.equal(a[0].paper_activation_grant_id, gid);
  assert.equal(Number((await fx.db.query("SELECT balance n FROM public.voiceup_gp_wallets")).rows[0].n), 500);
  assert.equal(await count(fx, "SELECT count(*) n FROM public.voiceup_gp_ledger WHERE event_kind='verified_signing'"), 1);
  const cert = (await fx.db.query("SELECT supporter_display_name, status FROM public.voiceup_participation_certificates")).rows;
  assert.deepEqual(cert, [{ supporter_display_name: "Ramesh Kumar", status: "valid" }]);
  assert.deepEqual([(await ev(fx, "account")).status, (await ev(fx, "gaupoints")).status, (await ev(fx, "certificate")).status], ["applied", "applied", "applied"]);
});

test("retries and repeated activation never duplicate account, points or certificate", { skip }, async () => {
  const fx = await setup(); const gid = await paperGrant(fx, "SP1"); await claim(fx, gid, "SP1", U[0]);
  for (let i = 0; i < 3; i++) {
    await fx.db.query("SELECT public.voiceup_fc_paper_apply_rewards_v1($1)", [gid]);
    await fx.as("authenticated", U[0], async () => fx.db.query("SELECT public.voiceup_fc_paper_ensure_my_rewards_v1()"));
  }
  assert.equal(await count(fx, "SELECT count(*) n FROM public.voiceup_supporter_accounts"), 1);
  assert.equal(await count(fx, "SELECT count(*) n FROM public.voiceup_gp_ledger"), 1);
  assert.equal(await count(fx, "SELECT balance n FROM public.voiceup_gp_wallets"), 500);
  assert.equal(await count(fx, "SELECT count(*) n FROM public.voiceup_participation_certificates"), 1);
});

test("an existing account is reused and an earlier online participation reward is never doubled", { skip }, async () => {
  const fx = await setup(); const { db } = fx;
  const cg = (await db.query("INSERT INTO public.voiceup_supporter_account_claim_grants (workspace_id,campaign_id,supporter_id,claim_kind,signing_proof_hash) VALUES ('w','c','ONLINE1','fresh_signing','h') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO public.voiceup_signing_creation_provenance VALUES ('w','c','ONLINE1','h')");
  await db.query("INSERT INTO public.voiceup_supporter_accounts (auth_user_id,workspace_id,campaign_id,supporter_id,claim_grant_id) VALUES ($1,'w','c','ONLINE1',$2)", [U[0], cg]);
  await db.query("INSERT INTO public.voiceup_gp_wallets (workspace_id,campaign_id,supporter_id,balance,lifetime_valid) VALUES ('w','c','ONLINE1',500,500)");
  await db.query("INSERT INTO public.voiceup_gp_ledger (workspace_id,campaign_id,supporter_id,event_key,event_kind,points) VALUES ('w','c','ONLINE1','verified_signing:'||repeat('a',30),'verified_signing',500)");
  const gid = await paperGrant(fx, "SP9"); await claim(fx, gid, "SP9", U[0]);
  assert.equal(await count(fx, "SELECT count(*) n FROM public.voiceup_supporter_accounts"), 1, "no duplicate account");
  assert.equal(await count(fx, "SELECT balance n FROM public.voiceup_gp_wallets"), 500, "no second reward");
  assert.deepEqual([(await ev(fx, "account")).reason, (await ev(fx, "gaupoints")).reason], ["existing_account_reused", "already_awarded_for_account"]);
});

test("ineligible outcomes are recorded visibly and re-evaluated: awards disabled, signed before activation, certificates not enabled", { skip }, async () => {
  const off = await setup({ gp: false, certs: false }); const g1 = await paperGrant(off, "SP1"); await claim(off, g1, "SP1", U[0]);
  assert.deepEqual([(await ev(off, "gaupoints")).status, (await ev(off, "gaupoints")).reason, (await ev(off, "certificate")).status], ["not_eligible", "awarding_disabled", "not_eligible"]);
  assert.equal(await count(off, "SELECT count(*) n FROM public.voiceup_gp_ledger"), 0, "nothing fabricated");
  // operator enables rewards later; service retry credits; participant's ensure issues the certificate once enabled
  await off.db.query("INSERT INTO public.voiceup_gp_campaign_configuration (workspace_id,campaign_id,enabled,awards_enabled_at,verified_signing_points) VALUES ('w','c',true,'2020-01-01',300)");
  await off.db.query("INSERT INTO public.voiceup_campaign_certificate_settings (workspace_id,campaign_id,campaign_slug,certificates_enabled,artwork_url) VALUES ('w','c','gau',true,'https://x/a.png')");
  await off.db.query("INSERT INTO public.voiceup_campaign_certificate_templates (workspace_id,campaign_id,configuration_version,campaign_slug,certificates_enabled,artwork_url,wording,issuer,placement) VALUES ('w','c',1,'gau',true,'https://x/a.png','{}','{}','{}')");
  await off.as("service_role", null, async () => off.db.query("SELECT public.voiceup_fc_process_paper_rewards_v1(10)"));
  assert.equal(await count(off, "SELECT balance n FROM public.voiceup_gp_wallets"), 300);
  await off.db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [U[0]]);
  await off.as("authenticated", U[0], async () => off.db.query("SELECT public.voiceup_fc_paper_ensure_my_rewards_v1()"));
  assert.equal(await count(off, "SELECT count(*) n FROM public.voiceup_participation_certificates"), 1);

  const early = await setup({ awardsEnabledAt: "2030-01-01" }); const g2 = await paperGrant(early, "SP2", { signedAt: "2026-01-01T00:00:00Z" }); await claim(early, g2, "SP2", U[1]);
  assert.equal((await ev(early, "gaupoints")).reason, "signing_before_reward_activation");
  assert.equal(await count(early, "SELECT count(*) n FROM public.voiceup_gp_ledger"), 0);
});

test("claim guard: online rule preserved; paper rows only with a matching claimed paper grant of the same user", { skip }, async () => {
  const fx = await setup(); const { db } = fx;
  const ins = (u, sid, cg, pg) => db.query("INSERT INTO public.voiceup_supporter_accounts (auth_user_id,workspace_id,campaign_id,supporter_id,claim_grant_id,paper_activation_grant_id) VALUES ($1,'w','c',$2,$3,$4)", [u, sid, cg, pg]);
  await assert.rejects(ins(U[0], "X1", null, null), /23514|claim_grant_invalid|provenance/i, "no provenance at all");
  const gid = await paperGrant(fx, "SP1");
  await assert.rejects(ins(U[0], "SP1", null, gid), /claim_grant_invalid/, "grant not claimed yet");
  await db.query("UPDATE public.voiceup_scan_supporters SET supporter_payload = supporter_payload || '{\"status\":\"verified\"}' WHERE supporter_id='SP1'");
  await db.query("UPDATE public.voiceup_paper_supporter_activation_grants SET status='claimed', claimed_by_user_id=$2 WHERE id=$1", [gid, U[1]]);
  await assert.rejects(ins(U[0], "SP1", null, gid), /claim_grant_invalid/, "claimed by a different user");
  await assert.rejects(ins(U[1], "OTHER", null, gid), /claim_grant_invalid/, "different supporter");
  await assert.rejects(ins(U[2], "Z", crypto.randomUUID(), null), /claim_grant_invalid/, "online rule: unknown grant still rejected");
});

test("internals are not callable by clients; participant retry and service retry are correctly scoped", { skip }, async () => {
  const fx = await setup();
  for (const [fn, args] of [["voiceup_fc_paper_apply_rewards_v1", "gen_random_uuid()"], ["voiceup_fc_paper_award_gaupoints_v1", "gen_random_uuid(), gen_random_uuid()"]])
    for (const role of ["anon", "authenticated", "service_role"])
      await assert.rejects(fx.as(role, U[0], async () => fx.db.query(`SELECT public.${fn}(${args})`)), /permission denied/, `${fn} as ${role}`);
  await assert.rejects(fx.as("authenticated", U[0], async () => fx.db.query("SELECT public.voiceup_fc_process_paper_rewards_v1(5)")), /permission denied/);
  await assert.rejects(fx.as("anon", null, async () => fx.db.query("SELECT public.voiceup_fc_paper_ensure_my_rewards_v1()")), /permission denied/);
});
