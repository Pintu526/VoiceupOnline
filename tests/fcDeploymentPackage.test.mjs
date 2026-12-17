import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const manifest = JSON.parse(read("supabase/verification/participant_services_package_versions.json"));
const migrations = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((f) => /^\d+_.+\.sql$/.test(f));

test("package manifest: Development project only, every file exists, versions are unique across ALL migrations", () => {
  assert.equal(manifest.project, "ravweavcfrpiykfgtmbf");
  assert.equal(manifest.migrations.length, 5);
  for (const m of [...manifest.migrations, ...manifest.baselineApplied]) assert.ok(migrations.includes(m.file), m.file);
  assert.equal(manifest.baselineApplied.length, 7);
  assert.deepEqual(manifest.migrations.map((m) => m.version), ["20261216090000", "20261216100000", "20261216110000", "20261217010000", "20261217020000"], "only outstanding migrations are in the package");
  assert.ok(!manifest.migrations.some((m) => manifest.baselineApplied.some((b) => b.version === m.version)), "no applied migration is replayed");
  const versions = migrations.map((f) => f.split("_")[0]);
  assert.equal(new Set(versions).size, versions.length, "no two migrations share a version");
  assert.deepEqual(manifest.migrations.map((m) => m.version), [...manifest.migrations.map((m) => m.version)].sort());
  assert.ok(!manifest.migrations.some((m) => ["20261216065000", "20261216080000"].includes(m.version)));
  assert.ok(!manifest.migrations.some((m) => ["20261216060000", "20261216070000"].includes(m.version)), "other authors' migrations are not in the package");
  assert.ok(migrations.includes("20261216070000_campaign_media_management_authorization.sql"), "already-executed migration untouched");
});

test("ledger reconciliation lists every local migration and separates package from other authors", () => {
  const sql = read("supabase/verification/participant_services_dev_ledger_reconciliation.sql");
  for (const f of migrations) assert.ok(sql.includes(`'${f.split("_")[0]}'`), `${f} listed`);
  for (const m of manifest.migrations) assert.match(sql, new RegExp(`'${m.version}', '[a-z0-9_]+', true, false`));
  for (const m of manifest.baselineApplied) assert.match(sql, new RegExp(`'${m.version}', '[a-z0-9_]+', false, true`));
  assert.match(sql, /'20261216070000', 'campaign_media_management_authorization', false/);
  assert.match(sql, /supabase_migrations\.schema_migrations/);
  assert.match(sql, /NAME_DRIFT/);
  assert.doesNotMatch(sql, /\bINSERT INTO\b|\bDROP\b|\bALTER TABLE\b|\bDELETE FROM\b/, "read-only");
});

test("deployment script is Development-only, guards the push plan and keeps secrets out of files and URLs", () => {
  const ps = read("scripts/deploy-participant-services-dev.ps1");
  assert.match(ps, /\$ProjectRef = 'ravweavcfrpiykfgtmbf'/);
  assert.match(ps, /voiceup-staging\.pages\.dev/);
  assert.doesNotMatch(ps, /voiceup\.live/);
  assert.match(ps, /Refusing: the plan includes migrations outside this package/);
  assert.match(ps, /APPLY-DEV/);
  assert.match(ps, /participant_services_dev_incremental_verification\.sql/, "Verify uses the incremental (baseline-guarded) verification");
  assert.doesNotMatch(ps, /participant_services_dev_rollback_verification\.sql/, "full fresh-install verification is not run against the deployed baseline");
  assert.match(ps, /pending_in_package = 5/);
  assert.match(ps, /DEV_DB_URL does not mention/);
  assert.match(ps, /Read-Host[^\n]*-AsSecureString/);
  assert.doesNotMatch(ps, /eyJ[A-Za-z0-9_-]{20,}|postgres(ql)?:\/\/[^\s'"$]+:[^\s'"$@]+@/);
  assert.doesNotMatch(ps, /db reset|migration repair|--force/i, "no reset, no ledger edits");
  assert.match(ps, /functions deploy voiceup-participant-delivery-worker[^\n]*--no-verify-jwt/);
  assert.match(ps, /functions deploy voiceup-field-collection[^\n]*--project-ref \$ProjectRef/);
});
