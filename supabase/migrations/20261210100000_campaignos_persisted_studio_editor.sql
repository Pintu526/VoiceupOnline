-- Persist working revisions separately from the effective public configuration.
begin;

alter table public.voiceup_campaign_studio_revisions
  add column cp2_base_checksum text check (cp2_base_checksum ~ '^[0-9a-f]{64}$');

create function public.voiceup_campaign_studio_configuration(p_campaign jsonb)
returns jsonb
language sql immutable
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'title', coalesce(p_campaign->>'title', ''),
    'description', coalesce(p_campaign->>'description', ''),
    'appealContent', coalesce(p_campaign->>'appealContent', ''),
    'consentText', coalesce(p_campaign->>'consentText', ''),
    'screenOtpEnabled', p_campaign->'screenOtpEnabled',
    'smsOtpEnabled', p_campaign->'smsOtpEnabled'
  );
$$;

create function public.voiceup_campaign_studio_validate_configuration(p_configuration jsonb)
returns boolean
language sql immutable
set search_path = pg_catalog
as $$
  select coalesce(
    jsonb_typeof(p_configuration) = 'object'
    and p_configuration = jsonb_build_object(
      'title', p_configuration->'title', 'description', p_configuration->'description',
      'appealContent', p_configuration->'appealContent', 'consentText', p_configuration->'consentText',
      'screenOtpEnabled', p_configuration->'screenOtpEnabled', 'smsOtpEnabled', p_configuration->'smsOtpEnabled')
    and jsonb_typeof(p_configuration->'title') = 'string'
    and char_length(p_configuration->>'title') <= 200
    and jsonb_typeof(p_configuration->'description') = 'string'
    and char_length(p_configuration->>'description') <= 12000
    and jsonb_typeof(p_configuration->'appealContent') = 'string'
    and char_length(p_configuration->>'appealContent') <= 12000
    and jsonb_typeof(p_configuration->'consentText') = 'string'
    and char_length(p_configuration->>'consentText') <= 12000
    and jsonb_typeof(p_configuration->'screenOtpEnabled') in ('boolean', 'null')
    and jsonb_typeof(p_configuration->'smsOtpEnabled') in ('boolean', 'null'), false);
$$;

create function public.voiceup_campaign_studio_editor_state(p_workspace_id text, p_campaign_id text)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public
as $$
declare
  v_campaign jsonb;
  v_revisions jsonb;
begin
  if public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id) is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  select c.value into strict v_campaign
    from public.voiceup_workspaces w
    cross join lateral jsonb_array_elements(w.data->'campaigns') c
    where w.id = p_workspace_id and c.value->>'id' = p_campaign_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', history.id, 'sequence', history.sequence, 'status', history.status,
    'checksum', history.checksum, 'createdAt', history.created_at,
    'configuration', history.snapshot->'configuration'
  ) order by history.sequence desc), '[]'::jsonb) into v_revisions
  from (
    select id, sequence, status, checksum, created_at, snapshot
    from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and cp2_base_checksum is not null
    order by sequence desc limit 30
  ) history;

  return jsonb_build_object('current', public.voiceup_campaign_studio_configuration(v_campaign),
    'currentChecksum', public.voiceup_campaign_studio_snapshot_checksum(public.voiceup_campaign_studio_configuration(v_campaign)),
    'verificationLocked', coalesce(jsonb_typeof(v_campaign->'studioPolicy') = 'object', false),
    'published', v_campaign->>'status' = 'Published',
    'revisions', v_revisions);
end;
$$;

