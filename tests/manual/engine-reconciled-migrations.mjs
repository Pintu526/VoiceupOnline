import assert from "node:assert/strict";
import { startFullChain } from "../support/fullChainDb.mjs";

const p01 = {
  source: "Supabase DEV recovered P01 guard and trigger, 2026-12-31",
  sql: `
CREATE OR REPLACE FUNCTION public.voiceup_p0_workspace_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION
            'P0: Workspace identity change blocked';
    END IF;

    IF NULLIF(OLD.data #>> '{organization,id}', '') IS NOT NULL
       AND (NEW.data #>> '{organization,id}')
           IS DISTINCT FROM
           (OLD.data #>> '{organization,id}') THEN
        RAISE EXCEPTION
            'P0: Organization replacement blocked';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
            COALESCE(OLD.data->'campaigns', '[]'::jsonb)
        ) AS previous_campaign
        WHERE NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                COALESCE(NEW.data->'campaigns', '[]'::jsonb)
            ) AS incoming_campaign
            WHERE incoming_campaign->>'id'
                = previous_campaign->>'id'
        )
    ) THEN
        RAISE EXCEPTION
            'P0: Existing campaign removal blocked';
    END IF;

    RETURN NEW;
END;
$function$;

CREATE TRIGGER voiceup_p0_workspace_guard_trigger
BEFORE UPDATE ON public.voiceup_workspaces
FOR EACH ROW
EXECUTE FUNCTION public.voiceup_p0_workspace_guard();
`
};

const c = await startFullChain({ rehearsal: true, p01 });

assert.ok(c, "PGlite unavailable");

try {
  const applied = (await c.all(`
    SELECT count(*)::int AS total
    FROM supabase_migrations.schema_migrations
  `))[0].total;

  console.log("MIGRATIONS APPLIED:", applied);
  console.log("EXCEPTIONS:", c.notApplied.length);

  for (const m of c.notApplied)
    console.log(m.name, "::", m.message.slice(0,120));

  const guard = await c.all(`
    SELECT tgname, tgenabled
    FROM pg_trigger
    WHERE tgrelid='public.voiceup_workspaces'::regclass
    AND tgname='voiceup_p0_workspace_guard_trigger'
    AND tgfoid='public.voiceup_p0_workspace_guard()'::regprocedure
    AND NOT tgisinternal
  `);

  assert.equal(guard.length, 1);
  assert.equal(guard[0].tgenabled, "O");

  const expected = [
    "20261129040000_automatic_trial_expiry_pause.sql",
    "20261201010000_notification_scheduler.sql",
    "20261202030000_notification_scheduler_environment.sql"
  ];

  assert.deepEqual(
    c.notApplied.map(m => m.name).sort(),
    expected.sort()
  );

  const { readdirSync } = await import("node:fs");

  const migrations = readdirSync(
    new URL("../../supabase/migrations/", import.meta.url)
  ).filter(file => file.endsWith(".sql"));

  assert.ok(migrations.length >= 201, "Migration inventory reduced");

  const versions = migrations.map(file => file.split("_")[0]);

  assert.equal(
    new Set(versions).size,
    versions.length,
    "Duplicate migration versions detected"
  );

  const recorded = await c.all(`
    SELECT version FROM supabase_migrations.schema_migrations
  `);

  const required = migrations
    .filter(file => !expected.includes(file))
    .map(file => file.split("_")[0])
    .sort();

  assert.deepEqual(
    recorded.map(row => row.version).sort(),
    required,
    "Migration ledger mismatch"
  );

  assert.ok(
    required.includes("20261230220000"),
    "Campaign creation assets migration missing"
  );

  assert.equal(applied, migrations.length - expected.length);

  console.log("TOTAL MIGRATIONS:", migrations.length);
  console.log("MIGRATION LEDGER: PASS");
  console.log("CAMPAIGN ASSETS MIGRATION: PASS");

  console.log("P01 GUARD: PASS");
  console.log("MIGRATION EXCEPTION CHECK: PASS");
  console.log("REHEARSAL: PASS");
} finally {
  await c.db.close();
}