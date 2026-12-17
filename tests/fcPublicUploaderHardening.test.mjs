// GSAA-03/04/05: public-uploader disable semantics, server-side geography, keyset archive, scope resolver.
// Executes the REAL SQL of migrations 20261217010000 + 20261217020000 on PGlite (stand-in tables are in fcOpsDb.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFixture } from "./support/pncDbFixture.mjs";
import { setupFcOps } from "./support/fcOpsDb.mjs";

const fx0 = await createFixture({ migrations: false });
const skip = fx0 ? false : "PGlite not available (set PGLITE_DIR)";
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1), PUB1 = id(2), PUB2 = id(3), STAFF = id(4), COORD = id(5), REVOKED = id(6), UNPUB = id(7);
const mig = (f) => readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), "utf8");

async function setup({ published = true } = {}) {
  const fx = await createFixture({ migrations: false });
  await setupFcOps(fx);
  const { db } = fx;
  for (const u of [ADMIN, PUB1, PUB2, STAFF, COORD, REVOKED, UNPUB]) await db.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [u, `${u}@u.test`]);
  await db.exec(`INSERT INTO public.stub_campaign_roles VALUES ('${ADMIN}','w','c','campaign_admin')`);
  await db.exec(`ALTER TABLE public.voiceup_field_collection_batches ADD COLUMN IF NOT EXISTS collector_user_id uuid, ADD COLUMN IF NOT EXISTS location_reference jsonb, ADD COLUMN IF NOT EXISTS capture_source text;
    ALTER TABLE public.voiceup_field_collection_sheets ADD COLUMN IF NOT EXISTS collector_user_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(), ADD COLUMN IF NOT EXISTS source_kind text DEFAULT 'upload';
    CREATE TABLE public.voiceup_field_collection_source_documents (document_id uuid PRIMARY KEY, workspace_id text, campaign_id text, batch_id uuid, collector_user_id uuid,
      source_filename text, file_sha256 text, byte_size bigint, page_count int, private_storage_path text, upload_verified boolean DEFAULT true, created_at timestamptz DEFAULT now());
    CREATE TABLE public.voiceup_public_campaign_index (workspace_id text, campaign_id text, slug text, status text);
    INSERT INTO public.voiceup_public_campaign_index VALUES ('w','c','gau-samman-ahvaan-abhiyan','${published ? "Published" : "Draft"}')`);
  await db.exec(mig("20261217010000_fc_public_uploader_access.sql"));
  await db.exec(mig("20261217020000_fc_public_uploader_hardening.sql"));
  const asg = (u, role, status = "active") => db.query("INSERT INTO public.voiceup_field_collection_assignments (workspace_id,campaign_id,actor_user_id,operational_role,status) VALUES ('w','c',$1,$2,$3)", [u, role, status]);
  await asg(STAFF, "collector"); await db.query("INSERT INTO public.voiceup_field_collection_assignments (workspace_id,campaign_id,actor_user_id,operational_role,jurisdiction_path) VALUES ('w','c',$1,'coordinator',$2)", [COORD, ["India", "Odisha"]]); await asg(REVOKED, "collector", "revoked");
  const rpc = (uid, sql, role = "authenticated") => fx.as(role, uid, async () => (await db.query(sql)).rows[0].r);
  const fail = async (uid, sql) => { try { await rpc(uid, sql); return null; } catch (e) { return String(e.message); } };
  const enable = (on = true) => rpc(ADMIN, `SELECT public.voiceup_fc_set_public_uploads_v1('w','c',${on}) r`);
  const join = (u) => rpc(u, "SELECT public.voiceup_fc_join_as_uploader_v1('w','c') r");
  const status = async (u) => (await db.query("SELECT status, paused_reason, access_source FROM public.voiceup_field_collection_assignments WHERE actor_user_id=$1", [u])).rows[0];
  return { fx, db, rpc, fail, enable, join, status };
}
const LOC = { country: "India", state: "Odisha", district: "Khordha", block: "Bhubaneswar", locationClass: "urban" };

