
select set_config('p0.project_ref', 'ravweavcfrpiykfgtmbf', false);
select set_config('p0.run_id', '3adf41bf33ff47cd', false);

do $p0$
begin
  if current_setting('p0.project_ref') is distinct from 'ravweavcfrpiykfgtmbf' then
    raise exception 'P0 certification is DEV-only; received project_ref=%', current_setting('p0.project_ref');
  end if;
  if current_setting('p0.run_id') !~ '^[a-z0-9]{8,32}$' then
    raise exception 'Unsafe certification run_id=%', current_setting('p0.run_id');
  end if;
end;
$p0$;

create or replace function pg_temp.p0_campaign_state(
  p_workspace_id text,
  p_organization_id text,
  p_campaign_id text,
  p_slug text,
  p_status text default 'Draft',
  p_title text default 'P0 synthetic fixture',
  p_campaign_overlay jsonb default '{}'::jsonb
) returns jsonb
language sql
immutable
as $p0$
  select jsonb_build_object(
    'workspaceId', p_workspace_id,
    'organizationId', p_organization_id,
    'organization', jsonb_build_object(
      'id', p_organization_id,
      'name', 'P0 synthetic certification',
      'slug', 'p0-cert-' || p_organization_id,
      'ownerUserId', '00000000-0000-4000-8000-000000000001'
    ),
    'activeCampaignId', p_campaign_id,
    'campaigns', jsonb_build_array(
      jsonb_build_object(
        'id', p_campaign_id,
        'workspaceId', p_workspace_id,
        'organizationId', p_organization_id,
        'slug', p_slug,
        'title', p_title,
        'description', 'Disposable P0 certification fixture',
        'status', p_status,
        'goal', 100,
        'currentSignatures', 0,
        'requiredFields', jsonb_build_array('name', 'email'),
        'createdAt', '2026-11-26T00:00:00.000Z',
        'updatedAt', '2026-11-26T00:00:00.000Z'
      ) || coalesce(p_campaign_overlay, '{}'::jsonb)
    ),
    'signers', '[]'::jsonb,
    'resources', '[]'::jsonb,
    'locations', '[]'::jsonb,
    'settings', '{}'::jsonb
  );
$p0$;

-- Calls the canonical function by argument name, while deriving each cast from the
-- installed PostgreSQL signature. This intentionally fails on an unknown argument
-- instead of silently certifying a changed contract.
create or replace function pg_temp.p0_commit(
  p_workspace_id text,
  p_expected_version text,
  p_base_state text,
  p_next_state text,
  p_public_rows text,
  p_actor_id text,
  p_reason text,
  p_allow_create text
) returns jsonb
language plpgsql
as $p0$
declare
  v_proc pg_proc%rowtype;
  v_index integer;
  v_name text;
  v_type text;
  v_placeholder text;
  v_arguments text := '';
  v_result jsonb;
begin
  select p.*
    into strict v_proc
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'voiceup_commit_workspace_state_v2'
    and p.pronargs between 7 and 10;

  for v_index in 0 .. v_proc.pronargs - 1 loop
    v_name := v_proc.proargnames[v_index + 1];
    v_type := format_type(v_proc.proargtypes[v_index], null);
    v_placeholder := case lower(v_name)
      when 'p_workspace_id' then '$1'
      when 'p_expected_version' then '$2'
      when 'p_expected_updated_at' then '$2'
      when 'p_base_state' then '$3'
      when 'p_base_data' then '$3'
      when 'p_next_state' then '$4'
      when 'p_next_data' then '$4'
      when 'p_public_rows' then '$5'
      when 'p_public_campaigns' then '$5'
      when 'p_public_campaign_rows' then '$5'
      when 'p_public_index_rows' then '$5'
      when 'p_actor_id' then '$6'
      when 'p_actor_user_id' then '$6'
      when 'p_reason' then '$7'
      when 'p_change_reason' then '$7'
      when 'p_change_summary' then '$7'
      when 'p_change_source' then '$7'
      when 'p_allow_create' then '$8'
      else null
    end;
    if v_name is null or v_placeholder is null then
      raise exception 'Unsupported voiceup_commit_workspace_state_v2 argument at position %: %', v_index + 1, v_name;
    end if;
    v_arguments := v_arguments
      || case when v_arguments = '' then '' else ', ' end
      || format('%I => %s::%s', v_name, v_placeholder, v_type);
  end loop;

  execute format(
    'select to_jsonb(result) from public.voiceup_commit_workspace_state_v2(%s) result',
    v_arguments
  )
  into v_result
  using p_workspace_id, p_expected_version, p_base_state, p_next_state,
        p_public_rows, p_actor_id, p_reason, p_allow_create;
  return v_result;
