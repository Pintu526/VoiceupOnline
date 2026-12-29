// Composes the single-transaction SQL that applies ONLY the Engine foundation migrations to Development and records
// them in the Supabase migration ledger, so a later `supabase db push` never replays them and never needs to run
// other authors' pending migrations. Prints SQL to stdout; scripts/engine/deploy-engine-dev.ps1 pipes it to psql.
import { readFileSync, writeFileSync } from "node:fs";

export const ENGINE_DEV_MIGRATIONS = [
  { version: "20261219010000", name: "engine_platform_foundation" },
  { version: "20261219010100", name: "engine_registry_seed" }
];

/** Forward migrations applied after the foundation, each in its own transaction with its own ledger row. */
export const ENGINE_DEV_FORWARD = [
  { version: "20261221090000", name: "engine_runtime_contracts_etag" },
  { version: "20261221110000", name: "engine_owner_drafts_runtime_cache" },
  { version: "20261221130000", name: "engine_review_corrections" },
  { version: "20261222010000", name: "engine_activation_acknowledgement" },
  { version: "20261222030000", name: "engine_part_b_corrections" },
  { version: "20261222110000", name: "engine_part_c_corrections" },
  { version: "20261222130000", name: "engine_final_corrections" },
  { version: "20261224090000", name: "engine_commercial_hierarchy" },
  { version: "20261224093000", name: "engine_marketplace_operations" },
  { version: "20261224150000", name: "engine_checkout_bookings" },
  { version: "20261224151000", name: "engine_after_sales_finance" },
  { version: "20261224160000", name: "engine_automation" },
  { version: "20261224161000", name: "engine_data_ownership" },
  { version: "20261224162000", name: "engine_payments" },
  { version: "20261224163000", name: "engine_forms" },
  { version: "20261224164000", name: "engine_buying_teams" },
  { version: "20261224165000", name: "engine_stock" },
  { version: "20261224166000", name: "engine_policies" },
  { version: "20261224167000", name: "engine_connections" },
  { version: "20261224168000", name: "engine_products_search" },
  { version: "20261224169000", name: "engine_ways_of_selling" },
  { version: "20261224170000", name: "engine_pages_and_collections" },
  { version: "20261224171000", name: "engine_parcels" },
  { version: "20261224172000", name: "engine_licence_billing" },
  { version: "20261224173000", name: "engine_marketplace_import" },
  { version: "20261224174000", name: "engine_help_desk" },
  { version: "20261224175000", name: "engine_listing_media" },
  { version: "20261224176000", name: "engine_places_and_people" },
  { version: "20261224177000", name: "engine_growth" },
  { version: "20261224178000", name: "engine_dropshipping" },
  { version: "20261224179000", name: "engine_sellers_and_trust" },
  { version: "20261224180000", name: "engine_services_and_exchanges" },
  { version: "20261224181000", name: "engine_insight_and_look" },
  { version: "20261224182000", name: "engine_customers_and_advice" },
  { version: "20261224183000", name: "engine_helper_and_messages" },
  { version: "20261224184000", name: "engine_team_counter_and_support" },
  { version: "20261224185000", name: "engine_partners_and_rollout" },
  { version: "20261224186000", name: "engine_rules_and_reminders" },
  { version: "20261224187000", name: "engine_leads_times_and_cases" },
  { version: "20261225070000", name: "engine_invitation_role_hardening" },
  { version: "20261226001000", name: "engine_india_day" },
  { version: "20261228131500", name: "engine_seller_terms" },
  { version: "20261228132500", name: "engine_own_workspace" },
  { version: "20261228142500", name: "engine_seller_consent" },
  { version: "20261228143500", name: "engine_plan_length" }
];

const readMigration = (file) => readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), "utf8");

