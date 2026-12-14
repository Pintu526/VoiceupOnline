-- CampaignOS feature governance. Credentials and billing remain with existing services.
begin;

create table public.voiceup_cp2_feature_catalog (feature_key text primary key);
insert into public.voiceup_cp2_feature_catalog(feature_key) values
  ('campaign_admin_access'),
  ('field_collection'),
  ('secure_upload'),
  ('bulk_import'),
  ('ocr_processing'),
  ('sms'),
  ('whatsapp'),
  ('crowdfunding'),
  ('expense_tracking'),
  ('advanced_reports'),
  ('volunteer_management'),
  ('crm'),
  ('api_access'),
  ('public_signing'),
  ('basic_reports'),
  ('advanced_templates'),
  ('ai_copilot'),
  ('authority_intelligence'),
  ('communication_hub'),
  ('movement_crm'),
  ('growth_engine'),
  ('command_center'),
  ('custom_branding'),
  ('multi_organization'),
  ('roles'),
  ('integrations'),
  ('custom_limits'),
  ('priority_support');

create table public.voiceup_cp2_feature_policy (
  feature_key text primary key references public.voiceup_cp2_feature_catalog(feature_key),
  enabled boolean not null,
  provider_key text check(provider_key ~ '^[a-z][a-z0-9_-]{0,47}$'),
  check (not enabled or provider_key is not null)
);

create table public.voiceup_cp2_feature_allocation (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null references public.voiceup_campaign_identity_registry(campaign_id),
  feature_key text not null references public.voiceup_cp2_feature_catalog(feature_key),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  quota bigint not null check(quota between 0 and 9007199254740991),
  used bigint not null default 0,
  check(ends_at > starts_at and used between 0 and quota),
  unique(workspace_id,campaign_id,feature_key,starts_at)
);
create index voiceup_cp2_feature_allocation_scope on public.voiceup_cp2_feature_allocation(workspace_id,campaign_id,feature_key,ends_at);

create table public.voiceup_cp2_feature_usage (
  id uuid primary key default gen_random_uuid(),
  allocation_id uuid not null references public.voiceup_cp2_feature_allocation(id),
  workspace_id text not null,
  campaign_id text not null,
  feature_key text not null,
  provider_key text not null,
  idempotency_key text not null check(char_length(idempotency_key) between 1 and 150),
  units bigint not null check(units between 1 and 9007199254740991),
  recorded_at timestamptz not null default clock_timestamp(),
  unique(workspace_id,campaign_id,feature_key,idempotency_key)
);

alter table public.voiceup_cp2_feature_catalog enable row level security;
alter table public.voiceup_cp2_feature_policy enable row level security;
alter table public.voiceup_cp2_feature_allocation enable row level security;
alter table public.voiceup_cp2_feature_usage enable row level security;
revoke all on public.voiceup_cp2_feature_catalog, public.voiceup_cp2_feature_policy,
 public.voiceup_cp2_feature_allocation, public.voiceup_cp2_feature_usage from public,anon,authenticated;

create function public.voiceup_cp2_features(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare r text; effective jsonb;
begin
  r:=public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id);
  if r is null then raise exception using errcode='42501',message='cp2_feature_forbidden'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'featureKey',c.feature_key,'policyConfigured',p.feature_key is not null,'enabled',coalesce(p.enabled,false),
      'providerKey',p.provider_key,'allocation',a.window_obj) order by c.feature_key),'[]'::jsonb)
  into effective
  from public.voiceup_cp2_feature_catalog c left join public.voiceup_cp2_feature_policy p using(feature_key)
  left join lateral (
    select jsonb_build_object('startsAt',starts_at,'endsAt',ends_at,'quota',quota,'used',used) window_obj
     from public.voiceup_cp2_feature_allocation q where workspace_id=p_workspace_id and campaign_id=p_campaign_id
       and q.feature_key=c.feature_key and starts_at<=statement_timestamp() and ends_at>statement_timestamp()
     order by starts_at desc limit 1
  ) a on true;
  return jsonb_build_object('canSetPolicy',r='platform_owner','canAllocate',r in ('platform_owner','workspace_admin'),
    'features',effective,
    'recentAudit',coalesce((select jsonb_agg(to_jsonb(s) order by s.id desc) from (
      select id,action,resource_key,recorded_at from public.voiceup_cp2_audit
      where workspace_id=p_workspace_id and campaign_id=p_campaign_id and action like 'feature.%'
      order by id desc limit 20) s),'[]'::jsonb));
