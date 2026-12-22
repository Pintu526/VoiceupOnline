// Regression tests for the 18 Dec 2026 Development deployment failure: a Session pooler URI whose password contains
// "@" was passed to psql, libpq split it at the first "@" and tried the abstract socket "@aws-0-...pooler...".
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { assertDevelopmentTarget, asciiJson, ConnectionError, parseConnectionString } from "../scripts/engine/dev-connection.mjs";
import { composeEngineDevApply } from "../scripts/engine/compose-engine-dev-apply.mjs";
import { nativeSkip, startNative } from "./support/nativePg.mjs";
import { startEngineDb } from "./support/engineDb.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const POOLER = "aws-0-ap-northeast-1.pooler.supabase.com";
const USER = "postgres.ravweavcfrpiykfgtmbf";
const uri = (password) => `postgresql://${USER}:${password}@${POOLER}:5432/postgres`;
const passwords = ["pass@", "Secret@123", "a:b/c#d?e", "with space", "p@ss:w/rd#?%zz", "पासवर्ड@२०२६", "trailing\\", "'quote\""];

test("passwords with any special character parse without moving the host (root cause)", () => {
  for (const password of passwords) {
    const c = parseConnectionString(uri(password));
    assert.deepEqual(c, { host: POOLER, port: 5432, user: USER, database: "postgres", password }, password);
    assert.ok(!c.host.startsWith("@") && !c.host.startsWith("/"), "host is always a TCP host name");
  }
});

test("percent-encoded passwords are decoded; placeholders and missing passwords ask for the password", () => {
  assert.equal(parseConnectionString(uri("Secret%40123")).password, "Secret@123");
  assert.equal(parseConnectionString(uri("100%25")).password, "100%");
  assert.equal(parseConnectionString(uri("[YOUR-PASSWORD]")).password, null);
  assert.equal(parseConnectionString(`postgresql://${USER}@${POOLER}:5432/postgres`).password, null);
  assert.equal(parseConnectionString(` "${uri("x@y")}" `).password, "x@y", "surrounding quotes and spaces from copy-paste");
  assert.equal(parseConnectionString(`postgres://${USER}:pw@${POOLER.toUpperCase()}/postgres?sslmode=require`).host, POOLER);
});

test("only the Development project is accepted, before any connection", () => {
  assert.equal(assertDevelopmentTarget(parseConnectionString(uri("pw@"))).mode, "session-pooler");
  assert.equal(assertDevelopmentTarget(parseConnectionString("postgresql://postgres:pw@db.ravweavcfrpiykfgtmbf.supabase.co:5432/postgres")).mode, "direct");
  const refuse = (text, pattern) => assert.throws(() => assertDevelopmentTarget(parseConnectionString(text)), (e) => e instanceof ConnectionError && pattern.test(e.message));
  refuse(`postgresql://postgres.seseeabxmnsrhghthemd:pw@${POOLER}:5432/postgres`, /Production/);
  refuse(`postgresql://postgres.otherproject12345678:pw@${POOLER}:5432/postgres`, /Development only/);
  refuse("postgresql://postgres:pw@example.com:5432/postgres", /neither the Supabase pooler/);
  assert.throws(() => parseConnectionString("host=x user=y"), ConnectionError);
  assert.throws(() => parseConnectionString("postgresql://u:p@/tmp/socket"), ConnectionError);
});

test("the CLI reads the secret only from the environment and never prints it on failure", () => {
  const password = "पास@word:/#?";
  const ok = spawnSync(process.execPath, ["scripts/engine/dev-connection.mjs"], { env: { ...process.env, DEV_DB_URL: uri(password) }, encoding: "utf8", cwd: new URL("..", import.meta.url) });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^[\x20-\x7e]+$/, "ASCII-only JSON survives Windows PowerShell code pages");
  assert.equal(JSON.parse(ok.stdout).password, password);
  const bad = uri("TopSecret@1").replace("ravweavcfrpiykfgtmbf", "seseeabxmnsrhghthemd");
  const refused = spawnSync(process.execPath, ["scripts/engine/dev-connection.mjs"], { env: { ...process.env, DEV_DB_URL: bad }, encoding: "utf8", cwd: new URL("..", import.meta.url) });
  assert.equal(refused.status, 2);
  assert.doesNotMatch(refused.stdout + refused.stderr, /TopSecret/);
  assert.equal(asciiJson({ p: "ä" }), '{"p":"\\u00e4"}');
});

