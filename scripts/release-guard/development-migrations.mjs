// Puts the new migrations of one release into VoiceUp Development, each with its row in the migration ledger, and writes the evidence that the
// release asks for. apply-development-migrations.ps1 runs it. It reads the files from the commit, never from a working folder.
//   plan    --repo <folder> --candidate <commit> --base <commit>            what would be applied
//   sql     ... --version <14 digits> --out <file>                          one transaction for one migration
//   verify  ... --out <file>                                                a read-only check of all of them
//   evidence ... --result <text file with what the check printed> [--functions <file>] --out <file>
//   functions --repo <folder> --candidate <commit> --base <commit>       Edge Functions whose code, or anything they import, changed
//   function-state --name <function> --out <file>                          what Development runs now (token from SUPABASE_ACCESS_TOKEN)
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEVELOPMENT = "ravweavcfrpiykfgtmbf", PRODUCTION = "seseeabxmnsrhghthemd";
const git = (repo, args) => {
  const done = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 64 << 20, windowsHide: true });
  if (done.status !== 0) throw new Error(`git ${args[0]} failed: ${done.stderr}`);
  return done.stdout;
};
const quote = text => `'${text.replaceAll("'", "''")}'`;

export function plan({ repo, base, candidate }) {
  return git(repo, ["diff", "--name-status", "--no-renames", base, candidate, "--", "supabase/migrations"]).trim().split("\n").filter(Boolean).map(line => {
    const [state, path] = line.split("\t"), name = /^supabase\/migrations\/(\d{14})_([a-z0-9_]+)\.sql$/.exec(path);
    if (!name) throw new Error(`${path} has no valid migration name.`);
    if (state !== "A") throw new Error(`${path} was ${state === "D" ? "removed" : "changed"}. An existing migration never changes.`);
    const sql = git(repo, ["show", `${candidate}:${path}`]).replaceAll("\r\n", "\n");
    if (sql.includes(PRODUCTION)) throw new Error(`${path} names the Production project.`);
    if (!/^begin;$/im.test(sql) || !/^commit;$/im.test(sql)) throw new Error(`${path} is not one transaction.`);
    return { path, version: name[1], name: name[2], sql, sha256: createHash("sha256").update(sql.trim()).digest("hex"),
      tables: [...sql.matchAll(/create table (?:if not exists )?public\.([a-z0-9_]+)/gi)].map(m => m[1]), functions: [...new Set([...sql.matchAll(/create (?:or replace )?function public\.([a-z0-9_]+)/gi)].map(m => m[1]))] };
  });
}

export function applySql(item, previous) {
  return ["\\set ON_ERROR_STOP on", "begin;", "set local lock_timeout = '5s';", "set local statement_timeout = '120s';",
    "do $guard$ begin",
    `  if not exists (select 1 from supabase_migrations.schema_migrations where version = ${quote(previous)}) then raise exception 'Migration ${previous} is missing in Development. Nothing was applied.'; end if;`,
    `  if exists (select 1 from supabase_migrations.schema_migrations where version = ${quote(item.version)}) then raise exception 'Migration ${item.version} is already recorded. Nothing was applied.'; end if;`,
    "end $guard$;", item.sql.replace(/^(begin|commit);$/gim, ""),
    `insert into supabase_migrations.schema_migrations (version, name) values (${quote(item.version)}, ${quote(item.name)});`, "commit;", ""].join("\n");
}

const opened = (item, name) => new RegExp(`grant [^;]*\\bpublic\\.${name}\\b[^;]* to [^;]*\\banon\\b`, "i").test(item.sql);
/** One line per object. A table needs row level security. What the migration does not open for visitors itself must be closed to them. */
export function verifySql(items) {
  const rows = items.flatMap(item => [
    `select 'VERIFY|${item.version}|ledger|' || (exists (select 1 from supabase_migrations.schema_migrations where version = ${quote(item.version)}))::text`,
    ...item.tables.map(name => `select 'VERIFY|${item.version}|table ${name}|' || coalesce((select (relrowsecurity${opened(item, name) ? "" : " and not has_table_privilege('anon', oid, 'select,insert,update,delete')"})::text from pg_class where oid = to_regclass('public.${name}')), 'false')`),
    ...item.functions.map(name => `select 'VERIFY|${item.version}|function ${name}|' || (exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = ${quote(name)})${opened(item, name) ? "" : ` and not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = ${quote(name)} and has_function_privilege('anon', oid, 'execute'))`})::text`)
  ]);
  return ["\\set ON_ERROR_STOP on", "\\pset tuples_only on", "\\pset format unaligned", "begin read only;", ...rows.map(row => `${row};`), "rollback;", ""].join("\n");
}

