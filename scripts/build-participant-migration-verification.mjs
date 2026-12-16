// Builds ONE rollback-only SQL file that applies the seven 20261216* migrations inside an outer transaction.
// It never touches a database. Run the generated file against the DEVELOPMENT project only
// (ravweavcfrpiykfgtmbf), e.g. in the SQL editor or: psql "$DEV_DB_URL" -v ON_ERROR_STOP=1 -f <file>
// Everything ends in ROLLBACK, so nothing persists. A failed assertion raises and aborts.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";

const files = [
  "20261216010000_participant_services_permission_sync.sql",
  "20261216020000_participant_notification_centre.sql",
  "20261216030000_participant_delivery_outcome.sql",
  "20261216040000_participant_profile_completion.sql",
  "20261216050000_fc_row_collector_attestation.sql",
  "20261216065000_fc_teams_allocation_geography_pipeline.sql",
  "20261216080000_fc_template_header_signature.sql"
];

const stripTx = (sql) => sql.replace(/^\s*BEGIN\s*;\s*$/gim, "-- (outer transaction) BEGIN removed").replace(/^\s*COMMIT\s*;\s*$/gim, "-- (outer transaction) COMMIT removed");

const preflight = `
DO $pf$
DECLARE r text; missing text[] := '{}';
BEGIN
  IF current_database() IS NULL THEN RAISE EXCEPTION 'no database'; END IF;
  FOREACH r IN ARRAY ARRAY[
    'voiceup_scan_supporters','voiceup_scan_review_items','voiceup_workspaces','voiceup_paper_supporter_activation_grants',
    'voiceup_field_collection_communication_outbox','voiceup_accounts','voiceup_account_supporter_links','voiceup_account_identifiers','voiceup_field_collection_audit','workspace_resource_members','voiceup_role_assignments','voiceup_coordinators','voiceup_coordinator_campaigns','voiceup_coordinator_geographies','voiceup_field_collection_rows','voiceup_field_collection_sheets','voiceup_field_collection_batches','voiceup_field_collection_assignments','voiceup_field_collection_layout_templates'
  ] LOOP
    IF to_regclass('public.' || r) IS NULL THEN missing := missing || r; END IF;
  END LOOP;
  IF array_length(missing,1) > 0 THEN RAISE EXCEPTION 'PREFLIGHT FAIL missing tables: %', missing; END IF;
  FOREACH r IN ARRAY ARRAY[
    'voiceup_normalize_public_phone','voiceup_normalize_universal_identifier','voiceup_identity_key','voiceup_cp2_jurisdiction_covers','voiceup_organise_jurisdiction_covers_paper','voiceup_coordinator_geography_covers_paper','voiceup_get_field_collection_dashboard','voiceup_claim_paper_supporter_activation',
    'voiceup_cp2_campaign_role','voiceup_fc_actor_authorization','voiceup_organise_path_contains'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=r) THEN missing := missing || r; END IF;
  END LOOP;
  IF array_length(missing,1) > 0 THEN RAISE EXCEPTION 'PREFLIGHT FAIL missing functions: %', missing; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='voiceup_field_collection_sheets' AND column_name='assigned_reviewer_user_id')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='voiceup_field_collection_batches' AND column_name='assigned_reviewer_user_id') THEN
    RAISE EXCEPTION 'PREFLIGHT FAIL assigned_reviewer_user_id missing on sheets/batches (apply 20261213020000 first)';
  END IF;
  RAISE NOTICE 'PREFLIGHT PASS';
END $pf$;
-- Informational (migration 01 guards these itself):
SELECT to_regclass('public.voiceup_field_collection_batches') AS batches_table,
       (SELECT count(*) FROM pg_proc WHERE proname='voiceup_organise_path_contains') AS path_contains_fn;
`;

const SERVICE_ONLY = ["voiceup_prepare_participant_delivery", "voiceup_record_participant_opt_out_by_destination", "voiceup_prepare_participant_test_delivery",
  "voiceup_record_participant_test_outcome", "voiceup_recover_abandoned_participant_deliveries", "voiceup_list_queued_participant_deliveries", "voiceup_record_participant_delivery_outcome"];
const AUTHENTICATED_API = ["voiceup_participant_notification_preview", "voiceup_list_participant_notification_recipients", "voiceup_queue_participant_notifications",
  "voiceup_advance_participant_notification_batch", "voiceup_record_participant_opt_out", "voiceup_send_participant_notification_test",
  "voiceup_get_my_participation_profile", "voiceup_save_my_participation_profile",
  "voiceup_fc_record_row_attestation_v1", "voiceup_fc_record_sheet_row_attestation_v1", "voiceup_fc_get_row_attestations_v1",
  "voiceup_fc_upsert_team_member_v1", "voiceup_fc_team_overview_v1", "voiceup_fc_claim_review_work_v1", "voiceup_fc_release_review_work_v1",
  "voiceup_fc_claimed_rows_v1", "voiceup_fc_resolve_geography_v1", "voiceup_fc_park_row_v1", "voiceup_fc_resolve_followup_v1", "voiceup_fc_pipeline_dashboard_v1",
  "voiceup_fc_reassign_work_v1", "voiceup_fc_parked_rows_v1", "voiceup_fc_batch_reconciliation_v1"];
