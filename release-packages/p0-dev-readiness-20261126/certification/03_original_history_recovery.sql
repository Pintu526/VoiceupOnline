\set ON_ERROR_STOP on
\ir _harness.sql

begin;

do $p0$
declare
  v_run text := current_setting('p0.run_id');
  v_actor text := '00000000-0000-4000-8000-000000000001';
  v_workspace text := 'p0-cert-' || v_run || '-recovery';
  v_organization text := 'p0-org-' || v_run || '-recovery';
  v_campaign text := 'p0-campaign-' || v_run || '-recovery';
  v_sibling text := 'p0-campaign-' || v_run || '-sibling';
  v_slug text := 'p0-cert-' || v_run || '-recovery';
  v_initial jsonb;
  v_changed jsonb;
  v_sibling_campaign jsonb;
  v_row jsonb;
  v_history jsonb;
  v_target_version text;
  v_recovered_campaign jsonb;
  v_recovered_sibling jsonb;
begin
  v_initial := pg_temp.p0_campaign_state(
    v_workspace,
    v_organization,
    v_campaign,
    v_slug,
    'Draft',
    'Original pre-edit title',
    jsonb_build_object('adminPasscode', 'initial-secret', 'originalOnly', true)
  );
  v_sibling_campaign := jsonb_build_object(
    'id', v_sibling,
    'workspaceId', v_workspace,
    'organizationId', v_organization,
    'slug', 'p0-cert-' || v_run || '-sibling',
    'title', 'Sibling original',
    'description', 'Must not be changed by targeted recovery',
    'status', 'Draft',
    'goal', 50,
    'currentSignatures', 0,
    'requiredFields', jsonb_build_array('name'),
    'createdAt', '2026-11-26T00:00:00.000Z',
    'updatedAt', '2026-11-26T00:00:00.000Z'
  );
  v_initial := jsonb_set(
    v_initial,
    '{campaigns}',
    (v_initial -> 'campaigns') || jsonb_build_array(v_sibling_campaign),
    false
  );

  perform pg_temp.p0_commit(v_workspace, null, '{}', v_initial::text, '[]', v_actor, 'P0 original history fixture', 'true');

  select to_jsonb(w) into strict v_row
  from public.voiceup_workspaces w
  where coalesce(to_jsonb(w) ->> 'workspace_id', to_jsonb(w) ->> 'id') = v_workspace;

  select to_jsonb(h) into strict v_history
  from public.voiceup_campaign_configuration_history h
  where coalesce(to_jsonb(h) ->> 'campaign_id', '') = v_campaign
  order by coalesce(
    nullif(to_jsonb(h) ->> 'configuration_version', '')::bigint,
    nullif(to_jsonb(h) ->> 'version', '')::bigint,
    1
  )
  limit 1;
  if v_history::text not like '%Original pre-edit title%' then
    raise exception 'Initial pre-edit campaign configuration was not captured: %', v_history;
  end if;
  v_target_version := coalesce(
    v_history ->> 'configuration_version',
    v_history ->> 'version',
    '1'
  );

  v_changed := jsonb_set(v_row -> 'data', '{campaigns,0,title}', to_jsonb('Edited title'::text), false);
  v_changed := jsonb_set(v_changed, '{campaigns,0,obsoleteField}', to_jsonb('remove-me'::text), true);
  v_changed := jsonb_set(v_changed, '{campaigns,0,adminPasscode}', to_jsonb('rotated-secret'::text), true);
  v_changed := jsonb_set(v_changed, '{campaigns,1,title}', to_jsonb('Sibling current'::text), false);
  perform pg_temp.p0_commit(
    v_workspace,
    v_row ->> 'updated_at',
    (v_row -> 'data')::text,
    v_changed::text,
    '[]',
    v_actor,
    'P0 edit before recovery',
    'false'
  );

  select to_jsonb(w) into strict v_row
  from public.voiceup_workspaces w
  where coalesce(to_jsonb(w) ->> 'workspace_id', to_jsonb(w) ->> 'id') = v_workspace;
  perform pg_temp.p0_recover(
    v_workspace,
    v_campaign,
    v_target_version,
    v_row ->> 'updated_at',
    v_actor,
    'P0 recover original configuration',
    '[]'
  );

  select to_jsonb(w) into strict v_row
  from public.voiceup_workspaces w
  where coalesce(to_jsonb(w) ->> 'workspace_id', to_jsonb(w) ->> 'id') = v_workspace;
  select campaign into strict v_recovered_campaign
  from jsonb_array_elements(v_row #> '{data,campaigns}') campaign
  where campaign ->> 'id' = v_campaign;
  select campaign into strict v_recovered_sibling
  from jsonb_array_elements(v_row #> '{data,campaigns}') campaign
  where campaign ->> 'id' = v_sibling;

  if v_recovered_campaign ->> 'title' is distinct from 'Original pre-edit title' then
    raise exception 'Recovery did not restore original title: %', v_recovered_campaign;
  end if;
  if v_recovered_campaign ? 'obsoleteField' then
    raise exception 'Recovery retained obsolete configuration field: %', v_recovered_campaign;
  end if;
  if v_recovered_campaign ->> 'adminPasscode' is distinct from 'rotated-secret' then
    raise exception 'Recovery did not preserve protected current metadata: %', v_recovered_campaign;
  end if;
  if v_recovered_sibling ->> 'title' is distinct from 'Sibling current' then
    raise exception 'Targeted recovery changed an unrelated campaign: %', v_recovered_sibling;
  end if;
end;
$p0$;

rollback;