end;
$p0$;

create or replace function pg_temp.p0_public_rows(p_state jsonb)
returns jsonb
language sql
immutable
as $p0$
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'workspace_id', p_state ->> 'workspaceId',
      'campaign_id', campaign ->> 'id',
      'slug', campaign ->> 'slug',
      'status', campaign ->> 'status',
      'campaign', campaign,
      'organization', p_state -> 'organization'
    )),
    '[]'::jsonb
  )
  from jsonb_array_elements(coalesce(p_state -> 'campaigns', '[]'::jsonb)) campaign
  where campaign ->> 'status' = 'Published';
$p0$;

create or replace function pg_temp.p0_recover(
  p_workspace_id text,
  p_campaign_id text,
  p_history_version text,
  p_expected_workspace_version text,
  p_actor_id text,
  p_reason text,
  p_public_rows text
) returns jsonb
language plpgsql
as $p0$
declare
  v_proc pg_proc%rowtype;
  v_index integer;
  v_name text;
  v_type text;
  v_placeholder text;
  v_arguments text := '';
  v_result jsonb;
begin
  select p.*
    into strict v_proc
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'voiceup_recover_campaign_configuration_v1';

  for v_index in 0 .. v_proc.pronargs - 1 loop
    v_name := v_proc.proargnames[v_index + 1];
    v_type := format_type(v_proc.proargtypes[v_index], null);
    v_placeholder := case lower(v_name)
      when 'p_workspace_id' then '$1'
      when 'p_campaign_id' then '$2'
      when 'p_history_version' then '$3'
      when 'p_version' then '$3'
      when 'p_target_version' then '$3'
      when 'p_expected_version' then '$4'
      when 'p_expected_workspace_version' then '$4'
      when 'p_expected_updated_at' then '$4'
      when 'p_actor_id' then '$5'
      when 'p_actor_user_id' then '$5'
      when 'p_reason' then '$6'
      when 'p_change_reason' then '$6'
      when 'p_public_rows' then '$7'
      when 'p_public_campaigns' then '$7'
      when 'p_public_campaign_rows' then '$7'
      else null
    end;
    if v_name is null or v_placeholder is null then
      raise exception 'Unsupported voiceup_recover_campaign_configuration_v1 argument at position %: %', v_index + 1, v_name;
    end if;
    v_arguments := v_arguments
      || case when v_arguments = '' then '' else ', ' end
      || format('%I => %s::%s', v_name, v_placeholder, v_type);
  end loop;

  execute format(
    'select to_jsonb(result) from public.voiceup_recover_campaign_configuration_v1(%s) result',
    v_arguments
  )
  into v_result
  using p_workspace_id, p_campaign_id, p_history_version,
        p_expected_workspace_version, p_actor_id, p_reason, p_public_rows;
  return v_result;
end;
$p0$;


begin;
set local lock_timeout = '2s';
do $p0$
declare
  v_failed boolean := false;
  v_error text;
  v_state text;
begin
  begin
    perform pg_temp.p0_commit(
      'p0-cert-' || current_setting('p0.run_id') || '-concurrent-b',
      null,
      '{}',
      pg_temp.p0_campaign_state(
        'p0-cert-' || current_setting('p0.run_id') || '-concurrent-b',
        'p0-org-' || current_setting('p0.run_id') || '-concurrent-b',
        'p0-campaign-' || current_setting('p0.run_id') || '-concurrent-b',
        'p0-cert-' || current_setting('p0.run_id') || '-concurrent-slug'
      )::text,
      '[]',
      '00000000-0000-4000-8000-000000000001',
      'P0 concurrent claim B',
      'true'
    );
  exception when others then
    v_failed := true;
    v_error := sqlerrm;
    v_state := sqlstate;
  end;
  if not v_failed
     or v_state not in ('55P03', '57014')
     or v_error !~* '(lock timeout|canceling statement)' then
    raise exception 'Concurrent claim was not serialized by the canonical unique ownership constraint; state=%, error=%', v_state, v_error;
  end if;
end;
$p0$;
rollback;
select 'P0_SESSION_B_SERIALIZED_AND_ROLLED_BACK' as p0_marker;
