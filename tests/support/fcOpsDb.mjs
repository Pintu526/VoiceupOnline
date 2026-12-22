// Shared database fixture for Field Collection operations tests. Works on PGlite or native PostgreSQL (via buildFixture).
// REAL, loaded verbatim from repository migrations: voiceup_fc_actor_authorization, voiceup_organise_path_contains,
// the FC rows / assignments / geographies table DDL (cross-table references stripped), and migrations 05 and 06.
// STAND-IN: identity registry, platform-admin helper, coordinator tables from pnc-db-bootstrap.sql, minimal sheets/batches.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { extractFunction } from "./pncDbFixture.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const mig = (f) => readFileSync(join(repo, "supabase/migrations", f), "utf8");

function ddl(file, tableName) {
  const sql = mig(file);
  const start = sql.indexOf(`create table if not exists public.${tableName} (`);
  if (start < 0) throw new Error(`DDL for ${tableName} not found`);
  return sql.slice(start, sql.indexOf("\n);", start) + 3)
    .replace(/ references [a-z_.]+\([a-z_]+\)( on delete (cascade|set null|restrict))?/g, "");
}

/** Prerequisites only (what Development already has before migrations 05 and 06). */
export async function setupFcPrerequisites(fx) {
  const { db } = fx;
  await db.exec(`
    CREATE TABLE public.voiceup_campaign_identity_registry (workspace_id text, campaign_id text);
    CREATE FUNCTION public.voiceup_is_platform_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION public.voiceup_can_approve_field_collection(text, text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE TABLE public.voiceup_field_collection_sheets (sheet_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), assigned_reviewer_user_id uuid,
      private_storage_path text, file_sha256 text, byte_size bigint, source_filename text, source_page_number integer DEFAULT 1, source_page_count integer,
      original_document_id uuid, original_document_sha256 text, original_document_storage_path text,
      batch_id uuid, workspace_id text, campaign_id text, ocr_status text DEFAULT 'queued', last_expected_row_count integer, updated_at timestamptz DEFAULT now());
    DROP TABLE public.voiceup_field_collection_batches CASCADE;
    CREATE TABLE public.voiceup_field_collection_batches (batch_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), assigned_reviewer_user_id uuid,
      workspace_id text, campaign_id text, status text DEFAULT 'open', jurisdiction_path text[] NOT NULL DEFAULT '{}', assigned_collector_user_id uuid,
      total_sheets integer NOT NULL DEFAULT 0, total_rows integer NOT NULL DEFAULT 0, approved_rows integer NOT NULL DEFAULT 0, failed_rows integer NOT NULL DEFAULT 0, updated_at timestamptz DEFAULT now());
    INSERT INTO public.voiceup_campaign_identity_registry VALUES ('w','c');
  `);
  await db.exec(extractFunction("20261210101400_organise_role_management_commands", "voiceup_organise_path_contains"));
  await db.exec(ddl("20261213020000_fc_operational_closure_and_ai.sql", "voiceup_field_collection_assignments"));
  await db.exec("ALTER TABLE public.voiceup_field_collection_assignments ADD COLUMN campaign_wide boolean NOT NULL DEFAULT false");
  await db.exec(ddl("20261213010000_fc15_20_scale_sheets_and_direct_access.sql", "voiceup_field_collection_rows"));
  await db.exec(ddl("20261213020000_fc_operational_closure_and_ai.sql", "voiceup_field_collection_layout_templates"));
  await db.exec("DROP TABLE IF EXISTS public.voiceup_coordinator_geographies CASCADE");
  await db.exec(ddl("20260720020000_coordinator_network_v1.sql", "voiceup_coordinator_geographies"));
  await db.exec(extractFunction("20261215160000_fc_explicit_campaign_scope", "voiceup_fc_actor_authorization"));
  // Shared certificate tables (owned by the certificate module): minimal stand-ins with the columns Field Collection reads.
  await db.exec(`CREATE TABLE IF NOT EXISTS public.voiceup_campaign_certificate_settings (workspace_id text, campaign_id text, certificates_enabled boolean, artwork_url text);
    CREATE TABLE IF NOT EXISTS public.voiceup_participation_certificates (workspace_id text, campaign_id text, supporter_id text, certificate_id text, status text)`);
  return fx;
}

/** What hosted Development already has (Step 308): the Field Collection baseline migrations. */
export async function setupFcBaseline(fx, { participantServices = false } = {}) {
  await setupFcPrerequisites(fx);
  if (participantServices) {
    for (const f of ["20261216010000_participant_services_permission_sync.sql", "20261216020000_participant_notification_centre.sql",
      "20261216030000_participant_delivery_outcome.sql", "20261216040000_participant_profile_completion.sql"]) await fx.db.exec(mig(f));
  }
  await fx.db.exec(mig("20261216050000_fc_row_collector_attestation.sql"));
  await fx.db.exec(mig("20261216065000_fc_teams_allocation_geography_pipeline.sql"));
  await fx.db.exec(mig("20261216080000_fc_template_header_signature.sql"));
  return fx;
}

/** Outstanding migrations applied on top of the baseline (the incremental upgrade). */
export async function applyFcIncremental(fx) {
  await fx.db.exec(mig("20261216090000_fc_participant_certificate_status.sql"));
  await fx.db.exec(mig("20261216100000_fc_scale_indexes_and_pipeline_dashboard.sql"));
  await fx.db.exec(mig("20261222150000_fc_dashboard_single_scan.sql"));
  return fx;
}

export async function setupFcOps(fx) {
  await setupFcBaseline(fx);
  await applyFcIncremental(fx);
  return fx;
}
