
select set_config('p0.project_ref', 'ravweavcfrpiykfgtmbf', false);
select set_config('p0.run_id', 'baf4651973564cb9', false);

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

do $p0$
declare
  v_run text := current_setting('p0.run_id');
  v_actor text := '00000000-0000-4000-8000-000000000001';
  v_ws_a text := 'p0-cert-' || v_run || '-a';
  v_ws_b text := 'p0-cert-' || v_run || '-b';
  v_org_a text := 'p0-org-' || v_run || '-a';
  v_org_b text := 'p0-org-' || v_run || '-b';
  v_campaign_a text := 'p0-campaign-' || v_run || '-a';
  v_campaign_b text := 'p0-campaign-' || v_run || '-b';
  v_slug text := 'p0-cert-' || v_run || '-draft';
  v_state_a jsonb;
  v_state_b jsonb;
  v_failed boolean := false;
  v_error text;
begin
  v_state_a := pg_temp.p0_campaign_state(v_ws_a, v_org_a, v_campaign_a, v_slug);
  v_state_b := pg_temp.p0_campaign_state(v_ws_b, v_org_b, v_campaign_b, v_slug);

  perform pg_temp.p0_commit(v_ws_a, null, '{}', v_state_a::text, '[]', v_actor, 'P0 unpublished fixture A', 'true');
  begin
    perform pg_temp.p0_commit(v_ws_b, null, '{}', v_state_b::text, '[]', v_actor, 'P0 unpublished fixture B', 'true');
  exception when others then
    v_failed := true;
    v_error := sqlerrm;
  end;
  if not v_failed or v_error !~* '(slug|campaign|identity|owned|duplicate|unique)' then
    raise exception 'Duplicate unpublished slug was not rejected authoritatively; error=%', v_error;
  end if;

  v_failed := false;
  v_error := null;
  v_state_b := pg_temp.p0_campaign_state(
    v_ws_b,
    v_org_b,
    v_campaign_b,
    'p0-cert-' || v_run || '-null',
    'Draft',
    'NULL identity fixture',
    jsonb_build_object('id', null)
  );
  begin
    perform pg_temp.p0_commit(v_ws_b, null, '{}', v_state_b::text, '[]', v_actor, 'P0 NULL fixture', 'true');
  exception when others then
    v_failed := true;
    v_error := sqlerrm;
  end;
  if not v_failed or v_error !~* '(null|missing|mandatory|workspace|identity)' then
    raise exception 'NULL campaign ownership was not rejected explicitly; error=%', v_error;
  end if;
end;
$p0$;

-- Install a disposable authoritative-field trigger inside this transaction. It
-- is rolled back with every fixture and cannot survive certification.
create or replace function pg_temp.p0_authoritative_field_trigger()
returns trigger
language plpgsql
as $p0$
begin
  if coalesce(to_jsonb(new) ->> 'workspace_id', to_jsonb(new) ->> 'id')
    = current_setting('p0.trigger_workspace', true) then
    new.data := jsonb_set(
      new.data,
      '{campaigns,0,title}',
      to_jsonb('Trigger authoritative title'::text),
      false
    );
  end if;
  return new;
end;
$p0$;

create trigger zz_p0_cert_authoritative_field
before update on public.voiceup_workspaces
for each row execute function pg_temp.p0_authoritative_field_trigger();

do $p0$
declare
  v_run text := current_setting('p0.run_id');
  v_actor text := '00000000-0000-4000-8000-000000000001';
  v_workspace text := 'p0-cert-' || v_run || '-trigger';
  v_organization text := 'p0-org-' || v_run || '-trigger';
  v_campaign text := 'p0-campaign-' || v_run || '-trigger';
  v_slug text := 'p0-cert-' || v_run || '-trigger';
  v_initial jsonb;
  v_changed jsonb;
  v_row jsonb;
  v_public jsonb;
  v_result jsonb;
  v_metric_total text;
  v_metric_verified text;
  v_metric_online text;
  v_metric_progress text;
