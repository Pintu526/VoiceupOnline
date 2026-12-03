-- P05 independent-review corrections: transaction-safe campaign identity,
-- trigger-authoritative persistence/projection, original history, and exact recovery.
-- Prepared only; requires explicit DEV authorization before application.
begin;

create table if not exists public.voiceup_campaign_identity_registry (
  campaign_id text primary key,
  normalized_slug text not null unique,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  organization_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint voiceup_campaign_identity_registry_campaign_id_not_blank
    check (campaign_id = btrim(campaign_id) and campaign_id <> ''),
  constraint voiceup_campaign_identity_registry_slug_normalized
    check (normalized_slug = lower(btrim(normalized_slug)) and normalized_slug <> ''),
  constraint voiceup_campaign_identity_registry_workspace_not_blank
    check (workspace_id = btrim(workspace_id) and workspace_id <> ''),
  constraint voiceup_campaign_identity_registry_organization_not_blank
    check (organization_id = btrim(organization_id) and organization_id <> '')
);

create index if not exists voiceup_campaign_identity_registry_workspace_idx
  on public.voiceup_campaign_identity_registry (workspace_id);

alter table public.voiceup_campaign_identity_registry enable row level security;
revoke all privileges on table public.voiceup_campaign_identity_registry
  from public, anon, authenticated, service_role;
grant select on table public.voiceup_campaign_identity_registry to service_role;

-- P05 creates this table immediately before this correction. Keep this definition
-- idempotent so the reviewed correction remains independently auditable.
create table if not exists public.voiceup_campaign_configuration_history (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  version bigint not null check (version > 0),
  workspace_updated_at timestamptz not null,
  configuration jsonb not null check (jsonb_typeof(configuration) = 'object'),
  change_source text not null default 'workspace_save',
  actor_user_id uuid null,
  created_at timestamptz not null default now(),
  unique (workspace_id, campaign_id, version)
);

create index if not exists voiceup_campaign_configuration_history_lookup_idx
  on public.voiceup_campaign_configuration_history (workspace_id, campaign_id, version desc);

alter table public.voiceup_campaign_configuration_history enable row level security;
revoke all privileges on table public.voiceup_campaign_configuration_history
  from public, anon, authenticated, service_role;
grant select on table public.voiceup_campaign_configuration_history to service_role;

create or replace function public.voiceup_sanitize_campaign_history_v1(p_campaign jsonb)
returns jsonb
language sql
immutable
set search_path = pg_catalog, public
as $$
  select coalesce(p_campaign, '{}'::jsonb)
    - 'adminPasscode' - 'adminEmail' - 'adminUrl' - 'adminProvisioningStatus'
    - 'donationUpiId' - 'donationQrImage' - 'donationPaymentDetails';
$$;

create or replace function public.voiceup_sanitize_public_campaign_v1(p_campaign jsonb)
returns jsonb
language sql
immutable
set search_path = pg_catalog, public
as $$
  select coalesce(p_campaign, '{}'::jsonb)
    - 'locationReference' - 'adminPasscode' - 'adminEmail'
    - 'adminUrl' - 'adminProvisioningStatus';
$$;

create or replace function public.voiceup_sanitize_public_organization_v1(p_organization jsonb)
returns jsonb
language sql
immutable
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'id', p_organization->'id',
    'name', p_organization->'name',
    'plan', p_organization->'plan',
    'subscriptionStatus', p_organization->'subscriptionStatus',
    'trialEndsAt', p_organization->'trialEndsAt',
    'monthlySignatureLimit', p_organization->'monthlySignatureLimit',
    'monthlyScanLimit', p_organization->'monthlyScanLimit',
    'monthlyMessageLimit', p_organization->'monthlyMessageLimit',
    'bonusSignatureCredits', coalesce(p_organization->'bonusSignatureCredits', '0'::jsonb),
    'bonusScanCredits', coalesce(p_organization->'bonusScanCredits', '0'::jsonb),
    'bonusMessageCredits', coalesce(p_organization->'bonusMessageCredits', '0'::jsonb),
    'customBranding', coalesce(p_organization->'customBranding', 'false'::jsonb),
    'customDomain', coalesce(p_organization->'customDomain', '""'::jsonb),
    'ownerEmail', '',
    'billingEmail', '',
    'seats', coalesce(p_organization->'seats', '1'::jsonb),
    'paymentReference', '',
    'enabledFeatureKeys', coalesce(p_organization->'enabledFeatureKeys', '[]'::jsonb)
  );