const TRIGGER_FUNCTIONS = ["voiceup_fc_enforce_review_lease"];
const INTERNAL = ["voiceup_pnc_resolve", "voiceup_pnc_scope", "voiceup_pnc_scoped_supporter_ids", "voiceup_pnc_process_chunk", "voiceup_pnc_validate_selection",
  "voiceup_pnc_channel_consent", "voiceup_pp_own_supporter", "voiceup_pnc_geo_match", "voiceup_pnc_outbox_category", "voiceup_render_participant_services_message"];
const TABLES = ["voiceup_participant_communication_suppressions", "voiceup_participant_notification_batches", "voiceup_participant_notification_tests",
  "voiceup_participant_activation_link_tokens", "voiceup_participant_profile_submissions", "voiceup_fc_row_collector_attestations",
  "voiceup_fc_review_leases", "voiceup_fc_row_followups", "voiceup_fc_row_geography_resolutions"];
const arr = (a) => "ARRAY[" + a.map((x) => `'${x}'`).join(",") + "]";

const post = `
DO $post$
DECLARE f text; t text; r text; bad text[] := '{}';
BEGIN
  -- every new function exists exactly once with the expected privileges
  FOREACH f IN ARRAY ${arr(SERVICE_ONLY)} LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('missing fn ' || f); CONTINUE; END IF;
    IF NOT (SELECT bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('service_role cannot execute ' || f); END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF (SELECT bool_or(has_function_privilege(r, p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || (r || ' can execute service-only ' || f); END IF;
    END LOOP;
  END LOOP;
  FOREACH f IN ARRAY ${arr(AUTHENTICATED_API)} LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('missing fn ' || f); CONTINUE; END IF;
    IF NOT (SELECT bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('authenticated cannot execute ' || f); END IF;
    IF (SELECT bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('anon can execute ' || f); END IF;
  END LOOP;
  FOREACH f IN ARRAY ${arr(INTERNAL)} LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('missing fn ' || f); CONTINUE; END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF (SELECT bool_or(has_function_privilege(r, p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || (r || ' can call internal ' || f); END IF;
    END LOOP;
  END LOOP;
  -- trigger-only function: callable by no client role; the lease trigger must be attached to the rows table
  FOREACH f IN ARRAY ${arr(TRIGGER_FUNCTIONS)} LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('missing fn ' || f); CONTINUE; END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF (SELECT bool_or(has_function_privilege(r, p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || (r || ' can call trigger function ' || f); END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='voiceup_fc_rows_review_lease' AND tgrelid='public.voiceup_field_collection_rows'::regclass AND NOT tgisinternal) THEN
    bad := bad || 'review lease trigger is not attached to voiceup_field_collection_rows';
  END IF;
  -- all nine new tables: RLS on, no direct client access
  FOREACH t IN ARRAY ${arr(TABLES)} LOOP
    IF to_regclass('public.' || t) IS NULL THEN bad := bad || ('missing table ' || t); CONTINUE; END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || t)::regclass) THEN bad := bad || ('RLS off ' || t); END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_table_privilege(r, 'public.' || t, 'SELECT') OR has_table_privilege(r, 'public.' || t, 'INSERT')
         OR has_table_privilege(r, 'public.' || t, 'UPDATE') OR has_table_privilege(r, 'public.' || t, 'DELETE') THEN
        bad := bad || (r || ' has direct access to ' || t);
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='voiceup_field_collection_layout_templates' AND column_name='header_signature') THEN
    bad := bad || 'layout templates lack header_signature';
  END IF;
  -- the live claim function must now resolve per-message link tokens, exactly once patched
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='voiceup_claim_paper_supporter_activation'
        AND pg_get_functiondef(p.oid) LIKE '%voiceup_participant_activation_link_tokens%') <> 1 THEN
    bad := bad || 'claim function was not patched to accept per-message tokens';
  END IF;
  IF array_length(bad,1) > 0 THEN RAISE EXCEPTION 'POST-CHECK FAIL: %', bad; END IF;
  RAISE NOTICE 'POST-CHECKS PASS (% service-only, % authenticated, % internal functions, % tables, % trigger functions)', ${SERVICE_ONLY.length}, ${AUTHENTICATED_API.length}, ${INTERNAL.length}, ${TABLES.length}, ${TRIGGER_FUNCTIONS.length};
END $post$;
`;

