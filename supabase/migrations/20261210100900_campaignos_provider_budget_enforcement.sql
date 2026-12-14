begin;
create table public.voiceup_cp2_feature_providers (
 feature_key text not null references public.voiceup_cp2_feature_catalog(feature_key),
 provider_key text not null check(provider_key ~ '^[a-z][a-z0-9_-]{0,47}$'),
 operational boolean not null default false,
 primary key(feature_key,provider_key)
);
insert into public.voiceup_cp2_feature_providers values
 ('public_signing','canonical',true),('sms','msg91',false),('communication_hub','resend',false),('secure_upload','supabase_storage',false);
alter table public.voiceup_cp2_feature_providers enable row level security;
revoke all on public.voiceup_cp2_feature_providers from public,anon,authenticated;
alter table public.voiceup_cp2_feature_allocation
 add column commercial_model text not null default 'free' check(commercial_model in ('per_signup','pay_per_use','subscription','prepaid','sponsored','free','negotiated')),
 add column unit_price_minor bigint not null default 0 check(unit_price_minor between 0 and 9007199254740991),
 add column budget_minor bigint check(budget_minor between 0 and 9007199254740991);

create function public.voiceup_cp2_register_feature_provider(p_feature text,p_provider text,p_operational boolean)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='cp2_provider_admin_required'; end if;
 if p_operational is null then raise exception using errcode='22023',message='cp2_provider_invalid'; end if;
 -- This records trusted server-side adapter readiness, never a credential.
 insert into public.voiceup_cp2_feature_providers values(p_feature,p_provider,p_operational)
 on conflict(feature_key,provider_key) do update set operational=excluded.operational;
end; $$;

-- Customer workspace admins cannot manufacture quotas or change app policies.
do $$ declare n text; definition text; marker text; begin
 foreach n in array array['voiceup_cp2_set_feature_policy(text,text,text,boolean,text)',
  'voiceup_cp2_set_feature_allocation(text,text,text,timestamptz,timestamptz,bigint)'] loop
  definition:=pg_get_functiondef(('public.'||n)::regprocedure);
  marker:='begin';
  definition:=overlay(definition placing ('begin' || chr(10) ||
   ' if not coalesce(public.voiceup_is_platform_admin(),false) then raise exception using errcode=''42501'',message=''cp2_application_admin_required''; end if;' || chr(10) ||
   ' if p_feature not in (''sms'',''communication_hub'',''public_signing'') then raise exception using errcode=''42501'',message=''cp2_feature_adapter_unavailable''; end if;' || chr(10))
   from strpos(definition,marker) for char_length(marker));
  execute definition;
 end loop;
 -- Lock workspace before feature for consistent ordering with canonical writes.
 definition:=pg_get_functiondef('public.voiceup_cp2_record_feature_usage(text,text,text,text,text,bigint)'::regprocedure);
 marker:='perform pg_advisory_xact_lock';
 if strpos(definition,marker)=0 then raise exception 'CP2 metering lock contract changed'; end if;
 definition:=replace(definition,marker,'perform 1 from public.voiceup_workspaces where id=p_workspace_id for share; '||marker);
 marker:='and used<=quota-p_units';
 if strpos(definition,marker)=0 then raise exception 'CP2 metering quota contract changed'; end if;
 definition:=replace(definition,marker,marker||' and (budget_minor is null or (used::numeric+p_units::numeric)*unit_price_minor::numeric<=budget_minor::numeric)');
 execute definition;
end; $$;

create function public.voiceup_cp2_set_commercial_allocation(p_workspace_id text,p_campaign_id text,p_feature text,
 p_start timestamptz,p_model text,p_unit_price_minor bigint,p_budget_minor bigint)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.voiceup_cp2_feature_allocation%rowtype;
