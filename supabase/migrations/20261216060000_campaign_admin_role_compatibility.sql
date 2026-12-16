-- Preserve explicit campaign assignment for dual-role administrators.
-- Workspace administrator status alone does not authorize access.

create or replace function public.voiceup_is_exact_campaign_admin(
  target_workspace_id text,
  target_campaign_id text,
  target_campaign_slug text,
  target_user_id uuid default auth.uid()
)
returns boolean
language sql
security definer
set search_path = public, auth, pg_temp
stable
as $$
  select target_user_id is not null and exists (
    select 1
    from public.workspace_resource_members assignment
    join public.voiceup_workspace_members member
      on member.workspace_id = assignment.workspace_id
     and member.user_id = assignment.user_id
    where assignment.workspace_id = target_workspace_id
      and assignment.user_id = target_user_id
      and assignment.application_key = 'voiceup'
      and assignment.role = 'campaign_admin'
      and assignment.resource_type = 'campaign'
      and assignment.resource_id = target_campaign_id
      and lower(btrim(coalesce(assignment.resource_slug, ''))) = lower(btrim(target_campaign_slug))
      and assignment.active
      and assignment.revoked_at is null
      and member.active
      and member.role in ('campaign_admin', 'workspace_admin')
  );
$$;
