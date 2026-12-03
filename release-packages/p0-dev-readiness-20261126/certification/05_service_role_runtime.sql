\set ON_ERROR_STOP on
\ir _harness.sql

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