begin
 if not coalesce(public.voiceup_is_platform_admin(),false) or public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is distinct from 'platform_owner' then
  raise exception using errcode='42501',message='cp2_application_admin_required'; end if;
 if p_model is null or p_model not in ('per_signup','pay_per_use','subscription','prepaid','sponsored','free','negotiated')
  or p_unit_price_minor is null or p_unit_price_minor not between 0 and 9007199254740991
  or (p_model='free' and p_unit_price_minor<>0) or (p_budget_minor is not null and p_budget_minor not between 0 and 9007199254740991) then
  raise exception using errcode='22023',message='cp2_commercial_invalid'; end if;
 perform pg_advisory_xact_lock(hashtextextended('voiceup:feature:'||p_feature,0));
 select * into a from public.voiceup_cp2_feature_allocation where workspace_id=p_workspace_id and campaign_id=p_campaign_id
  and feature_key=p_feature and starts_at=p_start for update;
 if not found or a.ends_at<=statement_timestamp() or (a.used>0 and (a.commercial_model<>p_model or a.unit_price_minor<>p_unit_price_minor))
   or (p_budget_minor is not null and a.used::numeric*p_unit_price_minor::numeric>p_budget_minor::numeric) then
  raise exception using errcode='22023',message='cp2_commercial_used_allocation_immutable'; end if;
 update public.voiceup_cp2_feature_allocation set commercial_model=p_model,unit_price_minor=p_unit_price_minor,budget_minor=p_budget_minor where id=a.id;
 insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
 values(p_workspace_id,p_campaign_id,auth.uid(),'feature.commercial_updated',p_feature,
  jsonb_build_object('model',a.commercial_model,'unitPriceMinor',a.unit_price_minor,'budgetMinor',a.budget_minor),
  jsonb_build_object('model',p_model,'unitPriceMinor',p_unit_price_minor,'budgetMinor',p_budget_minor));
end; $$;

