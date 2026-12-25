// Writes the sample business of a running packed Engine as one SQL file, so another computer can start with the same shop.
//   node design-preview/dump-sample.mjs <data folder> <out.sql>          Practice data only: refuses an address outside voiceup.local.
import { readFileSync, writeFileSync } from "node:fs"; import { join, resolve } from "node:path"; import { createRequire } from "node:module";
const [data, out] = process.argv.slice(2), pg = createRequire(resolve(data, "../app/server.mjs"))("pg");
const port = Number(readFileSync(join(data, "database/postmaster.pid"), "utf8").split(/\r?\n/)[3]), { password } = JSON.parse(readFileSync(join(data, "local.json"), "utf8"));
const c = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password, database: "postgres" }); await c.connect();
const people = (await c.query("SELECT email FROM kept.person")).rows; if (people.some((p) => !p.email.endsWith("@voiceup.local"))) throw new Error("This is not practice data.");
await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
const tables = (await c.query("SELECT n.nspname s, c.relname t, c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_%' AND NOT (n.nspname = 'kept' AND c.relname = 'step') ORDER BY 1, 2")).rows, q = (x) => `"${x.replaceAll('"', '""')}"`;
let sql = "BEGIN;\nSET LOCAL session_replication_role = replica;\n", rows = 0, full = 0; sql += `TRUNCATE ${tables.map((t) => `${q(t.s)}.${q(t.t)}`).join(", ")};\n`;
for (const t of tables) { const name = `${q(t.s)}.${q(t.t)}`, cols = (await c.query("SELECT attname a FROM pg_attribute WHERE attrelid = $1 AND attnum > 0 AND NOT attisdropped AND attgenerated = '' ORDER BY attnum", [t.oid])).rows.map((r) => q(r.a)).join(", ");
  const all = (await c.query(`SELECT row_to_json(x)::text j FROM ${name} x`)).rows.map((r) => r.j); if (!all.length) continue; full += 1; rows += all.length;
  for (let i = 0; i < all.length; i += 200) { const body = `[${all.slice(i, i + 200).join(",")}]`; let tag = "$sample$"; while (body.includes(tag)) tag = `$s${Math.random().toString(36).slice(2, 8)}$`; sql += `INSERT INTO ${name} (${cols}) OVERRIDING SYSTEM VALUE SELECT ${cols} FROM json_populate_recordset(NULL::${name}, ${tag}${body}${tag});\n`; } }
for (const s of (await c.query("SELECT schemaname s, sequencename n, last_value v FROM pg_sequences WHERE last_value IS NOT NULL")).rows) sql += `SELECT setval('${q(s.s)}.${q(s.n)}', ${s.v});\n`;
writeFileSync(out, sql + "COMMIT;\n"); console.log(`${rows} rows of ${full} tables, ${(sql.length / 1e6).toFixed(1)} MB`); await c.end();
