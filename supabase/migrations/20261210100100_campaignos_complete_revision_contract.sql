-- CP2 extends the revision checkpoint with first publication and explicit verification choices.

begin;



-- The canonical writer reserves the campaign identity before inserting a new workspace.

-- Keep the foreign key enforced at transaction commit, including failed new-workspace requests.

alter table public.voiceup_campaign_identity_registry

  alter constraint voiceup_campaign_identity_registry_workspace_id_fkey deferrable initially deferred;



create or replace function public.voiceup_campaign_studio_configuration(p_campaign jsonb)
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
    'smsOtpEnabled', p_campaign->'smsOtpEnabled',
    'requiredFields', p_campaign->'requiredFields',
    'goal', p_campaign->'goal',
    'category', p_campaign->'category',
    'startDate', p_campaign->'startDate',
    'endDate', p_campaign->'endDate',
    'thankYouMessage', p_campaign->'thankYouMessage',
    'socialShareText', p_campaign->'socialShareText',
    'participantUpdateMessage', p_campaign->'participantUpdateMessage',
    'studioVerificationUsesCampaignFlags', (p_campaign->'studioVerificationUsesCampaignFlags' is not distinct from 'true'::jsonb)
  );
$$;

create or replace function public.voiceup_campaign_studio_validate_configuration(p_configuration jsonb)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select case when jsonb_typeof(p_configuration) is distinct from 'object' then false else coalesce(
    (p_configuration - array['title', 'description', 'appealContent', 'consentText', 'screenOtpEnabled', 'smsOtpEnabled', 'requiredFields', 'goal', 'category', 'startDate', 'endDate', 'thankYouMessage', 'socialShareText', 'participantUpdateMessage', 'studioVerificationUsesCampaignFlags']) = '{}'::jsonb
    and (jsonb_typeof(p_configuration->'title') = 'string' and char_length(p_configuration->>'title') <= 200)
    and (jsonb_typeof(p_configuration->'description') = 'string' and char_length(p_configuration->>'description') <= 12000)
    and (jsonb_typeof(p_configuration->'appealContent') = 'string' and char_length(p_configuration->>'appealContent') <= 12000)
    and (jsonb_typeof(p_configuration->'consentText') = 'string' and char_length(p_configuration->>'consentText') <= 12000)
    and jsonb_typeof(p_configuration->'screenOtpEnabled') in ('boolean', 'null')
    and jsonb_typeof(p_configuration->'smsOtpEnabled') in ('boolean', 'null')
    and jsonb_typeof(p_configuration->'studioVerificationUsesCampaignFlags') = 'boolean'
    and coalesce(jsonb_typeof(p_configuration->'requiredFields'), 'null') in ('array', 'null')
    and not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_configuration->'requiredFields')='array'
        then p_configuration->'requiredFields' else '[]'::jsonb end) f
      where jsonb_typeof(f) <> 'string' or f #>> '{}' not in ('name','email','phone','address','postalCode','country','state','district','block','panchayat'))
    and case when jsonb_typeof(p_configuration->'requiredFields')='array' then (
      select count(*)=count(distinct f) from jsonb_array_elements(p_configuration->'requiredFields') f
    ) else true end
    and case jsonb_typeof(p_configuration->'goal') when 'null' then true when 'number' then
      (p_configuration->>'goal')::numeric between 1 and 2147483647 and (p_configuration->>'goal') ~ '^[0-9]+$' else false end
    and (p_configuration->'category'='null'::jsonb or p_configuration->>'category' in ('Civic','Environment','Education','Health','Transport','Housing','Other'))
    and not exists (select 1 from jsonb_each(p_configuration) as x(k,v) where k in ('startDate','endDate')
      and v <> 'null'::jsonb and (jsonb_typeof(v) <> 'string' or (v #>> '{}' <> ''
        and ((v #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or not pg_input_is_valid(v #>> '{}', 'date')))))
    and (coalesce(p_configuration->>'startDate','') = '' or coalesce(p_configuration->>'endDate','') = ''
      or p_configuration->>'startDate' <= p_configuration->>'endDate')
    and not exists (select 1 from jsonb_each(p_configuration) as x(k,v)
      where k in ('thankYouMessage','socialShareText','participantUpdateMessage') and v <> 'null'::jsonb
      and (jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') > 12000)),false) end;
$$;

create function public.voiceup_campaign_studio_apply_configuration(p_campaign jsonb, p_configuration jsonb)
returns jsonb language sql immutable set search_path = pg_catalog as $$
  select (p_campaign - array(select jsonb_object_keys(p_configuration))) || jsonb_strip_nulls(p_configuration);
$$;

create or replace function public.voiceup_sanitize_public_campaign_v1(p_campaign jsonb)
returns jsonb
language sql
immutable
set search_path = pg_catalog, public
as $$
  select coalesce(p_campaign, '{}'::jsonb)
    - 'locationReference' - 'adminPasscode' - 'adminEmail'
    - 'adminUrl' - 'adminProvisioningStatus'
    - case when p_campaign->'studioVerificationUsesCampaignFlags' = 'true'::jsonb then 'studioPolicy' else '' end;
$$;

create or replace function public.voiceup_campaign_studio_editor_state(p_workspace_id text, p_campaign_id text)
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
    'configuration', public.voiceup_campaign_studio_configuration(v_campaign) || history.snapshot->'configuration'
  ) order by history.sequence desc), '[]'::jsonb) into v_revisions
  from (
    select id, sequence, status, checksum, created_at, snapshot
    from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and cp2_base_checksum is not null
    order by sequence desc limit 30
  ) history;

  return jsonb_build_object('current', public.voiceup_campaign_studio_configuration(v_campaign),
    'currentChecksum', public.voiceup_campaign_studio_snapshot_checksum(public.voiceup_campaign_studio_configuration(v_campaign)),
    'versionedVerification', jsonb_typeof(v_campaign->'studioPolicy') = 'object'
      and v_campaign->'studioVerificationUsesCampaignFlags' is distinct from 'true'::jsonb,
    'published', v_campaign->>'status' = 'Published',
    'firstPublicationEligible', v_campaign->>'status' = 'Draft'
      and public.voiceup_governance_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),
    'hasMoreRevisions', jsonb_array_length(v_revisions) = 30,
    'revisions', v_revisions);
end;
$$;

create or replace function public.voiceup_campaign_studio_editor_save(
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

  if jsonb_typeof(v_configuration) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'campaign_studio_configuration_invalid';
  end if;
  v_configuration := (v_editor->'current') || v_configuration;
  if not public.voiceup_campaign_studio_validate_configuration(v_configuration) then
    raise exception using errcode = '22023', message = 'campaign_studio_configuration_invalid';
  end if;
  if coalesce((v_editor->>'versionedVerification')::boolean,false)
     and v_configuration->'studioVerificationUsesCampaignFlags' is distinct from 'true'::jsonb
     and (v_configuration->'screenOtpEnabled' is distinct from v_editor #> '{current,screenOtpEnabled}'
       or v_configuration->'smsOtpEnabled' is distinct from v_editor #> '{current,smsOtpEnabled}') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;
  if v_configuration->'studioVerificationUsesCampaignFlags' = 'true'::jsonb
     and (jsonb_typeof(v_configuration->'screenOtpEnabled') is distinct from 'boolean'
       or jsonb_typeof(v_configuration->'smsOtpEnabled') is distinct from 'boolean') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;

  select coalesce(max(sequence), 0) + 1 into v_sequence from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  v_snapshot := jsonb_build_object('schemaVersion', 1, 'configurationVersion', 2, 'configuration', v_configuration);
  insert into public.voiceup_campaign_studio_revisions (
    workspace_id, campaign_id, sequence, status, schema_version, snapshot, checksum,
    created_by, source_revision_id, rollback_of_revision_id, cp2_base_checksum
  ) values (p_workspace_id, p_campaign_id, v_sequence, 'draft', 1, v_snapshot,
    public.voiceup_campaign_studio_snapshot_checksum(v_snapshot), auth.uid(), v_previous,
    p_restore_revision_id, v_current_checksum);
  return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
end;
$$;

create or replace function public.voiceup_campaign_studio_editor_publish(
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
  v_first_publication boolean;
  v_limit integer;
  v_next_state jsonb;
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
  v_configuration := v_current || (v_revision.snapshot->'configuration');
  v_first_publication := v_campaign->>'status' = 'Draft';
  if v_revision.status = 'published' and v_current = v_configuration then
    return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  end if;
  if v_revision.status <> 'draft'
     or v_revision.cp2_base_checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(
       case when v_revision.snapshot->>'configurationVersion' = '2' then v_current
       else (select jsonb_object_agg(key,value) from jsonb_each(v_current) where key = any(array['title', 'description', 'appealContent', 'consentText', 'screenOtpEnabled', 'smsOtpEnabled'])) end
     ) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  if v_campaign->>'status' not in ('Published','Draft') or v_campaign->>'status' is null
     or (v_role = 'campaign_admin' and (v_first_publication or v_campaign->'publishingLockedBySaas' = 'true'::jsonb))
     or not coalesce(v_workspace.data #>> '{organization,subscriptionStatus}' = 'Active' or (
       v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial' and (
         (v_first_publication and nullif(v_workspace.data #>> '{organization,trialEndsAt}', '') is null)
         or ((v_workspace.data #>> '{organization,trialEndsAt}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           and pg_input_is_valid(v_workspace.data #>> '{organization,trialEndsAt}', 'date')
           and (v_workspace.data #>> '{organization,trialEndsAt}') >= to_char(current_date, 'YYYY-MM-DD'))
       )
     ), false) then
    raise exception using errcode = '42501', message = 'campaign_studio_publish_unavailable';
  end if;
  if v_first_publication then
    -- Match the existing campaign limit for each currently supported plan.
    v_limit := case v_workspace.data #>> '{organization,plan}'
      when 'Free Trial' then 1 when 'Starter' then 1 when 'Growth' then 5 when 'Professional' then 5
      when 'Pro Movement' then null when 'Enterprise' then null else 0 end;
    if v_limit is not null and v_limit <= (select count(*) from jsonb_array_elements(v_workspace.data->'campaigns') c
        where c->>'id' <> p_campaign_id and c->>'status' in ('Published','Paused')) then
      raise exception using errcode = '42501', message = 'campaign_studio_plan_limit';
    end if;
  end if;
  if not public.voiceup_campaign_studio_validate_configuration(v_configuration)
     or nullif(btrim(v_configuration->>'title'), '') is null
     or nullif(btrim(v_configuration->>'consentText'), '') is null then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_incomplete';
  end if;
  if v_first_publication and nullif(v_configuration->>'endDate','') is not null
     and (v_configuration->>'endDate')::date < current_date then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_expired';
  end if;
  if v_role = 'campaign_admin' and (
    (v_campaign->'requiredFieldsLockedBySaas' = 'true'::jsonb and v_configuration->'requiredFields' is distinct from v_current->'requiredFields')
    or (v_campaign->'goalLockedBySaas' = 'true'::jsonb and v_configuration->'goal' is distinct from v_current->'goal')
    or (v_campaign->'authorityLockedBySaas' = 'true'::jsonb and v_configuration->'category' is distinct from v_current->'category')
    or (v_campaign->'datesLockedBySaas' = 'true'::jsonb and
      (v_configuration->'startDate',v_configuration->'endDate') is distinct from (v_current->'startDate',v_current->'endDate'))
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_configuration_locked';
  end if;
  if v_configuration->'studioVerificationUsesCampaignFlags' = 'true'::jsonb
     and (jsonb_typeof(v_configuration->'screenOtpEnabled') is distinct from 'boolean'
       or jsonb_typeof(v_configuration->'smsOtpEnabled') is distinct from 'boolean') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;
  if v_configuration->'smsOtpEnabled' = 'true'::jsonb
     and v_current->'smsOtpEnabled' is distinct from 'true'::jsonb
     and not coalesce((v_workspace.data #> '{organization,enabledFeatureKeys}') @> '["sms"]'::jsonb, false) then
    raise exception using errcode = '42501', message = 'campaign_studio_sms_not_allocated';
  end if;

  v_next_campaign := public.voiceup_campaign_studio_apply_configuration(v_campaign,v_configuration) || '{"status":"Published"}'::jsonb;
  select jsonb_agg(case when value->>'id' = p_campaign_id then v_next_campaign else value end order by ordinality)
    into v_next_campaigns from jsonb_array_elements(v_workspace.data->'campaigns') with ordinality;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions set status = 'published', published_at = clock_timestamp(), published_by = auth.uid()
    where id = v_revision.id;
  v_next_state := jsonb_set(v_workspace.data, '{campaigns}', v_next_campaigns);
  if v_first_publication and v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial'
     and nullif(v_workspace.data #>> '{organization,trialEndsAt}', '') is null then
    v_next_state := jsonb_set(v_next_state,'{organization,trialEndsAt}',to_jsonb(to_char(current_date + 1,'YYYY-MM-DD')));
  end if;
  perform public.voiceup_commit_workspace_state_v2(
    p_workspace_id, v_workspace.updated_at, v_workspace.data, v_next_state, '[]'::jsonb,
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

create or replace function public.voiceup_campaign_studio_preserve_published()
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
          and not exists (select 1 from jsonb_each(r.snapshot->'configuration') setting
            where public.voiceup_campaign_studio_configuration(campaign)->setting.key is distinct from setting.value)
      )
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_use_revision_editor';
  end if;
  if new.data->'campaigns' is distinct from old.data->'campaigns' and exists (
    select 1 from jsonb_array_elements(old.data->'campaigns') previous
    join jsonb_array_elements(new.data->'campaigns') incoming on incoming->>'id' = previous->>'id'
    where previous->>'status' = 'Draft' and incoming->>'status' = 'Published'
      and exists (select 1 from public.voiceup_campaign_studio_revisions r
        where r.workspace_id=old.id and r.campaign_id=incoming->>'id' and r.cp2_base_checksum is not null)
      and not exists (select 1 from public.voiceup_campaign_studio_revisions r
        where r.workspace_id=old.id and r.campaign_id=incoming->>'id' and r.cp2_base_checksum is not null and r.status='published')
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_use_revision_editor';
  end if;
  return new;
end;
$$;

-- Keep this boundary active when the editor is disabled. Only a published
-- revision can establish an explicit override of the legacy verification policy.
create function public.voiceup_campaign_studio_guard_verification_override()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_previous_campaigns jsonb := '[]'::jsonb;
begin
  if tg_op='UPDATE' then
    if new.data->'campaigns' is not distinct from old.data->'campaigns' then return new; end if;
    v_previous_campaigns := coalesce(old.data->'campaigns','[]'::jsonb);
  end if;
  if exists (
    select 1
    from jsonb_array_elements(coalesce(new.data->'campaigns','[]'::jsonb)) incoming
    left join lateral (
      select value from jsonb_array_elements(v_previous_campaigns)
      where value->>'id'=incoming->>'id'
    ) prior on true
    where (incoming->'studioVerificationUsesCampaignFlags'='true'::jsonb
        or prior.value->'studioVerificationUsesCampaignFlags'='true'::jsonb)
      and (incoming->'studioVerificationUsesCampaignFlags',incoming->'screenOtpEnabled',incoming->'smsOtpEnabled')
        is distinct from (prior.value->'studioVerificationUsesCampaignFlags',prior.value->'screenOtpEnabled',prior.value->'smsOtpEnabled')
      and not exists (
        select 1 from public.voiceup_campaign_studio_revisions r
        where r.workspace_id=new.id and r.campaign_id=incoming->>'id'
          and r.status='published' and r.cp2_base_checksum is not null
          and (
            public.voiceup_campaign_studio_configuration(incoming)->'studioVerificationUsesCampaignFlags',
            public.voiceup_campaign_studio_configuration(incoming)->'screenOtpEnabled',
            public.voiceup_campaign_studio_configuration(incoming)->'smsOtpEnabled'
          ) is not distinct from (
            r.snapshot#>'{configuration,studioVerificationUsesCampaignFlags}',
            r.snapshot#>'{configuration,screenOtpEnabled}',
            r.snapshot#>'{configuration,smsOtpEnabled}'
          )
      )
  ) then
    raise exception using errcode='42501',message='campaign_studio_use_revision_editor';
  end if;
  return new;
end;
$$;

create trigger voiceup_campaign_studio_guard_verification_override
before insert or update of data on public.voiceup_workspaces
for each row execute function public.voiceup_campaign_studio_guard_verification_override();

revoke all on function public.voiceup_campaign_studio_guard_verification_override() from public,anon,authenticated;

create function public.voiceup_campaign_studio_editor_history(p_workspace_id text, p_campaign_id text, p_before bigint, p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if public.voiceup_governance_campaign_role(p_workspace_id,p_campaign_id) is null then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  if p_before is null or p_before < 1 or p_limit is null or p_limit not between 1 and 30 then
    raise exception using errcode='22023',message='campaign_studio_cursor_invalid';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'sequence',r.sequence,'status',r.status,'checksum',r.checksum,'createdAt',r.created_at,
    'configuration',r.snapshot->'configuration') order by r.sequence desc),'[]'::jsonb)
    from (select id,sequence,status,checksum,created_at,snapshot from public.voiceup_campaign_studio_revisions
      where workspace_id=p_workspace_id and campaign_id=p_campaign_id and cp2_base_checksum is not null and sequence<p_before
      order by sequence desc limit p_limit) r);
end;
$$;

create function public.voiceup_campaign_studio_editor_preview(p_workspace_id text, p_campaign_id text, p_revision_id uuid, p_checksum text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
  v_campaign jsonb;
  v_workspace jsonb;
  v_authorities jsonb;
  v_metrics jsonb;
  v_goal numeric;
begin
  if public.voiceup_governance_campaign_role(p_workspace_id,p_campaign_id) is null then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  select * into v_revision from public.voiceup_campaign_studio_revisions where
    workspace_id=p_workspace_id and campaign_id=p_campaign_id and id=p_revision_id and cp2_base_checksum is not null;
  if not found or p_checksum is distinct from v_revision.checksum
    or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode='40001',message='campaign_studio_stale';
  end if;
  select data into strict v_workspace from public.voiceup_workspaces where id=p_workspace_id;
  select value into strict v_campaign from jsonb_array_elements(v_workspace->'campaigns') where value->>'id'=p_campaign_id;
  if v_campaign->>'status' = 'Draft' and v_workspace #>> '{organization,subscriptionStatus}' = 'Trial'
     and nullif(v_workspace #>> '{organization,trialEndsAt}','') is null then
    v_workspace := jsonb_set(v_workspace,'{organization,trialEndsAt}',to_jsonb(to_char(current_date + 1,'YYYY-MM-DD')));
  end if;
  v_campaign := public.voiceup_campaign_studio_apply_configuration(v_campaign,v_revision.snapshot->'configuration') || '{"status":"Published"}'::jsonb;
  select coalesce(jsonb_agg(authority - 'jurisdictionLocationReference'),'[]'::jsonb) into v_authorities
  from jsonb_array_elements(coalesce(v_workspace->'authorities','[]'::jsonb)) authority
  where (nullif(authority->>'category','') is null or authority->>'category' in ('Any',v_campaign->>'category'))
    and (nullif(authority->>'state','') is null or nullif(v_campaign->>'state','') is null or authority->>'state'=v_campaign->>'state')
    and (nullif(authority->>'district','') is null or nullif(v_campaign->>'district','') is null or authority->>'district'=v_campaign->>'district');
  select jsonb_build_object('total',count(*),'verified',count(*) filter(where signer->>'status'='verified'),
    'pending',count(*) filter(where signer->>'status'='pending'),'duplicates',count(*) filter(where signer->>'status'='duplicate'),
    'online',count(*) filter(where signer->>'source'='online'),'scanned',count(*) filter(where signer->>'source'='scan')) into v_metrics
  from jsonb_array_elements(coalesce(v_workspace->'signers','[]'::jsonb)) signer where signer->>'campaignId'=p_campaign_id;
  v_goal := case when coalesce(v_campaign->>'maxSignersAllowed','') ~ '^[0-9]+([.][0-9]+)?$' and (v_campaign->>'maxSignersAllowed')::numeric>0
    then (v_campaign->>'maxSignersAllowed')::numeric when coalesce(v_campaign->>'goal','') ~ '^[0-9]+([.][0-9]+)?$'
    then (v_campaign->>'goal')::numeric else 0 end;
  return jsonb_build_object('campaign',public.voiceup_sanitize_public_campaign_v1(v_campaign),
    'organization',public.voiceup_sanitize_public_organization_v1(v_workspace->'organization'),'authorities',v_authorities,
    'metrics',v_metrics || jsonb_build_object('progress',case when v_goal>0 then least(round((v_metrics->>'verified')::numeric/v_goal*100),100) else 0 end));
end;
$$;

revoke all on function public.voiceup_campaign_studio_apply_configuration(jsonb,jsonb),

  public.voiceup_campaign_studio_editor_history(text,text,bigint,integer),

  public.voiceup_campaign_studio_editor_preview(text,text,uuid,text) from public,anon,authenticated;

grant execute on function public.voiceup_campaign_studio_editor_history(text,text,bigint,integer),

  public.voiceup_campaign_studio_editor_preview(text,text,uuid,text) to authenticated;

commit;
