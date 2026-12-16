// Real-Postgres fixture (PGlite, in-process WASM Postgres). It exists so the participant-services SQL is executed, not
// just read. Nothing here touches Supabase or any network database.
//
// What is REAL: the four 20261216* migrations, the FC10 jurisdiction functions, the live claim function
// (20261212030000) and the FC12 dashboard function are loaded verbatim from the repository's own migration files.
// What is STAND-IN: the surrounding tables/helpers in pnc-db-bootstrap.sql (auth, accounts, outbox shape, normalisers).
// PGlite is not a repo dependency. Provide it with:  npm i --prefix <dir> @electric-sql/pglite  and  PGLITE_DIR=<dir>
import { readFileSync, existsSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { join, dirname } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");

export const MIGRATIONS = [
  "20261216010000_participant_services_permission_sync",
  "20261216020000_participant_notification_centre",
  "20261216030000_participant_delivery_outcome",
  "20261216040000_participant_profile_completion"
];

export async function loadPglite() {
  const candidates = [process.env.PGLITE_DIR, join(repo, "node_modules")].filter(Boolean);
  for (const base of candidates) {
    const root = base.endsWith("node_modules") ? base : join(base, "node_modules");
    const entry = join(root, "@electric-sql", "pglite", "dist", "index.js");
    if (existsSync(entry)) {
      const core = await import(pathToFileURL(entry).href);
      const contrib = await import(pathToFileURL(join(root, "@electric-sql", "pglite", "dist", "contrib", "pgcrypto.js")).href);
      return { PGlite: core.PGlite, pgcrypto: contrib.pgcrypto };
    }
  }
  return null;
}

/** Extracts one complete function definition from a migration file by name. */
export function extractFunction(file, name) {
  const sql = readFileSync(join(repo, "supabase", "migrations", `${file}.sql`), "utf8");
  const start = sql.search(new RegExp(`create or replace function public\\.${name}\\(`, "i"));
  if (start < 0) throw new Error(`function ${name} not found in ${file}`);
  const end = sql.indexOf("\n$$;", start);
  if (end < 0) throw new Error(`end of ${name} not found`);
  return sql.slice(start, end + 4);
}

export async function createFixture(opts) {
  const lib = await loadPglite();
  if (!lib) return null;
  const db = new lib.PGlite({ extensions: { pgcrypto: lib.pgcrypto } });
  return buildFixture(db, opts);
}

/** Loads the schema and builds the helper API on any db exposing exec(sql) and query(sql, params) -> {rows}. */
export async function buildFixture(db, { migrations = true } = {}) {
  await db.exec("CREATE EXTENSION IF NOT EXISTS pgcrypto");
  await db.exec(readFileSync(join(here, "pnc-db-bootstrap.sql"), "utf8"));
  const fc10 = "20261211160000_fc10_communications_and_supporter_activation";
  await db.exec(extractFunction(fc10, "voiceup_organise_jurisdiction_covers_paper"));
  await db.exec(extractFunction(fc10, "voiceup_coordinator_geography_covers_paper"));
  await db.exec(extractFunction(fc10, "voiceup_get_field_collection_dashboard"));
  await db.exec(extractFunction("20261212030000_security_and_governance_remediation", "voiceup_claim_paper_supporter_activation"));
  await db.exec("GRANT EXECUTE ON FUNCTION public.voiceup_claim_paper_supporter_activation(text) TO authenticated");
  await db.exec("GRANT EXECUTE ON FUNCTION public.voiceup_get_field_collection_dashboard(text, text) TO authenticated");
  if (migrations) for (const m of MIGRATIONS) await db.exec(readFileSync(join(repo, "supabase", "migrations", `${m}.sql`), "utf8"));

  const api = {
    db,
    /** Runs as a given database role and JWT subject. role: authenticated | anon | service_role */
    async as(role, userId, fn) {
      await db.exec("RESET ROLE");
      await db.query("SELECT set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', $2, false)", [userId ?? "", role]);
      await db.exec(`SET ROLE ${role}`);
      try { return await fn(); } finally { await db.exec("RESET ROLE"); }
    },
    async rpc(role, userId, fn, args) {
      const names = Object.keys(args);
      const sql = `SELECT public.${fn}(${names.map((n, i) => `${n} => $${i + 1}${typeof args[n] === "object" && args[n] !== null ? "::jsonb" : ""}`).join(", ")}) AS r`;
      const params = names.map((n) => (typeof args[n] === "object" && args[n] !== null ? JSON.stringify(args[n]) : args[n]));
      return api.as(role, userId, async () => (await db.query(sql, params)).rows[0].r);
    },
    async expectError(promise, pattern) {
      try { await promise; } catch (error) {
        if (!pattern.test(String(error?.message ?? error))) throw new Error(`expected /${pattern}/ but got: ${error?.message}`);
        return error;
      }
      throw new Error(`expected an error matching /${pattern}/ but the call succeeded`);
    },
    async sql(text, params) { await db.exec("RESET ROLE"); return (await db.query(text, params)).rows; }
  };
  return api;
}
