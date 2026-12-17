// Restricted authenticated uploader: opt-in per campaign, verified email, collector-only (own data), no escalation.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFixture } from "./support/pncDbFixture.mjs";
import { setupFcOps } from "./support/fcOpsDb.mjs";

const fx0 = await createFixture({ migrations: false });
const skip = fx0 ? false : "PGlite not available (set PGLITE_DIR)";
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1), U1 = id(2), U2 = id(3), UNVERIFIED = id(4), SUSPENDED = id(5);

async function setup() {
  const fx = await createFixture({ migrations: false });
  await setupFcOps(fx);
  const { db } = fx;
  for (const u of [ADMIN, U1, U2, SUSPENDED]) await db.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [u, `${u}@u.test`]);
  await db.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,NULL,'{}')", [UNVERIFIED, "unv@u.test"]);
  await db.exec(`INSERT INTO public.stub_campaign_roles VALUES ('${ADMIN}','w','c','campaign_admin')`);
  await db.query("INSERT INTO public.voiceup_field_collection_assignments (workspace_id,campaign_id,actor_user_id,operational_role,status) VALUES ('w','c',$1,'collector','revoked')", [SUSPENDED]);
  await db.exec(readFileSync(new URL("../supabase/migrations/20261217010000_fc_public_uploader_access.sql", import.meta.url), "utf8"));
  const rpc = (uid, sql) => fx.as("authenticated", uid, async () => (await db.query(sql)).rows[0].r);
  const fail = async (uid, sql) => { try { await rpc(uid, sql); return null; } catch (e) { return String(e.message); } };
  return { db, rpc, fail };
}

test("uploader: refused until an administrator opts the campaign in; only admins can opt in", { skip }, async () => {
  const { rpc, fail } = await setup();
  assert.match(await fail(U1, "SELECT public.voiceup_fc_join_as_uploader_v1('w','c') r"), /public_uploads_not_enabled/);
  assert.match(await fail(U1, "SELECT public.voiceup_fc_set_public_uploads_v1('w','c',true) r"), /campaign_admin_required/);
  const on = await rpc(ADMIN, "SELECT public.voiceup_fc_set_public_uploads_v1('w','c',true) r");
  assert.equal(on.enabled, true);
});

test("uploader: verified user becomes a collector only (no review/approve/assign); idempotent", { skip }, async () => {
  const { rpc, db } = await setup();
  await rpc(ADMIN, "SELECT public.voiceup_fc_set_public_uploads_v1('w','c',true) r");
  const a = await rpc(U1, "SELECT public.voiceup_fc_join_as_uploader_v1('w','c') r");
  assert.equal(a.joined, true);
  const b = await rpc(U1, "SELECT public.voiceup_fc_join_as_uploader_v1('w','c') r");
  assert.equal(b.alreadyAuthorized, true);
  const auth = await rpc(U1, "SELECT public.voiceup_fc_actor_authorization('w','c') r");
  assert.equal(auth.operationalRole, "collector");
  assert.equal(auth.canCapture, true);
  assert.equal(auth.canReview, false); assert.equal(auth.canApprove, false); assert.equal(auth.canAssign, false);
  assert.notEqual(auth.campaignWide, true);
  const n = (await db.query("SELECT count(*)::int c FROM public.voiceup_field_collection_assignments WHERE actor_user_id=$1", [U1])).rows[0].c;
  assert.equal(n, 1);
});

test("uploader: unverified email, suspended uploader, other campaigns and anonymous callers are refused", { skip }, async () => {
  const { rpc, fail, db } = await setup();
  await rpc(ADMIN, "SELECT public.voiceup_fc_set_public_uploads_v1('w','c',true) r");
  assert.match(await fail(UNVERIFIED, "SELECT public.voiceup_fc_join_as_uploader_v1('w','c') r"), /verified_email_required/);
  assert.match(await fail(SUSPENDED, "SELECT public.voiceup_fc_join_as_uploader_v1('w','c') r"), /uploader_access_suspended|alreadyAuthorized/);
  assert.match(await fail(U2, "SELECT public.voiceup_fc_join_as_uploader_v1('w','other') r"), /public_uploads_not_enabled/);
  const anon = await db.query("SELECT has_function_privilege('anon','public.voiceup_fc_join_as_uploader_v1(text,text)','execute') a, has_function_privilege('authenticated','public.voiceup_fc_join_as_uploader_v1(text,text)','execute') b");
  assert.equal(anon.rows[0].a, false); assert.equal(anon.rows[0].b, true);
  await rpc(ADMIN, "SELECT public.voiceup_fc_set_public_uploads_v1('w','c',false) r");
  assert.match(await fail(U2, "SELECT public.voiceup_fc_join_as_uploader_v1('w','c') r"), /public_uploads_not_enabled/);
});
