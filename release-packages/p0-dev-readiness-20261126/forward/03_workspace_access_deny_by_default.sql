-- P04: final rollout step; deny direct browser access to private workspace JSON and mutable public projections.
-- Prepared for the authorized VoiceUp DEV project. Do not apply with unrestricted db push.
begin;

do $$
begin
  if to_regclass('public.voiceup_workspaces') is null then
    raise exception 'p04 prerequisite failed: public.voiceup_workspaces is missing';
  end if;
  if to_regclass('public.voiceup_public_campaign_index') is null then
    raise exception 'p04 prerequisite failed: public.voiceup_public_campaign_index is missing';
  end if;
  if to_regprocedure('public.voiceup_p0_workspace_guard()') is null then
    raise exception 'p04 prerequisite failed: P01 workspace guard is missing';
  end if;
end
$$;

alter table public.voiceup_workspaces enable row level security;
alter table public.voiceup_public_campaign_index enable row level security;

-- All private workspace reads and writes now use an authorized Edge transport.
drop policy if exists "Voiceup public read workspace" on public.voiceup_workspaces;
drop policy if exists "Voiceup public insert workspace" on public.voiceup_workspaces;
drop policy if exists "Voiceup public update workspace" on public.voiceup_workspaces;
drop policy if exists "Voiceup members read workspace" on public.voiceup_workspaces;
drop policy if exists "Voiceup members update workspace" on public.voiceup_workspaces;
drop policy if exists "Voiceup platform creates workspace" on public.voiceup_workspaces;

revoke all privileges on table public.voiceup_workspaces from public, anon, authenticated;
revoke all privileges on table public.voiceup_workspaces from service_role;
grant select on table public.voiceup_workspaces to service_role;

-- Public pages use voiceup-public-campaign, which exposes a sanitized projection.
-- The projection table itself is not a browser mutation or query surface.
drop policy if exists "Anonymous reads public campaign index" on public.voiceup_public_campaign_index;
drop policy if exists "Authenticated reads public campaign index" on public.voiceup_public_campaign_index;
revoke all privileges on table public.voiceup_public_campaign_index from public, anon, authenticated;
revoke all privileges on table public.voiceup_public_campaign_index from service_role;
grant select on table public.voiceup_public_campaign_index to service_role;

-- has_table_privilege evaluates effective privileges, including role inheritance.
-- Abort instead of committing a misleading deny-by-default migration if any
-- browser role still inherits access through another grant or membership.
do $$
begin
  if has_table_privilege('anon', 'public.voiceup_workspaces', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('authenticated', 'public.voiceup_workspaces', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('anon', 'public.voiceup_public_campaign_index', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('authenticated', 'public.voiceup_public_campaign_index', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception using message = 'p04_effective_browser_privilege_remains';
  end if;

  if not has_table_privilege('service_role', 'public.voiceup_workspaces', 'SELECT')
     or has_table_privilege('service_role', 'public.voiceup_workspaces', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or not has_table_privilege('service_role', 'public.voiceup_public_campaign_index', 'SELECT')
     or has_table_privilege('service_role', 'public.voiceup_public_campaign_index', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception using message = 'p04_required_service_role_privilege_missing';
  end if;

  if exists (
    select 1
    from pg_policies policy
    where policy.schemaname = 'public'
      and policy.tablename in ('voiceup_workspaces', 'voiceup_public_campaign_index')
      and policy.permissive = 'PERMISSIVE'
      and policy.roles && array['public', 'anon', 'authenticated']::name[]
  ) then
    raise exception using message = 'p04_permissive_browser_policy_remains';
  end if;
end
$$;

comment on table public.voiceup_workspaces is
  'Private tenant workspace state. Browser access is denied; authorized Edge transports only.';
comment on table public.voiceup_public_campaign_index is
  'Sanitized public projection maintained by service-role atomic persistence; browser table access denied.';

commit;