end;
$$;

create function public.voiceup_cp2_set_feature_policy(p_workspace_id text,p_campaign_id text,p_feature text,
 p_enabled boolean,p_provider text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare prior jsonb;
begin
  if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is distinct from 'platform_owner' then
    raise exception using errcode='42501',message='cp2_application_admin_required';
  end if;
  if p_enabled is null or (p_enabled and p_provider is null)
     or (p_provider is not null and p_provider !~ '^[a-z][a-z0-9_-]{0,47}$')
     or not exists(select 1 from public.voiceup_cp2_feature_catalog where feature_key=p_feature) then
    raise exception using errcode='22023',message='cp2_feature_policy_invalid';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('voiceup:feature:'||p_feature,0));
  if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is distinct from 'platform_owner' then
    raise exception using errcode='42501',message='cp2_application_admin_required';
  end if;
  select jsonb_build_object('enabled',enabled,'providerKey',provider_key) into prior
    from public.voiceup_cp2_feature_policy where feature_key=p_feature;
  insert into public.voiceup_cp2_feature_policy(feature_key,enabled,provider_key)
   values(p_feature,p_enabled,p_provider) on conflict(feature_key) do update
   set enabled=excluded.enabled,provider_key=excluded.provider_key;
  insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
   values(p_workspace_id,p_campaign_id,auth.uid(),'feature.policy_updated',p_feature,prior,
     jsonb_build_object('enabled',p_enabled,'providerKey',p_provider));
end;
$$;

create function public.voiceup_cp2_set_feature_allocation(p_workspace_id text,p_campaign_id text,p_feature text,
 p_start timestamptz,p_end timestamptz,p_quota bigint)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.voiceup_cp2_feature_allocation%rowtype; pre jsonb;
begin
 if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
   raise exception using errcode='42501',message='cp2_allocation_forbidden';
 end if;
 if p_start is null or p_end is null or p_end<=p_start or p_end<=statement_timestamp()
    or not isfinite(p_start) or not isfinite(p_end) or p_quota is null or p_quota not between 0 and 9007199254740991
    or not exists(select 1 from public.voiceup_cp2_feature_catalog where feature_key=p_feature) then
   raise exception using errcode='22023',message='cp2_allocation_invalid';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('voiceup:feature:'||p_feature,0));
 if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
   raise exception using errcode='42501',message='cp2_allocation_forbidden';
 end if;
 select * into a from public.voiceup_cp2_feature_allocation where workspace_id=p_workspace_id
   and campaign_id=p_campaign_id and feature_key=p_feature and starts_at=p_start for update;
 if found then
   if a.ends_at<>p_end or p_quota<a.used or a.ends_at<=statement_timestamp() then
     raise exception using errcode='22023',message='cp2_allocation_immutable_window_or_used_quota';
   end if;
   pre:=jsonb_build_object('startsAt',a.starts_at,'endsAt',a.ends_at,'quota',a.quota,'used',a.used);
   update public.voiceup_cp2_feature_allocation set quota=p_quota where id=a.id returning * into a;
 else
   if exists(select 1 from public.voiceup_cp2_feature_allocation
     where workspace_id=p_workspace_id and campaign_id=p_campaign_id and feature_key=p_feature
       and starts_at<p_end and ends_at>p_start) then
     raise exception using errcode='22023',message='cp2_allocation_overlap';
   end if;
   insert into public.voiceup_cp2_feature_allocation(workspace_id,campaign_id,feature_key,starts_at,ends_at,quota)
     values(p_workspace_id,p_campaign_id,p_feature,p_start,p_end,p_quota) returning * into a;
 end if;
 insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
   values(p_workspace_id,p_campaign_id,auth.uid(),'feature.allocation_updated',p_feature,pre,
     jsonb_build_object('startsAt',a.starts_at,'endsAt',a.ends_at,'quota',a.quota,'used',a.used));
end;
$$;