create function public.voiceup_cp2_admit_feature_internal(p_workspace_id text,p_campaign_id text,p_feature text,p_provider text,p_idempotency_key text,p_units bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if not exists(select 1 from public.voiceup_campaign_identity_registry where workspace_id=p_workspace_id and campaign_id=p_campaign_id) then
  raise exception using errcode='42501',message='cp2_feature_scope_invalid'; end if;
 -- Absence preserves the old, separately enforced entitlement contract.
 if not exists(select 1 from public.voiceup_cp2_feature_policy where feature_key=p_feature) then return '{"managed":false}'::jsonb; end if;
 if not exists(select 1 from public.voiceup_cp2_feature_providers where feature_key=p_feature and provider_key=p_provider and operational) then
  raise exception using errcode='42501',message='cp2_provider_configuration_required'; end if;
 return public.voiceup_cp2_record_feature_usage(p_workspace_id,p_campaign_id,p_feature,p_provider,p_idempotency_key,p_units)||'{"managed":true}'::jsonb;
end; $$;
create function public.voiceup_cp2_admit_feature(p_workspace_id text,p_campaign_id text,p_feature text,p_provider text,p_idempotency_key text,p_units bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='cp2_service_required'; end if;
 return public.voiceup_cp2_admit_feature_internal(p_workspace_id,p_campaign_id,p_feature,p_provider,p_idempotency_key,p_units);
end; $$;

-- Native OTP reservation occurs BEFORE contacting its existing provider. The
-- trigger gates only public campaign SMS; no account-authentication OTP change.
create function public.voiceup_cp2_guard_campaign_sms_reservation()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare campaign text; c jsonb; w jsonb;
begin
 if new.purpose<>'public-signing' then return new; end if;
 campaign:=new.metadata->>'campaignId';
 if not exists(select 1 from public.voiceup_campaign_identity_registry where workspace_id=new.workspace_id and campaign_id=campaign
   and normalized_slug=lower(btrim(new.metadata->>'slug'))) then
  raise exception using errcode='42501',message='cp2_feature_scope_invalid'; end if;
 select data into strict w from public.voiceup_workspaces where id=new.workspace_id;
 select value into c from jsonb_array_elements(w->'campaigns') where value->>'id'=campaign;
 if c is null or public.voiceup_cp2_campaign_availability(c,w->'organization',current_date)<>'active' then
  raise exception using errcode='42501',message='campaign_participation_unavailable'; end if;
 if new.metadata->>'verificationMethod'='screen_otp' then return new; end if;
 perform public.voiceup_cp2_admit_feature(new.workspace_id,campaign,'sms','msg91','otp:'||new.id::text,1);
 return new;
end; $$;
create trigger voiceup_cp2_guard_campaign_sms_reservation_trigger before insert on public.voiceup_otp_challenges
 for each row execute function public.voiceup_cp2_guard_campaign_sms_reservation();

alter function public.voiceup_cp2_features(text,text) rename to voiceup_cp2_features_v1;
create function public.voiceup_cp2_features(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare result jsonb; features jsonb;
begin
 result:=public.voiceup_cp2_features_v1(p_workspace_id,p_campaign_id);
 select jsonb_agg(item || jsonb_build_object(
  'governanceSupported',item->>'featureKey' in ('sms','communication_hub','public_signing'),
  'providers',coalesce((select jsonb_agg(jsonb_build_object('key',provider_key,'operational',operational) order by provider_key)
    from public.voiceup_cp2_feature_providers where feature_key=item->>'featureKey'),'[]'::jsonb),
  'allocation',case when a.id is null then null else jsonb_build_object('startsAt',a.starts_at,'endsAt',a.ends_at,'quota',a.quota,'used',a.used,
    'remaining',a.quota-a.used,'commercialModel',a.commercial_model,'unitPriceMinor',a.unit_price_minor,'budgetMinor',a.budget_minor) end,
  'status',case when item->'policyConfigured'<>'true'::jsonb then 'legacy' when item->'enabled'<>'true'::jsonb then 'disabled'
    when not exists(select 1 from public.voiceup_cp2_feature_providers where feature_key=item->>'featureKey' and provider_key=item->>'providerKey' and operational) then 'configuration_required'
    when a.id is null then 'not_allocated' when a.used>=a.quota or (a.budget_minor is not null and (a.used::numeric+1)*a.unit_price_minor>a.budget_minor) then 'exhausted' else 'available' end)) into features
 from jsonb_array_elements(result->'features') item left join lateral (
  select * from public.voiceup_cp2_feature_allocation where workspace_id=p_workspace_id and campaign_id=p_campaign_id
    and feature_key=item->>'featureKey' and starts_at<=statement_timestamp() and ends_at>statement_timestamp() order by starts_at desc limit 1
 ) a on true;
 return result||jsonb_build_object('canSetPolicy',(result->'canSetPolicy'='true'::jsonb and public.voiceup_is_platform_admin()),
  'canAllocate',(result->'canSetPolicy'='true'::jsonb and public.voiceup_is_platform_admin()),'features',coalesce(features,'[]'::jsonb),
  'history',coalesce((select jsonb_agg(to_jsonb(row) order by row.starts_at desc) from (
   select feature_key,starts_at,ends_at,quota,used,commercial_model,unit_price_minor,budget_minor from public.voiceup_cp2_feature_allocation
    where workspace_id=p_workspace_id and campaign_id=p_campaign_id order by starts_at desc limit 30) row),'[]'::jsonb));
end; $$;
revoke all on function public.voiceup_cp2_features_v1(text,text),public.voiceup_cp2_features(text,text),
 public.voiceup_cp2_register_feature_provider(text,text,boolean),public.voiceup_cp2_admit_feature(text,text,text,text,text,bigint),
 public.voiceup_cp2_admit_feature_internal(text,text,text,text,text,bigint),
 public.voiceup_cp2_guard_campaign_sms_reservation(),public.voiceup_cp2_set_commercial_allocation(text,text,text,timestamptz,text,bigint,bigint)
 from public,anon,authenticated;
grant execute on function public.voiceup_cp2_features(text,text),public.voiceup_cp2_set_commercial_allocation(text,text,text,timestamptz,text,bigint,bigint) to authenticated;
grant execute on function public.voiceup_cp2_register_feature_provider(text,text,boolean),public.voiceup_cp2_admit_feature(text,text,text,text,text,bigint) to service_role;
commit;
