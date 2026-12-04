-- P05: atomic workspace + public projection persistence and campaign-scoped recovery history.
-- Prepared only; requires explicit DEV authorization before application.
begin;

create table if not exists public.voiceup_campaign_configuration_history (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  version bigint not null,
  workspace_updated_at timestamptz not null,
  configuration jsonb not null,
  change_source text not null default 'workspace_save',
  actor_user_id uuid null,
  created_at timestamptz not null default now(),
  unique (workspace_id, campaign_id, version)
);

alter table public.voiceup_campaign_configuration_history enable row level security;
revoke all privileges on table public.voiceup_campaign_configuration_history from anon, authenticated;
grant select, insert on table public.voiceup_campaign_configuration_history to service_role;

do $$
declare duplicate_count integer;
begin
  select count(*) into duplicate_count
  from (
    select lower(slug)
    from public.voiceup_public_campaign_index
    where status = 'Published'
    group by lower(slug)
    having count(*) > 1
  ) duplicates;
  if duplicate_count > 0 then
    raise exception using message = 'p05_existing_published_slug_ambiguity';
  end if;
end
$$;

create unique index if not exists voiceup_public_campaign_published_slug_uidx
  on public.voiceup_public_campaign_index (lower(slug))
  where status = 'Published';

create or replace function public.voiceup_commit_workspace_state_v2(
  p_workspace_id text,
  p_expected_updated_at timestamptz,
  p_base_state jsonb,
  p_next_state jsonb,
  p_public_rows jsonb,
  p_allow_create boolean default false,
  p_actor_user_id uuid default null,
  p_change_source text default 'workspace_save'
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_state jsonb;
  current_updated_at timestamptz;
  next_updated_at timestamptz;
  campaign jsonb;
begin
  if nullif(btrim(p_workspace_id), '') is null
     or jsonb_typeof(p_next_state) <> 'object'
     or jsonb_typeof(p_public_rows) <> 'array'
     or jsonb_typeof(coalesce(p_next_state->'campaigns', '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_next_state->'signers', '[]'::jsonb)) <> 'array'
     or nullif(btrim(p_next_state #>> '{organization,id}'), '') is null then
    raise exception using message = 'workspace_state_invalid';
  end if;

  select data, updated_at
    into current_state, current_updated_at
  from public.voiceup_workspaces
  where id = p_workspace_id
  for update;

  if not found then
    if not p_allow_create or p_base_state is distinct from '{}'::jsonb or p_expected_updated_at is not null then
      raise exception using message = 'workspace_state_conflict';
    end if;
  elsif current_updated_at is distinct from p_expected_updated_at
     or current_state is distinct from p_base_state then
    raise exception using message = 'workspace_state_conflict';
  end if;

  if current_state is not null and (
    nullif(current_state #>> '{organization,id}', '') is null
    or current_state #>> '{organization,id}' is distinct from p_next_state #>> '{organization,id}'
  ) then
    raise exception using message = 'organization_identity_change_forbidden';
  end if;

  if exists (
    select 1
    from (
      select nullif(btrim(value->>'id'), '') as identity, count(*) as occurrences
      from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) value
      group by nullif(btrim(value->>'id'), '')
    ) dupe
    where dupe.identity is null or dupe.occurrences > 1
  ) or exists (
    select 1
    from (
      select nullif(lower(btrim(value->>'slug')), '') as identity, count(*) as occurrences
      from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) value
      group by nullif(lower(btrim(value->>'slug')), '')
    ) dupe
    where dupe.identity is null or dupe.occurrences > 1
  ) then
    raise exception using message = 'duplicate_campaign_identity';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) campaign_row
    where (nullif(btrim(campaign_row->>'workspaceId'), '') is not null
           and campaign_row->>'workspaceId' <> p_workspace_id)
       or (nullif(btrim(campaign_row->>'organizationId'), '') is not null
           and campaign_row->>'organizationId' <> p_next_state #>> '{organization,id}')
  ) then
    raise exception using message = 'foreign_campaign_forbidden';
  end if;

  if current_state is not null and exists (
    select 1
    from jsonb_array_elements(coalesce(current_state->'campaigns', '[]'::jsonb)) old_campaign
    where not exists (
      select 1
      from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) new_campaign
      where btrim(new_campaign->>'id') = btrim(old_campaign->>'id')
        and lower(btrim(new_campaign->>'slug')) = lower(btrim(old_campaign->>'slug'))
    )
  ) then
    raise exception using message = 'campaign_removal_or_identity_change_forbidden';
  end if;

  if exists (
    select 1
    from public.voiceup_workspaces foreign_workspace
    cross join lateral jsonb_array_elements(coalesce(foreign_workspace.data->'campaigns', '[]'::jsonb)) foreign_campaign
    join lateral jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) next_campaign
      on btrim(next_campaign->>'id') = btrim(foreign_campaign->>'id')
      or lower(btrim(next_campaign->>'slug')) = lower(btrim(foreign_campaign->>'slug'))
    where foreign_workspace.id <> p_workspace_id
  ) then
    raise exception using message = 'foreign_campaign_forbidden';
  end if;

  if exists (
    select 1
    from (
      select nullif(btrim(signer->>'id'), '') as identity, count(*) as occurrences
      from jsonb_array_elements(coalesce(p_next_state->'signers', '[]'::jsonb)) signer
      group by nullif(btrim(signer->>'id'), '')
    ) dupe
    where dupe.identity is null or dupe.occurrences > 1
  ) then
    raise exception using message = 'duplicate_signer_identity';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_next_state->'signers', '[]'::jsonb)) signer
    where not exists (
         select 1
         from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) campaign_row
         where campaign_row->>'id' = signer->>'campaignId'
       )
       or (nullif(signer->>'consentWorkspaceId', '') is not null
           and signer->>'consentWorkspaceId' <> p_workspace_id)
  ) then
    raise exception using message = 'signer_campaign_forbidden';
  end if;

  if current_state is not null and exists (
    select 1
    from jsonb_array_elements(coalesce(current_state->'signers', '[]'::jsonb)) old_signer
    join jsonb_array_elements(coalesce(p_next_state->'signers', '[]'::jsonb)) new_signer
      on new_signer->>'id' = old_signer->>'id'
    where new_signer->>'campaignId' is distinct from old_signer->>'campaignId'
  ) then
    raise exception using message = 'signer_campaign_change_forbidden';
  end if;

  if exists (
    select 1
    from jsonb_each(p_next_state) collection
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(collection.value) = 'array' then collection.value else '[]'::jsonb end
    ) resource
    where collection.key in ('scanItems', 'media', 'campaignMedia', 'supporterMedia')
      and (
        (nullif(btrim(resource->>'workspaceId'), '') is not null
         and resource->>'workspaceId' <> p_workspace_id)
        or
        (nullif(btrim(resource->>'campaignId'), '') is not null
         and not exists (
           select 1
           from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) campaign_row
           where campaign_row->>'id' = resource->>'campaignId'
         ))
      )
  ) then
    raise exception using message = 'resource_campaign_forbidden';
  end if;

  if exists (
    select 1
    from (
      select nullif(btrim(public_row->>'campaign_id'), '') as identity, count(*) as occurrences
      from jsonb_array_elements(p_public_rows) public_row
      group by nullif(btrim(public_row->>'campaign_id'), '')
    ) dupe
    where dupe.identity is null or dupe.occurrences > 1
  ) or jsonb_array_length(p_public_rows) <> (
    select count(*)
    from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) campaign_row
    where campaign_row->>'status' = 'Published'
  ) then
    raise exception using message = 'public_projection_incomplete';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_public_rows) public_row
    where public_row->>'workspace_id' <> p_workspace_id
       or public_row->>'status' <> 'Published'
       or public_row #>> '{organization,id}' <> p_next_state #>> '{organization,id}'
       or not exists (
         select 1
         from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) campaign_row
         where campaign_row->>'id' = public_row->>'campaign_id'
           and campaign_row->>'status' = 'Published'
           and lower(btrim(campaign_row->>'slug')) = lower(btrim(public_row->>'slug'))
           and public_row #>> '{campaign,id}' = campaign_row->>'id'
           and lower(btrim(public_row #>> '{campaign,slug}')) = lower(btrim(campaign_row->>'slug'))
       )
  ) then
    raise exception using message = 'public_projection_ownership_forbidden';
  end if;

  next_updated_at := greatest(clock_timestamp(), coalesce(current_updated_at + interval '1 millisecond', '-infinity'));
  if current_state is null then
    insert into public.voiceup_workspaces(id, data, updated_at)
    values (p_workspace_id, p_next_state, next_updated_at);
  else
    update public.voiceup_workspaces
    set data = p_next_state, updated_at = next_updated_at
    where id = p_workspace_id;
  end if;

  insert into public.voiceup_public_campaign_index(
    workspace_id, campaign_id, slug, status, campaign, organization, authorities, metrics, updated_at
  )
  select
    row.workspace_id, row.campaign_id, row.slug, row.status, row.campaign,
    row.organization, coalesce(row.authorities, '[]'::jsonb), coalesce(row.metrics, '{}'::jsonb), next_updated_at
  from jsonb_to_recordset(p_public_rows) as row(
    workspace_id text, campaign_id text, slug text, status text, campaign jsonb,
    organization jsonb, authorities jsonb, metrics jsonb
  )
  on conflict (workspace_id, campaign_id) do update set
    slug = excluded.slug,
    status = excluded.status,
    campaign = excluded.campaign,
    organization = excluded.organization,
    authorities = excluded.authorities,
    metrics = excluded.metrics,
    updated_at = excluded.updated_at;

  delete from public.voiceup_public_campaign_index existing
  where existing.workspace_id = p_workspace_id
    and not exists (
      select 1 from jsonb_array_elements(p_public_rows) row
      where row->>'campaign_id' = existing.campaign_id
    );

  for campaign in
    select value from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) value
  loop
    if current_state is null or not exists (
      select 1
      from jsonb_array_elements(coalesce(current_state->'campaigns', '[]'::jsonb)) old_campaign
      where old_campaign->>'id' = campaign->>'id' and old_campaign = campaign
    ) then
      insert into public.voiceup_campaign_configuration_history(
        workspace_id, campaign_id, version, workspace_updated_at,
        configuration, change_source, actor_user_id
      ) values (
        p_workspace_id,
        campaign->>'id',
        coalesce((select max(version) + 1 from public.voiceup_campaign_configuration_history
                  where workspace_id = p_workspace_id and campaign_id = campaign->>'id'), 1),
        next_updated_at,
        campaign - 'adminPasscode' - 'adminEmail' - 'donationUpiId' - 'donationPaymentDetails',
        p_change_source,
        p_actor_user_id
      );
    end if;
  end loop;

  return jsonb_build_object('state', p_next_state, 'updatedAt', next_updated_at);