/** One transaction for one forward migration: refuses without the foundation or predecessors, refuses a replay, records the ledger row. */
export function composeEngineDevForward(version, read = readMigration) {
  const index = ENGINE_DEV_FORWARD.findIndex((f) => f.version === version);
  if (index < 0) throw new Error(`Unknown Engine forward migration ${version}`);
  const m = ENGINE_DEV_FORWARD[index];
  const predecessors = ENGINE_DEV_FORWARD.slice(0, index);
  const foundation = ENGINE_DEV_MIGRATIONS.map((f) => `'${f.version}'`).join(", ");
  const predecessorGuard = predecessors.length > 0
    ? [
        `  if (select count(*) from supabase_migrations.schema_migrations where version in (${predecessors.map((f) => `'${f.version}'`).join(", ")})) <> ${predecessors.length} then`,
        `    raise exception 'Required predecessor Engine migration(s) missing before ${m.version}; forward migration refused.';`,
        "  end if;"
      ]
    : [];
  return [
    "\\set ON_ERROR_STOP on",
    "begin;",
    // Waits at most five seconds for a table somebody else is using, then gives up and changes nothing. Run it again later.
    "set local lock_timeout = '5s';", "set local statement_timeout = '120s';", "set local idle_in_transaction_session_timeout = '60s';",
    "do $guard$ begin",
    `  if (select count(*) from supabase_migrations.schema_migrations where version in (${foundation})) <> 2 then`,
    "    raise exception 'Engine foundation is not applied; forward migration refused.';",
    "  end if;",
    ...predecessorGuard,
    `  if exists (select 1 from supabase_migrations.schema_migrations where version = '${m.version}') then`,
    `    raise exception 'Forward migration ${m.version} is already recorded in the migration ledger; nothing applied.';`,
    "  end if;",
    "end $guard$;",
    `-- ${m.version}_${m.name}.sql`,
    read(`${m.version}_${m.name}.sql`).replace(/^\s*(begin|commit);\s*$/gim, ""),
    `insert into supabase_migrations.schema_migrations (version, name) values ('${m.version}', '${m.name}');`,
    "commit;", ""
  ].join("\n");
}

export function composeEngineDevApply(read = (file) => readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), "utf8")) {
  const versions = ENGINE_DEV_MIGRATIONS.map((m) => `'${m.version}'`).join(", ");
  const parts = [
    "\\set ON_ERROR_STOP on",
    "begin;",
    "do $guard$ begin",
    `  if exists (select 1 from supabase_migrations.schema_migrations where version in (${versions})) then`,
    "    raise exception 'Engine foundation is already recorded in the migration ledger; nothing applied.';",
    "  end if;",
    "  if to_regnamespace('engine') is not null then raise exception 'Schema engine already exists; nothing applied.'; end if;",
    "  if to_regprocedure('public.voiceup_governance_is_application_admin(text)') is null",
    "     or to_regprocedure('public.voiceup_is_platform_admin()') is null",
    "     or to_regclass('public.voiceup_accounts') is null or to_regclass('public.voiceup_engine_applications') is null then",
    "    raise exception 'Business OS prerequisites missing; apply the governance and identity migrations first.';",
    "  end if;",
    "end $guard$;"
  ];
  for (const m of ENGINE_DEV_MIGRATIONS) {
    const sql = read(`${m.version}_${m.name}.sql`).replace(/^\s*(begin|commit);\s*$/gim, "");
    parts.push(`-- ${m.version}_${m.name}.sql`, sql);
    parts.push(`insert into supabase_migrations.schema_migrations (version, name) values ('${m.version}', '${m.name}');`);
  }
  parts.push("commit;", "");
  return parts.join("\n");
}

// CLI: --out <file> writes UTF-8 without a byte-order mark (Windows PowerShell pipes would re-encode stdout).
// --forward <version> composes that forward migration instead of the foundation.
if (process.argv[1]?.endsWith("compose-engine-dev-apply.mjs")) {
  const outIndex = process.argv.indexOf("--out");
  const forwardIndex = process.argv.indexOf("--forward");
  const sql = forwardIndex > 0 ? composeEngineDevForward(process.argv[forwardIndex + 1]) : composeEngineDevApply();
  if (outIndex > 0 && process.argv[outIndex + 1]) writeFileSync(process.argv[outIndex + 1], sql, { encoding: "utf8" });
  else process.stdout.write(sql);
}
