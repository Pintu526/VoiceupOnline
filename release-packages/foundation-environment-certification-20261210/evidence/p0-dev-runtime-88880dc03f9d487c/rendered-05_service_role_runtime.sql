
select set_config('p0.project_ref', 'ravweavcfrpiykfgtmbf', false);
select set_config('p0.run_id', '88880dc03f9d487c', false);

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
set local role service_role;

do $p0$
declare
  v_run text := current_setting('p0.run_id');
  v_actor text := '00000000-0000-4000-8000-000000000001';
  v_workspace text := 'p0-cert-' || v_run || '-service';
  v_organization text := 'p0-org-' || v_run || '-service';
  v_campaign text := 'p0-campaign-' || v_run || '-service';
  v_slug text := 'p0-cert-' || v_run || '-service';
  v_initial jsonb;
  v_changed jsonb;
  v_saved jsonb;
  v_updated_at timestamptz;
  v_history_version bigint;
  v_direct_write_denied boolean := false;
begin
  begin
    insert into public.voiceup_workspaces(id, data)
    values ('p0-direct-write-must-fail-' || v_run, '{}'::jsonb);
  exception when insufficient_privilege then
    v_direct_write_denied := true;
  end;
  if not v_direct_write_denied then
    raise exception 'service_role direct workspace write was not denied';
  end if;

  v_initial := pg_temp.p0_campaign_state(
    v_workspace,
    v_organization,
    v_campaign,
    v_slug,
    'Draft',
    'Service-role original',
    jsonb_build_object('originalOnly', true, 'adminPasscode', 'initial-secret')
  );
  perform pg_temp.p0_commit(
    v_workspace, null, '{}', v_initial::text, '[]', v_actor,
    'P0 service-role create', 'true'
  );

  select data, updated_at into strict v_saved, v_updated_at
  from public.voiceup_workspaces where id = v_workspace;
  select min(version) into strict v_history_version
  from public.voiceup_campaign_configuration_history
  where workspace_id = v_workspace and campaign_id = v_campaign;
  if v_history_version is distinct from 1 then
    raise exception 'service-role create did not preserve original history version 1';
  end if;

  v_changed := jsonb_set(v_saved, '{campaigns,0,title}', to_jsonb('Service-role edited'::text), false);
  v_changed := jsonb_set(v_changed, '{campaigns,0,obsoleteField}', to_jsonb('remove-me'::text), true);
  v_changed := jsonb_set(v_changed, '{campaigns,0,adminPasscode}', to_jsonb('rotated-secret'::text), true);
  perform pg_temp.p0_commit(
    v_workspace, v_updated_at::text, v_saved::text, v_changed::text, '[]', v_actor,
    'P0 service-role edit', 'false'
  );

  select data, updated_at into strict v_saved, v_updated_at
  from public.voiceup_workspaces where id = v_workspace;
  perform pg_temp.p0_recover(
    v_workspace, v_campaign, v_history_version::text, v_updated_at::text,
    v_actor, 'P0 service-role recovery', '[]'
  );

  select data into strict v_saved
  from public.voiceup_workspaces where id = v_workspace;
  if v_saved #>> '{campaigns,0,title}' is distinct from 'Service-role original'
     or v_saved #> '{campaigns,0,originalOnly}' is distinct from 'true'::jsonb
     or v_saved #> '{campaigns,0,obsoleteField}' is not null
     or v_saved #>> '{campaigns,0,adminPasscode}' is distinct from 'rotated-secret' then
    raise exception 'service-role targeted recovery result is not authoritative: %', v_saved #> '{campaigns,0}';
  end if;
end;
$p0$;

select 'P0_SERVICE_ROLE_RUNTIME_ROLLED_BACK' as p0_marker;
rollback;