$$;

revoke all on function public.voiceup_sanitize_campaign_history_v1(jsonb)
  from public, anon, authenticated;
revoke all on function public.voiceup_sanitize_public_campaign_v1(jsonb)
  from public, anon, authenticated;
revoke all on function public.voiceup_sanitize_public_organization_v1(jsonb)
  from public, anon, authenticated;

-- Every legitimate writer (public participation, Field Collection, supporter
-- profile completion, location persistence, onboarding, and workspace saves)
-- ultimately updates voiceup_workspaces. Rebuild that workspace's public rows
-- from the trigger-authoritative NEW value so a writer cannot leave stale metrics
-- or project private caller-supplied data. The trigger function owns the write;
-- service_role retains no direct mutation privilege under P04.
create or replace function public.voiceup_sync_public_campaign_index_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  campaign jsonb;
  public_authorities jsonb;
  public_metrics jsonb;
  campaign_total integer;
  campaign_verified integer;
  campaign_pending integer;
  campaign_duplicates integer;
  campaign_online integer;
  campaign_scanned integer;
  campaign_target numeric;
begin
  if jsonb_typeof(new.data) is distinct from 'object'
     or jsonb_typeof(coalesce(new.data->'campaigns', '[]'::jsonb)) is distinct from 'array'
     or jsonb_typeof(coalesce(new.data->'signers', '[]'::jsonb)) is distinct from 'array'
     or nullif(btrim(new.data #>> '{organization,id}'), '') is null then
    raise exception using message = 'authoritative_workspace_state_invalid';
  end if;

  for campaign in
    select value from jsonb_array_elements(new.data->'campaigns') value
    where value->>'status' = 'Published'
  loop
    if nullif(btrim(campaign->>'id'), '') is null
       or nullif(lower(btrim(campaign->>'slug')), '') is null then
      raise exception using message = 'public_projection_identity_invalid';
    end if;

    select
      count(*)::integer,
      count(*) filter (where signer->>'status' = 'verified')::integer,
      count(*) filter (where signer->>'status' = 'pending')::integer,
      count(*) filter (where signer->>'status' = 'duplicate')::integer,
      count(*) filter (where signer->>'source' = 'online')::integer,
      count(*) filter (where signer->>'source' = 'scan')::integer
    into campaign_total, campaign_verified, campaign_pending,
         campaign_duplicates, campaign_online, campaign_scanned
    from jsonb_array_elements(new.data->'signers') signer
    where signer->>'campaignId' = campaign->>'id';

    campaign_target := case
      when coalesce(campaign->>'maxSignersAllowed', '') ~ '^[0-9]+([.][0-9]+)?$'
           and (campaign->>'maxSignersAllowed')::numeric > 0
        then (campaign->>'maxSignersAllowed')::numeric
      when coalesce(campaign->>'goal', '') ~ '^[0-9]+([.][0-9]+)?$'
           and (campaign->>'goal')::numeric > 0
        then (campaign->>'goal')::numeric
      else 0
    end;
    public_metrics := jsonb_build_object(
      'total', campaign_total, 'verified', campaign_verified,
      'pending', campaign_pending, 'duplicates', campaign_duplicates,
      'online', campaign_online, 'scanned', campaign_scanned,
      'progress', case when campaign_target > 0
        then least(round((campaign_verified::numeric / campaign_target) * 100), 100)::integer
        else 0 end
    );

    select coalesce(jsonb_agg(authority - 'jurisdictionLocationReference'), '[]'::jsonb)
      into public_authorities
    from jsonb_array_elements(coalesce(new.data->'authorities', '[]'::jsonb)) authority
    where (nullif(authority->>'category', '') is null or authority->>'category' = 'Any'
           or authority->>'category' = campaign->>'category')
      and (nullif(authority->>'state', '') is null or nullif(campaign->>'state', '') is null
           or authority->>'state' = campaign->>'state')
      and (nullif(authority->>'district', '') is null or nullif(campaign->>'district', '') is null
           or authority->>'district' = campaign->>'district');

    insert into public.voiceup_public_campaign_index(
      workspace_id, campaign_id, slug, status, campaign,
      organization, authorities, metrics, updated_at
    ) values (
      new.id, btrim(campaign->>'id'), btrim(campaign->>'slug'), 'Published',
      public.voiceup_sanitize_public_campaign_v1(campaign),
      public.voiceup_sanitize_public_organization_v1(new.data->'organization'),
      public_authorities, public_metrics, new.updated_at
    ) on conflict (workspace_id, campaign_id) do update set
      slug = excluded.slug, status = excluded.status, campaign = excluded.campaign,
      organization = excluded.organization, authorities = excluded.authorities,
      metrics = excluded.metrics, updated_at = excluded.updated_at;
  end loop;

  delete from public.voiceup_public_campaign_index existing
  where existing.workspace_id = new.id
    and not exists (
      select 1 from jsonb_array_elements(new.data->'campaigns') campaign_row
      where campaign_row->>'status' = 'Published'
        and btrim(campaign_row->>'id') = existing.campaign_id
    );
  return new;
end;
$$;

revoke all on function public.voiceup_sync_public_campaign_index_v1()
  from public, anon, authenticated, service_role;

drop trigger if exists voiceup_sync_public_campaign_index_v1_trigger
  on public.voiceup_workspaces;
create trigger voiceup_sync_public_campaign_index_v1_trigger
after insert or update of data on public.voiceup_workspaces
for each row execute function public.voiceup_sync_public_campaign_index_v1();

-- Preflight the complete private corpus, including unpublished campaigns.
do $$
begin
  if exists (
    select 1
    from public.voiceup_workspaces workspace
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(workspace.data->'campaigns') = 'array'
        then workspace.data->'campaigns' else '[]'::jsonb end
    ) campaign
    where nullif(btrim(workspace.data #>> '{organization,id}'), '') is null
       or nullif(btrim(campaign->>'id'), '') is null
       or nullif(lower(btrim(campaign->>'slug')), '') is null
       or campaign->>'id' is distinct from btrim(campaign->>'id')
       or campaign->>'slug' is distinct from btrim(campaign->>'slug')
  ) then
    raise exception using message = 'p05_existing_campaign_identity_missing';
  end if;

  if exists (
    select 1
    from public.voiceup_workspaces workspace
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(workspace.data->'campaigns') = 'array'
        then workspace.data->'campaigns' else '[]'::jsonb end
    ) campaign
    group by btrim(campaign->>'id')
    having count(*) > 1
  ) then
    raise exception using message = 'p05_existing_campaign_id_ambiguity';
  end if;

  if exists (
    select 1
    from public.voiceup_workspaces workspace
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(workspace.data->'campaigns') = 'array'
        then workspace.data->'campaigns' else '[]'::jsonb end
    ) campaign
    group by lower(btrim(campaign->>'slug'))
    having count(*) > 1
  ) then
    raise exception using message = 'p05_existing_campaign_slug_ambiguity';
  end if;
end
$$;

insert into public.voiceup_campaign_identity_registry(
  campaign_id, normalized_slug, workspace_id, organization_id
)
select
  btrim(campaign->>'id'),
  lower(btrim(campaign->>'slug')),
  workspace.id,
  btrim(workspace.data #>> '{organization,id}')
from public.voiceup_workspaces workspace
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(workspace.data->'campaigns') = 'array'
    then workspace.data->'campaigns' else '[]'::jsonb end
) campaign
on conflict (campaign_id) do nothing;

-- Preserve the original pre-edit configuration for every existing campaign.
insert into public.voiceup_campaign_configuration_history(
  workspace_id, campaign_id, version, workspace_updated_at,
  configuration, change_source, actor_user_id
)
select
  workspace.id,
  btrim(campaign->>'id'),
  1,
  workspace.updated_at,
  public.voiceup_sanitize_campaign_history_v1(campaign),
  'migration_initial_snapshot',
  null
from public.voiceup_workspaces workspace
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(workspace.data->'campaigns') = 'array'
    then workspace.data->'campaigns' else '[]'::jsonb end
) campaign
on conflict (workspace_id, campaign_id, version) do nothing;