test("GSAA-04: opting out pauses ONLY public uploaders; appointed staff, higher roles and revoked access are untouched; re-enable restores only opt-out pauses", { skip }, async () => {
  const { rpc, enable, join, status } = await setup();
  await enable(true);
  assert.equal((await join(PUB1)).joined, true); await join(PUB2);
  assert.equal((await status(PUB1)).access_source, "public_uploader");
  assert.equal((await status(STAFF)).access_source, "appointed");
  const off = await enable(false);
  assert.equal(off.publicUploadersChanged, 2);
  assert.equal((await status(PUB1)).status, "paused"); assert.equal((await status(PUB1)).paused_reason, "public_uploads_disabled");
  assert.equal((await status(STAFF)).status, "active"); assert.equal((await status(COORD)).status, "active"); assert.equal((await status(REVOKED)).status, "revoked");
  assert.equal((await rpc(PUB1, "SELECT public.voiceup_fc_actor_authorization('w','c') r")).authorized, false); // cannot capture any more
  assert.equal((await rpc(STAFF, "SELECT public.voiceup_fc_actor_authorization('w','c') r")).canCapture, true);
  await enable(true);
  assert.equal((await status(PUB1)).status, "active"); assert.equal((await status(REVOKED)).status, "revoked");
});

test("GSAA-04: join rejects unpublished campaigns, preserves higher roles, is idempotent and never revives revoked access; paused uploader keeps OWN documents", { skip }, async () => {
  const { db, rpc, fail, enable, join } = await setup();
  await enable(true);
  const c = await join(COORD); assert.equal(c.alreadyAuthorized, true, JSON.stringify(c));
  assert.equal((await db.query("SELECT count(*)::int n FROM public.voiceup_field_collection_assignments WHERE actor_user_id=$1", [COORD])).rows[0].n, 1);
  await join(PUB1); await join(PUB1);
  assert.equal((await db.query("SELECT count(*)::int n FROM public.voiceup_field_collection_assignments WHERE actor_user_id=$1", [PUB1])).rows[0].n, 1);
  assert.match(await fail(REVOKED, "SELECT public.voiceup_fc_join_as_uploader_v1('w','c') r"), /uploader_access_suspended/);
  // own documents survive the opt-out
  await db.query("INSERT INTO public.voiceup_field_collection_batches (batch_id,workspace_id,campaign_id,collector_user_id,location_reference) VALUES ($1,'w','c',$2,$3)", [id(900), PUB1, JSON.stringify(LOC)]);
  await db.query("INSERT INTO public.voiceup_field_collection_sheets (sheet_id,batch_id,workspace_id,campaign_id,collector_user_id,source_filename,file_sha256,byte_size,private_storage_path) VALUES ($1,$2,'w','c',$3,'a.jpg','x',1,'w/c/a.jpg'),($4,$2,'w','c',$5,'o.jpg','y',1,'w/c/o.jpg')", [id(901), id(900), PUB1, id(902), PUB2]);
  await enable(false);
  const page = await rpc(PUB1, "SELECT public.voiceup_fc_list_documents_page_v1('w','c') r");
  assert.deepEqual(page.items.map((d) => d.id), [id(901)]);
  assert.equal((await rpc(PUB1, `SELECT public.voiceup_fc_authorize_document_download_v1('w','c','sheet','${id(901)}') r`)).path, "w/c/a.jpg");
  assert.match(await fail(PUB1, `SELECT public.voiceup_fc_authorize_document_download_v1('w','c','sheet','${id(902)}') r`), /document_download_forbidden/);
  assert.match(await fail(PUB1, "SELECT public.voiceup_fc_join_as_uploader_v1('w','c') r"), /public_uploads_not_enabled/);
  const un = await setup({ published: false });
  await un.enable(true);
  assert.match(await un.fail(UNPUB, "SELECT public.voiceup_fc_join_as_uploader_v1('w','c') r"), /campaign_not_published/);
});

test("GSAA-03: server requires canonical collection geography for public-uploader batches only", { skip }, async () => {
  const { db, enable, join, fail } = await setup();
  await enable(true); await join(PUB1);
  const ins = (u, loc) => db.query("INSERT INTO public.voiceup_field_collection_batches (batch_id,workspace_id,campaign_id,collector_user_id,location_reference) VALUES (gen_random_uuid(),'w','c',$1,$2)", [u, loc === null ? null : JSON.stringify(loc)]);
  const tryIns = async (u, loc) => { try { await ins(u, loc); return null; } catch (e) { return String(e.message); } };
  assert.match(await tryIns(PUB1, null), /collection_location_required/);
  assert.match(await tryIns(PUB1, { ...LOC, district: "" }), /collection_location_incomplete/);
  assert.match(await tryIns(PUB1, { ...LOC, state: undefined }), /collection_location_incomplete/);
  assert.match(await tryIns(PUB1, { ...LOC, locationClass: "invented" }), /collection_location_incomplete/);
  assert.equal(await tryIns(PUB1, LOC), null);
  assert.equal(await tryIns(PUB1, { ...LOC, locationClass: "rural" }), null);
  assert.equal(await tryIns(PUB1, { locationClass: "unknown_historical" }), null);
  assert.equal(await tryIns(STAFF, null), null);   // appointed collector unchanged
  assert.equal(await tryIns(COORD, null), null);   // coordinator unchanged
  assert.equal(await tryIns(ADMIN, null), null);   // administrator unchanged
  void fail;
});

