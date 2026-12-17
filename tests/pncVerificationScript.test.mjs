// Runs the GENERATED Development rollback-verification SQL (all five 20261216* migrations) on in-process Postgres, with the
// real FC authorization function and real FC row DDL loaded, and proves it passes its own pre/post checks and rolls back.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createFixture } from "./support/pncDbFixture.mjs";
import { setupFcPrerequisites, setupFcBaseline } from "./support/fcOpsDb.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const fx = await createFixture({ migrations: false });
const skip = fx ? false : "PGlite not available (set PGLITE_DIR)";

test("generated rollback verification SQL passes on a prerequisites-only database and leaves nothing behind", { skip }, async () => {
  execFileSync(process.execPath, [join(repo, "scripts/build-participant-migration-verification.mjs")], { cwd: repo });
  const { db } = fx;
  await setupFcPrerequisites(fx);
  const sql = readFileSync(join(repo, "supabase/verification/participant_services_dev_rollback_verification.sql"), "utf8").replace(/^\\set .*$/m, "");
  assert.match(sql, /20261216050000_fc_row_collector_attestation/);
  assert.match(sql, /20261216065000_fc_teams_allocation_geography_pipeline/);
  assert.match(sql, /20261216080000_fc_template_header_signature/);
  assert.match(sql, /voiceup_fc_row_collector_attestations/);
  assert.match(sql, /ROLLBACK;\s*$/);
  const notices = [];
  await db.exec(sql);
  void notices;
  for (const t of ["voiceup_participant_profile_submissions", "voiceup_fc_row_collector_attestations", "voiceup_participant_notification_batches", "voiceup_fc_review_leases", "voiceup_fc_row_followups", "voiceup_fc_row_geography_resolutions"])
    assert.equal((await db.query("SELECT to_regclass($1) AS r", [`public.${t}`])).rows[0].r, null, `${t} must not persist`);
  assert.equal((await db.query("SELECT count(*)::int n FROM pg_proc WHERE proname='voiceup_fc_record_row_attestation_v1'")).rows[0].n, 0);
});

test("verification SQL fails loudly when a prerequisite is missing", { skip }, async () => {
  const f2 = await createFixture({ migrations: false });
  const sql = readFileSync(join(repo, "supabase/verification/participant_services_dev_rollback_verification.sql"), "utf8").replace(/^\\set .*$/m, "");
  await assert.rejects(f2.db.exec(sql), /PREFLIGHT FAIL/);
});

test("SQL Editor verification variant has no psql meta-commands, passes, rolls back and ends with a visible result row", { skip }, async () => {
  const f3 = await createFixture({ migrations: false });
  await setupFcPrerequisites(f3);
  const sql = readFileSync(join(repo, "supabase/verification/participant_services_dev_rollback_verification_sql_editor.sql"), "utf8");
  assert.doesNotMatch(sql, /^\\/m, "no psql meta-commands (\\set, \\echo, ...)");
  const results = await f3.db.exec(sql);
  const last = results[results.length - 1];
  assert.match(String(last.rows?.[0]?.result), /VERIFICATION PASSED/);
  assert.equal((await f3.db.query("SELECT to_regclass('public.voiceup_fc_review_leases') AS r")).rows[0].r, null, "nothing persists");
  // the failure path still raises (not weakened): a missing prerequisite aborts before the result row
  const f4 = await createFixture({ migrations: false });
  await assert.rejects(f4.db.exec(sql), /PREFLIGHT FAIL/);
});

