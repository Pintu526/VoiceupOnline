// Native PostgreSQL fixture for the Engine platform (opt-in via NATIVE_PG_DIR, see tests/support/nativePg.mjs).
// Applies the Engine migrations verbatim on top of tests/support/engine-db-bootstrap.sql and the real DDL and
// admission functions of the Business OS objects they reference. Never touches Supabase or any network database.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startNative } from "./nativePg.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const migration = (name) => readFileSync(join(repo, "supabase", "migrations", `${name}.sql`), "utf8");

export const ENGINE_MIGRATIONS = ["20261219010000_engine_platform_foundation", "20261219010100_engine_registry_seed"];
/** Forward migrations applied after the foundation (each its own transaction, as on Development). */
export const ENGINE_FORWARD_MIGRATIONS = ["20261221090000_engine_runtime_contracts_etag", "20261221110000_engine_owner_drafts_runtime_cache",
  "20261221130000_engine_review_corrections", "20261222010000_engine_activation_acknowledgement",
  "20261222030000_engine_part_b_corrections", "20261222110000_engine_part_c_corrections",
  "20261222130000_engine_final_corrections", "20261224090000_engine_commercial_hierarchy", "20261224093000_engine_marketplace_operations",
  "20261224150000_engine_checkout_bookings", "20261224151000_engine_after_sales_finance", "20261224160000_engine_automation", "20261224161000_engine_data_ownership", "20261224162000_engine_payments", "20261224163000_engine_forms", "20261224164000_engine_buying_teams", "20261224165000_engine_stock", "20261224166000_engine_policies", "20261224167000_engine_connections", "20261224168000_engine_products_search", "20261224169000_engine_ways_of_selling", "20261224170000_engine_pages_and_collections", "20261224171000_engine_parcels", "20261224172000_engine_licence_billing", "20261224173000_engine_marketplace_import", "20261224174000_engine_help_desk", "20261224175000_engine_listing_media", "20261224176000_engine_places_and_people", "20261224177000_engine_growth", "20261224178000_engine_dropshipping", "20261224179000_engine_sellers_and_trust", "20261224180000_engine_services_and_exchanges", "20261224181000_engine_insight_and_look", "20261224182000_engine_customers_and_advice", "20261224183000_engine_helper_and_messages", "20261224184000_engine_team_counter_and_support", "20261224185000_engine_partners_and_rollout", "20261224186000_engine_rules_and_reminders", "20261224187000_engine_leads_times_and_cases", "20261225070000_engine_invitation_role_hardening", "20261226001000_engine_india_day",
  "20261228131500_engine_seller_terms",
  "20261228132500_engine_own_workspace",
  "20261228142500_engine_seller_consent",
  "20261228143500_engine_plan_length"];
export const ENGINE_ROLLBACK = join(repo, "supabase", "rollbacks", "20261219010000_engine_platform_foundation.rollback.sql");

function extractFunction(file, signature, terminator) {
  const sql = migration(file);
  const start = Math.max(sql.indexOf(`create function public.${signature}`), sql.indexOf(`create or replace function public.${signature}`));
  if (start < 0) throw new Error(`${signature} not found in ${file}`);
  return sql.slice(start, sql.indexOf(terminator, start) + terminator.length);
}

function extractTable(file, table) {
  const sql = migration(file);
  const start = sql.indexOf(`create table public.${table} (`);
  if (start < 0) throw new Error(`${table} not found in ${file}`);
  return sql.slice(start, sql.indexOf("\n);", start) + 3);
}

/** What the Engine migrations expect to find: stand-ins for Supabase, and the real Business OS objects they reference. */
export function prerequisiteSql(real = true) {
  return [readFileSync(join(here, "engine-db-bootstrap.sql"), "utf8"), "CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);",
    extractFunction("20261207030000_package_a_mobile_account_access", "voiceup_has_confirmed_login_identifier(p_user_id uuid)", "$function$;"),
    ...(real ? [extractTable("20261210101500_business_os_application_admin_assignments", "voiceup_application_admin_assignments"), extractTable("20261212020000_adm04_adm07_governance_extensions", "voiceup_engine_applications"),
      // The Engine reuses these Business OS admission functions; load their real definitions.
      extractFunction("20260720005000_platform_admin_prerequisite", "voiceup_is_platform_admin()", "$function$;"), extractFunction("20261212010000_adm04_configuration_governance", "voiceup_governance_is_application_admin(p_application text)", "\n$$;")] : [])].join("\n");
}

export async function startEngineDb(options = {}) {
  const native = await startNative();
  try {
    return await buildEngineDb(native, options);
  } catch (error) {
    await native.stop(); // a failed setup leaves no server behind
    throw error;
  }
}

async function buildEngineDb(native, { beforeEngine, applyEngine = true, applyForward = applyEngine, prerequisites = true }) {
  const admin = await native.connect();
  await admin.query(prerequisiteSql(prerequisites));
  if (beforeEngine) await beforeEngine(admin);
  if (applyEngine) for (const name of ENGINE_MIGRATIONS) await admin.query(migration(name));
  const forward = applyForward === true ? ENGINE_FORWARD_MIGRATIONS : Array.isArray(applyForward) ? applyForward : [];
  for (const name of forward) await admin.query(migration(name));

  /** A connection acting as an authenticated user (or anon when user is null), or as service_role. */
  async function as(role, user = null) {
    const c = await native.connect();
    await c.query(`SET ROLE ${role}`);
    await c.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user ?? ""]);
    return c;
  }
  /** Calls a function and returns its value, or throws the database error (code EN<status> for Engine errors). */
  async function call(client, fn, args = []) {
    const params = args.map((_, i) => `$${i + 1}`).join(", ");
    const result = await client.query(`SELECT public.${fn}(${params}) AS r`, args);
    return result.rows[0].r;
  }
  let n = 0;
  async function user(email, { platformAdmin = false, account = true } = {}) {
    n += 1;
    const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    await admin.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [id, email]);
    let accountId = null;
    if (account) accountId = (await admin.query("INSERT INTO public.voiceup_accounts (auth_user_id) VALUES ($1) RETURNING account_id", [id])).rows[0].account_id;
    if (platformAdmin) await admin.query("INSERT INTO public.organization_members (user_id, email, role) VALUES ($1, $2, 'platform_owner')", [id, email]);
    return { id, accountId, email };
  }
  async function workspace(id, admins = []) {
    await admin.query("INSERT INTO public.voiceup_workspaces (id) VALUES ($1)", [id]);
    for (const u of admins) await admin.query("INSERT INTO public.voiceup_workspace_members (workspace_id, user_id, email, role) VALUES ($1, $2, $3, 'workspace_admin')", [id, u.id, u.email]);
  }
  async function applicationAdmin(u, applicationKey) {
    await admin.query("INSERT INTO public.voiceup_application_admin_assignments (account_id, application_id, status) VALUES ($1, $2, 'active')", [u.id, applicationKey]);
  }
  return { native, admin, as, call, user, workspace, applicationAdmin, migration, stop: native.stop };
}