end;
$$;

revoke all on function public.voiceup_commit_workspace_state_v2(
  text, timestamptz, jsonb, jsonb, jsonb, boolean, uuid, text
) from public, anon, authenticated;
grant execute on function public.voiceup_commit_workspace_state_v2(
  text, timestamptz, jsonb, jsonb, jsonb, boolean, uuid, text
) to service_role;

create or replace function public.voiceup_recover_campaign_configuration_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_history_version bigint,
  p_expected_updated_at timestamptz,
  p_public_rows jsonb,
  p_actor_user_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  workspace_state jsonb;
  workspace_updated_at timestamptz;
  recovered_configuration jsonb;
  current_campaign jsonb;
  next_state jsonb;
  next_campaign jsonb;
  campaigns jsonb;
begin
  select data, updated_at into workspace_state, workspace_updated_at
  from public.voiceup_workspaces where id = p_workspace_id for update;
  if not found or workspace_updated_at is distinct from p_expected_updated_at then
    raise exception using message = 'workspace_state_conflict';
  end if;
  select configuration into recovered_configuration
  from public.voiceup_campaign_configuration_history
  where workspace_id = p_workspace_id and campaign_id = p_campaign_id and version = p_history_version;
  if recovered_configuration is null then
    raise exception using message = 'campaign_history_not_found';
  end if;
  select value into current_campaign
  from jsonb_array_elements(coalesce(workspace_state->'campaigns', '[]'::jsonb)) value
  where value->>'id' = p_campaign_id;
  if current_campaign is null then
    raise exception using message = 'campaign_not_found';
  end if;
  next_campaign := current_campaign || recovered_configuration;
  if next_campaign->>'id' <> p_campaign_id or lower(next_campaign->>'slug') <> lower(current_campaign->>'slug') then
    raise exception using message = 'campaign_identity_change_forbidden';
  end if;
  select jsonb_agg(case when value->>'id' = p_campaign_id then next_campaign else value end)
    into campaigns
  from jsonb_array_elements(workspace_state->'campaigns') value;
  next_state := jsonb_set(workspace_state, '{campaigns}', campaigns, false);

  return public.voiceup_commit_workspace_state_v2(
    p_workspace_id,
    p_expected_updated_at,
    workspace_state,
    next_state,
    coalesce(p_public_rows, '[]'::jsonb),
    false,
    p_actor_user_id,
    'targeted_campaign_recovery'
  );
end;
$$;

revoke all on function public.voiceup_recover_campaign_configuration_v1(
  text, text, bigint, timestamptz, jsonb, uuid
) from public, anon, authenticated;
grant execute on function public.voiceup_recover_campaign_configuration_v1(
  text, text, bigint, timestamptz, jsonb, uuid
) to service_role;

commit;