let out = `-- GENERATED by scripts/build-participant-migration-verification.mjs. DEVELOPMENT ONLY. Rolls back.\n\\set ON_ERROR_STOP on\nBEGIN;\n${preflight}\n`;
for (const f of files) out += `\n-- ===== ${f} =====\n${stripTx(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), "utf8"))}\n`;
out += `\n${post}\n-- Nothing is kept:\nROLLBACK;\n`;
mkdirSync(new URL("../supabase/verification/", import.meta.url), { recursive: true });
writeFileSync(new URL("../supabase/verification/participant_services_dev_rollback_verification.sql", import.meta.url), out);
// SQL Editor variant: no psql meta-commands (\set); a final SELECT after ROLLBACK shows a visible result and is only reached when every assertion passed.
const editorOut = out.replace(/^\\set ON_ERROR_STOP on\n/m, "").replace(/\nROLLBACK;\n$/, "\nROLLBACK;\nSELECT 'VERIFICATION PASSED - every migration applied inside a transaction, all post-checks passed, and the transaction was rolled back (nothing persisted)' AS result;\n");
if (/^\\/m.test(editorOut)) throw new Error("SQL Editor verification still contains a psql meta-command");
writeFileSync(new URL("../supabase/verification/participant_services_dev_rollback_verification_sql_editor.sql", import.meta.url), editorOut.replace("-- GENERATED by", "-- SQL EDITOR VARIANT (no psql meta-commands). GENERATED by"));
console.log("written", out.length, "bytes");

// Read-only prerequisite report: tells you which earlier migrations are ALREADY present in the target database,
// so nothing is replayed blindly. Run it first against Development; it changes nothing.
const prereq = `-- GENERATED. READ-ONLY. Run against DEVELOPMENT first. Shows which prerequisites are already deployed.
SELECT * FROM (VALUES
  ('20261211160000 FC10 communications/activation', to_regclass('public.voiceup_paper_supporter_activation_grants') IS NOT NULL AND to_regclass('public.voiceup_field_collection_communication_outbox') IS NOT NULL),
  ('20261212030000 security remediation (claim fn)', EXISTS (SELECT 1 FROM pg_proc WHERE proname='voiceup_claim_paper_supporter_activation')),
  ('20261213010000 FC15-20 rows/sheets tables', to_regclass('public.voiceup_field_collection_rows') IS NOT NULL AND to_regclass('public.voiceup_field_collection_sheets') IS NOT NULL),
  ('20261215160000 explicit campaign scope (authorization fn)', EXISTS (SELECT 1 FROM pg_proc WHERE proname='voiceup_fc_actor_authorization') AND EXISTS (SELECT 1 FROM pg_proc WHERE proname='voiceup_fc_approve_row_v1')),
  ('20261216010000 permission sync', to_regclass('public.voiceup_participant_communication_suppressions') IS NOT NULL OR to_regclass('public.voiceup_participant_notification_batches') IS NOT NULL),
  ('20261216020000 notification centre', EXISTS (SELECT 1 FROM pg_proc WHERE proname='voiceup_queue_participant_notifications')),
  ('20261216030000 delivery outcome', EXISTS (SELECT 1 FROM pg_proc WHERE proname='voiceup_record_participant_delivery_outcome')),
  ('20261216040000 profile completion', to_regclass('public.voiceup_participant_profile_submissions') IS NOT NULL),
  ('20261216050000 collector attestation', to_regclass('public.voiceup_fc_row_collector_attestations') IS NOT NULL),
  ('20261216065000 teams/allocation/geography/pipeline', to_regclass('public.voiceup_fc_review_leases') IS NOT NULL),
  ('20261216080000 template header signature', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='voiceup_field_collection_layout_templates' AND column_name='header_signature'))
) AS t(migration, present) ORDER BY 1;
`;
writeFileSync(new URL("../supabase/verification/participant_services_dev_prerequisite_report.sql", import.meta.url), prereq);
console.log("written prerequisite report");

// Exact migration-ledger reconciliation (READ-ONLY). Compares EVERY local migration file with the target's
// supabase_migrations.schema_migrations so nothing is replayed blindly and nothing is pushed by accident.
const MINE = new Set(files.map((f) => f.split("_")[0]));
const local = readdirSync(new URL("../supabase/migrations/", import.meta.url))
  .filter((f) => /^\d+_.+\.sql$/.test(f)).sort()
  .map((f) => ({ version: f.split("_")[0], name: f.slice(f.indexOf("_") + 1, -4), mine: MINE.has(f.split("_")[0]) }));