do $$
begin
  if exists (
    select 1
    from public.voiceup_campaign_identity_registry registry
    join public.voiceup_workspaces workspace on workspace.id = registry.workspace_id
    where registry.organization_id is distinct from workspace.data #>> '{organization,id}'
       or not exists (
         select 1
         from jsonb_array_elements(workspace.data->'campaigns') campaign
         where btrim(campaign->>'id') = registry.campaign_id
           and lower(btrim(campaign->>'slug')) = registry.normalized_slug
       )
  ) then
    raise exception using message = 'p05_campaign_identity_registry_backfill_failed';
  end if;
end
$$;

create unique index if not exists voiceup_public_campaign_published_normalized_slug_uidx
  on public.voiceup_public_campaign_index (lower(btrim(slug)))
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
  requested_updated_at timestamptz;
  persisted_state jsonb;
  persisted_updated_at timestamptz;
  organization_id text;
  campaign jsonb;
  previous_campaign jsonb;
  identity_row public.voiceup_campaign_identity_registry%rowtype;
  public_authorities jsonb;
  public_metrics jsonb;
  campaign_total integer;
  campaign_verified integer;
  campaign_pending integer;
  campaign_duplicates integer;
  campaign_online integer;
  campaign_scanned integer;
  campaign_target numeric;
