// Runs the GENERATED Development rollback-verification SQL (all five 20261216* migrations) on in-process Postgres, with the
// real FC authorization function and real FC row DDL loaded, and proves it passes its own pre/post checks and rolls back.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createFixture } from "./support/pncDbFixture.mjs";
import { setupFcPrerequisites } from "./support/fcOpsDb.mjs";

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

test("ledger reconciliation SQL executes: every statement has its own CTE scope; classifies applied, pending, drift and ledger-only", { skip }, async () => {
  const f5 = await createFixture({ migrations: false });
  await f5.db.exec(`CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, name text, statements text[]);
    INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES
      ('20261216070000','campaign_media_management_authorization'),
      ('20261216050000','wrong_name_for_attestation'),
      ('20261299999999','remote_only_migration');`);
  const psqlFile = readFileSync(join(repo, "supabase/verification/participant_services_dev_ledger_reconciliation.sql"), "utf8");
  const res = await f5.db.exec(psqlFile);
  const rowsOf = (r) => r.rows;
  assert.equal(res.length, 2, "two statements, each executed on its own");
  const detail = rowsOf(res[0]), summary = rowsOf(res[1])[0];
  assert.equal(detail.find((r) => r.version === "20261216070000").state, "applied");
  assert.match(detail.find((r) => r.version === "20261216050000").state, /NAME_DRIFT/);
  assert.match(detail.find((r) => r.version === "20261216010000").state, /PENDING \(in this package\)/);
  assert.match(detail.find((r) => r.version === "20261216060000").state, /PENDING \(NOT in this package/);
  assert.match(detail.find((r) => r.version === "20261299999999").state, /LEDGER ONLY/);
  assert.deepEqual({ ...summary }, { pending_in_package: 6, pending_other_authors: Number(summary.pending_other_authors), name_drift: 1, ledger_only: 1, package_already_applied: 0 });
  const editor = await f5.db.exec(readFileSync(join(repo, "supabase/verification/participant_services_dev_ledger_reconciliation_sql_editor.sql"), "utf8"));
  assert.equal(editor.length, 1, "single statement for the SQL Editor");
  assert.equal(editor[0].rows[0].kind, "SUMMARY");
  assert.match(editor[0].rows[0].version, /name_drift=1/);
  assert.ok(editor[0].rows.length > 5);
});