const dupVersions = local.filter((m, i) => local.findIndex((x) => x.version === m.version) !== i).map((m) => m.version);
if (dupVersions.length) throw new Error(`Duplicate local migration versions: ${dupVersions.join(", ")}`);
const q = (x) => x.replace(/'/g, "''");
const ledgerCte = `WITH local_files(version, name, in_package) AS (VALUES
${local.map((m) => `  ('${m.version}', '${q(m.name)}', ${m.mine})`).join(",\n")}
), remote AS (
  SELECT version::text AS version, name FROM supabase_migrations.schema_migrations
), joined AS (
  SELECT COALESCE(l.version, r.version) AS version, l.name AS local_name, r.name AS ledger_name, COALESCE(l.in_package, false) AS in_package,
    CASE
      WHEN l.version IS NOT NULL AND r.version IS NOT NULL AND l.name = r.name THEN 'applied'
      WHEN l.version IS NOT NULL AND r.version IS NOT NULL THEN 'NAME_DRIFT (same version, different name)'
      WHEN l.version IS NOT NULL THEN CASE WHEN l.in_package THEN 'PENDING (in this package)' ELSE 'PENDING (NOT in this package: another author; db push would apply it)' END
      ELSE 'LEDGER ONLY (no local file)'
    END AS state
  FROM local_files l FULL OUTER JOIN remote r ON r.version = l.version
)`;
const summarySelect = `SELECT
  count(*) FILTER (WHERE state LIKE 'PENDING (in this package)') AS pending_in_package,
  count(*) FILTER (WHERE state LIKE 'PENDING (NOT%') AS pending_other_authors,
  count(*) FILTER (WHERE state LIKE 'NAME_DRIFT%') AS name_drift,
  count(*) FILTER (WHERE state LIKE 'LEDGER ONLY%') AS ledger_only,
  count(*) FILTER (WHERE in_package AND state = 'applied') AS package_already_applied
FROM joined`;
const detailSelect = `SELECT version, local_name, ledger_name, state FROM joined
WHERE state <> 'applied' OR version >= '20261215000000'
ORDER BY version`;
// psql file: two statements, each with its OWN copy of the CTE (a CTE is visible only to the statement it prefixes).
const ledger = `-- GENERATED. READ-ONLY. DEVELOPMENT ONLY. Exact reconciliation of local migration files against the target ledger.
-- Local files: ${local.length}. Package migrations (mine): ${[...MINE].join(", ")}.
${ledgerCte}
${detailSelect};
-- Summary (go/no-go). Expect name_drift = 0; pending_other_authors = 0 unless knowingly accepted.
${ledgerCte}
${summarySelect};
`;
// SQL Editor file: ONE statement (the editor shows only the last result): summary row first, then the detail rows.
const ledgerEditor = `-- GENERATED. READ-ONLY. SQL Editor compatible (single statement, no psql meta-commands). DEVELOPMENT ONLY.
-- Local files: ${local.length}. Package migrations: ${[...MINE].join(", ")}.
-- Row 'SUMMARY' first: expect name_drift = 0 and pending_other_authors = 0 (unless accepted). Then one row per pending / drifted / recent migration.
${ledgerCte}
SELECT 0 AS ord, 'SUMMARY' AS kind,
  concat_ws(' | ', 'pending_in_package=' || count(*) FILTER (WHERE state LIKE 'PENDING (in this package)'),
    'pending_other_authors=' || count(*) FILTER (WHERE state LIKE 'PENDING (NOT%'),
    'name_drift=' || count(*) FILTER (WHERE state LIKE 'NAME_DRIFT%'),
    'ledger_only=' || count(*) FILTER (WHERE state LIKE 'LEDGER ONLY%'),
    'package_already_applied=' || count(*) FILTER (WHERE in_package AND state = 'applied')) AS version,
  NULL::text AS local_name, NULL::text AS ledger_name, NULL::text AS state
FROM joined
UNION ALL
SELECT 1, 'MIGRATION', version, local_name, ledger_name, state FROM joined
WHERE state <> 'applied' OR version >= '20261215000000'
ORDER BY ord, version;
`;
writeFileSync(new URL("../supabase/verification/participant_services_dev_ledger_reconciliation_sql_editor.sql", import.meta.url), ledgerEditor);
writeFileSync(new URL("../supabase/verification/participant_services_dev_ledger_reconciliation.sql", import.meta.url), ledger);
writeFileSync(new URL("../supabase/verification/participant_services_package_versions.json", import.meta.url),
  JSON.stringify({ project: "ravweavcfrpiykfgtmbf", migrations: files.map((f) => ({ version: f.split("_")[0], file: f })) }, null, 2) + "\n");
console.log("written ledger reconciliation and package manifest");
