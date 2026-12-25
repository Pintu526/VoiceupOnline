// Writes what the proposed migrations really create, read back from a throwaway PostgreSQL, not from the text of the files.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ENGINE_FORWARD_MIGRATIONS, startEngineDb } from "../../tests/support/engineDb.mjs";
const out = process.argv[2]; mkdirSync(out, { recursive: true });
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex"), csv = (rows) => rows.map((r) => r.map((x) => /[",\n]/.test(String(x ?? "")) ? `"${String(x).replaceAll('"', '""')}"` : x ?? "").join(",")).join("\r\n") + "\r\n";
const mine = ENGINE_FORWARD_MIGRATIONS.filter((m) => m >= "20261224");
writeFileSync(join(out, "migrations.csv"), csv([["migration", "sha256", "lines", "tables", "functions", "rollback sha256"], ...mine.map((m) => { const t = readFileSync(`supabase/migrations/${m}.sql`, "utf8"); return [m, sha(`supabase/migrations/${m}.sql`), t.split("\n").length, (t.match(/^create table /gm) ?? []).length, (t.match(/^create (or replace )?function /gm) ?? []).length, sha(`supabase/rollbacks/${m}.rollback.sql`)]; })]));
const db = await startEngineDb({ applyForward: true }), q = async (x) => (await db.admin.query(x)).rows;
try {
  const has = (r) => `has_function_privilege('${r}', p.oid, 'execute')`;
  const f = await q(`SELECT n.nspname s, p.oid::regprocedure::text f, p.prosecdef d, coalesce(array_to_string(p.proconfig, '; '), '') c, ${has("anon")} a, ${has("authenticated")} u, ${has("service_role")} v FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'engine' OR (n.nspname = 'public' AND p.proname LIKE 'voiceup\\_engine%') ORDER BY 1, 2`);
  writeFileSync(join(out, "functions-and-permissions.csv"), csv([["schema", "function", "security definer", "settings", "visitor", "signed in", "server"], ...f.map((r) => [r.s, r.f, r.d ? "yes" : "no", r.c, r.a ? "yes" : "no", r.u ? "yes" : "no", r.v ? "yes" : "no"])]));
  const t = await q("SELECT c.relname t, c.relrowsecurity r, (SELECT count(*) FROM pg_policies WHERE schemaname = 'engine' AND tablename = c.relname)::int p, has_table_privilege('anon', c.oid, 'select, insert, update, delete') a, has_table_privilege('authenticated', c.oid, 'select, insert, update, delete') u, (SELECT string_agg(tgname, ' ' ORDER BY tgname) FROM pg_trigger WHERE tgrelid = c.oid AND NOT tgisinternal) g, (SELECT count(*) FROM pg_attribute WHERE attrelid = c.oid AND attnum > 0 AND NOT attisdropped)::int n FROM pg_class c JOIN pg_namespace s ON s.oid = relnamespace WHERE s.nspname = 'engine' AND relkind = 'r' ORDER BY 1");
  writeFileSync(join(out, "tables-and-row-security.csv"), csv([["table", "row security", "policies", "visitor access", "signed-in access", "columns", "triggers"], ...t.map((r) => [r.t, r.r ? "on" : "OFF", r.p, r.a ? "YES" : "none", r.u ? "YES" : "none", r.n, r.g])]));
  const open = f.filter((r) => r.s === "engine" && (r.a || r.u)), noPath = f.filter((r) => r.d && !/search_path/.test(r.c)), closed = t.every((r) => r.r && !r.a && !r.u);
  console.log(JSON.stringify({ migrations: mine.length, tables: t.length, functions: f.length, visitor: f.filter((r) => r.a).map((r) => r.f), serverOnly: f.filter((r) => r.v && !r.u && r.s === "public").length, internalReachable: open.length, definerWithoutSearchPath: noPath.length, everyTableClosed: closed }, null, 1));
} finally { await db.stop(); }
void readdirSync;
