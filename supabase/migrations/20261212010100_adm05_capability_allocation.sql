-- ADM05 capability allocation and inheritance. *** NOT EXECUTED. Requires ADM04 migration and CP2 catalog. ***
begin;

create table public.voiceup_governance_application_capability (
  application_id text not null check (application_id ~ '^[a-z][a-z0-9_-]{0,63}$'),
  capability_key text not null check (capability_key ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  platform_permitted boolean not null default false,
  application_allocated boolean not null default false,
  version bigint not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (application_id, capability_key),
  -- Lower levels cannot override upper-level denial, enforced in the database itself.
  check (not application_allocated or platform_permitted)
);
alter table public.voiceup_governance_application_capability enable row level security;
alter table public.voiceup_governance_application_capability force row level security;
revoke all on public.voiceup_governance_application_capability from public, anon, authenticated;

-- Preserve working CampaignOS behaviour: every existing CP2 catalog feature stays permitted and allocated.
-- Anything added later has no row and is therefore default-deny.
insert into public.voiceup_governance_application_capability(application_id, capability_key, platform_permitted, application_allocated)
select 'campaignos', feature_key, true, true from public.voiceup_cp2_feature_catalog
on conflict do nothing;

create function public.voiceup_governance_set_platform_permission(p_application text, p_capability text, p_permitted boolean)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare before_row public.voiceup_governance_application_capability%rowtype;
begin
  if auth.uid() is null or not coalesce(public.voiceup_is_platform_admin(), false) then
    raise exception using errcode='42501', message='governance_platform_owner_required'; end if;
  if p_permitted is null or p_application is null or p_capability is null then raise exception using errcode='22023', message='governance_input_invalid'; end if;
  if p_application = 'campaignos' and not exists (select 1 from public.voiceup_cp2_feature_catalog where feature_key = p_capability) then
    raise exception using errcode='22023', message='governance_capability_unknown'; end if;
  select * into before_row from public.voiceup_governance_application_capability where application_id = p_application and capability_key = p_capability for update;
  insert into public.voiceup_governance_application_capability(application_id, capability_key, platform_permitted, application_allocated, updated_by)
    values (p_application, p_capability, p_permitted, false, auth.uid())
  on conflict (application_id, capability_key) do update
    set platform_permitted = excluded.platform_permitted,
        application_allocated = public.voiceup_governance_application_capability.application_allocated and excluded.platform_permitted, -- denial cascades
        version = public.voiceup_governance_application_capability.version + 1, updated_by = auth.uid(), updated_at = now();
  insert into public.voiceup_governance_audit(actor_id, level, application_id, subject_key, action, before_state, after_state)
    values (auth.uid(), 'platform', p_application, p_capability, 'capability.platform_permission',
      case when before_row.capability_key is null then null else jsonb_build_object('permitted', before_row.platform_permitted, 'allocated', before_row.application_allocated) end,
      jsonb_build_object('permitted', p_permitted));
end; $$;

create function public.voiceup_governance_set_application_allocation(p_application text, p_capability text, p_allocated boolean)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare row_ public.voiceup_governance_application_capability%rowtype;
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(), false) or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501', message='governance_application_admin_required'; end if;
  if p_allocated is null then raise exception using errcode='22023', message='governance_input_invalid'; end if;
  select * into row_ from public.voiceup_governance_application_capability where application_id = p_application and capability_key = p_capability for update;
  -- default deny + upper-level denial: no permitted row means nothing can be allocated
  if not found or (p_allocated and not row_.platform_permitted) then
    raise exception using errcode='42501', message='governance_capability_not_permitted'; end if;
  update public.voiceup_governance_application_capability set application_allocated = p_allocated, version = version + 1, updated_by = auth.uid(), updated_at = now()
    where application_id = p_application and capability_key = p_capability;
  insert into public.voiceup_governance_audit(actor_id, level, application_id, subject_key, action, before_state, after_state)
    values (auth.uid(), 'application', p_application, p_capability, 'capability.application_allocation',
      jsonb_build_object('allocated', row_.application_allocated), jsonb_build_object('allocated', p_allocated));
end; $$;

create function public.voiceup_governance_capabilities(p_application text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(), false) or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501', message='governance_read_forbidden'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('capabilityKey', capability_key, 'platformPermitted', platform_permitted,
    'applicationAllocated', application_allocated) order by capability_key)
    from public.voiceup_governance_application_capability where application_id = p_application), '[]'::jsonb);
end; $$;

-- Internal gate used by server-side admission. Default deny.
create function public.voiceup_governance_application_permits(p_application text, p_capability text)
returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce((select platform_permitted and application_allocated from public.voiceup_governance_application_capability
    where application_id = p_application and capability_key = p_capability), false);
$$;

revoke all on function public.voiceup_governance_set_platform_permission(text,text,boolean),
  public.voiceup_governance_set_application_allocation(text,text,boolean), public.voiceup_governance_capabilities(text),
  public.voiceup_governance_application_permits(text,text) from public, anon, authenticated;
grant execute on function public.voiceup_governance_set_platform_permission(text,text,boolean),
  public.voiceup_governance_set_application_allocation(text,text,boolean), public.voiceup_governance_capabilities(text) to authenticated;
-- voiceup_governance_application_permits stays internal (definer-to-definer only).

commit;
