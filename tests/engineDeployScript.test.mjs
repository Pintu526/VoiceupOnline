// Development deployment of the Engine foundation: static guards always; real application of the composed transaction,
// refusal paths and the smoke script on native PostgreSQL when NATIVE_PG_DIR is set.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { composeEngineDevApply, composeEngineDevForward, ENGINE_DEV_FORWARD, ENGINE_DEV_MIGRATIONS } from "../scripts/engine/compose-engine-dev-apply.mjs";
import { ENGINE_FORWARD_MIGRATIONS } from "./support/engineDb.mjs";
import { nativeSkip } from "./support/nativePg.mjs";
import { startEngineDb } from "./support/engineDb.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
// SHA-256 of 20261219010000 and 20261219010100 as reviewed on 18 Dec 2026. Changing a historical migration fails here;
// corrections go into a new forward migration.
const FOUNDATION_TABLES = [...read("supabase/migrations/20261219010000_engine_platform_foundation.sql").matchAll(/create table engine\.([a-z_]+)/g)].map((m) => m[1]);
// Forward migrations as submitted for independent review on 21 Dec 2026; after hosted application they are historical too.
const FORWARD_SHA256 = {
  "20261221090000": "24975fdf88b93a3329b379d1b114c82c2e85a285e82b2270a42f29410545b379",
  "20261221110000": "2c84b4499462f7bc62daf6266d63027b548753fb61254ccbd2d3df6be005b7be",
  "20261221130000": "324fa392668729d1dc4fc333fbe1227ec1acf5fc0af668272db327abb62c7906",
  "20261222010000": "510360b66a5b98adaf4e9c43599112b8c33785c6136413c47ef88cc28a12c7a4",
  "20261222030000": "e07a42866495a2de37388a44e28c5f429489c81ba598b906a2d3a2d325e47e84",
  "20261222110000": "fbd8d140130ffaef922b1ca01c677c9a0ee98af7d9434df7549b0acc14825a22",
  "20261222130000": "f6937de7c78dc2828c0716ebd982ff4b2c98bca3f5d4b8828c6dc21c34faae58"
};
const HISTORICAL_SHA256 = ["be1ba56dcb321c25f8fd1e01984ecd48e69d8f1b231a42b64d371a7aca5baff7", "c39b61508907fe3902ef9225573754191d2e65ec7ace887fc3c15983e1f6438f"];
const forClient = (sql) => sql.replace(/^\\set .*$/gm, "");

