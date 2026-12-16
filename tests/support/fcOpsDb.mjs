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
  return fx;
}

export async function setupFcOps(fx) {
  await setupFcPrerequisites(fx);
  await fx.db.exec(mig("20261216050000_fc_row_collector_attestation.sql"));
  await fx.db.exec(mig("20261216065000_fc_teams_allocation_geography_pipeline.sql"));
  await fx.db.exec(mig("20261216080000_fc_template_header_signature.sql"));
  return fx;
}
