import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluateReleaseState } from "../scripts/release-guard/core.mjs";

const existing = readFileSync("tests/releaseGovernanceGuard.test.mjs", "utf8");

test("release guard must validate every required migration, not only index zero", () => {
  const core = readFileSync("scripts/release-guard/core.mjs", "utf8");
  const runner = readFileSync("scripts/release-guard/validate-development.mjs", "utf8");

  assert.doesNotMatch(core, /requiredMigrations\s*\[\s*0\s*\]/);
  assert.doesNotMatch(runner, /requiredMigrations\s*\[\s*0\s*\]/);

  assert.match(core, /requiredMigrations/);
  assert.match(runner, /requiredMigrations/);
});

test("existing release governance regression suite remains available", () => {
  assert.match(existing, /missing migration evidence blocks release/);
  assert.equal(typeof evaluateReleaseState, "function");
});
test("second required migration without evidence blocks release", () => {
  const source = readFileSync("tests/releaseGovernanceGuard.test.mjs", "utf8");
  const start = source.indexOf("function baseState() {");
  const end = source.indexOf("\nfunction checkById(", start);

  assert.ok(start >= 0 && end > start, "Existing fixture must be present");

  const fixtureSource = source.slice(start, end);
  const makeState = new Function(
    "developmentRef",
    "productionRef",
    "migrationPath",
    "migrationHash",
    fixtureSource + "\nreturn baseState();"
  );

  const state = makeState(
    "ravweavcfrpiykfgtmbf",
    "seseeabxmnsrhghthemd",
    "supabase/migrations/20261019010000_screen_otp_public_signing.sql",
    "migration-sha"
  );

  const secondPath =
    "supabase/migrations/20261122010000_otp_onboarding_one_time_redemption.sql";

  state.policy.requiredMigrations.push({
    path: secondPath,
    sha256: "second-migration-hash"
  });

  state.localMigrationSha256s = {
    [state.policy.requiredMigrations[0].path]: "migration-sha",
    [secondPath]: "second-migration-hash"
  };

  const result = evaluateReleaseState(state);
  const migrationCheck = result.checks.find(
    (item) => item.id === "migration_evidence"
  );

  assert.equal(migrationCheck?.status, "BLOCKED");
  assert.notEqual(result.overall, "PASS");
  assert.ok(
    migrationCheck.evidence.failures.some(
      (failure) => failure.includes(secondPath)
    )
  );
});