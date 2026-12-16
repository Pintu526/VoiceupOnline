// Executes 20261216050000_fc_row_collector_attestation.sql on in-process Postgres (PGlite) with the REAL
// voiceup_fc_actor_authorization and the REAL FC row table DDL loaded from the repository migrations.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPglite, createFixture, extractFunction } from "./support/pncDbFixture.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const lib = await loadPglite();
const skip = lib ? false : "PGlite not available (set PGLITE_DIR)";
const C1 = "00000000-0000-0000-0000-0000000000c1";
const C2 = "00000000-0000-0000-0000-0000000000c2";
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const COORD = "00000000-0000-0000-0000-0000000000b1";
const R1 = "10000000-0000-0000-0000-000000000001";
const R2 = "10000000-0000-0000-0000-000000000002";
const R3 = "10000000-0000-0000-0000-000000000003";
const R4 = "10000000-0000-0000-0000-000000000004";

async function setup() {
  // Real: the FC authorization function (20261215160000), the FC row table DDL (20261213010000) and migration 05.
  // Stand-in: identity registry, assignments, platform-admin helper, sheets (surrounding tables only).
  const fx = await createFixture();
  const { db } = fx;
  const rowsMigration = readFileSync(join(repo, "supabase/migrations/20261213010000_fc15_20_scale_sheets_and_direct_access.sql"), "utf8");
  const ddlStart = rowsMigration.indexOf("create table if not exists public.voiceup_field_collection_rows (");
  const ddl = rowsMigration.slice(ddlStart, rowsMigration.indexOf("\n);", ddlStart) + 3)
    .replace(/ references [a-z_.]+\([a-z_]+\)( on delete (cascade|set null))?/g, "");
  await db.exec(`
    CREATE TABLE public.voiceup_campaign_identity_registry (workspace_id text, campaign_id text);
    CREATE TABLE public.voiceup_field_collection_assignments (workspace_id text, campaign_id text, actor_user_id uuid,
      operational_role text, status text DEFAULT 'active', jurisdiction_path text[] DEFAULT '{}', campaign_wide boolean DEFAULT false);
    CREATE FUNCTION public.voiceup_is_platform_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION public.voiceup_can_approve_field_collection(text, text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    INSERT INTO public.voiceup_campaign_identity_registry VALUES ('w','c');
  `);
  await db.exec(extractFunction("20261210101400_organise_role_management_commands", "voiceup_organise_path_contains"));
  await db.exec(extractFunction("20261215160000_fc_explicit_campaign_scope", "voiceup_fc_actor_authorization"));
  await db.exec(ddl);
  await db.exec("GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated; REVOKE ALL ON public.voiceup_field_collection_rows FROM authenticated");
  for (const u of [C1, C2, ADMIN, COORD]) await db.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}') ON CONFLICT DO NOTHING", [u, `${u}@u.test`]);
  await db.exec(`
    INSERT INTO public.stub_campaign_roles VALUES ('${ADMIN}','w','c','campaign_admin');
    INSERT INTO public.voiceup_field_collection_assignments (workspace_id,campaign_id,actor_user_id,operational_role,jurisdiction_path) VALUES
      ('w','c','${C1}','collector','{}'), ('w','c','${C2}','collector','{}'), ('w','c','${COORD}','coordinator','{khordha}');
    INSERT INTO public.voiceup_field_collection_rows (row_id,sheet_id,batch_id,workspace_id,campaign_id,collector_user_id,jurisdiction_path,sheet_row_index,review_status) VALUES
      ('${R1}',gen_random_uuid(),gen_random_uuid(),'w','c','${C1}','{khordha}',1,'needs_review'),
      ('${R2}',gen_random_uuid(),gen_random_uuid(),'w','c','${C2}','{khordha}',1,'needs_review'),
      ('${R3}',gen_random_uuid(),gen_random_uuid(),'w','c','${C1}','{puri}',1,'needs_review'),
      ('${R4}',gen_random_uuid(),gen_random_uuid(),'w','c','${C1}','{khordha}',1,'approved');
  `);
  await db.exec(readFileSync(join(repo, "supabase/migrations/20261216050000_fc_row_collector_attestation.sql"), "utf8"));
  const as = async (uid, role, sql, params = []) => fx.as(role, uid, async () => (await db.query(sql, params)).rows);
  const att = (uid, row, consent, note = null, role = "authenticated") =>
    as(uid, role, "SELECT public.voiceup_fc_record_row_attestation_v1('w','c',$1,$2::jsonb,$3) r", [row, JSON.stringify(consent), note]);
  return { db, as, att };
}
const ok = { paperConsentRecorded: true, smsConsent: true, whatsappConsent: false, noOngoingCommunications: false };

