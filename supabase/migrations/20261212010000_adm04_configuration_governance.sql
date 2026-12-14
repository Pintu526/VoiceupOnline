-- ADM04 configuration governance. *** NOT EXECUTED. Review and native-test before applying. ***
-- Persists ONLY the platform and application levels. Workspace/campaign customization stays in the
-- existing CP2 / campaign configuration persistence (no duplicate tables).
begin;

create table public.voiceup_governance_config_keys (
  config_key text primary key check (config_key ~ '^[a-z][a-z0-9_.]{0,79}$'),
  kind text not null check (kind in ('flag','limit','set')),
  applications text[] not null check (cardinality(applications) > 0)
);

create table public.voiceup_governance_configuration (
  level text not null check (level in ('platform','application')),
  application_id text not null check (application_id = '*' or application_id ~ '^[a-z][a-z0-9_-]{0,63}$'),
  config_key text not null references public.voiceup_governance_config_keys(config_key),
  value jsonb not null,
  version bigint not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (level, application_id, config_key),
  check ((level = 'platform') = (application_id = '*'))
);

create table public.voiceup_governance_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  level text not null,
  application_id text not null,
  subject_key text not null,
  action text not null,
  before_state jsonb,
  after_state jsonb,
  created_at timestamptz not null default now()
);

alter table public.voiceup_governance_config_keys enable row level security;
alter table public.voiceup_governance_config_keys force row level security;
alter table public.voiceup_governance_configuration enable row level security;
alter table public.voiceup_governance_configuration force row level security;
alter table public.voiceup_governance_audit enable row level security;
alter table public.voiceup_governance_audit force row level security;
revoke all on public.voiceup_governance_config_keys, public.voiceup_governance_configuration, public.voiceup_governance_audit
  from public, anon, authenticated;
-- No browser policies: every read and write goes through the authorizing functions below.

create function public.voiceup_governance_is_application_admin(p_application text)
returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.voiceup_application_admin_assignments a
    where a.account_id = auth.uid() and a.application_id = p_application
      and a.status = 'active' and (a.expires_at is null or a.expires_at > now())
  );
$$;

create function public.voiceup_governance_valid_value(p_kind text, p_value jsonb)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select case p_kind
    when 'flag' then jsonb_typeof(p_value) = 'boolean'
    when 'limit' then jsonb_typeof(p_value) = 'number' and (p_value #>> '{}') ~ '^[0-9]{1,15}$'
    when 'set' then jsonb_typeof(p_value) = 'array'
      and not exists (select 1 from jsonb_array_elements(p_value) e where jsonb_typeof(e) <> 'string' or (e #>> '{}') = '')
      and (select count(*) from jsonb_array_elements(p_value)) = (select count(distinct e) from jsonb_array_elements(p_value) e)
    else false end;
$$;

-- lower may only NARROW upper (mirrors valueWithin in configurationContract.ts)
create function public.voiceup_governance_value_within(p_kind text, p_upper jsonb, p_lower jsonb)
returns boolean language sql immutable set search_path = pg_catalog, public as $$
  select public.voiceup_governance_valid_value(p_kind, p_upper) and public.voiceup_governance_valid_value(p_kind, p_lower)
    and case p_kind
      when 'flag' then (p_lower = 'false'::jsonb or p_upper = 'true'::jsonb)
      when 'limit' then (p_lower #>> '{}')::bigint <= (p_upper #>> '{}')::bigint
      else p_lower <@ p_upper end;
$$;

create function public.voiceup_governance_set_configuration(
  p_level text, p_application text, p_key text, p_value jsonb, p_expected_version bigint)
returns bigint language plpgsql security definer set search_path = pg_catalog, public as $$
declare k public.voiceup_governance_config_keys%rowtype; cur public.voiceup_governance_configuration%rowtype;
        up jsonb; next_version bigint; scope text;
begin
  if auth.uid() is null then raise exception using errcode='42501', message='governance_authentication_required'; end if;
  select * into k from public.voiceup_governance_config_keys where config_key = p_key;
  if not found then raise exception using errcode='42501', message='governance_config_key_unknown'; end if;
  if p_level = 'platform' then
    if not coalesce(public.voiceup_is_platform_admin(), false) then raise exception using errcode='42501', message='governance_platform_owner_required'; end if;
    scope := '*';
  elsif p_level = 'application' then
    if p_application is null or not (p_application = any (k.applications)) then raise exception using errcode='42501', message='governance_application_scope_invalid'; end if;
    if not (coalesce(public.voiceup_is_platform_admin(), false) or public.voiceup_governance_is_application_admin(p_application)) then
      raise exception using errcode='42501', message='governance_application_admin_required'; end if;
    scope := p_application;
  else raise exception using errcode='22023', message='governance_level_invalid'; end if;
  if not coalesce(public.voiceup_governance_valid_value(k.kind, p_value), false) then raise exception using errcode='22023', message='governance_value_invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended('voiceup:governance:' || p_key, 0));
  if p_level = 'application' then
    select value into up from public.voiceup_governance_configuration where level='platform' and application_id='*' and config_key=p_key;
    -- default deny: no platform value means no application value; lower can never widen upper
    if up is null or not public.voiceup_governance_value_within(k.kind, up, p_value) then
      raise exception using errcode='42501', message='governance_exceeds_upper_level'; end if;
  end if;
  select * into cur from public.voiceup_governance_configuration where level=p_level and application_id=scope and config_key=p_key for update;
  if found then
    if p_expected_version is distinct from cur.version then raise exception using errcode='40001', message='governance_version_conflict'; end if;
    next_version := cur.version + 1;
    update public.voiceup_governance_configuration set value=p_value, version=next_version, updated_by=auth.uid(), updated_at=now()
      where level=p_level and application_id=scope and config_key=p_key;
  else
    if p_expected_version is not null and p_expected_version <> 0 then raise exception using errcode='40001', message='governance_version_conflict'; end if;
    next_version := 1;
    insert into public.voiceup_governance_configuration(level, application_id, config_key, value, version, updated_by)
      values (p_level, scope, p_key, p_value, 1, auth.uid());
  end if;
  insert into public.voiceup_governance_audit(actor_id, level, application_id, subject_key, action, before_state, after_state)
    values (auth.uid(), p_level, scope, p_key, 'configuration.set', case when cur.config_key is null then null else to_jsonb(cur.value) end, p_value);
  return next_version;
end; $$;

create function public.voiceup_governance_effective_configuration(p_application text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(), false) or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501', message='governance_read_forbidden'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'key', k.config_key, 'kind', k.kind, 'platform', pl.value, 'application', ap.value,
      'effective', case when pl.value is null then null when public.voiceup_governance_value_within(k.kind, pl.value, ap.value) then ap.value else pl.value end) order by k.config_key)
    from public.voiceup_governance_config_keys k
    left join public.voiceup_governance_configuration pl on pl.level='platform' and pl.config_key=k.config_key
    left join public.voiceup_governance_configuration ap on ap.level='application' and ap.application_id=p_application and ap.config_key=k.config_key
    where p_application = any (k.applications)), '[]'::jsonb);
end; $$;

revoke all on function public.voiceup_governance_is_application_admin(text), public.voiceup_governance_valid_value(text,jsonb),
  public.voiceup_governance_value_within(text,jsonb,jsonb), public.voiceup_governance_set_configuration(text,text,text,jsonb,bigint),
  public.voiceup_governance_effective_configuration(text) from public, anon, authenticated;
grant execute on function public.voiceup_governance_set_configuration(text,text,text,jsonb,bigint),
  public.voiceup_governance_effective_configuration(text) to authenticated;

commit;
