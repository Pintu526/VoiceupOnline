-- Apply delegation limits to CP2 operations using existing workspace assignments.
begin;

alter table public.workspace_resource_members
  add column cp2_expires_at timestamptz,
  add column cp2_jurisdiction jsonb;

create table public.voiceup_cp2_audit (
  id bigint generated always as identity primary key,
  workspace_id text not null,
  campaign_id text not null,
  actor_id uuid,
  action text not null,
  resource_key text not null,
  before_state jsonb,
  after_state jsonb,
  recorded_at timestamptz not null default clock_timestamp(),
  foreign key (campaign_id) references public.voiceup_campaign_identity_registry(campaign_id)
);
create index voiceup_cp2_audit_scope_idx on public.voiceup_cp2_audit(workspace_id,campaign_id,id desc);
alter table public.voiceup_cp2_audit enable row level security;
revoke all on public.voiceup_cp2_audit from public, anon, authenticated;

create function public.voiceup_cp2_jurisdiction_covers(p_jurisdiction jsonb,p_location jsonb)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare j jsonb; l jsonb;
begin
  if p_jurisdiction is null or p_location is null then return false; end if;
  j := public.voiceup_validate_persisted_location_reference_v1(p_jurisdiction);
  l := public.voiceup_validate_persisted_location_reference_v1(p_location);
  return coalesce((j->>'authority',j->>'sourceDataset',j->>'datasetVersion') =
    (l->>'authority',l->>'sourceDataset',l->>'datasetVersion')
    and (j->>'canonicalNodeId'=l->>'canonicalNodeId' or exists (
      select 1 from jsonb_array_elements(l->'lineageSnapshot') entry
       where entry->>'canonicalNodeId'=j->>'canonicalNodeId'
    )),false);
exception when invalid_parameter_value then
  return false;
end;
$$;

create function public.voiceup_cp2_campaign_role(p_workspace_id text,p_campaign_id text)
returns text language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare r text; a public.workspace_resource_members%rowtype; loc jsonb;
begin
  r:=public.voiceup_governance_campaign_role(p_workspace_id,p_campaign_id);
  if r is distinct from 'campaign_admin' then return r; end if;
  select * into a from public.workspace_resource_members
   where workspace_id=p_workspace_id and resource_id=p_campaign_id and user_id=auth.uid()
     and application_key='voiceup' and resource_type='campaign' and role='campaign_admin'
     and active and revoked_at is null;
  if not found or (a.cp2_expires_at is not null and a.cp2_expires_at<=statement_timestamp()) then return null; end if;
  if a.cp2_jurisdiction is not null then
    select c->'locationReference' into loc from public.voiceup_workspaces w
      cross join lateral jsonb_array_elements(w.data->'campaigns') c
     where w.id=p_workspace_id and c->>'id'=p_campaign_id;
    if not public.voiceup_cp2_jurisdiction_covers(a.cp2_jurisdiction,loc) then return null; end if;
  end if;
  return r;
end;
$$;

create function public.voiceup_cp2_list_delegations(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
    raise exception using errcode='42501',message='cp2_delegation_admin_required';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',entry.id,'userId',entry.user_id,
    'expiresAt',entry.cp2_expires_at,'jurisdiction',entry.cp2_jurisdiction) order by entry.id),'[]'::jsonb)
    from (select id,user_id,cp2_expires_at,cp2_jurisdiction from public.workspace_resource_members
      where workspace_id=p_workspace_id and resource_id=p_campaign_id and application_key='voiceup'
        and resource_type='campaign' and role='campaign_admin' and active and revoked_at is null
      order by id limit 100) entry);
end;
$$;

create function public.voiceup_cp2_update_delegation(p_workspace_id text,p_campaign_id text,p_assignment_id uuid,
 p_expires_at timestamptz,p_replace_jurisdiction boolean,p_jurisdiction jsonb,p_revoke boolean)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare before_row public.workspace_resource_members%rowtype;
 after_row public.workspace_resource_members%rowtype; loc jsonb; jurisdiction jsonb;