test("GSAA-05: keyset pagination walks a large archive without gaps or duplicates; filters; originals vs derived pages; admin-only uploader filter", { skip }, async () => {
  const { db, rpc, fail, enable, join } = await setup();
  await enable(true); await join(PUB1); await join(PUB2);
  const bat = (n, u, loc) => db.query("INSERT INTO public.voiceup_field_collection_batches (batch_id,workspace_id,campaign_id,collector_user_id,location_reference) VALUES ($1,'w','c',$2,$3)", [id(n), u, JSON.stringify(loc)]);
  await bat(500, PUB1, LOC); await bat(501, PUB2, { ...LOC, state: "Bihar", district: "Patna" });
  // 120 sheets for PUB1 (every 10th is a derived pdf page), 40 for PUB2, plus 5 original PDFs for PUB1
  await db.exec(`INSERT INTO public.voiceup_field_collection_sheets (sheet_id,batch_id,workspace_id,campaign_id,collector_user_id,source_filename,file_sha256,byte_size,private_storage_path,source_kind,created_at)
    SELECT ('10000000-0000-0000-0000-' || lpad(g::text,12,'0'))::uuid, '${id(500)}','w','c','${PUB1}','s'||g||'.jpg','h'||g,1,'p'||g, CASE WHEN g%10=0 THEN 'pdf_page' ELSE 'upload' END, now() - make_interval(secs => g) FROM generate_series(1,120) g;
    INSERT INTO public.voiceup_field_collection_sheets (sheet_id,batch_id,workspace_id,campaign_id,collector_user_id,source_filename,file_sha256,byte_size,private_storage_path,source_kind,created_at)
    SELECT ('20000000-0000-0000-0000-' || lpad(g::text,12,'0'))::uuid, '${id(501)}','w','c','${PUB2}','t'||g||'.jpg','k'||g,1,'q'||g,'upload', now() - make_interval(secs => g) FROM generate_series(1,40) g;
    INSERT INTO public.voiceup_field_collection_source_documents (document_id,workspace_id,campaign_id,batch_id,collector_user_id,source_filename,file_sha256,byte_size,page_count,private_storage_path,created_at)
    SELECT ('30000000-0000-0000-0000-' || lpad(g::text,12,'0'))::uuid,'w','c','${id(500)}','${PUB1}','d'||g||'.pdf','z'||g,1,3,'r'||g, now() - make_interval(secs => g*7) FROM generate_series(1,5) g`);
  const walk = async (uid, extra = "") => {
    const seen = []; let cur = null; let guard = 0;
    do {
      const args = `'w','c',25,${cur ? `'${cur.createdAt}'::timestamptz,'${cur.id}'` : "null,null"}${extra}`;
      const page = await rpc(uid, `SELECT public.voiceup_fc_list_documents_page_v1(${args}) r`);
      seen.push(...page.items); cur = page.hasMore ? page.nextCursor : null; guard += 1;
    } while (cur && guard < 50);
    return seen;
  };
  const mine = await walk(PUB1);
  assert.equal(mine.length, 125); assert.equal(new Set(mine.map((d) => `${d.kind}:${d.id}`)).size, 125);
  assert.ok(mine.every((d, i) => i === 0 || mine[i - 1].createdAt >= d.createdAt));
  assert.ok(mine.every((d) => d.ownedByMe && d.uploaderId === undefined || d.uploaderId === null));
  const originals = mine.filter((d) => d.kind === "source_pdf"); assert.equal(originals.length, 5);
  assert.ok(originals.every((d) => d.isOriginal === true && d.mediaType === "pdf"));
  assert.equal(mine.filter((d) => d.kind === "sheet" && d.isOriginal === false).length, 12); // derived page images are marked
  const adminAll = await walk(ADMIN); assert.equal(adminAll.length, 165);
  assert.ok(adminAll.every((d) => d.uploaderId));
  // filters
  assert.equal((await walk(ADMIN, ",null,null,null,null,null,null,'Bihar'")).length, 40);
  assert.equal((await walk(ADMIN, ",null,null,null,null,null,null,null,'Patna'")).length, 40);
  assert.equal((await walk(ADMIN, ",'pdf'")).length, 5);
  assert.equal((await walk(ADMIN, ",null,'derived_page'")).length, 12);
  assert.equal((await walk(ADMIN, `,null,null,null,null,'${id(501)}'`)).length, 40);
  assert.equal((await walk(ADMIN, `,null,null,null,null,null,'${PUB2}'`)).length, 40);
  assert.match(await fail(PUB1, `SELECT public.voiceup_fc_list_documents_page_v1('w','c',25,null,null,null,null,null,null,null,'${PUB2}') r`), /uploader_filter_requires_admin/);
  assert.match(await fail(PUB1, "SELECT public.voiceup_fc_list_documents_page_v1('w','c',25,null,null,'bogus') r"), /invalid_media_filter/);
  assert.match(await fail(STAFF, `SELECT public.voiceup_fc_list_documents_page_v1('other','c') r`), /operational_role_required/);
});