test("ledger reconciliation SQL executes against the hosted baseline: 7 applied, 5 outstanding, drift and missing baseline are caught", { skip }, async () => {
  const manifest = JSON.parse(readFileSync(join(repo, "supabase/verification/participant_services_package_versions.json"), "utf8"));
  const seed = async (mutate) => {
    const f5 = await createFixture({ migrations: false });
    await f5.db.exec("CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, name text, statements text[])");
    for (const b of manifest.baselineApplied) await f5.db.query("INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ($1,$2)", [b.version, b.file.slice(15, -4)]);
    await f5.db.exec("INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('20261216070000','campaign_media_management_authorization'),('20261299999999','remote_only_migration')");
    if (mutate) await f5.db.exec(mutate);
    return f5;
  };
  const psqlFile = readFileSync(join(repo, "supabase/verification/participant_services_dev_ledger_reconciliation.sql"), "utf8");
  const editorFile = readFileSync(join(repo, "supabase/verification/participant_services_dev_ledger_reconciliation_sql_editor.sql"), "utf8");

  const ok = await seed();
  const res = await ok.db.exec(psqlFile);
  assert.equal(res.length, 2, "two statements, each with its own CTE scope");
  const detail = res[0].rows, summary = { ...res[1].rows[0] };
  assert.match(detail.find((r) => r.version === "20261216090000").state, /PENDING \(in this package\)/);
  assert.match(detail.find((r) => r.version === "20261216100000").state, /PENDING \(in this package\)/);
  assert.equal(detail.find((r) => r.version === "20261216065000").state, "applied");
  assert.equal(detail.find((r) => r.version === "20261216070000").state, "applied");
  assert.match(detail.find((r) => r.version === "20261216060000").state, /PENDING \(NOT in this package/);
  assert.match(detail.find((r) => r.version === "20261299999999").state, /LEDGER ONLY/);
  assert.equal(summary.pending_in_package, 5);
  assert.equal(summary.name_drift, 0);
  assert.equal(summary.baseline_applied, 7);
  assert.equal(summary.baseline_missing, 0);
  assert.equal(summary.package_already_applied, 0);
  const editor = await ok.db.exec(editorFile);
  assert.equal(editor.length, 1, "single statement for the SQL Editor");
  assert.equal(editor[0].rows[0].kind, "SUMMARY");
  assert.match(editor[0].rows[0].version, /pending_in_package=5 .*name_drift=0 .*baseline_applied=7/);

  const bad = await seed("DELETE FROM supabase_migrations.schema_migrations WHERE version='20261216080000'; UPDATE supabase_migrations.schema_migrations SET name='wrong' WHERE version='20261216050000'");
  const r2 = await bad.db.exec(psqlFile);
  const s2 = { ...r2[1].rows[0] };
  assert.equal(s2.baseline_missing, 1);
  assert.equal(s2.name_drift, 1);
  assert.match(r2[0].rows.find((r) => r.version === "20261216080000").state, /BASELINE MISSING FROM LEDGER/);
});

test("incremental verification: runs only the outstanding migrations on the baseline, passes, rolls back; refuses a database below baseline", { skip }, async () => {
  const sqlEditor = readFileSync(join(repo, "supabase/verification/participant_services_dev_incremental_verification_sql_editor.sql"), "utf8");
  assert.doesNotMatch(sqlEditor, /^\\/m);
  assert.doesNotMatch(sqlEditor, /20261216065000_fc_teams|20261216050000_fc_row|20261216080000_fc_template/, "baseline migrations are not replayed");
  assert.match(sqlEditor, /20261216090000_fc_participant_certificate_status/);
  assert.match(sqlEditor, /20261216100000_fc_scale_indexes_and_pipeline_dashboard/);
  const fxb = await createFixture({ migrations: false });
  await setupFcBaseline(fxb, { participantServices: true });
  const res = await fxb.db.exec(sqlEditor);
  assert.match(String(res[res.length - 1].rows?.[0]?.result), /INCREMENTAL VERIFICATION PASSED/);
  assert.equal((await fxb.db.query("SELECT to_regclass('public.voiceup_fc_rows_batch_status_idx') r")).rows[0].r, null, "rolled back");
  assert.equal((await fxb.db.query("SELECT count(*)::int n FROM pg_proc WHERE proname='voiceup_get_my_paper_certificate_status_v1'")).rows[0].n, 0, "rolled back");
  const low = await createFixture({ migrations: false });
  await setupFcPrerequisites(low);
  await assert.rejects(low.db.exec(sqlEditor), /BASELINE FAIL/);
});