create function public.voiceup_cp2_record_feature_usage(p_workspace_id text,p_campaign_id text,p_feature text,
 p_provider text,p_idempotency_key text,p_units bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare u public.voiceup_cp2_feature_usage%rowtype; q public.voiceup_cp2_feature_allocation%rowtype; v_workspace jsonb;
begin
 if p_feature is null or p_provider is null or p_units is null or p_units not between 1 and 9007199254740991
    or p_idempotency_key is null or char_length(btrim(p_idempotency_key)) not between 1 and 150
    or p_idempotency_key<>btrim(p_idempotency_key) then
   raise exception using errcode='22023',message='cp2_usage_invalid';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('voiceup:feature:'||p_feature,0));
 select * into u from public.voiceup_cp2_feature_usage where workspace_id=p_workspace_id and campaign_id=p_campaign_id
  and feature_key=p_feature and idempotency_key=p_idempotency_key;
 if found then
   if u.units<>p_units or u.provider_key<>p_provider then
     raise exception using errcode='22023',message='cp2_usage_replay_conflict';
   end if;
   return jsonb_build_object('receiptId',u.id,'replay',true);
 end if;
 select w.data into v_workspace from public.voiceup_workspaces w
   join public.voiceup_campaign_identity_registry c on c.workspace_id=w.id
   where w.id=p_workspace_id and c.campaign_id=p_campaign_id for share of w;
 if not found or not coalesce(v_workspace#>'{organization,enabledFeatureKeys}' @> jsonb_build_array(p_feature),false)
   or not exists(select 1 from jsonb_array_elements(v_workspace->'campaigns') c
     where c->>'id'=p_campaign_id and c->>'status'='Published' and nullif(c->>'archivedAt','') is null
       and (nullif(c->>'startDate','') is null or ((c->>'startDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         and pg_input_is_valid(c->>'startDate','date') and c->>'startDate' <= to_char(current_date,'YYYY-MM-DD')))
       and (nullif(c->>'endDate','') is null or ((c->>'endDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         and pg_input_is_valid(c->>'endDate','date') and c->>'endDate' >= to_char(current_date,'YYYY-MM-DD'))))
   or not exists(select 1 from public.voiceup_cp2_feature_policy where feature_key=p_feature and enabled and provider_key=p_provider) then
   raise exception using errcode='42501',message='cp2_feature_not_enabled';
 end if;
 update public.voiceup_cp2_feature_allocation set used=used+p_units
   where workspace_id=p_workspace_id and campaign_id=p_campaign_id and feature_key=p_feature
    and starts_at<=statement_timestamp() and ends_at>statement_timestamp() and used<=quota-p_units returning * into q;
 if not found then raise exception using errcode='42501',message='cp2_feature_quota_exhausted'; end if;
 insert into public.voiceup_cp2_feature_usage(allocation_id,workspace_id,campaign_id,feature_key,provider_key,idempotency_key,units)
   values(q.id,p_workspace_id,p_campaign_id,p_feature,p_provider,p_idempotency_key,p_units) returning * into u;
 return jsonb_build_object('receiptId',u.id,'replay',false,'remaining',q.quota-q.used);
end;
$$;

revoke all on function public.voiceup_cp2_features(text,text),public.voiceup_cp2_set_feature_policy(text,text,text,boolean,text),
 public.voiceup_cp2_set_feature_allocation(text,text,text,timestamptz,timestamptz,bigint),
 public.voiceup_cp2_record_feature_usage(text,text,text,text,text,bigint) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_features(text,text),public.voiceup_cp2_set_feature_policy(text,text,text,boolean,text),
 public.voiceup_cp2_set_feature_allocation(text,text,text,timestamptz,timestamptz,bigint) to authenticated;
grant execute on function public.voiceup_cp2_record_feature_usage(text,text,text,text,text,bigint) to service_role;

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

  if v_configuration->'smsOtpEnabled' = 'true'::jsonb and v_current->'smsOtpEnabled' is distinct from 'true'::jsonb
     and exists(select 1 from public.voiceup_cp2_feature_policy where feature_key='sms') then
    if not exists(select 1 from public.voiceup_cp2_feature_policy where feature_key='sms' and enabled)
       or not exists(select 1 from public.voiceup_cp2_feature_allocation
          where workspace_id=p_workspace_id and campaign_id=p_campaign_id and feature_key='sms'
            and starts_at<=statement_timestamp() and ends_at>statement_timestamp() and used<quota) then
      raise exception using errcode='42501',message='campaign_studio_sms_not_allocated';
    end if;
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