begin
  v_initial := pg_temp.p0_campaign_state(v_workspace, v_organization, v_campaign, v_slug, 'Published', 'Original title');
  v_initial := jsonb_set(v_initial, '{campaigns,0,currentSignatures}', '1'::jsonb, false);
  v_initial := jsonb_set(
    v_initial,
    '{signers}',
    jsonb_build_array(jsonb_build_object(
      'id', 'p0-signer-' || v_run,
      'workspaceId', v_workspace,
      'campaignId', v_campaign,
      'name', 'Synthetic Signer',
      'email', 'p0-cert@example.invalid',
      'signedAt', '2026-11-26T00:00:00.000Z',
      'status', 'verified',
      'source', 'online',
      'consent', true
    )),
    false
  );
  perform pg_temp.p0_commit(v_workspace, null, '{}', v_initial::text, pg_temp.p0_public_rows(v_initial)::text, v_actor, 'P0 trigger fixture create', 'true');

  select to_jsonb(w) into strict v_row
  from public.voiceup_workspaces w
  where coalesce(to_jsonb(w) ->> 'workspace_id', to_jsonb(w) ->> 'id') = v_workspace;
  perform set_config('p0.trigger_workspace', v_workspace, true);

  v_changed := jsonb_set(v_row -> 'data', '{campaigns,0,title}', to_jsonb('Caller supplied title'::text), false);
  v_result := pg_temp.p0_commit(
    v_workspace,
    v_row ->> 'updated_at',
    (v_row -> 'data')::text,
    v_changed::text,
    pg_temp.p0_public_rows(v_changed)::text,
    v_actor,
    'P0 trigger authoritative update',
    'false'
  );

  select to_jsonb(w) into strict v_row
  from public.voiceup_workspaces w
  where coalesce(to_jsonb(w) ->> 'workspace_id', to_jsonb(w) ->> 'id') = v_workspace;
  if v_row #>> '{data,campaigns,0,title}' is distinct from 'Trigger authoritative title' then
    raise exception 'Persisted state did not retain trigger-authoritative value: %', v_row;
  end if;
  if v_result::text not like '%Trigger authoritative title%' then
    raise exception 'RPC result did not return authoritative post-trigger state: %', v_result;
  end if;

  select to_jsonb(i) into strict v_public
  from public.voiceup_public_campaign_index i
  where coalesce(to_jsonb(i) ->> 'campaign_id', to_jsonb(i) #>> '{campaign,id}') = v_campaign;
  if v_public::text not like '%Trigger authoritative title%' then
    raise exception 'Public projection is stale relative to authoritative state: %', v_public;
  end if;
  if v_public::text ~* '(adminPasscode|adminEmail|adminUrl|adminProvisioningStatus|locationReference)' then
    raise exception 'Public projection exposes protected data: %', v_public;
  end if;
  v_metric_total := v_public #>> '{metrics,total}';
  v_metric_verified := v_public #>> '{metrics,verified}';
  v_metric_online := v_public #>> '{metrics,online}';
  v_metric_progress := v_public #>> '{metrics,progress}';
  if v_metric_total is distinct from '1'
     or v_metric_verified is distinct from '1'
     or v_metric_online is distinct from '1'
     or v_metric_progress is distinct from '1' then
    raise exception 'Public metrics are inconsistent with authoritative campaign state: %', v_public;
  end if;
end;
$p0$;

-- Atomic rollback: a projection failure must roll back workspace state, history,
-- registry changes, and every public row in the same transaction.
create or replace function pg_temp.p0_reject_projection_trigger()
returns trigger
language plpgsql
as $p0$
begin
  if coalesce(to_jsonb(new) ->> 'workspace_id', '') = current_setting('p0.reject_workspace', true) then
    raise exception 'P0 injected projection failure';
  end if;
  return new;
end;
$p0$;

create trigger zz_p0_cert_reject_projection
before insert or update on public.voiceup_public_campaign_index
for each row execute function pg_temp.p0_reject_projection_trigger();

do $p0$
declare
  v_run text := current_setting('p0.run_id');
  v_actor text := '00000000-0000-4000-8000-000000000001';
  v_workspace text := 'p0-cert-' || v_run || '-atomic';
  v_organization text := 'p0-org-' || v_run || '-atomic';
  v_campaign text := 'p0-campaign-' || v_run || '-atomic';
  v_slug text := 'p0-cert-' || v_run || '-atomic';
  v_initial jsonb;
  v_changed jsonb;
  v_before jsonb;
  v_after jsonb;
  v_public_before jsonb;
  v_public_after jsonb;
  v_history_before bigint;
  v_history_after bigint;
  v_failed boolean := false;
begin
  v_initial := pg_temp.p0_campaign_state(v_workspace, v_organization, v_campaign, v_slug, 'Published', 'Atomic original');
  perform pg_temp.p0_commit(v_workspace, null, '{}', v_initial::text, pg_temp.p0_public_rows(v_initial)::text, v_actor, 'P0 atomic fixture create', 'true');

  select to_jsonb(w) into strict v_before
  from public.voiceup_workspaces w
  where coalesce(to_jsonb(w) ->> 'workspace_id', to_jsonb(w) ->> 'id') = v_workspace;
  select to_jsonb(i) into strict v_public_before
  from public.voiceup_public_campaign_index i
  where coalesce(to_jsonb(i) ->> 'campaign_id', to_jsonb(i) #>> '{campaign,id}') = v_campaign;
  select count(*) into v_history_before
  from public.voiceup_campaign_configuration_history h
  where coalesce(to_jsonb(h) ->> 'campaign_id', '') = v_campaign;

  perform set_config('p0.reject_workspace', v_workspace, true);
  v_changed := jsonb_set(v_before -> 'data', '{campaigns,0,title}', to_jsonb('Must roll back'::text), false);
  begin
    perform pg_temp.p0_commit(
      v_workspace,
      v_before ->> 'updated_at',
      (v_before -> 'data')::text,
      v_changed::text,
      pg_temp.p0_public_rows(v_changed)::text,
      v_actor,
      'P0 atomic failure injection',
      'false'
    );
  exception when others then
    if sqlerrm not like '%P0 injected projection failure%' then raise; end if;
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Injected projection failure unexpectedly committed';
  end if;

  select to_jsonb(w) into strict v_after
  from public.voiceup_workspaces w
  where coalesce(to_jsonb(w) ->> 'workspace_id', to_jsonb(w) ->> 'id') = v_workspace;
  select to_jsonb(i) into strict v_public_after
  from public.voiceup_public_campaign_index i
  where coalesce(to_jsonb(i) ->> 'campaign_id', to_jsonb(i) #>> '{campaign,id}') = v_campaign;
  select count(*) into v_history_after
  from public.voiceup_campaign_configuration_history h
  where coalesce(to_jsonb(h) ->> 'campaign_id', '') = v_campaign;
  if v_after is distinct from v_before
     or v_public_after is distinct from v_public_before
     or v_history_after is distinct from v_history_before then
    raise exception 'Atomic rollback failed: workspace before=%, workspace after=%, public before=%, public after=%, history before=%, history after=%',
      v_before, v_after, v_public_before, v_public_after, v_history_before, v_history_after;
  end if;
end;
$p0$;

rollback;

