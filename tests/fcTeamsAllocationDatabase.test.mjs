// Teams, parallel review claiming, canonical geography, incomplete-record parking and the pipeline dashboard,
// executed on in-process Postgres against REAL authorization / row / assignment / geography contracts (see support/fcOpsDb.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { createFixture } from "./support/pncDbFixture.mjs";
import { setupFcOps } from "./support/fcOpsDb.mjs";

const fx0 = await createFixture({ migrations: false });
const skip = fx0 ? false : "PGlite not available (set PGLITE_DIR)";
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1), STATE = id(2), REV1 = id(3), REV2 = id(4), REV3 = id(5), DIST = id(6), COL1 = id(7), COL2 = id(8), NEWBIE = id(9), OTHER = id(10);
const ODISHA = ["India", "Odisha"], KHORDHA = ["India", "Odisha", "Khordha"], PURI = ["India", "Odisha", "Puri"], BIHAR = ["India", "Bihar", "Patna"];

async function setup() {
  const fx = await createFixture({ migrations: false });
  await setupFcOps(fx);
  const { db } = fx;
  for (const u of [ADMIN, STATE, REV1, REV2, REV3, DIST, COL1, COL2, NEWBIE, OTHER])
    await db.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [u, `${u}@u.test`]);
  await db.exec(`INSERT INTO public.stub_campaign_roles VALUES ('${ADMIN}','w','c','campaign_admin')`);
  const asg = (u, role, path) => db.query("INSERT INTO public.voiceup_field_collection_assignments (workspace_id,campaign_id,actor_user_id,operational_role,jurisdiction_path) VALUES ('w','c',$1,$2,$3)", [u, role, path]);
  await asg(STATE, "coordinator", ODISHA);
  await asg(DIST, "coordinator", KHORDHA);
  for (const r of [REV1, REV2, REV3]) await asg(r, "reviewer", ODISHA);
  await asg(COL1, "collector", []);
  await asg(COL2, "collector", []);
  // canonical geography (Organise): Odisha > Khordha / Puri ; Bihar > Patna
  const g = async (parent, level, name, path) => (await db.query("INSERT INTO public.voiceup_coordinator_geographies (workspace_id,parent_id,level,name,normalized_name,path,depth,created_by) VALUES ('w',$1,$2,$3,lower($3),$4,$5,$6) RETURNING id", [parent, level, name, path, path.length - 1, ADMIN])).rows[0].id;
  const odisha = await g(null, "state", "Odisha", ODISHA); await g(odisha, "district", "Khordha", KHORDHA); await g(odisha, "district", "Puri", PURI);
  const bihar = await g(null, "state", "Bihar", ["India", "Bihar"]); await g(bihar, "district", "Patna", BIHAR);
  const as = (uid, role, sql, params = []) => fx.as(role, uid, async () => (await db.query(sql, params)).rows);
  const rpc = (uid, fn, sqlArgs, params) => as(uid, "authenticated", `SELECT public.${fn}(${sqlArgs}) r`, params).then((r) => r[0].r);
  let n = 0;
  const addRow = async (path, { collector = COL1, status = "needs_review", fields = {}, ageHours = 0 } = {}) => {
    n += 1;
    const rid = `20000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
    await db.query("INSERT INTO public.voiceup_field_collection_rows (row_id,sheet_id,batch_id,workspace_id,campaign_id,collector_user_id,jurisdiction_path,sheet_row_index,review_status,extracted_fields,created_at) VALUES ($1,gen_random_uuid(),gen_random_uuid(),'w','c',$2,$3,1,$4,$5, now() - make_interval(hours => $6))",
      [rid, collector, path, status, JSON.stringify(fields), ageHours]);
    return rid;
  };
  return { fx, db, as, rpc, addRow };
}

test("teams: a state coordinator appoints only inside their own state and never themselves; admin may appoint anywhere", { skip }, async () => {
  const { rpc, db } = await setup();
  const up = (who, user, role, path, extra = "") => rpc(who, "voiceup_fc_upsert_team_member_v1", "'w','c',$1,$2,$3::text[],100,'active'", [user, role, path]);
  const ok = await up(STATE, NEWBIE, "reviewer", KHORDHA);
  assert.deepEqual(ok.jurisdictionPath, KHORDHA);
  await assert.rejects(up(STATE, NEWBIE, "reviewer", BIHAR), /fc_team_outside_jurisdiction/);
  await assert.rejects(up(STATE, STATE, "coordinator", KHORDHA), /fc_team_self_change_forbidden/);
  await assert.rejects(up(STATE, NEWBIE, "reviewer", []), /fc_team_jurisdiction_required|fc_team_outside_jurisdiction/);
  await assert.rejects(up(REV1, NEWBIE, "collector", KHORDHA), /fc_team_forbidden/);
  await assert.rejects(up(DIST, NEWBIE, "reviewer", PURI), /fc_team_outside_jurisdiction/);
  await up(ADMIN, OTHER, "coordinator", BIHAR);
  await assert.rejects(up(ADMIN, OTHER, "boss", BIHAR), /fc_team_invalid/);
  await assert.rejects(up(ADMIN, id(999), "reviewer", BIHAR), /fc_team_user_not_found/);
  // a state coordinator cannot modify a member who currently sits outside their scope
  await assert.rejects(up(STATE, OTHER, "coordinator", KHORDHA), /fc_team_outside_jurisdiction/);
  const audit = (await db.query("SELECT count(*)::int n FROM public.voiceup_field_collection_audit WHERE result_code='team_member_upserted'")).rows[0].n;
  assert.equal(audit, 2, "only successful changes are audited");
});

test("teams overview is scoped: admin sees all, a district coordinator only members inside their district", { skip }, async () => {
  const { rpc } = await setup();
  const all = await rpc(ADMIN, "voiceup_fc_team_overview_v1", "'w','c'");
  const mine = await rpc(DIST, "voiceup_fc_team_overview_v1", "'w','c'");
  assert.equal(all.length, 7);
  assert.deepEqual(mine.map((m) => m.memberUserId), [DIST]);
  await assert.rejects(rpc(REV1, "voiceup_fc_team_overview_v1", "'w','c'"), /fc_team_forbidden/);
});

test("claim: scoped by jurisdiction, geography filter, leases are exclusive and re-claimable by the owner", { skip }, async () => {
  const { rpc, addRow, as } = await setup();
  const k = [await addRow(KHORDHA), await addRow(KHORDHA), await addRow(PURI)];
  const bihar = await addRow(BIHAR);
  const unresolved = await addRow([]);
  const claim = (who, limit = 25, geo = null) => rpc(who, "voiceup_fc_claim_review_work_v1", "'w','c',$1,30,$2::text[]", [limit, geo]);
  const dist = await claim(DIST);
  assert.deepEqual(dist.items.map((i) => i.rowId).sort(), [k[0], k[1]].sort(), "district coordinator gets only Khordha rows");
  const rev = await claim(REV1);
  assert.deepEqual(rev.items.map((i) => i.rowId), [k[2]], "reviewer for Odisha gets the rest of Odisha; Khordha rows are leased to someone else");
  assert.equal((await claim(REV2)).items.length, 0, "nothing left for another reviewer");
  assert.deepEqual((await claim(DIST)).items.map((i) => i.rowId).sort(), [k[0], k[1]].sort(), "owner renews its own lease");
  const adm = await claim(ADMIN, 25);
  assert.deepEqual(adm.items.map((i) => i.rowId).sort(), [bihar, unresolved].sort(), "campaign admin sees everything unleased, including unresolved geography");
  await rpc(DIST, "voiceup_fc_release_review_work_v1", "'w','c',$1::uuid[]", [[k[0]]]);
  assert.deepEqual((await claim(REV2, 25, KHORDHA)).items.map((i) => i.rowId), [k[0]], "released row can be claimed; geography filter honoured");
  await assert.rejects(as(null, "anon", "SELECT public.voiceup_fc_claim_review_work_v1('w','c',5,30,null)"), /permission denied/);
  await assert.rejects(claim(COL1), /fc_claim_forbidden/);
});

test("claim honours reviewer assignment, skips parked rows, ignores expired leases, caps limits", { skip }, async () => {
  const { rpc, addRow, db } = await setup();
  const a = await addRow(KHORDHA), b = await addRow(KHORDHA), c = await addRow(KHORDHA);
  await db.query("UPDATE public.voiceup_field_collection_sheets SET assigned_reviewer_user_id=$1", [REV3]);
  const row = (await db.query("SELECT sheet_id FROM public.voiceup_field_collection_rows WHERE row_id=$1", [a])).rows[0];
  await db.query("INSERT INTO public.voiceup_field_collection_sheets (sheet_id, assigned_reviewer_user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [row.sheet_id, REV3]);
  const claim = (who) => rpc(who, "voiceup_fc_claim_review_work_v1", "'w','c',1000,1,null");
  assert.deepEqual((await claim(REV1)).items.map((i) => i.rowId).sort(), [b, c].sort(), "row whose sheet is assigned to REV3 is not given to REV1");
  assert.deepEqual((await claim(REV3)).items.map((i) => i.rowId), [a]);
  await rpc(DIST, "voiceup_fc_park_row_v1", "'w','c',$1,$2::text[],'no phone'", [b, ["missing_mobile"]]);
  assert.ok(!(await claim(STATE)).items.some((i) => i.rowId === b), "parked rows are out of the active queue");
  await db.query("UPDATE public.voiceup_fc_review_leases SET expires_at = now() - interval '1 minute'");
  assert.ok((await claim(REV2)).items.length >= 1, "expired leases do not block");
  assert.equal((await rpc(REV2, "voiceup_fc_claim_review_work_v1", "'w','c',1000,5,null")).leaseMinutes, 5);
});

test("canonical geography: exact state+district resolves; ambiguous/unknown are reported; extracted data is untouched", { skip }, async () => {
  const { rpc, addRow, db } = await setup();
  const r1 = await addRow([], { fields: { state: " odisha ", district: "KHORDHA", village: "Jatni" } });
  const r2 = await addRow([], { fields: { state: "Odisha", district: "Atlantis" } });
  const r3 = await addRow([], { fields: { state: "Odisha" } });
  const r4 = await addRow([], { fields: { state: "Bihar", district: "Patna" } });
  const r5 = await addRow([], { fields: { state: "Gujarat", district: "Surat" } });
  for (const _ of [1, 2]) {
    const st = (await db.query("INSERT INTO public.voiceup_coordinator_geographies (workspace_id,level,name,normalized_name,path,depth,created_by) VALUES ('w','state','Gujarat','gujarat',ARRAY['India','Gujarat'],1,$1) RETURNING id", [ADMIN])).rows[0].id;
    await db.query("INSERT INTO public.voiceup_coordinator_geographies (workspace_id,parent_id,level,name,normalized_name,path,depth,created_by) VALUES ('w',$1,'district','Surat','surat',ARRAY['India','Gujarat','Surat'],2,$2)", [st, ADMIN]);
  }
  const res = await rpc(ADMIN, "voiceup_fc_resolve_geography_v1", "'w','c',500");
  assert.deepEqual({ scanned: res.scanned, resolved: res.resolved, unresolved: res.unresolved, ambiguous: res.ambiguous }, { scanned: 5, resolved: 2, unresolved: 2, ambiguous: 1 });
  const rows = Object.fromEntries((await db.query("SELECT row_id, jurisdiction_path, extracted_fields FROM public.voiceup_field_collection_rows")).rows.map((r) => [r.row_id, r]));
  assert.deepEqual(rows[r1].jurisdiction_path, KHORDHA);
  assert.deepEqual(rows[r4].jurisdiction_path, BIHAR);
  assert.deepEqual(rows[r2].jurisdiction_path, []);
  assert.equal(rows[r1].extracted_fields.village, "Jatni", "extracted evidence is not rewritten");
  assert.equal(rows[r1].extracted_fields.district, "KHORDHA");
  assert.equal((await db.query("SELECT source_district FROM public.voiceup_fc_row_geography_resolutions WHERE row_id=$1", [r1])).rows[0].source_district, "KHORDHA");
  await assert.rejects(rpc(STATE, "voiceup_fc_resolve_geography_v1", "'w','c',10"), /fc_geography_forbidden/);
  // idempotent: nothing left that can be resolved
  assert.equal((await rpc(ADMIN, "voiceup_fc_resolve_geography_v1", "'w','c',500")).resolved, 0);
  const rows2 = Object.fromEntries((await db.query("SELECT row_id, jurisdiction_path FROM public.voiceup_field_collection_rows")).rows.map((r) => [r.row_id, r]));
  assert.deepEqual(rows2[r5].jurisdiction_path, []);
  assert.deepEqual(rows[r5].jurisdiction_path, [], "ambiguous canonical match is never guessed");
  void r3;
});

test("incomplete records: park keeps the row and evidence, scoped, reasons whitelisted, resolvable", { skip }, async () => {
  const { rpc, addRow, db } = await setup();
  const own = await addRow(KHORDHA, { collector: COL1 });
  const theirs = await addRow(KHORDHA, { collector: COL2 });
  const approved = await addRow(KHORDHA, { status: "approved" });
  const park = (who, row, reasons = ["missing_mobile"]) => rpc(who, "voiceup_fc_park_row_v1", "'w','c',$1,$2::text[],'torn corner'", [row, reasons]);
  await park(COL1, own);
  await assert.rejects(park(COL1, theirs), /fc_cross_collector_write_forbidden/);
  await assert.rejects(park(COL1, approved), /fc_followup_row_closed/);
  await assert.rejects(park(COL1, own, ["bad_reason"]), /fc_followup_invalid/);
  await assert.rejects(park(COL1, own, []), /fc_followup_invalid/);
  await assert.rejects(park(DIST, await addRow(PURI)), /fc_cross_jurisdiction_write_forbidden/);
  assert.equal((await db.query("SELECT count(*)::int n FROM public.voiceup_field_collection_rows WHERE row_id=$1", [own])).rows[0].n, 1, "row never deleted");
  await assert.rejects(rpc(COL2, "voiceup_fc_resolve_followup_v1", "'w','c',$1", [own]), /fc_cross_collector_write_forbidden/);
  assert.equal((await rpc(COL1, "voiceup_fc_resolve_followup_v1", "'w','c',$1", [own])).resolved, true);
  await assert.rejects(rpc(COL1, "voiceup_fc_resolve_followup_v1", "'w','c',$1", [own]), /fc_followup_not_found/);
  const claimed = await rpc(DIST, "voiceup_fc_claim_review_work_v1", "'w','c',50,30,null");
  assert.ok(claimed.items.some((i) => i.rowId === own), "resolved row returns to the queue");
});

test("pipeline dashboard: backlog, throughput, geography and conversion are scoped like the existing summary", { skip }, async () => {
  const { rpc, addRow, db } = await setup();
  await addRow(KHORDHA, { ageHours: 2 }); await addRow(KHORDHA, { ageHours: 30 }); await addRow(PURI, { ageHours: 24 * 5 });
  await addRow(BIHAR, { ageHours: 24 * 9 }); await addRow([], { ageHours: 1 });
  const ap = await addRow(KHORDHA, { status: "approved" });
  await db.query("UPDATE public.voiceup_field_collection_rows SET reviewed_at=now(), reviewed_by=$2, supporter_id='S1' WHERE row_id=$1", [ap, REV1]);
  await db.query("INSERT INTO public.voiceup_workspaces (id) VALUES ('w') ON CONFLICT DO NOTHING");
  await db.query("INSERT INTO public.voiceup_scan_review_items (review_item_id, workspace_id, campaign_id, approval_key, supporter_id) VALUES ('ri1','w','c','ak1','S1')");
  await db.query("INSERT INTO public.voiceup_scan_supporters (supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint, raw_fields, supporter_payload) VALUES ('S1','w','c','ri1','fp1','{}','{}')");
  await db.query("INSERT INTO public.voiceup_paper_supporter_activation_grants (workspace_id,campaign_id,supporter_id,approval_key,token_hash,status,expires_at) VALUES ('w','c','S1','ak1',repeat('a',64),'claimed', now()+interval '1 day')").catch(async () => {
    await db.query("INSERT INTO public.voiceup_paper_supporter_activation_grants (workspace_id,campaign_id,supporter_id,approval_key,token_hash,status) VALUES ('w','c','S1','ak1',repeat('a',64),'claimed')");
  });
  const d = await rpc(ADMIN, "voiceup_fc_pipeline_dashboard_v1", "'w','c',7");
  assert.equal(d.backlog.open, 5);
  assert.equal(d.backlog.ageUnder1Day + d.backlog.age1To3Days + d.backlog.age3To7Days + d.backlog.ageOver7Days, 5);
  assert.equal(d.backlog.ageOver7Days, 1);
  assert.equal(d.backlog.withoutGeography, 1);
  assert.equal(d.statusCounts.approved, 1);
  assert.equal(d.throughput.length, 7);
  assert.equal(d.throughput.reduce((a, x) => a + x.approved, 0), 1);
  assert.deepEqual(d.conversion, { approvedRows: 1, approvedWithSupporter: 1, activationGrantsIssued: 1, activationsClaimed: 1 });
  assert.ok(d.byGeography.some((g) => g.geography === "Unresolved geography"));
  assert.equal(d.reviewers[0].approved, 1);
  const dist = await rpc(DIST, "voiceup_fc_pipeline_dashboard_v1", "'w','c',7");
  assert.equal(dist.backlog.open, 2, "district coordinator sees Khordha only");
  assert.equal(dist.backlog.withoutGeography, 0);
  const col = await rpc(COL2, "voiceup_fc_pipeline_dashboard_v1", "'w','c',7");
  assert.deepEqual(col.reviewers, [], "collectors never see reviewer productivity");
  assert.equal(col.backlog.open, 0, "collector sees only their own rows");
  await assert.rejects(rpc(id(999), "voiceup_fc_pipeline_dashboard_v1", "'w','c',7"), /./);
});

test("claimed rows: the reviewer sees exactly their active lease in the standard item shape", { skip }, async () => {
  const { rpc, addRow, db } = await setup();
  const a = await addRow(KHORDHA), b = await addRow(KHORDHA);
  for (const r of [a, b]) {
    const { sheet_id } = (await db.query("SELECT sheet_id FROM public.voiceup_field_collection_rows WHERE row_id=$1", [r])).rows[0];
    await db.query("INSERT INTO public.voiceup_field_collection_sheets (sheet_id, private_storage_path, file_sha256, byte_size, source_filename) VALUES ($1,'w/c/x.png',repeat('a',64),10,'x.png')", [sheet_id]);
  }
  assert.equal((await rpc(REV1, "voiceup_fc_claimed_rows_v1", "'w','c',100")).items.length, 0);
  await rpc(REV1, "voiceup_fc_claim_review_work_v1", "'w','c',1,30,null");
  const mine = await rpc(REV1, "voiceup_fc_claimed_rows_v1", "'w','c',100");
  assert.equal(mine.items.length, 1);
  assert.equal(mine.items[0].privateStoragePath, "w/c/x.png");
  assert.ok("rowVersion" in mine.items[0] && "extractedFields" in mine.items[0] && "sourceFilename" in mine.items[0]);
  assert.equal((await rpc(REV2, "voiceup_fc_claimed_rows_v1", "'w','c',100")).items.length, 0, "another reviewer sees none of it");
  await assert.rejects(rpc(COL1, "voiceup_fc_claimed_rows_v1", "'w','c',100"), /fc_claim_forbidden/);
  void b;
});

async function seedBatch(ctx, { path = KHORDHA, sheets = 2, rowsPerSheet = 2 } = {}) {
  const { db, addRow } = ctx;
  const batch = (await db.query("INSERT INTO public.voiceup_field_collection_batches (workspace_id,campaign_id,jurisdiction_path,total_sheets,total_rows) VALUES ('w','c',$1,$2,$3) RETURNING batch_id", [path, sheets, sheets * rowsPerSheet])).rows[0].batch_id;
  const sheetIds = [], rowIds = [];
  for (let i = 0; i < sheets; i++) {
    const sid = (await db.query("INSERT INTO public.voiceup_field_collection_sheets (batch_id,workspace_id,campaign_id,ocr_status,private_storage_path,file_sha256,byte_size,source_filename) VALUES ($1,'w','c','consensus_ready','p',repeat('a',64),1,'x.png') RETURNING sheet_id", [batch])).rows[0].sheet_id;
    sheetIds.push(sid);
    for (let j = 0; j < rowsPerSheet; j++) {
      const rid = await addRow(path);
      await db.query("UPDATE public.voiceup_field_collection_rows SET sheet_id=$2, batch_id=$3, sheet_row_index=$4 WHERE row_id=$1", [rid, sid, batch, j + 1]);
      rowIds.push(rid);
    }
  }
  return { batch, sheetIds, rowIds };
}

test("reassignment: validates assignee role and area, scopes the actor, releases stale claims, audits", { skip }, async () => {
  const ctx = await setup();
  const { rpc, db } = ctx;
  const b = await seedBatch(ctx);
  const re = (who, args, params) => rpc(who, "voiceup_fc_reassign_work_v1", `'w','c',${args}`, params);
  const r1 = await re(ADMIN, "$1,null,$2,false,$3", [b.batch, REV1, COL1]);
  assert.equal(r1.sheetsUpdated, 2);
  const st = (await db.query("SELECT DISTINCT assigned_reviewer_user_id a FROM public.voiceup_field_collection_sheets")).rows;
  assert.deepEqual(st.map((x) => x.a), [REV1]);
  const bt = (await db.query("SELECT assigned_reviewer_user_id r, assigned_collector_user_id c FROM public.voiceup_field_collection_batches")).rows[0];
  assert.deepEqual([bt.r, bt.c], [REV1, COL1]);
  // REV1 claims, then work is reassigned to REV2: REV1's claims are released
  await rpc(REV1, "voiceup_fc_claim_review_work_v1", "'w','c',10,30,null");
  assert.equal((await db.query("SELECT count(*)::int n FROM public.voiceup_fc_review_leases")).rows[0].n, 4);
  const r2 = await re(STATE, "$1,null,$2,false,null", [b.batch, REV2]);
  assert.equal(r2.leasesReleased, 4);
  assert.equal((await rpc(REV1, "voiceup_fc_claim_review_work_v1", "'w','c',10,30,null")).items.length, 0, "no longer assigned to REV1");
  assert.equal((await rpc(REV2, "voiceup_fc_claim_review_work_v1", "'w','c',10,30,null")).items.length, 4);
  // eligibility
  await assert.rejects(re(ADMIN, "$1,null,$2,false,null", [b.batch, COL1]), /fc_assignee_not_eligible/);
  await assert.rejects(re(ADMIN, "$1,null,$2,false,null", [b.batch, NEWBIE]), /fc_assignee_not_eligible/);
  await assert.rejects(re(ADMIN, "$1,null,null,false,$2", [b.batch, REV1]), /fc_assignee_not_eligible/);
  await assert.rejects(re(ADMIN, "$1,null,null,false,null", [b.batch]), /fc_assignment_invalid/);
  await assert.rejects(re(ADMIN, "$1,$2::uuid[],$3,false,null", [b.batch, b.sheetIds, REV1]), /fc_assignment_invalid/);
  await assert.rejects(re(ADMIN, "$1,null,$2,true,null", [b.batch, REV1]), /fc_assignment_invalid/);
  // scope: a Khordha coordinator may not move Puri work, nor assign a Khordha-only reviewer to Puri
  const puri = await seedBatch(ctx, { path: PURI, sheets: 1, rowsPerSheet: 1 });
  await assert.rejects(re(DIST, "$1,null,$2,false,null", [puri.batch, REV1]), /fc_cross_jurisdiction_assignment_forbidden/);
  await assert.rejects(re(REV1, "$1,null,$2,false,null", [b.batch, REV2]), /fc_assignment_forbidden/);
  await assert.rejects(re(COL1, "$1,null,$2,false,null", [b.batch, REV2]), /fc_assignment_forbidden/);
  await db.query("INSERT INTO public.voiceup_field_collection_assignments (workspace_id,campaign_id,actor_user_id,operational_role,jurisdiction_path) VALUES ('w','c',$1,'reviewer',$2)", [NEWBIE, KHORDHA]);
  await assert.rejects(re(ADMIN, "$1,null,$2,false,null", [puri.batch, NEWBIE]), /fc_assignee_not_eligible/);
  await re(DIST, "$1,null,$2,false,null", [b.batch, NEWBIE]);
  // by sheet list, unknown sheet, clear
  await re(ADMIN, "null,$1::uuid[],null,true,null", [[b.sheetIds[0]]]);
  assert.equal((await db.query("SELECT assigned_reviewer_user_id a FROM public.voiceup_field_collection_sheets WHERE sheet_id=$1", [b.sheetIds[0]])).rows[0].a, null);
  await assert.rejects(re(ADMIN, "null,$1::uuid[],$2,false,null", [[id(777).replace(/^0{8}/, "30000000")], REV1]), /fc_sheet_not_found/);
  assert.ok((await db.query("SELECT count(*)::int n FROM public.voiceup_field_collection_audit WHERE result_code='work_reassigned'")).rows[0].n >= 4);
});

test("parked rows: scoped listing in the standard item shape with reasons; resolved rows leave it", { skip }, async () => {
  const ctx = await setup();
  const { rpc, db } = ctx;
  const b = await seedBatch(ctx, { sheets: 1, rowsPerSheet: 3 });
  const other = await seedBatch(ctx, { path: PURI, sheets: 1, rowsPerSheet: 1 });
  await db.query("UPDATE public.voiceup_field_collection_rows SET collector_user_id=$2 WHERE row_id=$1", [b.rowIds[2], COL2]);
  await rpc(COL1, "voiceup_fc_park_row_v1", "'w','c',$1,$2::text[],'torn'", [b.rowIds[0], ["missing_mobile", "illegible"]]);
  await rpc(COL2, "voiceup_fc_park_row_v1", "'w','c',$1,$2::text[],null", [b.rowIds[2], ["missing_name"]]);
  await rpc(ADMIN, "voiceup_fc_park_row_v1", "'w','c',$1,$2::text[],null", [other.rowIds[0], ["missing_geography"]]);
  const list = (who) => rpc(who, "voiceup_fc_parked_rows_v1", "'w','c',100");
  const admin = await list(ADMIN);
  assert.equal(admin.items.length, 3);
  const item = admin.items.find((i) => i.rowId === b.rowIds[0]);
  assert.deepEqual(item.followup.reasons.sort(), ["illegible", "missing_mobile"]);
  assert.equal(item.followup.note, "torn");
  assert.ok(item.privateStoragePath && "rowVersion" in item && "extractedFields" in item);
  assert.deepEqual((await list(COL1)).items.map((i) => i.rowId).sort(), [b.rowIds[0], other.rowIds[0]].sort(), "collector sees only rows they collected (COL2 row excluded)");
  assert.deepEqual((await list(DIST)).items.map((i) => i.rowId).sort(), [b.rowIds[0], b.rowIds[2]].sort(), "district coordinator sees only Khordha");
  assert.equal((await list(STATE)).items.length, 3);
  await assert.rejects(list(id(999)), /fc_followup_forbidden/);
  await rpc(COL1, "voiceup_fc_resolve_followup_v1", "'w','c',$1", [b.rowIds[0]]);
  assert.equal((await list(ADMIN)).items.length, 2);
});

test("reconciliation: reported vs actual counts, discrepancies, scoping and pagination", { skip }, async () => {
  const ctx = await setup();
  const { rpc, db } = ctx;
  const good = await seedBatch(ctx, { sheets: 2, rowsPerSheet: 2 });
  await db.query("UPDATE public.voiceup_field_collection_rows SET review_status='approved' WHERE row_id=$1", [good.rowIds[0]]);
  await db.query("UPDATE public.voiceup_field_collection_batches SET approved_rows=1 WHERE batch_id=$1", [good.batch]);
  const bad = await seedBatch(ctx, { path: PURI, sheets: 2, rowsPerSheet: 1 });
  await db.query("UPDATE public.voiceup_field_collection_batches SET total_rows=9, total_sheets=3 WHERE batch_id=$1", [bad.batch]);
  await db.query("DELETE FROM public.voiceup_field_collection_rows WHERE row_id=$1", [bad.rowIds[1]]);
  await db.query("UPDATE public.voiceup_field_collection_sheets SET last_expected_row_count=5 WHERE sheet_id=$1", [bad.sheetIds[0]]);
  await db.query("UPDATE public.voiceup_field_collection_sheets SET ocr_status='failed' WHERE sheet_id=$1", [bad.sheetIds[0]]);
  await rpc(ADMIN, "voiceup_fc_park_row_v1", "'w','c',$1,$2::text[],null", [good.rowIds[1], ["illegible"]]);
  const rec = await rpc(ADMIN, "voiceup_fc_batch_reconciliation_v1", "'w','c',50,null");
  const g = rec.items.find((x) => x.batchId === good.batch), x = rec.items.find((i) => i.batchId === bad.batch);
  assert.deepEqual(g.discrepancies, []);
  assert.deepEqual({ rows: g.actual.rows, approved: g.actual.approved, parked: g.actual.parked, open: g.actual.open }, { rows: 4, approved: 1, parked: 1, open: 2 });
  assert.deepEqual(x.discrepancies.sort(), ["expected_row_count_mismatch", "ocr_failed_sheets", "row_count_mismatch", "sheet_count_mismatch", "sheets_without_rows"].sort());
  assert.equal(x.sheetsByOcrStatus.failed, 1);
  assert.deepEqual((await rpc(DIST, "voiceup_fc_batch_reconciliation_v1", "'w','c',50,null")).items.map((i) => i.batchId), [good.batch]);
  assert.equal((await rpc(ADMIN, "voiceup_fc_batch_reconciliation_v1", "'w','c',1,null")).items.length, 1);
  await assert.rejects(rpc(COL1, "voiceup_fc_batch_reconciliation_v1", "'w','c',50,null"), /fc_reconciliation_forbidden/);
});

test("lease enforcement: another reviewer cannot decide a leased row; owner and campaign-wide supervisors can; closing releases the lease", { skip }, async () => {
  const ctx = await setup();
  const { rpc, db, fx } = ctx;
  const a = await ctx.addRow(KHORDHA), b = await ctx.addRow(KHORDHA), c = await ctx.addRow(KHORDHA);
  await rpc(REV1, "voiceup_fc_claim_review_work_v1", "'w','c',3,30,null");
  const decide = (who, row, status = "rejected") => fx.as("postgres", who, async () => db.query("UPDATE public.voiceup_field_collection_rows SET review_status=$2 WHERE row_id=$1", [row, status]));
  await assert.rejects(decide(REV2, a), /fc_row_leased_by_another/);
  await assert.rejects(fx.as("postgres", REV2, async () => db.query("UPDATE public.voiceup_field_collection_rows SET extracted_fields='{\"name\":\"x\"}' WHERE row_id=$1", [a])), /fc_row_leased_by_another/);
  await assert.rejects(decide(DIST, a), /fc_row_leased_by_another/, "a scoped coordinator is not a campaign-wide supervisor");
  await decide(REV1, a);
  assert.equal((await db.query("SELECT count(*)::int n FROM public.voiceup_fc_review_leases WHERE row_id=$1", [a])).rows[0].n, 0, "closing releases the lease");
  await decide(ADMIN, b);
  assert.equal((await db.query("SELECT count(*)::int n FROM public.voiceup_field_collection_audit WHERE result_code='review_lease_override'")).rows[0].n, 1, "supervisor override is audited");
  // non-decision updates by others (e.g. attestation touching other columns) are not blocked
  await fx.as("postgres", REV2, async () => db.query("UPDATE public.voiceup_field_collection_rows SET failure_reason='x' WHERE row_id=$1", [c]));
  // expired lease no longer protects
  await db.query("UPDATE public.voiceup_fc_review_leases SET expires_at = now() - interval '1 second'");
  await decide(REV2, c);
  // service/worker path (no auth.uid()) is unaffected
  const d = await ctx.addRow(KHORDHA);
  await rpc(REV1, "voiceup_fc_claim_review_work_v1", "'w','c',5,30,null");
  await db.query("UPDATE public.voiceup_field_collection_rows SET review_status='failed' WHERE row_id=$1", [d]);
});