begin
  if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
    raise exception using errcode='42501',message='cp2_delegation_admin_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id,0));
  if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
    raise exception using errcode='42501',message='cp2_delegation_admin_required';
  end if;
  select * into before_row from public.workspace_resource_members
    where id=p_assignment_id and workspace_id=p_workspace_id and resource_id=p_campaign_id
      and application_key='voiceup' and resource_type='campaign' and role='campaign_admin'
      and active and revoked_at is null for update;
  if not found then raise exception using errcode='42501',message='cp2_assignment_not_available'; end if;
  if p_revoke is null or p_replace_jurisdiction is null or
     (not p_revoke and p_expires_at is not null and p_expires_at<=statement_timestamp()) then
    raise exception using errcode='22023',message='cp2_delegation_invalid';
  end if;
  jurisdiction:=before_row.cp2_jurisdiction;
  if p_replace_jurisdiction and not p_revoke then
    jurisdiction:=public.voiceup_validate_persisted_location_reference_v1(nullif(p_jurisdiction,'null'::jsonb));
    if jurisdiction is not null then
      select c->'locationReference' into loc from public.voiceup_workspaces w
        cross join lateral jsonb_array_elements(w.data->'campaigns') c
       where w.id=p_workspace_id and c->>'id'=p_campaign_id;
      if not public.voiceup_cp2_jurisdiction_covers(jurisdiction,loc) then
        raise exception using errcode='22023',message='cp2_jurisdiction_does_not_cover_campaign';
      end if;
    end if;
  end if;
  update public.workspace_resource_members set
     cp2_expires_at=case when p_revoke then cp2_expires_at else p_expires_at end,
     cp2_jurisdiction=jurisdiction,
     active=not p_revoke,
     revoked_at=case when p_revoke then statement_timestamp() else null end
   where id=before_row.id returning * into after_row;
  insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
  values(p_workspace_id,p_campaign_id,auth.uid(),case when p_revoke then 'delegation.revoked' else 'delegation.updated' end,p_assignment_id::text,
    jsonb_build_object('expiresAt',before_row.cp2_expires_at,'jurisdiction',before_row.cp2_jurisdiction,'active',before_row.active),
    jsonb_build_object('expiresAt',after_row.cp2_expires_at,'jurisdiction',after_row.cp2_jurisdiction,'active',after_row.active));
end;
$$;

revoke all on function public.voiceup_cp2_jurisdiction_covers(jsonb,jsonb),
 public.voiceup_cp2_campaign_role(text,text),public.voiceup_cp2_list_delegations(text,text),
 public.voiceup_cp2_update_delegation(text,text,uuid,timestamptz,boolean,jsonb,boolean)
 from public,anon,authenticated;
grant execute on function public.voiceup_cp2_list_delegations(text,text),
 public.voiceup_cp2_update_delegation(text,text,uuid,timestamptz,boolean,jsonb,boolean) to authenticated;
create or replace function public.voiceup_campaign_studio_editor_state(p_workspace_id text, p_campaign_id text)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public
as $$
declare
  v_campaign jsonb;
  v_revisions jsonb;
begin
  if public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id) is null then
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
      and public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),
    'campaignStatus', v_campaign->>'status',
    'canManageDelegations', public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),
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
  if public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id) is null then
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
  v_role := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  select * into strict v_workspace from public.voiceup_workspaces where id = p_workspace_id for update;
  v_role := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id);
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

create or replace function public.voiceup_campaign_studio_editor_history(p_workspace_id text, p_campaign_id text, p_before bigint, p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is null then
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

create or replace function public.voiceup_campaign_studio_editor_preview(p_workspace_id text, p_campaign_id text, p_revision_id uuid, p_checksum text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
  v_campaign jsonb;
  v_workspace jsonb;
  v_authorities jsonb;
  v_metrics jsonb;
  v_goal numeric;
begin
  if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is null then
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
  if not found or public.voiceup_cp2_campaign_role(v_revision.workspace_id, v_revision.campaign_id) is null then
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

commit;