test("scope resolver: only published, opted-in campaigns resolve; disabled or unknown slugs return nothing; callable by anon", { skip }, async () => {
  const { rpc, enable, db } = await setup();
  const q = (slug) => rpc(null, `SELECT public.voiceup_fc_resolve_public_campaign_scope_v1('${slug}') r`, "anon");
  assert.equal(await q("gau-samman-ahvaan-abhiyan"), null);
  await enable(true);
  assert.deepEqual(await q(" GAU-samman-ahvaan-abhiyan "), { workspaceId: "w", campaignId: "c", slug: "gau-samman-ahvaan-abhiyan" });
  assert.equal(await q("other-campaign"), null);
  await enable(false);
  assert.equal(await q("gau-samman-ahvaan-abhiyan"), null);
  const p = await db.query("SELECT has_function_privilege('anon','public.voiceup_fc_resolve_public_campaign_scope_v1(text)','execute') a, has_function_privilege('anon','public.voiceup_fc_join_as_uploader_v1(text,text)','execute') j, has_function_privilege('anon','public.voiceup_fc_list_documents_page_v1(text,text,integer,timestamptz,text,text,text,timestamptz,timestamptz,uuid,uuid,text,text)','execute') l");
  assert.deepEqual(p.rows[0], { a: true, j: false, l: false });
});

test("deployment verification: the generated public-uploader verification passes on the baseline, applies both migrations in one transaction and persists nothing", { skip }, async () => {
  const fx = await createFixture({ migrations: false });
  await setupFcOps(fx);
  const { db } = fx;
  await db.exec(`ALTER TABLE public.voiceup_field_collection_batches ADD COLUMN IF NOT EXISTS collector_user_id uuid, ADD COLUMN IF NOT EXISTS location_reference jsonb;
    ALTER TABLE public.voiceup_field_collection_sheets ADD COLUMN IF NOT EXISTS collector_user_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(), ADD COLUMN IF NOT EXISTS source_kind text DEFAULT 'upload';
    CREATE TABLE public.voiceup_field_collection_source_documents (document_id uuid PRIMARY KEY, workspace_id text, campaign_id text, batch_id uuid, collector_user_id uuid, source_filename text, file_sha256 text, byte_size bigint, page_count int, private_storage_path text, upload_verified boolean DEFAULT true, created_at timestamptz DEFAULT now());
    CREATE TABLE public.voiceup_public_campaign_index (workspace_id text, campaign_id text, slug text, status text);
    CREATE SCHEMA IF NOT EXISTS supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY);
    INSERT INTO supabase_migrations.schema_migrations VALUES ('20261216090000'), ('20261216100000')`);
  const sql = readFileSync(new URL("../supabase/verification/public_uploader_dev_verification.sql", import.meta.url), "utf8").replace(/^\\set ON_ERROR_STOP on\n/m, "");
  await db.exec(sql);
  const gone = await db.query("SELECT to_regclass('public.voiceup_fc_public_uploader_settings') r, (SELECT count(*)::int FROM information_schema.columns WHERE table_name='voiceup_field_collection_assignments' AND column_name='access_source') c");
  assert.equal(gone.rows[0].r, null); assert.equal(gone.rows[0].c, 0);
  // preflight refuses when a required Field Collection table is missing (e.g. a target without the FC baseline)
  await db.exec("DROP TABLE public.voiceup_field_collection_source_documents");
  await assert.rejects(() => db.exec(sql), /PUBLIC UPLOADER PREFLIGHT FAIL/);
});
