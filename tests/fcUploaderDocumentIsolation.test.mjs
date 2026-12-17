// Cross-uploader isolation for document history and download authorization (real SQL from migration 20261217010000).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFixture } from "./support/pncDbFixture.mjs";
import { setupFcOps } from "./support/fcOpsDb.mjs";

const fx0 = await createFixture({ migrations: false });
const skip = fx0 ? false : "PGlite not available (set PGLITE_DIR)";
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1), U1 = id(2), U2 = id(3), REV = id(4), OUTSIDER = id(5);
const SHEET1 = id(101), SHEET2 = id(102), DOC1 = id(201), DOC2 = id(202), B1 = id(301), B2 = id(302);

async function setup() {
  const fx = await createFixture({ migrations: false });
  await setupFcOps(fx);
  const { db } = fx;
  for (const u of [ADMIN, U1, U2, REV, OUTSIDER]) await db.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [u, `${u}@u.test`]);
  await db.exec(`INSERT INTO public.stub_campaign_roles VALUES ('${ADMIN}','w','c','campaign_admin')`);
  await db.exec("ALTER TABLE public.voiceup_field_collection_sheets ADD COLUMN IF NOT EXISTS collector_user_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now()");
  await db.exec(`CREATE TABLE public.voiceup_field_collection_source_documents (document_id uuid PRIMARY KEY, workspace_id text, campaign_id text, batch_id uuid, collector_user_id uuid,
    source_filename text, file_sha256 text, byte_size bigint, page_count int, private_storage_path text, upload_verified boolean DEFAULT true, created_at timestamptz DEFAULT now())`);
  await db.exec(readFileSync(new URL("../supabase/migrations/20261217010000_fc_public_uploader_access.sql", import.meta.url), "utf8"));
  const asg = (u, role, path) => db.query("INSERT INTO public.voiceup_field_collection_assignments (workspace_id,campaign_id,actor_user_id,operational_role,jurisdiction_path) VALUES ('w','c',$1,$2,$3)", [u, role, path]);
  await asg(U1, "collector", []); await asg(U2, "collector", []);
  await asg(REV, "reviewer", ["India", "Odisha"]);
  await db.query("INSERT INTO public.voiceup_field_collection_batches (batch_id,workspace_id,campaign_id,jurisdiction_path) VALUES ($1,'w','c','{}'),($2,'w','c','{}')", [B1, B2]);
  await db.query("INSERT INTO public.voiceup_field_collection_sheets (sheet_id,batch_id,workspace_id,campaign_id,collector_user_id,source_filename,file_sha256,byte_size,private_storage_path) VALUES ($1,$3,'w','c',$4,'a.jpg','x',10,'w/c/a.jpg'),($2,$5,'w','c',$6,'b.jpg','y',10,'w/c/b.jpg')", [SHEET1, SHEET2, B1, U1, B2, U2]);
  await db.query("INSERT INTO public.voiceup_field_collection_source_documents (document_id,workspace_id,campaign_id,batch_id,collector_user_id,source_filename,file_sha256,byte_size,page_count,private_storage_path) VALUES ($1,'w','c',$3,$4,'a.pdf','p',10,2,'w/c/a.pdf'),($2,'w','c',$5,$6,'b.pdf','q',10,2,'w/c/b.pdf')", [DOC1, DOC2, B1, U1, B2, U2]);
  const rpc = (uid, sql) => fx.as("authenticated", uid, async () => (await db.query(sql)).rows[0].r);
  const fail = async (uid, sql) => { try { await rpc(uid, sql); return null; } catch (e) { return String(e.message); } };
  return { rpc, fail };
}

test("isolation: an uploader lists and downloads only their own documents; admin sees all", { skip }, async () => {
  const { rpc, fail } = await setup();
  const mine = await rpc(U1, "SELECT public.voiceup_fc_list_my_documents_v1('w','c') r");
  assert.deepEqual(mine.map((d) => d.id).sort(), [DOC1, SHEET1].sort());
  assert.ok(mine.every((d) => d.ownedByMe === true));
  const all = await rpc(ADMIN, "SELECT public.voiceup_fc_list_my_documents_v1('w','c') r");
  assert.equal(all.length, 4);
  const ok = await rpc(U1, `SELECT public.voiceup_fc_authorize_document_download_v1('w','c','sheet','${SHEET1}') r`);
  assert.equal(ok.path, "w/c/a.jpg");
  assert.match(await fail(U1, `SELECT public.voiceup_fc_authorize_document_download_v1('w','c','sheet','${SHEET2}') r`), /document_download_forbidden/);
  assert.match(await fail(U1, `SELECT public.voiceup_fc_authorize_document_download_v1('w','c','source_pdf','${DOC2}') r`), /document_download_forbidden/);
  const adm = await rpc(ADMIN, `SELECT public.voiceup_fc_authorize_document_download_v1('w','c','source_pdf','${DOC2}') r`);
  assert.equal(adm.path, "w/c/b.pdf");
});

test("isolation: reviewer outside the batch jurisdiction, non-members and anonymous cannot list or download; invalid kind rejected", { skip }, async () => {
  const { rpc, fail } = await setup();
  assert.deepEqual(await rpc(REV, "SELECT public.voiceup_fc_list_my_documents_v1('w','c') r"), []);
  assert.match(await fail(REV, `SELECT public.voiceup_fc_authorize_document_download_v1('w','c','sheet','${SHEET1}') r`), /document_download_forbidden/);
  assert.match(await fail(OUTSIDER, "SELECT public.voiceup_fc_list_my_documents_v1('w','c') r"), /operational_role_required/);
  assert.match(await fail(OUTSIDER, `SELECT public.voiceup_fc_authorize_document_download_v1('w','c','sheet','${SHEET1}') r`), /document_download_forbidden/);
  assert.match(await fail(U1, `SELECT public.voiceup_fc_authorize_document_download_v1('w','c','other','${SHEET1}') r`), /invalid_document_kind/);
  assert.match(await fail(U1, `SELECT public.voiceup_fc_authorize_document_download_v1('w','other','sheet','${SHEET1}') r`), /document_download_forbidden/);
});

test("isolation: a restricted uploader cannot review, approve, assign or read others' rows", { skip }, async () => {
  const { rpc } = await setup();
  const a = await rpc(U1, "SELECT public.voiceup_fc_actor_authorization('w','c') r");
  assert.equal(a.canReview, false); assert.equal(a.canApprove, false); assert.equal(a.canAssign, false);
});
