// Makes the folder that runs VoiceUp Engine on one computer with a kept database (see engine-live.mjs):
//   NATIVE_PG_DIR=<folder with embedded-postgres and pg> node --experimental-strip-types scripts/engine/pack-engine.mjs <out> [platforms, for example windows-x64,linux-x64]
// The browser pages are built once for http://127.0.0.1:4350. No key, password or other secret goes in.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";
import { execFileSync } from "node:child_process";
import { ENGINE_FORWARD_MIGRATIONS, ENGINE_MIGRATIONS, prerequisiteSql } from "../../tests/support/engineDb.mjs";
import { odishaLgdDataset } from "../../src/businessOs/geography/OdishaLgdGenerated.ts";

const out = resolve(process.argv[2]), app = join(out, "app"), setup = join(app, "setup"), native = process.env.NATIVE_PG_DIR, platforms = (process.argv[3] ?? "windows-x64").split(",");
mkdirSync(setup, { recursive: true });
const sql = (name) => readFileSync(new URL(`../../supabase/migrations/${name}.sql`, import.meta.url), "utf8"), q = (x) => x === null || x === undefined ? "NULL" : `'${String(x).replaceAll("'", "''")}'`;
// Odisha's districts and blocks from the official LGD list that Business OS uses.
const nodes = odishaLgdDataset.nodes.filter((x) => ["country", "state", "district", "block"].includes(x.level));
const places = `${sql("20260914000000_location_platform_canonical_schema_v1")}
DO $seed$ DECLARE v uuid; BEGIN
  INSERT INTO location.datasets (authority, source_dataset, dataset_version, effective_date, checksum, status) VALUES ('LGD', 'odisha', ${q(odishaLgdDataset.datasetVersion)}, ${q(odishaLgdDataset.generatedAt)}, ${q(odishaLgdDataset.datasetVersion)}, 'active') RETURNING id INTO v;
  INSERT INTO location.nodes (dataset_id, node_id, level, entity_kind, display_name, display_name_normalized) SELECT v, x[1], x[2], x[2], x[3], lower(x[3]) FROM (VALUES ${nodes.map((x) => `(ARRAY[${q(x.id)}, ${q(x.level)}, ${q(x.name)}])`).join(",\n    ")}) t(x);
  INSERT INTO location.lineage (dataset_id, descendant_node_id, ancestor_node_id, depth) SELECT v, x[1], x[2], x[3]::integer FROM (VALUES ${nodes.flatMap((x) => x.ancestorIds.map((a, i) => `(ARRAY[${q(x.id)}, ${q(a)}, ${q(x.ancestorIds.length - i)}])`)).join(",\n    ")}) t(x);
  INSERT INTO location.dataset_releases (scope_key, geographic_scope, authority, source_dataset, dataset_id) VALUES ('odisha', 'India', 'LGD', 'odisha', v);
END $seed$;`;
writeFileSync(join(setup, "000_ground.sql"), `${prerequisiteSql()}\nALTER TABLE public.voiceup_workspace_members ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;\n`);
const list = [...ENGINE_MIGRATIONS, ...ENGINE_FORWARD_MIGRATIONS]; for (const m of list) writeFileSync(join(setup, `${m}.sql`), sql(m));
writeFileSync(join(setup, "001_places.sql"), places);

await build({ input: fileURLToPath(new URL("./engine-live.mjs", import.meta.url)), platform: "node", external: ["embedded-postgres", "pg"], output: { file: join(app, "server.mjs"), format: "esm" }, logLevel: "warn" });
if (process.env.SITE) cpSync(process.env.SITE, join(app, "site"), { recursive: true });
else execFileSync(process.execPath, [join("node_modules", "vite", "bin", "vite.js"), "build", "--outDir", join(app, "site"), "--emptyOutDir", "--logLevel", "warn"], { stdio: "inherit", env: { ...process.env, VITE_SUPABASE_URL: "http://127.0.0.1:4350", VITE_SUPABASE_ANON_KEY: "local-only" } });
// Only the Engine's own pages go along: what its page refers to, step by step, and the pictures, letters and films of those pages.
{ const site = join(app, "site"), kept = new Set(["engine-shell.html", "voiceup-mark.svg"]), look = ["engine-shell.html"], dirs = ["engine-home", "engine-samples", "fonts", "geography"];
  while (look.length) { const text = readFileSync(join(site, look.pop()), "latin1"); for (const [, name] of text.matchAll(/(assets\/[\w.-]+\.[a-z0-9]+|(?<=["'`.]\/)[\w-]+-[\w-]{8}\.(?:js|css))/g)) { const at = name.startsWith("assets/") ? name : `assets/${name}`; if (!kept.has(at) && existsSync(join(site, at))) { kept.add(at); if (/\.(js|css)$/.test(at)) look.push(at); } } }
  for (const f of readdirSync(join(site, "assets"))) if (!kept.has(`assets/${f}`)) rmSync(join(site, "assets", f), { recursive: true }); for (const f of readdirSync(site)) if (f !== "assets" && !kept.has(f) && !dirs.includes(f)) rmSync(join(site, f), { recursive: true });
  console.log(`${kept.size} files for the Engine's pages`); }
// Only what these two packages need, with the database program of the wanted systems.
const want = new Set(["embedded-postgres", "pg"]), copied = new Set();
while (want.size) { const [name] = want; want.delete(name); if (copied.has(name)) continue; copied.add(name); const from = join(native, "node_modules", name); if (!existsSync(from)) { if (/^(@embedded-postgres\/|pg-native|pg-cloudflare)/.test(name)) continue; throw new Error(`${name} is not installed`); }
  cpSync(from, join(app, "node_modules", name), { recursive: true }); for (const d of Object.keys(JSON.parse(readFileSync(join(from, "package.json"), "utf8")).dependencies ?? {})) want.add(d); }
for (const p of platforms) if (!existsSync(join(app, "node_modules", "@embedded-postgres", p))) cpSync(join(native, "node_modules", "@embedded-postgres", p), join(app, "node_modules", "@embedded-postgres", p), { recursive: true });
writeFileSync(join(app, "package.json"), JSON.stringify({ name: "voiceup-engine-local", private: true, type: "module" }, null, 2));
writeFileSync(join(out, "Start VoiceUp Engine.cmd"), ["@echo off", "title VoiceUp Engine on this computer", "cd /d \"%~dp0app\"", "where node >nul 2>nul || (echo Node.js is needed. Install it from https://nodejs.org and start again. & pause & exit /b 1)", "node server.mjs --data \"%~dp0data\"", "if errorlevel 1 pause", ""].join("\r\n"));
console.log(`packed ${list.length} database steps, ${nodes.length} places, ${readdirSync(join(app, "node_modules")).length} packages for ${platforms.join(", ")}`);
