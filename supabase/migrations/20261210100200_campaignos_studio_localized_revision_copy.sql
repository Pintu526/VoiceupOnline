-- Extend approved public copy in the canonical Campaign Studio revision flow.

begin;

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
    'qrLabel', p_campaign->'qrLabel',
    'donationCaption', p_campaign->'donationCaption',
    'localizedContent', p_campaign->'localizedContent',
    'studioVerificationUsesCampaignFlags', (p_campaign->'studioVerificationUsesCampaignFlags' is not distinct from 'true'::jsonb)
  );
$$;

create or replace function public.voiceup_campaign_studio_validate_configuration(p_configuration jsonb)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select case when jsonb_typeof(p_configuration) is distinct from 'object' then false else coalesce(
    (p_configuration - array['title', 'description', 'appealContent', 'consentText', 'screenOtpEnabled', 'smsOtpEnabled', 'requiredFields', 'goal', 'category', 'startDate', 'endDate', 'thankYouMessage', 'socialShareText', 'participantUpdateMessage', 'studioVerificationUsesCampaignFlags', 'qrLabel', 'donationCaption', 'localizedContent']) = '{}'::jsonb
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
      where k in ('thankYouMessage','socialShareText','participantUpdateMessage','qrLabel','donationCaption') and v <> 'null'::jsonb
      and (jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') > 12000))
    and coalesce(jsonb_typeof(p_configuration->'localizedContent'), 'null') in ('null','object')
    and not exists (select 1 from jsonb_each(case when jsonb_typeof(p_configuration->'localizedContent')='object'
      then p_configuration->'localizedContent' else '{}'::jsonb end) locale(language, bundle)
      where language not in ('en','hi','or') or jsonb_typeof(bundle) <> 'object'
      or exists (select 1 from jsonb_each(case when jsonb_typeof(bundle)='object' then bundle else '{}'::jsonb end) entry(field, value)
        where field not in ('title','description','appealContent','consentText','thankYouMessage','socialShareText','participantUpdateMessage','qrLabel','donationCaption')
        or jsonb_typeof(value) <> 'string' or char_length(value #>> '{}') > case when field = 'title' then 200 else 12000 end)),
  false) end;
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
  v_snapshot := jsonb_build_object('schemaVersion', 1, 'configurationVersion', 3, 'configuration', v_configuration);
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
       case when v_revision.snapshot->>'configurationVersion' = '3' then v_current
       when v_revision.snapshot->>'configurationVersion' = '2' then v_current - array['qrLabel','donationCaption','localizedContent']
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

commit;
