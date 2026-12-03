import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const root = process.cwd();
const p04RollbackPath = path.join(
  root,
  "supabase/rollbacks/20261125042000_workspace_access_deny_by_default.rollback.sql",
);
const p05RollbackPath = path.join(
  root,
  "supabase/rollbacks/20261125040000_atomic_workspace_campaign_history.rollback.sql",
);

test("P04 rollback restores only the legacy service writer and published public read path", async () => {
  const sql = await readFile(p04RollbackPath, "utf8");

  assert.match(sql, /grant\s+select,\s*insert,\s*update,\s*delete\s+on\s+table\s+public\.voiceup_workspaces\s+to\s+service_role/i);
  assert.match(sql, /grant\s+select\s+on\s+table\s+public\.voiceup_public_campaign_index\s+to\s+anon,\s*authenticated/i);
  assert.doesNotMatch(sql, /grant\s+[^;]*\bon\s+table\s+public\.voiceup_workspaces\s+to\s+(?:anon|authenticated)\b/i);
  assert.doesNotMatch(sql, /\b(?:delete\s+from|truncate)\b/i);
});

test("P05 rollback removes execution entry points but retains data and recovery evidence", async () => {
  const sql = await readFile(p05RollbackPath, "utf8");

  assert.match(sql, /revoke[\s\S]+voiceup_commit_workspace_state_v2/i);
  assert.match(sql, /drop\s+function[\s\S]+voiceup_commit_workspace_state_v2/i);
  assert.match(sql, /voiceup_campaign_configuration_history/i);
  assert.match(sql, /voiceup_campaign_identity_registry/i);
  assert.doesNotMatch(sql, /drop\s+table[\s\S]+voiceup_campaign_configuration_history/i);
  assert.doesNotMatch(sql, /drop\s+table[\s\S]+voiceup_campaign_identity_registry/i);
  assert.doesNotMatch(sql, /\b(?:delete\s+from|truncate)\b/i);
});
