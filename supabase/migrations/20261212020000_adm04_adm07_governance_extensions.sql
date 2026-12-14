-- ADM04/ADM07 governance extensions. NOT EXECUTED.
-- Adds the missing audit/provider reads and persisted Engine application registry.
begin;

insert into public.voiceup_governance_config_keys(config_key, kind, applications) values
  ('branding.enabled','flag',array['campaignos','engine']),
  ('branding.languages','set',array['campaignos','engine']),
  ('communication.email','flag',array['campaignos','engine']),
  ('communication.sms','flag',array['campaignos','engine']),
  ('communication.whatsapp','flag',array['campaignos','engine']),
  ('geography.mode','set',array['campaignos','engine']),
  ('geography.allowed_countries','set',array['campaignos','engine']),
  ('security.mfa_required','flag',array['campaignos','engine']),
  ('security.session_timeout_minutes','limit',array['campaignos','engine']),
  ('subscriptions.enabled','flag',array['campaignos','engine']),
  ('subscriptions.max_seats','limit',array['campaignos','engine']),
  ('analytics.enabled','flag',array['campaignos','engine']),
  ('analytics.retention_days','limit',array['campaignos','engine']),
  ('ai.enabled','flag',array['campaignos','engine']),
  ('ai.provider','set',array['campaignos','engine']),
  ('ai.daily_limit','limit',array['campaignos','engine'])
on conflict (config_key) do update set kind=excluded.kind, applications=excluded.applications;

create table public.voiceup_governance_provider_readiness (
  application_id text not null check (application_id ~ '^[a-z][a-z0-9_-]{0,63}$'),
  feature_key text not null check (feature_key ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  provider_key text not null check (provider_key ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  declared boolean not null default false,
  operational boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key(application_id,feature_key,provider_key),
  check(not operational or declared)
);

create table public.voiceup_engine_applications (
  id uuid primary key default gen_random_uuid(),
  application_key text not null unique check(application_key ~ '^[a-z][a-z0-9_-]{0,63}$'),
  name text not null check(char_length(btrim(name)) between 1 and 120),
  status text not null check(status in ('draft','active','suspended','archived')),
  capabilities text[] not null default '{}'::text[],
  configuration jsonb not null default '{}'::jsonb,
  version bigint not null default 1,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(jsonb_typeof(configuration)='object'),
  check(not (status='active') or cardinality(capabilities)>0)
);

alter table public.voiceup_governance_provider_readiness enable row level security;
alter table public.voiceup_governance_provider_readiness force row level security;
alter table public.voiceup_engine_applications enable row level security;
alter table public.voiceup_engine_applications force row level security;

revoke all on public.voiceup_governance_provider_readiness, public.voiceup_engine_applications
  from public, anon, authenticated;

create function public.voiceup_governance_audit(p_application text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(),false)
    or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501',message='governance_read_forbidden';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',id,'actorId',actor_id,'level',level,'applicationId',application_id,
    'subjectKey',subject_key,'action',action,'beforeState',before_state,
    'afterState',after_state,'createdAt',created_at) order by created_at desc)
    from public.voiceup_governance_audit
    where application_id=p_application or application_id='*'),'[]'::jsonb);
end; $$;

create function public.voiceup_governance_providers(p_application text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(),false)
    or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501',message='governance_read_forbidden';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'featureKey',feature_key,'providerKey',provider_key,'declared',declared,
    'operational',operational,'updatedAt',updated_at) order by feature_key,provider_key)
    from public.voiceup_governance_provider_readiness
    where application_id=p_application),'[]'::jsonb);
end; $$;

create function public.voiceup_governance_set_provider(
  p_application text,p_feature text,p_provider text,p_declared boolean,p_operational boolean
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare before_row public.voiceup_governance_provider_readiness%rowtype;
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(),false)
    or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501',message='governance_application_admin_required';
  end if;
  if p_declared is null or p_operational is null or p_operational and not p_declared then
    raise exception using errcode='22023',message='governance_provider_invalid';
  end if;
  select * into before_row from public.voiceup_governance_provider_readiness
    where application_id=p_application and feature_key=p_feature and provider_key=p_provider for update;
  insert into public.voiceup_governance_provider_readiness(
    application_id,feature_key,provider_key,declared,operational,updated_by
  ) values(p_application,p_feature,p_provider,p_declared,p_operational,auth.uid())
  on conflict(application_id,feature_key,provider_key) do update
    set declared=excluded.declared,operational=excluded.operational,updated_by=auth.uid(),updated_at=now();
  insert into public.voiceup_governance_audit(
    actor_id,level,application_id,subject_key,action,before_state,after_state
  ) values(auth.uid(),'application',p_application,p_feature||':'||p_provider,
    'provider.readiness',
    case when before_row.provider_key is null then null else jsonb_build_object('declared',before_row.declared,'operational',before_row.operational) end,
    jsonb_build_object('declared',p_declared,'operational',p_operational));