test("deployment script passes discrete PG* variables by name, verifies identity and runs a read-only preflight first", () => {
  const ps = read("scripts/engine/deploy-engine-dev.ps1");
  assert.doesNotMatch(ps, /sh -c|psql "\$DEV_DB_URL"|-e DEV_DB_URL/, "no URI reaches psql");
  for (const name of ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE", "PGSSLMODE"]) assert.match(ps, new RegExp(`-e ${name}\\b(?!=)`), `${name} forwarded by name only`);
  assert.match(ps, /node scripts\/engine\/dev-connection\.mjs/);
  assert.match(ps, /\$OutputEncoding = New-Object System\.Text\.UTF8Encoding\(\$false\)/);
  assert.match(ps, /compose-engine-dev-apply\.mjs @ComposeArgs --out \$sql/, "SQL written by Node as UTF-8, not piped through PowerShell");
  assert.match(ps, /-v "\$\{dir\}:\/sql:ro"/);
  for (const step of ["'Apply'", "'Deploy'"]) {
    const body = ps.slice(ps.indexOf(`  ${step} {`));
    // The preflight result is the argument of Invoke-Apply, so it always runs (read-only) before anything is applied.
    assert.match(body.slice(0, body.indexOf("}")), /Invoke-Apply \(Invoke-Preflight\)/, `${step}: preflight before apply`);
  }
  assert.doesNotMatch(ps, /Invoke-Supabase\s+db\s+push/);
  const preflight = read("supabase/verification/engine_foundation_dev_preflight.sql");
  assert.match(preflight, /begin transaction read only;/);
  assert.match(preflight.trim(), /rollback;$/);
  assert.doesNotMatch(preflight, /\binsert into\b|\bcreate\b|\bdrop\b|\balter\b|\bdelete from\b/i);
});

test("psql never starts with a socket-like PGHOST or a non-Development target (guard on the values psql receives)", () => {
  const ps = read("scripts/engine/deploy-engine-dev.ps1");
  const guard = /\$hostOk = \$env:PGHOST -match '([^']+)'/.exec(ps);
  assert.ok(guard, "Assert-DevTarget checks PGHOST");
  const tcpHost = new RegExp(guard[1], "i");
  // The exact value libpq received on 18 Dec, plus other values it reads as local sockets or that a first-"@" split yields.
  for (const bad of [`@${POOLER}`, "/var/run/postgresql", `ss@${POOLER}`, "", "-host", `${POOLER}:5432`]) assert.ok(!tcpHost.test(bad), `rejects ${JSON.stringify(bad)}`);
  for (const password of passwords) assert.ok(tcpHost.test(parseConnectionString(uri(password)).host), `parsed host accepted for ${JSON.stringify(password)}`);
  assert.ok(tcpHost.test("db.ravweavcfrpiykfgtmbf.supabase.co"));
  const invoke = ps.slice(ps.indexOf("function Invoke-Psql"));
  assert.ok(invoke.indexOf("Initialize-DevConnection") < invoke.indexOf("Assert-DevTarget") && invoke.indexOf("Assert-DevTarget") < invoke.indexOf("docker run"), "guard runs after parsing and before docker");
  const assertFn = ps.slice(ps.indexOf("function Assert-DevTarget"), ps.indexOf("function Invoke-Psql"));
  assert.match(assertFn, /-ceq "postgres\.\$ProjectRef"/);
  assert.match(assertFn, /-ceq "db\.\$ProjectRef\.supabase\.co"/);
  assert.doesNotMatch(assertFn, /Write-Host/, "guard never prints connection values");
});

test("a network failure keeps the session credentials; only a rejected user or password asks again", () => {
  const ps = read("scripts/engine/deploy-engine-dev.ps1");
  const block = ps.slice(ps.indexOf("if ($code -eq 2) {"), ps.indexOf("if ($code -ne 0)"));
  const auth = /\$out -match '([^']+)'/.exec(block);
  assert.ok(auth, "credentials are cleared only on an authentication match");
  const rejected = new RegExp(auth[1]);
  assert.ok(rejected.test(`psql: error: connection to server at "${POOLER}" (1.2.3.4), port 5432 failed: FATAL:  password authentication failed for user "${USER}"`));
  assert.ok(rejected.test("FATAL:  Tenant or user not found"));
  assert.ok(!rejected.test(`psql: error: connection to server on socket "@${POOLER}/.s.PGSQL.5432" failed: Connection refused`));
  assert.ok(!rejected.test(`psql: error: could not translate host name "${POOLER}" to address: Name does not resolve`));
  assert.equal(block.match(/Clear-DevCredentials/g).length, 1, "one clearing path");
  assert.ok(block.indexOf("Clear-DevCredentials") < block.lastIndexOf("throw 'Could not reach"), "network path does not clear");
  assert.match(ps, /psql -X -v ON_ERROR_STOP=1 -f "\/sql\/\$name" 2>&1/, "psql messages are captured for classification");
});