begin
  organization_id := nullif(btrim(p_next_state #>> '{organization,id}'), '');
  if nullif(btrim(p_workspace_id), '') is null
     or p_workspace_id is distinct from btrim(p_workspace_id)
     or jsonb_typeof(p_next_state) is distinct from 'object'
     or jsonb_typeof(p_public_rows) is distinct from 'array'
     or jsonb_typeof(coalesce(p_next_state->'campaigns', '[]'::jsonb)) is distinct from 'array'
     or jsonb_typeof(coalesce(p_next_state->'signers', '[]'::jsonb)) is distinct from 'array'
     or organization_id is null
     or p_next_state #>> '{organization,id}' is distinct from organization_id then
    raise exception using message = 'workspace_state_invalid';
  end if;

  select data, updated_at into current_state, current_updated_at
  from public.voiceup_workspaces where id = p_workspace_id for update;
  if not found then
    if not p_allow_create or p_base_state is distinct from '{}'::jsonb or p_expected_updated_at is not null then
      raise exception using message = 'workspace_state_conflict';
    end if;
  elsif current_updated_at is distinct from p_expected_updated_at
     or current_state is distinct from p_base_state then
    raise exception using message = 'workspace_state_conflict';
  end if;

  if current_state is not null and (
    nullif(btrim(current_state #>> '{organization,id}'), '') is null
    or current_state #>> '{organization,id}' is distinct from organization_id
  ) then
    raise exception using message = 'organization_identity_change_forbidden';
  end if;

  if exists (
    select 1 from (
      select nullif(btrim(value->>'id'), '') identity, count(*) occurrences
      from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) value
      group by nullif(btrim(value->>'id'), '')
    ) dupe where dupe.identity is null or dupe.occurrences > 1
  ) or exists (
    select 1 from (
      select nullif(lower(btrim(value->>'slug')), '') identity, count(*) occurrences
      from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) value
      group by nullif(lower(btrim(value->>'slug')), '')
    ) dupe where dupe.identity is null or dupe.occurrences > 1
  ) or exists (
    select 1
    from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) campaign_row
    where campaign_row->>'id' is distinct from btrim(campaign_row->>'id')
       or campaign_row->>'slug' is distinct from btrim(campaign_row->>'slug')
  ) then
    raise exception using message = 'duplicate_campaign_identity';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) campaign_row
    where (nullif(btrim(campaign_row->>'workspaceId'), '') is not null
           and campaign_row->>'workspaceId' is distinct from p_workspace_id)
       or (nullif(btrim(campaign_row->>'organizationId'), '') is not null
           and campaign_row->>'organizationId' is distinct from organization_id)
  ) then
    raise exception using message = 'foreign_campaign_forbidden';
  end if;

  if current_state is not null and exists (
    select 1
    from jsonb_array_elements(coalesce(current_state->'campaigns', '[]'::jsonb)) old_campaign
    where nullif(btrim(old_campaign->>'id'), '') is null
       or nullif(lower(btrim(old_campaign->>'slug')), '') is null
       or not exists (
         select 1
         from jsonb_array_elements(coalesce(p_next_state->'campaigns', '[]'::jsonb)) new_campaign
         where btrim(new_campaign->>'id') = btrim(old_campaign->>'id')
           and lower(btrim(new_campaign->>'slug')) = lower(btrim(old_campaign->>'slug'))
       )
  ) then
    raise exception using message = 'campaign_removal_or_identity_change_forbidden';
  end if;

  -- Unique constraints serialize concurrent ID/slug claims across all workspaces,
  -- including Draft, Paused, and Closed campaigns.
  for campaign in select value from jsonb_array_elements(p_next_state->'campaigns') value loop
    insert into public.voiceup_campaign_identity_registry(
      campaign_id, normalized_slug, workspace_id, organization_id
    ) values (
      btrim(campaign->>'id'), lower(btrim(campaign->>'slug')), p_workspace_id, organization_id
    ) on conflict do nothing;

    identity_row := null;
    select * into identity_row from public.voiceup_campaign_identity_registry
    where campaign_id = btrim(campaign->>'id') for update;
    if not found
       or identity_row.workspace_id is distinct from p_workspace_id
       or identity_row.organization_id is distinct from organization_id
       or identity_row.normalized_slug is distinct from lower(btrim(campaign->>'slug')) then
      raise exception using message = 'foreign_campaign_forbidden';
    end if;

    identity_row := null;
    select * into identity_row from public.voiceup_campaign_identity_registry
    where normalized_slug = lower(btrim(campaign->>'slug')) for update;
    if not found
       or identity_row.campaign_id is distinct from btrim(campaign->>'id')
       or identity_row.workspace_id is distinct from p_workspace_id then
      raise exception using message = 'foreign_campaign_forbidden';
    end if;
  end loop;

  if exists (
    select 1 from (
      select nullif(btrim(signer->>'id'), '') identity, count(*) occurrences
      from jsonb_array_elements(coalesce(p_next_state->'signers', '[]'::jsonb)) signer
      group by nullif(btrim(signer->>'id'), '')
    ) dupe where dupe.identity is null or dupe.occurrences > 1
  ) then
    raise exception using message = 'duplicate_signer_identity';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_next_state->'signers', '[]'::jsonb)) signer
    where nullif(btrim(signer->>'campaignId'), '') is null
       or not exists (
         select 1 from jsonb_array_elements(p_next_state->'campaigns') campaign_row
         where btrim(campaign_row->>'id') = btrim(signer->>'campaignId')
       )
       or (nullif(btrim(signer->>'consentWorkspaceId'), '') is not null
           and signer->>'consentWorkspaceId' is distinct from p_workspace_id)
  ) then
    raise exception using message = 'signer_campaign_forbidden';
  end if;

  if current_state is not null and exists (
    select 1
    from jsonb_array_elements(coalesce(current_state->'signers', '[]'::jsonb)) old_signer
    join jsonb_array_elements(coalesce(p_next_state->'signers', '[]'::jsonb)) new_signer
      on btrim(new_signer->>'id') = btrim(old_signer->>'id')
    where nullif(btrim(old_signer->>'campaignId'), '') is null
       or nullif(btrim(new_signer->>'campaignId'), '') is null
       or new_signer->>'campaignId' is distinct from old_signer->>'campaignId'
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
         and resource->>'workspaceId' is distinct from p_workspace_id)
        or (nullif(btrim(resource->>'campaignId'), '') is not null and not exists (
          select 1 from jsonb_array_elements(p_next_state->'campaigns') campaign_row
          where btrim(campaign_row->>'id') = btrim(resource->>'campaignId')
        ))
      )
  ) then
    raise exception using message = 'resource_campaign_forbidden';
  end if;

  -- Compatibility envelope only: stored projection and metrics are derived below
  -- from trigger-authoritative persisted state, never from p_public_rows.
  if exists (
    select 1 from jsonb_array_elements(p_public_rows) public_row
    where nullif(btrim(public_row->>'workspace_id'), '') is null
       or nullif(btrim(public_row->>'campaign_id'), '') is null
       or nullif(lower(btrim(public_row->>'slug')), '') is null
       or public_row->>'workspace_id' is distinct from p_workspace_id
       or public_row->>'status' is distinct from 'Published'
       or public_row #>> '{organization,id}' is distinct from organization_id
       or not exists (
         select 1 from jsonb_array_elements(p_next_state->'campaigns') campaign_row
         where btrim(campaign_row->>'id') = btrim(public_row->>'campaign_id')
           and campaign_row->>'status' = 'Published'
           and lower(btrim(campaign_row->>'slug')) = lower(btrim(public_row->>'slug'))
       )
  ) then
    raise exception using message = 'public_projection_ownership_forbidden';
  end if;

  if current_state is not null then
    for campaign in select value from jsonb_array_elements(current_state->'campaigns') value loop
      insert into public.voiceup_campaign_configuration_history(
        workspace_id, campaign_id, version, workspace_updated_at,
        configuration, change_source, actor_user_id
      ) values (
        p_workspace_id, btrim(campaign->>'id'), 1, current_updated_at,
        public.voiceup_sanitize_campaign_history_v1(campaign),
        'pre_edit_initial_snapshot', null
      ) on conflict (workspace_id, campaign_id, version) do nothing;
    end loop;
  end if;

  requested_updated_at := greatest(
    clock_timestamp(),
    coalesce(current_updated_at + interval '1 millisecond', '-infinity'::timestamptz)
  );
  if current_state is null then
    insert into public.voiceup_workspaces(id, data, updated_at)
    values (p_workspace_id, p_next_state, requested_updated_at)
    returning data, updated_at into persisted_state, persisted_updated_at;
  else
    update public.voiceup_workspaces
    set data = p_next_state, updated_at = requested_updated_at
    where id = p_workspace_id
    returning data, updated_at into persisted_state, persisted_updated_at;
  end if;

  -- RETURNING observes BEFORE triggers; this locked re-read also observes any
  -- AFTER-trigger update before baseline, projection, history, and response.
  select data, updated_at into persisted_state, persisted_updated_at
  from public.voiceup_workspaces where id = p_workspace_id for update;

  if jsonb_typeof(persisted_state) is distinct from 'object'
     or jsonb_typeof(coalesce(persisted_state->'campaigns', '[]'::jsonb)) is distinct from 'array'
     or jsonb_typeof(coalesce(persisted_state->'signers', '[]'::jsonb)) is distinct from 'array'
     or nullif(btrim(persisted_state #>> '{organization,id}'), '') is null
     or persisted_state #>> '{organization,id}' is distinct from organization_id
     or persisted_updated_at is null then
    raise exception using message = 'authoritative_workspace_state_invalid';
  end if;

  if (select count(*) from jsonb_array_elements(persisted_state->'campaigns'))
       is distinct from (select count(*) from jsonb_array_elements(p_next_state->'campaigns'))
     or exists (
       select 1 from jsonb_array_elements(persisted_state->'campaigns') persisted_campaign
       where nullif(btrim(persisted_campaign->>'id'), '') is null
          or nullif(lower(btrim(persisted_campaign->>'slug')), '') is null
          or not exists (
            select 1 from jsonb_array_elements(p_next_state->'campaigns') requested_campaign
            where btrim(requested_campaign->>'id') = btrim(persisted_campaign->>'id')
              and lower(btrim(requested_campaign->>'slug')) = lower(btrim(persisted_campaign->>'slug'))
          )
     ) then
    raise exception using message = 'authoritative_campaign_identity_changed';
  end if;

  -- Rebuild only this workspace's sanitized projection, atomically, from the
  -- authoritative post-trigger state.
  for campaign in
    select value from jsonb_array_elements(persisted_state->'campaigns') value
    where value->>'status' = 'Published'
  loop
    select
      count(*)::integer,
      count(*) filter (where signer->>'status' = 'verified')::integer,
      count(*) filter (where signer->>'status' = 'pending')::integer,
      count(*) filter (where signer->>'status' = 'duplicate')::integer,
      count(*) filter (where signer->>'source' = 'online')::integer,
      count(*) filter (where signer->>'source' = 'scan')::integer
    into campaign_total, campaign_verified, campaign_pending,
         campaign_duplicates, campaign_online, campaign_scanned
    from jsonb_array_elements(persisted_state->'signers') signer
    where signer->>'campaignId' = campaign->>'id';

    campaign_target := case
      when coalesce(campaign->>'maxSignersAllowed', '') ~ '^[0-9]+([.][0-9]+)?$'
           and (campaign->>'maxSignersAllowed')::numeric > 0
        then (campaign->>'maxSignersAllowed')::numeric
      when coalesce(campaign->>'goal', '') ~ '^[0-9]+([.][0-9]+)?$'
           and (campaign->>'goal')::numeric > 0
        then (campaign->>'goal')::numeric
      else 0
    end;
    public_metrics := jsonb_build_object(
      'total', campaign_total, 'verified', campaign_verified,
      'pending', campaign_pending, 'duplicates', campaign_duplicates,
      'online', campaign_online, 'scanned', campaign_scanned,
      'progress', case when campaign_target > 0
        then least(round((campaign_verified::numeric / campaign_target) * 100), 100)::integer
        else 0 end
    );

    select coalesce(jsonb_agg(authority - 'jurisdictionLocationReference'), '[]'::jsonb)
      into public_authorities
    from jsonb_array_elements(coalesce(persisted_state->'authorities', '[]'::jsonb)) authority
    where (nullif(authority->>'category', '') is null or authority->>'category' = 'Any'
           or authority->>'category' = campaign->>'category')
      and (nullif(authority->>'state', '') is null or nullif(campaign->>'state', '') is null
           or authority->>'state' = campaign->>'state')
      and (nullif(authority->>'district', '') is null or nullif(campaign->>'district', '') is null
           or authority->>'district' = campaign->>'district');

    insert into public.voiceup_public_campaign_index(
      workspace_id, campaign_id, slug, status, campaign,
      organization, authorities, metrics, updated_at
    ) values (
      p_workspace_id, btrim(campaign->>'id'), btrim(campaign->>'slug'), 'Published',
      public.voiceup_sanitize_public_campaign_v1(campaign),
      public.voiceup_sanitize_public_organization_v1(persisted_state->'organization'),
      public_authorities, public_metrics, persisted_updated_at
    ) on conflict (workspace_id, campaign_id) do update set
      slug = excluded.slug, status = excluded.status, campaign = excluded.campaign,
      organization = excluded.organization, authorities = excluded.authorities,
      metrics = excluded.metrics, updated_at = excluded.updated_at;
  end loop;

  delete from public.voiceup_public_campaign_index existing
  where existing.workspace_id = p_workspace_id
    and not exists (
      select 1 from jsonb_array_elements(persisted_state->'campaigns') campaign_row
      where campaign_row->>'status' = 'Published'
        and btrim(campaign_row->>'id') = existing.campaign_id
    );

  for campaign in select value from jsonb_array_elements(persisted_state->'campaigns') value loop
    previous_campaign := null;
    if current_state is not null then
      select value into previous_campaign
      from jsonb_array_elements(current_state->'campaigns') value
      where btrim(value->>'id') = btrim(campaign->>'id');
    end if;
    if previous_campaign is null or previous_campaign is distinct from campaign then
      insert into public.voiceup_campaign_configuration_history(
        workspace_id, campaign_id, version, workspace_updated_at,
        configuration, change_source, actor_user_id
      ) values (
        p_workspace_id,
        btrim(campaign->>'id'),
        coalesce((select max(version) + 1
          from public.voiceup_campaign_configuration_history
          where workspace_id = p_workspace_id and campaign_id = btrim(campaign->>'id')), 1),
        persisted_updated_at,
        public.voiceup_sanitize_campaign_history_v1(campaign),
        case when previous_campaign is null then 'campaign_created' else p_change_source end,
        p_actor_user_id
      );
    end if;
  end loop;

  return jsonb_build_object('state', persisted_state, 'updatedAt', persisted_updated_at);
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
  protected_metadata jsonb;
  next_state jsonb;
  next_campaign jsonb;
  campaigns jsonb;
begin
  if nullif(btrim(p_workspace_id), '') is null
     or p_workspace_id is distinct from btrim(p_workspace_id)
     or nullif(btrim(p_campaign_id), '') is null
     or p_campaign_id is distinct from btrim(p_campaign_id)
     or p_history_version is null or p_history_version < 1 then
    raise exception using message = 'campaign_recovery_identity_invalid';
  end if;

  select data, updated_at into workspace_state, workspace_updated_at
  from public.voiceup_workspaces where id = p_workspace_id for update;
  if not found or workspace_updated_at is distinct from p_expected_updated_at then
    raise exception using message = 'workspace_state_conflict';
  end if;

  select configuration into recovered_configuration
  from public.voiceup_campaign_configuration_history
  where workspace_id = p_workspace_id and campaign_id = p_campaign_id
    and version = p_history_version;
  if recovered_configuration is null then
    raise exception using message = 'campaign_history_not_found';
  end if;

  select value into current_campaign
  from jsonb_array_elements(coalesce(workspace_state->'campaigns', '[]'::jsonb)) value
  where btrim(value->>'id') = btrim(p_campaign_id);
  if current_campaign is null then
    raise exception using message = 'campaign_not_found';
  end if;

  -- Replace with history so obsolete fields disappear; overlay only immutable
  -- ownership and protected administrator metadata from the current record.
  protected_metadata := jsonb_strip_nulls(jsonb_build_object(
    'id', current_campaign->'id', 'slug', current_campaign->'slug',
    'workspaceId', current_campaign->'workspaceId',
    'organizationId', current_campaign->'organizationId',
    'adminUrl', current_campaign->'adminUrl',
    'adminEmail', current_campaign->'adminEmail',
    'adminPasscode', current_campaign->'adminPasscode',
    'adminProvisioningStatus', current_campaign->'adminProvisioningStatus',
    'donationUpiId', current_campaign->'donationUpiId',
    'donationQrImage', current_campaign->'donationQrImage',
    'donationPaymentDetails', current_campaign->'donationPaymentDetails'
  ));
  next_campaign := (
    recovered_configuration
      - 'id' - 'slug' - 'workspaceId' - 'organizationId'
      - 'adminUrl' - 'adminEmail' - 'adminPasscode' - 'adminProvisioningStatus'
      - 'donationUpiId' - 'donationQrImage' - 'donationPaymentDetails'
  ) || protected_metadata;

  if nullif(btrim(next_campaign->>'id'), '') is null
     or nullif(lower(btrim(next_campaign->>'slug')), '') is null
     or next_campaign->>'id' is distinct from current_campaign->>'id'
     or lower(btrim(next_campaign->>'slug')) is distinct from lower(btrim(current_campaign->>'slug')) then
    raise exception using message = 'campaign_identity_change_forbidden';
  end if;

  select jsonb_agg(
      case when value->>'id' = p_campaign_id then next_campaign else value end
      order by ordinality
    )
    into campaigns
  from jsonb_array_elements(workspace_state->'campaigns')
    with ordinality as campaign_rows(value, ordinality);
  next_state := jsonb_set(workspace_state, '{campaigns}', campaigns, false);

  return public.voiceup_commit_workspace_state_v2(
    p_workspace_id, p_expected_updated_at, workspace_state, next_state,
    coalesce(p_public_rows, '[]'::jsonb), false, p_actor_user_id,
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

do $$
begin
  if has_table_privilege('anon', 'public.voiceup_campaign_identity_registry', 'SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('authenticated', 'public.voiceup_campaign_identity_registry', 'SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('anon', 'public.voiceup_campaign_configuration_history', 'SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('authenticated', 'public.voiceup_campaign_configuration_history', 'SELECT,INSERT,UPDATE,DELETE') then
    raise exception using message = 'p05_effective_browser_privilege_remains';
  end if;
  if not has_function_privilege(
    'service_role',
    'public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text)',
    'EXECUTE'
  ) then
    raise exception using message = 'p05_service_role_commit_execute_missing';
  end if;
  if has_function_privilege(
       'anon',
       'public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text)',
       'EXECUTE'
     )
     or has_function_privilege(
       'authenticated',
       'public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text)',
       'EXECUTE'
     )
     or has_function_privilege(
       'anon',
       'public.voiceup_recover_campaign_configuration_v1(text,text,bigint,timestamptz,jsonb,uuid)',
       'EXECUTE'
     )
     or has_function_privilege(
       'authenticated',
       'public.voiceup_recover_campaign_configuration_v1(text,text,bigint,timestamptz,jsonb,uuid)',
       'EXECUTE'
     ) then
    raise exception using message = 'p05_effective_browser_function_privilege_remains';
  end if;
end
$$;

do $$
declare
  v_constraint_name text;
begin
  select con.conname
    into v_constraint_name
  from pg_constraint con
  where con.conrelid = 'public.voiceup_campaign_identity_registry'::regclass
    and con.confrelid = 'public.voiceup_workspaces'::regclass
    and con.contype = 'f'
  order by con.oid
  limit 1;

  if v_constraint_name is null then
    raise exception 'P05 correction failed: campaign identity registry workspace foreign key is missing';
  end if;

  execute format(
    'alter table public.voiceup_campaign_identity_registry alter constraint %I deferrable initially deferred',
    v_constraint_name
  );
end;
$$;

commit;
