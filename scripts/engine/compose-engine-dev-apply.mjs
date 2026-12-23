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
  { version: "20261222130000", name: "engine_final_corrections" }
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