const psqlAvailable = spawnSync("psql", ["--version"]).status === 0;
const nativePsqlSkip = nativeSkip || (psqlAvailable ? false : "psql binary not on PATH");

test("root cause reproduced on a real server: raw URI fails, discrete variables connect with the same password", { skip: nativePsqlSkip, timeout: 60000 }, async () => {
  const native = await startNative();
  try {
    const admin = await native.connect();
    const { host, port } = admin;
    // The exact failure seen on 18 Dec: a password ending in "@" makes libpq use the abstract socket "@<host>".
    const failing = "Secret@";
    const complex = "Secret@123:/#?%zz@";
    await admin.query(`CREATE ROLE deploy_probe LOGIN PASSWORD '${failing}'`);
    await admin.query(`CREATE ROLE deploy_probe2 LOGIN PASSWORD '${complex.replace(/'/g, "''")}'`);
    const raw = spawnSync("psql", [`postgresql://deploy_probe:${failing}@${host}:${port}/postgres`, "-X", "-c", "select 1"], { encoding: "utf8", env: { ...process.env, PGCONNECT_TIMEOUT: "3" } });
    assert.notEqual(raw.status, 0, "the old approach cannot connect");
    assert.match(raw.stderr, new RegExp(`socket "@${host.replace(/\./g, "\\.")}`), raw.stderr);
    let env;
    for (const [role, password] of [["deploy_probe", failing], ["deploy_probe2", complex]]) {
      const parsed = parseConnectionString(`postgresql://${role}:${password}@${host}:${port}/postgres`);
      env = { ...process.env, PGHOST: parsed.host, PGPORT: String(parsed.port), PGUSER: parsed.user, PGDATABASE: parsed.database, PGPASSWORD: parsed.password, PGCONNECT_TIMEOUT: "3" };
      assert.equal(execFileSync("psql", ["-X", "-At", "-c", "select current_user"], { env, encoding: "utf8" }).trim(), role);
    }
    const wrong = spawnSync("psql", ["-X", "-c", "select 1"], { env: { ...env, PGPASSWORD: "wrong" }, encoding: "utf8" });
    assert.notEqual(wrong.status, 0, "authentication is really enforced");
  } finally { await native.stop(); }
});

test("preflight is read-only and reports the Engine state through psql variables", { skip: nativePsqlSkip, timeout: 90000 }, async () => {
  const db = await startEngineDb({ applyEngine: false });
  try {
    const { host, port, user, password } = db.admin;
    const env = { ...process.env, PGHOST: host, PGPORT: String(port), PGUSER: user, PGPASSWORD: password, PGDATABASE: "postgres" };
    const run = () => spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-f", "supabase/verification/engine_foundation_dev_preflight.sql"], { env, encoding: "utf8", cwd: new URL("..", import.meta.url) });
    const before = run();
    assert.equal(before.status, 0, before.stderr);
    assert.match(before.stdout, /^ENGINE_NOT_APPLIED$/m);
    assert.equal((await db.admin.query("SELECT to_regnamespace('engine') s")).rows[0].s, null, "preflight changed nothing");
    await db.admin.query(composeEngineDevApply().replace(/^\\set .*$/gm, ""));
    const after = run();
    assert.equal(after.status, 0, after.stderr);
    assert.match(after.stdout, /^ENGINE_ALREADY_APPLIED$/m);
  } finally { await db.stop(); }
  const bare = await startEngineDb({ applyEngine: false, prerequisites: false });
  try {
    const { host, port, user, password } = bare.admin;
    const result = spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-f", "supabase/verification/engine_foundation_dev_preflight.sql"],
      { env: { ...process.env, PGHOST: host, PGPORT: String(port), PGUSER: user, PGPASSWORD: password, PGDATABASE: "postgres" }, encoding: "utf8", cwd: new URL("..", import.meta.url) });
    assert.equal(result.status, 3, "stops on missing prerequisites");
    assert.match(result.stderr, /prerequisites missing/);
  } finally { await bare.stop(); }
});