test("deployment script is Development-only, never pushes other migrations and keeps secrets out of files", () => {
  const ps = read("scripts/engine/deploy-engine-dev.ps1");
  assert.match(ps, /\$ProjectRef = 'ravweavcfrpiykfgtmbf'/);
  assert.match(ps, /node scripts\/engine\/dev-connection\.mjs/);
  assert.doesNotMatch(ps, /Invoke-Supabase\s+db\s+push|voiceup\.live|seseeabxmnsrhghthemd/);
  assert.match(ps, /APPLY-ENGINE-DEV/);
  assert.match(ps, /Read-Host [^\n]*-AsSecureString/);
  assert.doesNotMatch(ps, /Set-Content[^\n]*DEV_DB_URL|SUPABASE_ACCESS_TOKEN\s*=\s*'/);
  for (const m of ENGINE_DEV_MIGRATIONS) assert.ok(existsSync(new URL(`../supabase/migrations/${m.version}_${m.name}.sql`, import.meta.url)), m.name);
  const sql = composeEngineDevApply();
  assert.equal(sql.match(/^\s*begin;\s*$/gim).length, 1, "one transaction");
  assert.equal(sql.match(/^\s*commit;\s*$/gim).length, 1, "one transaction");
  assert.ok(sql.indexOf("$guard$") < sql.indexOf("create schema if not exists engine"), "guards run before any change");
  const smoke = read("supabase/verification/engine_foundation_dev_smoke.sql");
  assert.match(smoke.trim(), /rollback;$/);
  assert.doesNotMatch(smoke, /\binsert into\b|\bdrop\b|\balter table\b|\bdelete from\b/i);
});

test("forward migrations: one transaction each, foundation required, replay refused, historical migrations untouched", () => {
  assert.deepEqual(ENGINE_DEV_FORWARD.map((m) => `${m.version}_${m.name}`), ENGINE_FORWARD_MIGRATIONS, "deployment and tests apply the same list");
  const preflight = read("supabase/verification/engine_foundation_dev_preflight.sql");
  const smoke = read("supabase/verification/engine_foundation_dev_smoke.sql");
  for (const m of ENGINE_DEV_FORWARD) {
    assert.ok(existsSync(new URL(`../supabase/migrations/${m.version}_${m.name}.sql`, import.meta.url)), m.name);
    assert.ok(existsSync(new URL(`../supabase/rollbacks/${m.version}_${m.name}.rollback.sql`, import.meta.url)), `${m.name} rollback`);
    assert.match(preflight, new RegExp(`FORWARD_PENDING ${m.version}`), "preflight reports every forward migration");
    assert.match(smoke, new RegExp(m.version), "smoke verifies every forward migration");
    const sql = composeEngineDevForward(m.version);
    assert.equal(sql.match(/^\s*begin;\s*$/gim).length, 1, "one transaction");
    assert.equal(sql.match(/^\s*commit;\s*$/gim).length, 1, "one transaction");
    assert.ok(sql.indexOf("$guard$") < sql.indexOf("create or replace function"), "guards run before any change");
    assert.match(sql, new RegExp(`insert into supabase_migrations\\.schema_migrations \\(version, name\\) values \\('${m.version}'`));
    const mIdx = ENGINE_DEV_FORWARD.findIndex((f) => f.version === m.version);
    if (mIdx > 0) {
      const prior = ENGINE_DEV_FORWARD.slice(0, mIdx);
      for (const p of prior) assert.match(sql, new RegExp(`'${p.version}'`), `${m.version} guards predecessor ${p.version}`);
      assert.match(sql, /Required predecessor Engine migration\(s\) missing/, `${m.version} raises on missing predecessor`);
    }
    // A forward migration may add objects but never alters, drops, truncates or deletes from a table an earlier migration created.
    const body = read(`supabase/migrations/${m.version}_${m.name}.sql`);
    for (const table of FOUNDATION_TABLES) {
      assert.doesNotMatch(body, new RegExp(`\\b(alter table|drop table|truncate|delete from)\\s+(only\\s+)?engine\\.${table}\\b`, "i"), `${m.version} touches engine.${table}`);
    }
  }
  assert.ok(FOUNDATION_TABLES.length >= 11, "foundation tables parsed");
  assert.throws(() => composeEngineDevForward("20990101000000"), /Unknown Engine forward migration/);
  // Historical migrations are byte-for-byte what Development receives; their hashes are pinned here.
  const sha = (p) => createHash("sha256").update(readFileSync(new URL(`../supabase/migrations/${p}.sql`, import.meta.url))).digest("hex");
  assert.deepEqual(ENGINE_DEV_MIGRATIONS.map((m) => sha(`${m.version}_${m.name}`)), HISTORICAL_SHA256);
  assert.deepEqual(Object.fromEntries(ENGINE_DEV_FORWARD.map((m) => [m.version, sha(`${m.version}_${m.name}`)])), FORWARD_SHA256,
    "reviewed forward migrations unchanged; corrections go into a new forward migration");
});

test("composed transaction applies once, refuses replays and missing prerequisites; smoke passes", { skip: nativeSkip, timeout: 120000 }, async () => {
  const db = await startEngineDb({ applyEngine: false });
  try {
    await assert.rejects(db.admin.query(forClient(composeEngineDevForward(ENGINE_DEV_FORWARD[0].version))), /foundation is not applied/);
    await db.admin.query("ROLLBACK");
    await db.admin.query(forClient(composeEngineDevApply()));
    await assert.rejects(db.admin.query(forClient(composeEngineDevForward(ENGINE_DEV_FORWARD[ENGINE_DEV_FORWARD.length - 1].version))), /Required predecessor Engine migration/);
    await db.admin.query("ROLLBACK");
    for (const m of ENGINE_DEV_FORWARD) await db.admin.query(forClient(composeEngineDevForward(m.version)));
    await assert.rejects(db.admin.query(forClient(composeEngineDevForward(ENGINE_DEV_FORWARD[0].version))), /already recorded/);
    await db.admin.query("ROLLBACK");
    assert.deepEqual((await db.admin.query("SELECT version FROM supabase_migrations.schema_migrations ORDER BY 1")).rows.map((r) => r.version),
      [...ENGINE_DEV_MIGRATIONS, ...ENGINE_DEV_FORWARD].map((m) => m.version));
    await assert.rejects(db.admin.query(forClient(composeEngineDevApply())), /already recorded/);
    await db.admin.query("ROLLBACK"); // psql exits here (ON_ERROR_STOP); the test connection must end the failed transaction
    const notices = [];
    db.admin.on("notice", (n) => notices.push(n.message));
    await db.admin.query(forClient(read("supabase/verification/engine_foundation_dev_smoke.sql")));
    assert.ok(notices.length >= 6 && notices.every((n) => n.startsWith("PASS")), notices.join(" | "));
  } finally { await db.stop(); }
  const bare = await startEngineDb({ applyEngine: false, prerequisites: false });
  try {
    await assert.rejects(bare.admin.query(forClient(composeEngineDevApply())), /prerequisites missing/);
    await bare.admin.query("ROLLBACK");
    assert.equal((await bare.admin.query("SELECT to_regnamespace('engine') AS s")).rows[0].s, null, "nothing applied");
  } finally { await bare.stop(); }
});

test("Cloudflare Pages serves Engine deep links from the Engine shell; Vercel rewrites stay unchanged", () => {
  const redirects = read("public/_redirects").trim().split("\n");
  assert.deepEqual(redirects, ["/engine /engine-shell 200", "/engine/* /engine-shell 200"]);
  const vercel = JSON.parse(read("vercel.json"));
  assert.deepEqual(vercel.rewrites.slice(0, 2), [
    { source: "/engine", destination: "/engine-shell.html" },
    { source: "/engine/:path*", destination: "/engine-shell.html" }
  ]);
});
