import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(
  new URL("../supabase/migrations/20261210101200_campaignos_delegated_service_boundary.sql", import.meta.url),
  "utf8"
);

test("CP2 authorized writer explicitly denies unauthorized workspace roles", () => {
  const body = sql.split(
    "create function public.voiceup_cp2_commit_authorized_workspace("
  )[1];

  assert.ok(body);

  const member = body.split(
    "elsif p_authorization_route='workspace_member' then"
  )[1];

  assert.ok(member);

  assert.match(member,
    /if actual_role is null or actual_role not in \('workspace_admin','campaign_admin'\) then\s+raise exception using errcode='42501',message='cp2_actor_write_role_forbidden'/i
  );

  assert.match(member,
    /if actual_role='campaign_admin' then\s+perform public\.voiceup_cp2_validate_delegated_actor_write/i
  );
});