// Certificate status for activated paper participants is derived from real records only; it never issues or invents eligibility.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFixture } from "./support/pncDbFixture.mjs";
import { setupFcOps } from "./support/fcOpsDb.mjs";

const fx0 = await createFixture({ migrations: false });
const skip = fx0 ? false : "PGlite not available (set PGLITE_DIR)";
const U1 = "00000000-0000-0000-0000-0000000000c1", U2 = "00000000-0000-0000-0000-0000000000c2";

async function setup(status, { enabled = true, artwork = "https://x/a.png", cert = null } = {}) {
  const fx = await createFixture({ migrations: false });
  await setupFcOps(fx);
  const { db } = fx;
  for (const u of [U1, U2]) await db.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [u, `${u}@u.test`]);
  await db.query("INSERT INTO public.voiceup_workspaces (id) VALUES ('w') ON CONFLICT DO NOTHING");
  await db.query("INSERT INTO public.voiceup_scan_review_items (review_item_id, workspace_id, campaign_id, approval_key) VALUES ('ri','w','c','ak')");
  await db.query("INSERT INTO public.voiceup_scan_supporters (supporter_id, workspace_id, campaign_id, review_item_id, supporter_payload) VALUES ('S1','w','c','ri',$1)", [JSON.stringify({ status, activatedAt: "2026-12-16T00:00:00Z" })]);
  const acc = (await db.query("INSERT INTO public.voiceup_accounts (auth_user_id) VALUES ($1) RETURNING account_id", [U1])).rows[0].account_id;
  await db.query("INSERT INTO public.voiceup_account_supporter_links (account_id, workspace_id, campaign_id, supporter_id, historical_campaign_slug, linked_by_auth_user_id) VALUES ($1,'w','c','S1','c',$2)", [acc, U1]);
  await db.query("INSERT INTO public.voiceup_campaign_certificate_settings VALUES ('w','c',$1,$2)", [enabled, artwork]);
  if (cert) await db.query("INSERT INTO public.voiceup_participation_certificates VALUES ('w','c','S1','VUC-AAAAAAAAAAAAAAAAAAAA',$1)", [cert]);
  const call = (who) => fx.as("authenticated", who, async () => (await db.query("SELECT public.voiceup_get_my_paper_certificate_status_v1() r")).rows[0].r);
  return { fx, call };
}

test("states are derived from records: pending, not enabled, verified but not issued, issued, revoked", { skip }, async () => {
  assert.equal((await (await setup("pending")).call(U1)).items[0].state, "participation_not_verified");
  assert.equal((await (await setup("verified", { enabled: false })).call(U1)).items[0].state, "campaign_certificates_not_enabled");
  assert.equal((await (await setup("verified", { artwork: null })).call(U1)).items[0].state, "campaign_certificates_not_enabled");
  const ok = (await (await setup("verified")).call(U1)).items[0];
  assert.equal(ok.state, "participation_verified_certificate_not_issued");
  assert.equal(ok.participationVerified, true);
  assert.equal(ok.certificateIssued, false);
  const issued = (await (await setup("verified", { cert: "valid" })).call(U1)).items[0];
  assert.deepEqual([issued.state, issued.certificateId], ["issued", "VUC-AAAAAAAAAAAAAAAAAAAA"]);
  const revoked = (await (await setup("verified", { cert: "revoked" })).call(U1)).items[0];
  assert.deepEqual([revoked.state, revoked.certificateId], ["revoked", null]);
});

test("only the account owner sees their record; anonymous cannot call; the function writes nothing", { skip }, async () => {
  const { call, fx } = await setup("verified");
  assert.deepEqual((await call(U2)).items, []);
  await assert.rejects(fx.as("anon", null, async () => fx.db.query("SELECT public.voiceup_get_my_paper_certificate_status_v1()")), /permission denied/);
  const src = readFileSync(new URL("../supabase/migrations/20261216090000_fc_participant_certificate_status.sql", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\b(insert into|update public|delete from)\b/i);
  assert.match(src, /stable/);
});

test("no Field Collection migration or function writes rewards, points or certificates", () => {
  const files = ["20261216010000_participant_services_permission_sync", "20261216020000_participant_notification_centre", "20261216030000_participant_delivery_outcome", "20261216040000_participant_profile_completion", "20261216050000_fc_row_collector_attestation", "20261216065000_fc_teams_allocation_geography_pipeline", "20261216080000_fc_template_header_signature", "20261216090000_fc_participant_certificate_status"];
  for (const f of files) {
    const src = readFileSync(new URL(`../supabase/migrations/${f}.sql`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /(insert into|update|delete from)\s+public\.voiceup_(gaupoint|participation_certificates|point|reward)/i, f);
  }
});