test("collector attests own row; stamped from the session, stored separately", { skip }, async () => {
  const { as, att } = await setup();
  const r = await att(C1, R1, ok, "  signed in front of me  ");
  assert.equal(r[0].r.recorded, true);
  const [row] = await as(ADMIN, "authenticated", "SELECT public.voiceup_fc_get_row_attestations_v1('w','c',ARRAY[$1]::uuid[]) r", [R1]);
  assert.equal(row.r.length, 1);
  assert.equal(row.r[0].smsConsent, true);
  assert.equal(row.r[0].collectorNote, "signed in front of me");
  await att(C1, R1, { ...ok, smsConsent: false });
  const [again] = await as(ADMIN, "authenticated", "SELECT public.voiceup_fc_get_row_attestations_v1('w','c',ARRAY[$1]::uuid[]) r", [R1]);
  assert.equal(again.r.length, 1, "re-attestation updates, never duplicates");
  assert.equal(again.r[0].smsConsent, false);
});

test("cross-collector, cross-jurisdiction, closed rows and anonymous are refused", { skip }, async () => {
  const { att } = await setup();
  await assert.rejects(att(C1, R2, ok), /fc_cross_collector_write_forbidden/);
  await assert.rejects(att(COORD, R3, ok), /fc_cross_jurisdiction_write_forbidden/);
  await assert.rejects(att(C1, R4, ok), /fc_attestation_row_closed/);
  await assert.rejects(att(null, R1, ok, null, "anon"), /permission denied/);
  await assert.rejects(att("00000000-0000-0000-0000-0000000000ff", R1, ok), /fc_attestation_forbidden/);
  await att(COORD, R1, ok); // in-jurisdiction coordinator may attest
  await att(ADMIN, R3, ok); // campaign-wide admin may attest
});

test("only the four whitelisted boolean keys; note length bounded; no unknown keys", { skip }, async () => {
  const { att } = await setup();
  await assert.rejects(att(C1, R1, { ...ok, marketingConsent: true }), /fc_attestation_invalid/);
  await assert.rejects(att(C1, R1, { paperConsentRecorded: "yes" }), /fc_attestation_invalid/);
  await assert.rejects(att(C1, R1, ok, "x".repeat(501)), /fc_attestation_invalid/);
});

test("reads are scoped: another collector and out-of-jurisdiction coordinator see nothing; tables have no client grants", { skip }, async () => {
  const { as, att, db } = await setup();
  await att(C1, R1, ok);
  await att(ADMIN, R3, ok);
  const get = async (uid, rows) => (await as(uid, "authenticated", "SELECT public.voiceup_fc_get_row_attestations_v1('w','c',$1::uuid[]) r", [`{${rows.join(",")}}`]))[0].r;
  assert.equal((await get(C2, [R1, R3])).length, 0);
  assert.equal((await get(C1, [R1, R3])).length, 2, "collector sees attestations on both own rows");
  assert.equal((await get(COORD, [R1, R3])).length, 1, "coordinator sees khordha only");
  await assert.rejects(as(C1, "authenticated", "SELECT * FROM public.voiceup_fc_row_collector_attestations"), /permission denied/);
  await assert.rejects(as(null, "anon", "SELECT public.voiceup_fc_get_row_attestations_v1('w','c','{}')"), /permission denied/);
  const [{ rls }] = (await db.query("SELECT relrowsecurity rls FROM pg_class WHERE relname='voiceup_fc_row_collector_attestations'")).rows;
  assert.equal(rls, true);
});

test("sheet+index entry point resolves the row inside the campaign and applies the same rules", { skip }, async () => {
  const { db, as } = await setup();
  const [{ sheet_id }] = (await db.query("SELECT sheet_id FROM public.voiceup_field_collection_rows WHERE row_id=$1", [R1])).rows;
  const [{ sheet_id: other }] = (await db.query("SELECT sheet_id FROM public.voiceup_field_collection_rows WHERE row_id=$1", [R2])).rows;
  const call = (uid, sheet, campaign = "c") => as(uid, "authenticated", "SELECT public.voiceup_fc_record_sheet_row_attestation_v1('w',$3,$1,1,$2::jsonb,'n') r", [sheet, JSON.stringify(ok), campaign]);
  assert.equal((await call(C1, sheet_id))[0].r.recorded, true);
  await assert.rejects(call(C1, other), /fc_cross_collector_write_forbidden/);
  await assert.rejects(call(C1, sheet_id, "other-campaign"), /fc_attestation_forbidden|fc_row_not_found/);
  await assert.rejects(as(null, "anon", "SELECT public.voiceup_fc_record_sheet_row_attestation_v1('w','c',$1,1,'{}','n')", [sheet_id]), /permission denied/);
});