end; $$;

create function public.voiceup_engine_applications()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(),false)
    or public.voiceup_governance_is_application_admin('engine')) then
    raise exception using errcode='42501',message='engine_admin_required';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',id,'applicationKey',application_key,'name',name,'status',status,
    'capabilities',capabilities,'configuration',configuration,'version',version,
    'updatedAt',updated_at) order by updated_at desc)
    from public.voiceup_engine_applications),'[]'::jsonb);
end; $$;

create function public.voiceup_engine_save_application(
  p_id uuid,p_application_key text,p_name text,p_status text,p_capabilities text[],
  p_configuration jsonb,p_expected_version bigint
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare current_row public.voiceup_engine_applications%rowtype; capability text;
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(),false)
    or public.voiceup_governance_is_application_admin('engine')) then
    raise exception using errcode='42501',message='engine_admin_required';
  end if;
  if p_application_key is null or p_application_key !~ '^[a-z][a-z0-9_-]{0,63}$'
    or p_name is null or char_length(btrim(p_name)) not between 1 and 120
    or p_status not in ('draft','active','suspended','archived')
    or p_configuration is null or jsonb_typeof(p_configuration)<>'object'
    or p_capabilities is null or exists(select 1 from unnest(p_capabilities) item where item !~ '^[a-z][a-z0-9_.-]{0,79}$') then
    raise exception using errcode='22023',message='engine_application_invalid';
  end if;
  foreach capability in array p_capabilities loop
    if not public.voiceup_governance_application_permits('engine',capability) then
      raise exception using errcode='42501',message='engine_capability_not_allocated';
    end if;
  end loop;
  if p_id is null then
    if p_expected_version is not null and p_expected_version<>0 then
      raise exception using errcode='40001',message='engine_version_conflict';
    end if;
    insert into public.voiceup_engine_applications(
      application_key,name,status,capabilities,configuration,created_by,updated_by
    ) values(p_application_key,btrim(p_name),p_status,p_capabilities,p_configuration,auth.uid(),auth.uid())
    returning * into current_row;
  else
    select * into current_row from public.voiceup_engine_applications where id=p_id for update;
    if not found or p_expected_version is distinct from current_row.version then
      raise exception using errcode='40001',message='engine_version_conflict';
    end if;
    update public.voiceup_engine_applications set application_key=p_application_key,name=btrim(p_name),
      status=p_status,capabilities=p_capabilities,configuration=p_configuration,
      version=version+1,updated_by=auth.uid(),updated_at=now()
      where id=p_id returning * into current_row;
  end if;
  insert into public.voiceup_governance_audit(
    actor_id,level,application_id,subject_key,action,before_state,after_state
  ) values(auth.uid(),'application','engine',current_row.application_key,
    'engine.application_saved',
    case when p_id is null then null else jsonb_build_object('version',current_row.version-1) end,
    jsonb_build_object('status',current_row.status,'version',current_row.version));
  return jsonb_build_object('id',current_row.id,'applicationKey',current_row.application_key,
    'name',current_row.name,'status',current_row.status,'version',current_row.version);
end; $$;

revoke all on function public.voiceup_governance_audit(text),public.voiceup_governance_providers(text),
  public.voiceup_governance_set_provider(text,text,text,boolean,boolean),
  public.voiceup_engine_applications(),public.voiceup_engine_save_application(uuid,text,text,text,text[],jsonb,bigint)
  from public,anon,authenticated;
grant execute on function public.voiceup_governance_audit(text),public.voiceup_governance_providers(text),
  public.voiceup_governance_set_provider(text,text,text,boolean,boolean),
  public.voiceup_engine_applications(),public.voiceup_engine_save_application(uuid,text,text,text,text[],jsonb,bigint)
  to authenticated;

commit;