create function public.voiceup_campaign_studio_editor_save(
  p_workspace_id text, p_campaign_id text, p_expected_revision_id uuid,
  p_expected_current_checksum text, p_configuration jsonb, p_restore_revision_id uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_editor jsonb;
  v_current_checksum text;
  v_configuration jsonb;
  v_snapshot jsonb;
  v_previous uuid;
  v_sequence bigint;
begin
  if public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id) is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  perform 1 from public.voiceup_workspaces where id = p_workspace_id for update;
  v_editor := public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  v_current_checksum := v_editor->>'currentChecksum';
  v_previous := (v_editor #>> '{revisions,0,id}')::uuid;
  if p_expected_revision_id is distinct from v_previous or p_expected_current_checksum is distinct from v_current_checksum then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;

  if p_restore_revision_id is null then
    v_configuration := p_configuration;
  else
    select snapshot->'configuration' into v_configuration from public.voiceup_campaign_studio_revisions
      where id = p_restore_revision_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id
        and cp2_base_checksum is not null and published_at is not null;
    if not found or p_configuration is not null then
      raise exception using errcode = '22023', message = 'campaign_studio_restore_invalid';
    end if;
  end if;

  if not public.voiceup_campaign_studio_validate_configuration(v_configuration) then
    raise exception using errcode = '22023', message = 'campaign_studio_configuration_invalid';
  end if;
  if v_editor->'verificationLocked' = 'true'::jsonb and (
    v_configuration->'screenOtpEnabled' is distinct from v_editor #> '{current,screenOtpEnabled}'
    or v_configuration->'smsOtpEnabled' is distinct from v_editor #> '{current,smsOtpEnabled}'
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_verification_locked';
  end if;

  select coalesce(max(sequence), 0) + 1 into v_sequence from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  v_snapshot := jsonb_build_object('schemaVersion', 1, 'configuration', v_configuration);
  insert into public.voiceup_campaign_studio_revisions (
    workspace_id, campaign_id, sequence, status, schema_version, snapshot, checksum,
    created_by, source_revision_id, rollback_of_revision_id, cp2_base_checksum
  ) values (p_workspace_id, p_campaign_id, v_sequence, 'draft', 1, v_snapshot,
    public.voiceup_campaign_studio_snapshot_checksum(v_snapshot), auth.uid(), v_previous,
    p_restore_revision_id, v_current_checksum);
  return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
end;
$$;

create function public.voiceup_campaign_studio_editor_publish(
  p_workspace_id text, p_campaign_id text, p_revision_id uuid, p_expected_checksum text
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_role text;
  v_workspace public.voiceup_workspaces%rowtype;
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
  v_campaign jsonb;
  v_configuration jsonb;
  v_current jsonb;
  v_next_campaign jsonb;
  v_next_campaigns jsonb;
  v_editor jsonb;
begin
  v_role := public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  select * into strict v_workspace from public.voiceup_workspaces where id = p_workspace_id for update;
  v_role := public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  select * into v_revision from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and cp2_base_checksum is not null
    order by sequence desc limit 1;
  if not found or v_revision.id is distinct from p_revision_id
     or p_expected_checksum is distinct from v_revision.checksum
     or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  select value into strict v_campaign from jsonb_array_elements(v_workspace.data->'campaigns')
    where value->>'id' = p_campaign_id;
  v_current := public.voiceup_campaign_studio_configuration(v_campaign);
  v_configuration := v_revision.snapshot->'configuration';
  if v_revision.status = 'published' and v_current = v_configuration then
    return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  end if;
  if v_revision.status <> 'draft'
     or v_revision.cp2_base_checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_current) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  -- Configuration revisions leave lifecycle changes to the existing administration controls.
  if v_campaign->>'status' is distinct from 'Published'
     or (v_role = 'campaign_admin' and v_campaign->'publishingLockedBySaas' = 'true'::jsonb)
     or not coalesce(v_workspace.data #>> '{organization,subscriptionStatus}' = 'Active' or (
       v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial'
       and (v_workspace.data #>> '{organization,trialEndsAt}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       and (v_workspace.data #>> '{organization,trialEndsAt}') >= to_char(current_date, 'YYYY-MM-DD')
     ), false) then
    raise exception using errcode = '42501', message = 'campaign_studio_publish_unavailable';
  end if;
  if not public.voiceup_campaign_studio_validate_configuration(v_configuration)
     or nullif(btrim(v_configuration->>'title'), '') is null
     or nullif(btrim(v_configuration->>'consentText'), '') is null then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_incomplete';
  end if;
  if jsonb_typeof(v_campaign->'studioPolicy') = 'object' and (
    v_configuration->'screenOtpEnabled' is distinct from v_current->'screenOtpEnabled'
    or v_configuration->'smsOtpEnabled' is distinct from v_current->'smsOtpEnabled'
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_verification_locked';
  end if;
  if v_configuration->'smsOtpEnabled' = 'true'::jsonb
     and v_current->'smsOtpEnabled' is distinct from 'true'::jsonb
     and not coalesce((v_workspace.data #> '{organization,enabledFeatureKeys}') @> '["sms"]'::jsonb, false) then
    raise exception using errcode = '42501', message = 'campaign_studio_sms_not_allocated';
  end if;

  v_next_campaign := (v_campaign - 'screenOtpEnabled' - 'smsOtpEnabled') || jsonb_strip_nulls(v_configuration);
  select jsonb_agg(case when value->>'id' = p_campaign_id then v_next_campaign else value end order by ordinality)
    into v_next_campaigns from jsonb_array_elements(v_workspace.data->'campaigns') with ordinality;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions set status = 'published', published_at = clock_timestamp(), published_by = auth.uid()
    where id = v_revision.id;
  perform public.voiceup_commit_workspace_state_v2(
    p_workspace_id, v_workspace.updated_at, v_workspace.data,
    jsonb_set(v_workspace.data, '{campaigns}', v_next_campaigns), '[]'::jsonb,
    false, auth.uid(), 'campaign_studio_revision'
  );
  v_editor := public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  if v_editor->'current' is distinct from v_configuration or not exists (
    select 1 from public.voiceup_public_campaign_index projection
    where projection.workspace_id = p_workspace_id and projection.campaign_id = p_campaign_id
      and projection.status = 'Published'
      and public.voiceup_campaign_studio_configuration(projection.campaign) = v_configuration
  ) then
    raise exception using errcode = '40001', message = 'campaign_studio_projection_conflict';
  end if;
  return v_editor;
end;
$$;

-- Once a configuration is managed here, a legacy workspace save may still update
-- unrelated campaign fields but cannot bypass the revision path for these fields.
create function public.voiceup_campaign_studio_preserve_published()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if new.data->'campaigns' is distinct from old.data->'campaigns' and exists (
    select 1 from public.voiceup_campaign_studio_revisions r
    where r.workspace_id = old.id and r.status = 'published' and r.cp2_base_checksum is not null
      and not exists (
        select 1 from jsonb_array_elements(new.data->'campaigns') campaign
        where campaign->>'id' = r.campaign_id
          and public.voiceup_campaign_studio_configuration(campaign) = r.snapshot->'configuration'
      )
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_use_revision_editor';
  end if;
  return new;
end;
$$;

create trigger voiceup_campaign_studio_preserve_published
before update of data on public.voiceup_workspaces
for each row execute function public.voiceup_campaign_studio_preserve_published();

-- Keep the historical RPC for existing consumers outside revision-managed campaigns.
create or replace function public.voiceup_publish_campaign_studio_revision(
  p_revision_id uuid, p_expected_checksum text
)
returns public.voiceup_campaign_studio_revisions
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
begin
  select * into v_revision from public.voiceup_campaign_studio_revisions where id = p_revision_id;
  if not found or public.voiceup_governance_campaign_role(v_revision.workspace_id, v_revision.campaign_id) is null then
    raise exception using errcode = '42501', message = 'voiceup:campaign_studio_publish_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_revision.workspace_id || ':' || v_revision.campaign_id, 0));
  select * into v_revision from public.voiceup_campaign_studio_revisions where id = p_revision_id for update;
  if not found or v_revision.status <> 'draft'
     or p_expected_checksum is distinct from v_revision.checksum
     or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode = '40001', message = 'voiceup:campaign_studio_preview_stale';
  end if;
  if exists (select 1 from public.voiceup_campaign_studio_revisions r
    where r.workspace_id = v_revision.workspace_id and r.campaign_id = v_revision.campaign_id and r.cp2_base_checksum is not null) then
    raise exception using errcode = '42501', message = 'campaign_studio_use_revision_editor';
  end if;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
    where workspace_id = v_revision.workspace_id and campaign_id = v_revision.campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions set status = 'published', published_by = auth.uid(), published_at = now()
    where id = p_revision_id returning * into v_revision;
  return v_revision;
end;
$$;

revoke all on function public.voiceup_campaign_studio_configuration(jsonb),
  public.voiceup_campaign_studio_validate_configuration(jsonb),
  public.voiceup_campaign_studio_preserve_published(),
  public.voiceup_campaign_studio_editor_state(text, text),
  public.voiceup_campaign_studio_editor_save(text, text, uuid, text, jsonb, uuid),
  public.voiceup_campaign_studio_editor_publish(text, text, uuid, text)
from public, anon, authenticated;
grant execute on function public.voiceup_campaign_studio_editor_state(text, text),
  public.voiceup_campaign_studio_editor_save(text, text, uuid, text, jsonb, uuid),
  public.voiceup_campaign_studio_editor_publish(text, text, uuid, text)
to authenticated;

commit;
