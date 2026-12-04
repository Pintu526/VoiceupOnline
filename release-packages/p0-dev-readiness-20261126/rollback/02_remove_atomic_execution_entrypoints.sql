-- Controlled source rollback for 20261125040000_atomic_workspace_campaign_history.sql.
-- Close writes, restore the reviewed P04 legacy server privilege, and deploy the
-- verified legacy Edge callers before this execution-path rollback. History rows
-- are intentionally retained for recovery evidence.
begin;

revoke execute on function public.voiceup_commit_workspace_state_v2(
  text, timestamptz, jsonb, jsonb, jsonb, boolean, uuid, text
) from service_role;
revoke execute on function public.voiceup_recover_campaign_configuration_v1(
  text, text, bigint, timestamptz, jsonb, uuid
) from service_role;

drop function if exists public.voiceup_recover_campaign_configuration_v1(
  text, text, bigint, timestamptz, jsonb, uuid
);
drop function if exists public.voiceup_commit_workspace_state_v2(
  text, timestamptz, jsonb, jsonb, jsonb, boolean, uuid, text
);
drop trigger if exists voiceup_sync_public_campaign_index_v1_trigger
  on public.voiceup_workspaces;
drop function if exists public.voiceup_sync_public_campaign_index_v1();
drop function if exists public.voiceup_sanitize_public_organization_v1(jsonb);
drop function if exists public.voiceup_sanitize_public_campaign_v1(jsonb);
drop function if exists public.voiceup_sanitize_campaign_history_v1(jsonb);

-- Preserve all recovery evidence and concurrency-safe ownership claims. These
-- tables/indexes are intentionally retained so rollback cannot reintroduce a
-- cross-workspace identity race or destroy configuration history.
-- Retained:
--   public.voiceup_campaign_configuration_history
--   public.voiceup_campaign_identity_registry
--   voiceup_public_campaign_published_slug_uidx
--   voiceup_public_campaign_published_normalized_slug_uidx
commit;
