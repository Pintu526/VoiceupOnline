-- Emergency compatibility rollback for 20261125042000_workspace_access_deny_by_default.sql.
-- This deliberately does NOT restore direct access to private voiceup_workspaces JSON.
-- Apply only after confirming a legacy public-index browser dependency and recording approval.
begin;

-- Restore only the service-role mutation surface required by a previously
-- verified legacy Edge bundle. Browser roles never regain private workspace access.
grant select, insert, update, delete on table public.voiceup_workspaces to service_role;
grant select, insert, update, delete on table public.voiceup_public_campaign_index to service_role;

grant select on table public.voiceup_public_campaign_index to anon, authenticated;

drop policy if exists "Anonymous reads public campaign index" on public.voiceup_public_campaign_index;
create policy "Anonymous reads public campaign index"
  on public.voiceup_public_campaign_index
  for select to anon
  using (status = 'Published');

drop policy if exists "Authenticated reads public campaign index" on public.voiceup_public_campaign_index;
create policy "Authenticated reads public campaign index"
  on public.voiceup_public_campaign_index
  for select to authenticated
  using (status = 'Published');

do $$
begin
  if has_table_privilege('anon', 'public.voiceup_workspaces', 'SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('authenticated', 'public.voiceup_workspaces', 'SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('anon', 'public.voiceup_public_campaign_index', 'INSERT,UPDATE,DELETE')
     or has_table_privilege('authenticated', 'public.voiceup_public_campaign_index', 'INSERT,UPDATE,DELETE') then
    raise exception using message = 'p04_rollback_private_workspace_privilege_detected';
  end if;
  if not has_table_privilege('service_role', 'public.voiceup_workspaces', 'SELECT,INSERT,UPDATE,DELETE')
     or not has_table_privilege('service_role', 'public.voiceup_public_campaign_index', 'SELECT,INSERT,UPDATE,DELETE')
     or not has_table_privilege('anon', 'public.voiceup_public_campaign_index', 'SELECT')
     or not has_table_privilege('authenticated', 'public.voiceup_public_campaign_index', 'SELECT') then
    raise exception using message = 'p04_rollback_required_compatibility_privilege_missing';
  end if;
  if exists (
    select 1 from pg_policies policy
    where policy.schemaname = 'public'
      and policy.tablename = 'voiceup_workspaces'
      and policy.permissive = 'PERMISSIVE'
      and policy.roles && array['public', 'anon', 'authenticated']::name[]
  ) then
    raise exception using message = 'p04_rollback_private_workspace_policy_detected';
  end if;
end
$$;

commit;
