import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const runnerPath = path.join(
  process.cwd(),
  "release-packages/p0-dev-readiness-20261126/certification/run-dev-certification.ps1",
);
const concurrentBPath = path.join(
  process.cwd(),
  "release-packages/p0-dev-readiness-20261126/certification/04_concurrent_claim_b.sql",
);

test("P0 certification runner is exact-DEV and supports the authenticated linked transport", async () => {
  const runner = await readFile(runnerPath, "utf8");

  assert.match(runner, /expectedProjectRef\s*=\s*'ravweavcfrpiykfgtmbf'/);
  assert.match(runner, /linkedRef\s+-cne\s+\$expectedProjectRef/);
  assert.match(runner, /\$supabase\.Source\s+db\s+query\s+--linked\s+--file/);
  assert.doesNotMatch(runner, /\bdb\s+push\b/i);
  assert.doesNotMatch(runner, /seseeabxmnsrhghthemd/i);
});

test("linked fallback still exercises two real concurrent PostgreSQL sessions and rollback markers", async () => {
  const runner = await readFile(runnerPath, "utf8");
  const concurrentB = await readFile(concurrentBPath, "utf8");

  assert.match(runner, /Start-Process\s+@startArguments/);
  assert.match(runner, /Invoke-CertificationSql\s+'04_concurrent_claim_b\.sql'/);
  assert.match(runner, /Replace\('select pg_sleep\(8\);', 'select pg_sleep\(15\);'\)/);
  assert.match(runner, /P0_SESSION_A_ROLLED_BACK/);
  assert.match(concurrentB, /P0_SESSION_B_SERIALIZED_AND_ROLLED_BACK/);
});

test("contained mode excludes the scoped service-role release gate", async () => {
  const runner = await readFile(runnerPath, "utf8");

  assert.match(runner, /\[switch\]\$Contained/);
  assert.match(runner, /if \(-not \$Contained\) \{\s*Invoke-CertificationSql '05_service_role_runtime\.sql'/);
  assert.match(runner, /Contained -and \$OnlyServiceRoleRuntime/);
});
