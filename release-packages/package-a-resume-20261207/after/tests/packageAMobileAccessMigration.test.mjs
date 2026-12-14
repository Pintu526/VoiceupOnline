import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const original = readFileSync(new URL("../supabase/migrations/20261029010000_account_access_manifest_and_supporter_dashboard.sql", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20261207030000_package_a_mobile_account_access.sql", import.meta.url), "utf8");

test("forward access migration targets the installed guards exactly once and retains owner predicates", () => {
  const guards = [
    "if not found or v_actor_email = '' or v_email_confirmed_at is null then",
    "if not found or v_email_confirmed_at is null then",
    "'user', jsonb_build_object('id', v_actor_id, 'email', v_actor_email),"
  ];
  for (const guard of guards) {
    assert.equal(original.split(guard).length - 1, 1);
    assert.equal(migration.includes(guard), true);
  }
  const patched = original.replace(guards[0], "if not found or not public.voiceup_has_confirmed_login_identifier(v_actor_id) then")
    .replace(guards[1], "if not found or not public.voiceup_has_confirmed_login_identifier(v_actor_id) then");
  assert.equal(patched.includes("account.auth_user_id = v_actor_id"), true);
  assert.equal(patched.includes("account.id = p_account_id"), true);
  assert.equal(patched.includes("assignment.user_id = v_actor_id"), true);
  assert.equal(patched.includes("and member.active"), true);
  assert.match(migration, /raise exception 'Package A .*guard changed/);
});

test("historical identity bridge copies only established owner mappings without mutation of benefits", () => {
  assert.match(migration, /from public\.voiceup_supporter_accounts ownership/);
  assert.match(migration, /account\.auth_user_id = ownership\.auth_user_id/);
  assert.match(migration, /workspace\.id = ownership\.workspace_id/);
  assert.match(migration, /item ->> 'id' = ownership\.campaign_id/);
  assert.match(migration, /account\.auth_user_id <> ownership\.auth_user_id/);
  assert.doesNotMatch(migration, /\b(?:update|delete from|truncate|drop table)\s+public\.(?:voiceup_supporter_accounts|voiceup_workspaces|voiceup_gp_|voiceup_supporter_benefit)/i);
  assert.doesNotMatch(migration, /grant\s+(?:insert|update|delete|all)\b/i);
});