export function evidence(items, result, now = new Date()) {
  const lines = result.split(/\r?\n/).map(line => /^\s*VERIFY\|(\d{14})\|([^|]+)\|(true|false)\s*$/.exec(line)).filter(Boolean);
  return { project: DEVELOPMENT, checkedAt: now.toISOString(), files: items.map(item => {
    const found = Object.fromEntries(lines.filter(line => line[1] === item.version).map(line => [line[2], line[3] === "true"]));
    const wanted = ["ledger", ...item.tables.map(name => `table ${name}`), ...item.functions.map(name => `function ${name}`)];
    return { path: item.path, version: item.version, sha256: item.sha256, verified: wanted.every(name => found[name] === true), checks: Object.fromEntries(wanted.map(name => [name, found[name] ?? null])) };
  }) };
}

/** Edge Functions whose own or imported source differs between two commits. Files under src/ are part of some of them. */
export function affectedFunctions(repo, base, candidate) {
  const list = commit => git(repo, ["ls-tree", "-r", commit, "--", "src", "supabase/functions"]).split("\n").filter(Boolean).map(line => /^\d+ blob ([a-f0-9]+)\t(.+)$/.exec(line)).filter(Boolean);
  const now = new Map(list(candidate).map(([, blob, path]) => [path, blob])), before = new Map(list(base).map(([, blob, path]) => [path, blob])), texts = new Map();
  const text = path => { if (!texts.has(path)) texts.set(path, git(repo, ["show", `${candidate}:${path}`])); return texts.get(path); };
  const resolvePath = (from, to) => { const parts = from.split("/").slice(0, -1); for (const part of to.split("/")) if (part === "..") parts.pop(); else if (part !== ".") parts.push(part); const at = parts.join("/"); return [at, `${at}.ts`, `${at}.tsx`, `${at}/index.ts`].find(path => now.has(path)); };
  return [...now.keys()].map(path => /^supabase\/functions\/([^_/][^/]*)\/index\.ts$/.exec(path)).filter(Boolean).filter(([entry]) => {
    const seen = new Set([entry]), open = [entry];
    while (open.length) {
      const path = open.pop(); if (now.get(path) !== before.get(path)) return true;
      if (/\.(ts|tsx|js|mjs)$/.test(path)) for (const found of text(path).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) { const next = resolvePath(path, found[1]); if (next && !seen.has(next)) { seen.add(next); open.push(next); } }
    }
    return false;
  }).map(([, name]) => name).sort();
}

/** Read only, and only this project. */
export async function functionState(name, token, get = fetch) {
  if (!/^[a-z0-9-]{3,80}$/.test(name)) throw new Error("This is not a function name.");
  const answer = await get(`https://api.supabase.com/v1/projects/${DEVELOPMENT}/functions/${name}`, { redirect: "error", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (answer.status !== 200) throw new Error(`Development answered ${answer.status} for ${name}. ${answer.status === 404 ? "It is not deployed there." : ""}`);
  const { slug, status, version, verify_jwt: verifyJwt } = await answer.json();
  if (slug !== name || typeof verifyJwt !== "boolean" || !Number.isInteger(version)) throw new Error(`The state of ${name} could not be read.`);
  return { name, status, version, verifyJwt };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2), option = name => rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : "";
  try {
    if (command === "function-state") { writeFileSync(option("out"), JSON.stringify(await functionState(option("name"), process.env.SUPABASE_ACCESS_TOKEN))); return; }
    if (command === "functions") { for (const name of affectedFunctions(option("repo"), option("base"), option("candidate"))) console.log(name); return; }
    const items = plan({ repo: option("repo"), base: option("base"), candidate: option("candidate") });
    if (command === "plan") for (const item of items) console.log(item.version);
    else if (command === "sql") {
      const index = items.findIndex(item => item.version === option("version"));
      if (index < 0) throw new Error("This version is not in the release.");
      const all = git(option("repo"), ["ls-tree", "--name-only", option("candidate"), "supabase/migrations/"]).split("\n").map(path => /\/(\d{14})_/.exec(path)?.[1]).filter(Boolean).sort();
      writeFileSync(option("out"), applySql(items[index], all[all.indexOf(items[index].version) - 1]));
    } else if (command === "verify") writeFileSync(option("out"), verifySql(items));
    else if (command === "evidence") {
      const proof = { ...evidence(items, option("result") ? readFileSync(option("result"), "utf8") : ""), functions: option("functions") ? JSON.parse(readFileSync(option("functions"), "utf8").replace(/^\ufeff/, "")) : [] }; writeFileSync(option("out"), JSON.stringify(proof, null, 2));
      for (const file of proof.files) console.log(`${file.verified ? "PASS" : "FAIL"}  ${file.version}`);
      if (!proof.files.every(file => file.verified)) process.exitCode = 1;
    } else throw new Error("Use: plan | sql | verify | evidence");
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
