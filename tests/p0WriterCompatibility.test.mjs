import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const root = process.cwd();

async function filesBelow(relative, suffix) {
  const base = path.join(root, relative);
  const output = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.name.endsWith(suffix)) output.push(absolute);
    }
  }
  await walk(base);
  return output;
}

function protectedTableMutationStatements(source) {
  return source
    .split(";")
    .filter((statement) => /\.from\(\s*["']voiceup_(?:workspaces|public_campaign_index)["']\s*\)/i.test(statement))
    .filter((statement) => /\.(?:insert|update|upsert|delete)\s*\(/i.test(statement));
}

test("Edge and browser sources do not directly mutate protected workspace tables", async () => {
  const files = [
    ...(await filesBelow("supabase/functions", ".ts")),
    ...(await filesBelow("src", ".ts")),
    ...(await filesBelow("src", ".tsx")),
  ];
  const violations = [];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    if (protectedTableMutationStatements(source).length > 0) {
      violations.push(path.relative(root, file));
    }
  }

  assert.deepEqual(violations, []);
});

test("all protected workspace writes route through the atomic SECURITY DEFINER RPC", async () => {
  const shared = await readFile(
    path.join(root, "supabase/functions/_shared/voiceup.ts"),
    "utf8",
  );
  assert.match(shared, /rpc\(\s*input\.authorization\s*\?\s*"voiceup_cp2_commit_authorized_workspace"\s*:\s*"voiceup_commit_workspace_state_v2"/);

  const cp2 = await readFile(
    path.join(root, "supabase/migrations/20261210101200_campaignos_delegated_service_boundary.sql"),
    "utf8",
  );

  assert.match(cp2, /rename to voiceup_cp2_commit_workspace_core/i);
  assert.match(cp2, /revoke all on function public\.voiceup_cp2_commit_workspace_core[^;]+from public,anon,authenticated,service_role/i);

  for (const name of [
    "voiceup_commit_workspace_state_v2",
    "voiceup_cp2_commit_authorized_workspace",
  ]) {
    const body = cp2.split(`create function public.${name}(`)[1]?.split("end; $$;")[0];
    assert.ok(body, name);
    assert.match(body, /returns jsonb language plpgsql security definer/i);
    assert.match(body, /return public\.voiceup_cp2_commit_workspace_core\(/i);
  }

  assert.match(cp2, /grant execute on function public\.voiceup_cp2_commit_authorized_workspace[^;]+to service_role/i);
  assert.match(cp2, /revoke all on function public\.voiceup_cp2_commit_authorized_workspace[^;]+from public,anon,authenticated/i);

  for (const relative of [
    "supabase/functions/voiceup-workspace-state/index.ts",
    "supabase/functions/voiceup-trial-onboarding/index.ts",
    "supabase/functions/voiceup-campaign-location-shadow/index.ts",
  ]) {
    const source = await readFile(path.join(root, relative), "utf8");
    assert.deepEqual(protectedTableMutationStatements(source), [], relative);
  }
});

test("P04 denies direct mutation while the P05 RPC remains executable by service_role", async () => {
  const p04 = await readFile(
    path.join(root, "supabase/migrations/20261125042000_workspace_access_deny_by_default.sql"),
    "utf8",
  );
  const p05 = await readFile(
    path.join(root, "supabase/migrations/20261125041000_p05_independent_review_corrections.sql"),
    "utf8",
  );

  assert.match(p04, /revoke\s+all(?:\s+privileges)?\s+on\s+table\s+public\.voiceup_workspaces\s+from\s+service_role/i);
  assert.match(p04, /grant\s+select\s+on\s+table\s+public\.voiceup_workspaces\s+to\s+service_role/i);
  assert.match(p04, /revoke\s+all(?:\s+privileges)?\s+on\s+table\s+public\.voiceup_public_campaign_index\s+from\s+service_role/i);
  assert.match(p04, /grant\s+select\s+on\s+table\s+public\.voiceup_public_campaign_index\s+to\s+service_role/i);

  assert.match(p05, /security\s+definer/i);
  assert.match(p05, /grant\s+execute\s+on\s+function\s+public\.voiceup_commit_workspace_state_v2[\s\S]*?to\s+service_role/i);
  assert.match(p05, /insert\s+into\s+public\.voiceup_workspaces[\s\S]*?returning/i);
  assert.match(p05, /update\s+public\.voiceup_workspaces[\s\S]*?returning/i);
  assert.match(p05, /create\s+trigger\s+voiceup_sync_public_campaign_index_v1_trigger/i);
  assert.match(p05, /create\s+or\s+replace\s+function\s+public\.voiceup_sync_public_campaign_index_v1\(\)[\s\S]*?security\s+definer/i);
});

test("identity ownership is global, NULL-safe, and supports atomic workspace creation", async () => {
  const p05 = await readFile(
    path.join(root, "supabase/migrations/20261125041000_p05_independent_review_corrections.sql"),
    "utf8",
  );
  assert.match(p05, /voiceup_campaign_identity_registry/i);
  assert.match(p05, /normalized_slug\s+text\s+not\s+null\s+unique|unique\s*\(\s*normalized_slug\s*\)/i);
  assert.match(p05, /is\s+distinct\s+from/i);
  assert.match(p05, /deferrable\s+initially\s+deferred/i);
});
