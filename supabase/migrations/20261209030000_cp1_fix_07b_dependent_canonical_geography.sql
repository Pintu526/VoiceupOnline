-- CP1 FIX-07B: canonical dependent geography selection, validation, policy
-- enforcement and signer projection. Browser location data remains a claim;
-- only the active Location Platform dataset can produce persisted identity.
begin;

alter table public.voiceup_dependent_participations
  add column location_reference jsonb,
  add constraint voiceup_dependent_participation_location_object check (
    location_reference is null or jsonb_typeof(location_reference) = 'object'
  );

create function public.voiceup_cp1_location_level_rank(p_level text)
returns integer language sql immutable security invoker set search_path=pg_catalog
as $$
  select case p_level
    when 'none' then 0 when 'state' then 1 when 'district' then 2
    when 'block' then 3 when 'panchayat' then 4 else -1 end;
$$;

create function public.voiceup_cp1_location_snapshot_for_level(p_reference jsonb, p_level text)
returns jsonb language sql immutable security invoker set search_path=pg_catalog
as $$
  select node
  from jsonb_array_elements(coalesce(p_reference->'lineageSnapshot','[]'::jsonb)||jsonb_build_array(p_reference)) node
  where node->>'level'=p_level
  limit 1;
$$;

create function public.voiceup_cp1_location_contains_node(p_reference jsonb, p_node_id text)
returns boolean language sql immutable security invoker set search_path=pg_catalog
as $$
  select coalesce(exists(
    select 1
    from jsonb_array_elements(coalesce(p_reference->'lineageSnapshot','[]'::jsonb)||jsonb_build_array(p_reference)) node
    where node->>'canonicalNodeId'=p_node_id
  ),false);
$$;

create function public.voiceup_cp1_project_dependent_location_profile(p_profile jsonb, p_reference jsonb)
returns jsonb language plpgsql immutable security invoker set search_path=pg_catalog
as $$
declare v_result jsonb:=coalesce(p_profile,'{}'::jsonb)-'country'-'state'-'district'-'block'-'panchayat';
  v_country text; v_state text; v_district text; v_block text; v_panchayat text;
begin
  if p_reference is null then return v_result; end if;
  select
    max(node->>'labelSnapshot') filter(where node->>'level'='country'),
    max(node->>'labelSnapshot') filter(where node->>'level'='state'),
    max(node->>'labelSnapshot') filter(where node->>'level'='district'),
    max(node->>'labelSnapshot') filter(where node->>'level'='block'
      or node->>'entityKind' in ('municipality','municipal_corporation','nagar_panchayat',
        'notified_area_council','town_panchayat','other_local_body')),
    max(node->>'labelSnapshot') filter(where node->>'entityKind'='gram_panchayat' or node->>'level'='ward')
  into v_country,v_state,v_district,v_block,v_panchayat
  from jsonb_array_elements(coalesce(p_reference->'lineageSnapshot','[]'::jsonb)||jsonb_build_array(p_reference)) node;
  return v_result||jsonb_strip_nulls(jsonb_build_object(
    'country',v_country,'state',v_state,'district',v_district,'block',v_block,'panchayat',v_panchayat));
end;
$$;

create function public.voiceup_cp1_enforce_dependent_geography(
  p_campaign jsonb, p_workspace jsonb, p_candidate jsonb
) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_campaign_level text:=coalesce(p_campaign->>'signerLocationRestrictionLevel','none');
  v_org_level text:=coalesce(p_workspace#>>'{organization,locationGovernance,lockLevel}','none');
  v_effective_level text; v_scope_claim jsonb; v_scope jsonb; v_scope_node jsonb; v_trusted jsonb;
  v_geography_mode text; v_is_global boolean; v_required boolean; v_locked_country text;
begin
  if public.voiceup_cp1_location_level_rank(v_campaign_level)<0
     or public.voiceup_cp1_location_level_rank(v_org_level)<0 then
    raise exception using errcode='42501',message='voiceup:dependent_geography_policy_invalid';
  end if;
  v_geography_mode:=coalesce(nullif(p_campaign->>'geographyMode',''),
    case when nullif(btrim(p_campaign->>'country'),'') is not null
      and lower(btrim(p_campaign->>'country'))<>'india' then 'global' else 'india_detailed' end);
  v_is_global:=v_geography_mode='global';
  if v_is_global then v_org_level:='none'; end if;
  if public.voiceup_cp1_location_level_rank(v_org_level)>public.voiceup_cp1_location_level_rank(v_campaign_level) then
    v_effective_level:=v_org_level;
    v_scope_claim:=p_workspace#>'{organization,locationGovernance,locationReference}';
  else
    v_effective_level:=v_campaign_level;
    v_scope_claim:=p_campaign->'locationReference';
  end if;
  v_locked_country:=case when v_is_global
      and coalesce(p_campaign->>'campaignScope','local')<>'global'
    then nullif(btrim(p_campaign->>'country'),'') else null end;
  v_required:=v_effective_level<>'none'
    or (p_campaign->'requiredFields') ?| array['country','state','district','block','panchayat']
    or v_locked_country is not null;
  if p_candidate is null or p_candidate='null'::jsonb then
    if v_required then
      raise exception using errcode='42501',message='voiceup:dependent_canonical_geography_required';
    end if;
    return null;
  end if;

  -- Rebuild the browser claim from the active canonical dataset. This rejects
  -- forged labels/ancestry, inactive nodes and stale dataset versions.
  v_trusted:=public.voiceup_validate_persisted_location_reference_v1(p_candidate);
  if v_locked_country is not null and lower(btrim(coalesce(
      public.voiceup_cp1_location_snapshot_for_level(v_trusted,'country')->>'labelSnapshot',''
    )))<>lower(v_locked_country) then
    raise exception using errcode='42501',message='voiceup:dependent_geography_out_of_scope';
  end if;
  if v_effective_level<>'none' then
    if v_scope_claim is null or v_scope_claim='null'::jsonb then
      raise exception using errcode='42501',message='voiceup:dependent_geography_policy_invalid';
    end if;
    v_scope:=public.voiceup_validate_persisted_location_reference_v1(v_scope_claim);
    v_scope_node:=public.voiceup_cp1_location_snapshot_for_level(v_scope,v_effective_level);
    if v_scope_node is null
       or v_scope->>'authority' is distinct from v_trusted->>'authority'
       or v_scope->>'sourceDataset' is distinct from v_trusted->>'sourceDataset'
       or v_scope->>'datasetVersion' is distinct from v_trusted->>'datasetVersion'
       or not public.voiceup_cp1_location_contains_node(v_trusted,v_scope_node->>'canonicalNodeId') then
      raise exception using errcode='42501',message='voiceup:dependent_geography_out_of_scope';
    end if;
  end if;
  return v_trusted;
end;
$$;

revoke all on function public.voiceup_cp1_location_level_rank(text) from public,anon,authenticated,service_role;
revoke all on function public.voiceup_cp1_location_snapshot_for_level(jsonb,text) from public,anon,authenticated,service_role;
revoke all on function public.voiceup_cp1_location_contains_node(jsonb,text) from public,anon,authenticated,service_role;
revoke all on function public.voiceup_cp1_project_dependent_location_profile(jsonb,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.voiceup_cp1_enforce_dependent_geography(jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;

create function public.voiceup_submit_dependent_participation_v3(
  p_campaign_id text, p_campaign_slug text, p_consent_text text,
  p_consent_granted boolean, p_profile jsonb, p_location_reference jsonb default null
) returns uuid
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_account_id uuid; v_workspace_id text; v_workspace jsonb; v_campaign jsonb; v_consent text; v_id uuid;
  v_required text; v_key text; v_value jsonb; v_profile jsonb:=coalesce(p_profile,'{}'::jsonb);
  v_location jsonb; v_existing_location jsonb;
begin
  if coalesce(auth.role(),'')<>'authenticated' or auth.uid() is null
     or p_consent_granted is distinct from true or jsonb_typeof(v_profile)<>'object'
     or octet_length(v_profile::text)>8192 then
    raise exception using errcode='42501',message='voiceup:dependent_participation_denied';
  end if;
  select a.account_id into v_account_id from public.voiceup_accounts a
  join auth.users u on u.id=a.auth_user_id
  where a.auth_user_id=auth.uid() and a.status='active'
    and a.referrer_approval_status='approved' and a.referrer_association_permanent
    and public.voiceup_is_internal_auth_email(u.email)
    and u.raw_app_meta_data@>'{"voiceup_dependent_principal":true}'::jsonb
  for share of a;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_participation_denied'; end if;

  select c.workspace_id into v_workspace_id from public.voiceup_campaign_identity_registry c
  where c.campaign_id=p_campaign_id and c.normalized_slug=lower(btrim(p_campaign_slug));
  if not found then raise exception using errcode='42501',message='voiceup:dependent_participation_denied'; end if;
  select data into v_workspace from public.voiceup_workspaces where id=v_workspace_id for share;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_participation_denied'; end if;
  select i.campaign,i.campaign->>'consentText' into v_campaign,v_consent
  from public.voiceup_public_campaign_index i
  join public.voiceup_campaign_identity_registry c on i.campaign_id=c.campaign_id
    and i.workspace_id=c.workspace_id and lower(btrim(i.slug))=c.normalized_slug
  where c.campaign_id=p_campaign_id and c.normalized_slug=lower(btrim(p_campaign_slug))
    and i.status='Published' and i.campaign->>'status'='Published'
    and i.campaign->>'id'=c.campaign_id and lower(btrim(i.campaign->>'slug'))=c.normalized_slug
  for share of i;
  if not found or nullif(btrim(v_consent),'') is null or v_consent is distinct from p_consent_text
     or v_campaign->'screenOtpEnabled' is distinct from 'false'::jsonb
     or v_campaign->'smsOtpEnabled' is distinct from 'false'::jsonb
     or jsonb_typeof(v_campaign->'requiredFields') is distinct from 'array'
     or (v_campaign->'requiredFields') ?| array['phone','email'] then
    raise exception using errcode='42501',message='voiceup:dependent_participation_denied';
  end if;

  for v_key,v_value in select key,value from jsonb_each(v_profile) loop
    if not (v_key=any(array['name','address','postalCode']))
       or jsonb_typeof(v_value)<>'string' or length(btrim(v_value#>>'{}'))>500 then
      raise exception using errcode='42501',message='voiceup:dependent_participation_denied';
    end if;
  end loop;
  v_location:=public.voiceup_cp1_enforce_dependent_geography(v_campaign,v_workspace,p_location_reference);
  v_profile:=public.voiceup_cp1_project_dependent_location_profile(v_profile,v_location);
  for v_required in select value#>>'{}' from jsonb_array_elements(v_campaign->'requiredFields') loop
    if v_required is null or not (v_required=any(array['name','address','postalCode','country','state','district','block','panchayat']))
       or nullif(btrim(v_profile->>v_required),'') is null then
      raise exception using errcode='42501',message='voiceup:dependent_participation_denied';
    end if;
  end loop;

  select location_reference into v_existing_location from public.voiceup_dependent_participations
  where account_id=v_account_id and workspace_id=v_workspace_id and campaign_id=p_campaign_id for update;
  insert into public.voiceup_dependent_participations(
    account_id,workspace_id,campaign_id,consent_text,profile,location_reference
  ) values(v_account_id,v_workspace_id,p_campaign_id,v_consent,v_profile,v_location)
  on conflict(account_id,workspace_id,campaign_id) do update set
    consent_text=excluded.consent_text,
    profile=excluded.profile,
    location_reference=case
      when (voiceup_dependent_participations.location_reference-'validation')
        is not distinct from (excluded.location_reference-'validation')
      then voiceup_dependent_participations.location_reference else excluded.location_reference end,
    submitted_at=case
      when voiceup_dependent_participations.consent_text is not distinct from excluded.consent_text
       and voiceup_dependent_participations.profile is not distinct from excluded.profile
       and (voiceup_dependent_participations.location_reference-'validation')
         is not distinct from (excluded.location_reference-'validation')
      then voiceup_dependent_participations.submitted_at else clock_timestamp() end
  where voiceup_dependent_participations.decision='pending';
  select participation_id into v_id from public.voiceup_dependent_participations
  where account_id=v_account_id and workspace_id=v_workspace_id and campaign_id=p_campaign_id
    and consent_text=v_consent and profile=v_profile
    and (location_reference-'validation') is not distinct from (v_location-'validation');
  if not found then raise exception using errcode='42501',message='voiceup:dependent_participation_denied'; end if;
  return v_id;
end;
$$;

create or replace function public.voiceup_decide_dependent_participation(
  p_participation_id uuid,p_workspace_id text,p_campaign_id text,p_decision text
) returns text
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_part public.voiceup_dependent_participations%rowtype; v_dependent public.voiceup_accounts%rowtype;
  v_campaign jsonb; v_workspace jsonb; v_location jsonb; v_profile jsonb; v_signers jsonb; v_signer jsonb; v_supporter_id text;
  v_slug text; v_chosen text; v_consent text; v_required text; v_now timestamptz:=clock_timestamp();
  v_metrics jsonb; v_target integer; v_audit jsonb; v_audit_logs jsonb;
begin
  if coalesce(auth.role(),'')<>'authenticated' or auth.uid() is null
     or p_decision is null or p_decision not in ('approved','rejected') then
    raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
  end if;
  select p.* into v_part from public.voiceup_dependent_participations p
  join public.voiceup_accounts d on d.account_id=p.account_id
  join public.voiceup_accounts r on r.account_id=d.referrer_account_id
  where p.participation_id=p_participation_id and p.workspace_id=p_workspace_id and p.campaign_id=p_campaign_id
    and d.status='active' and d.referrer_approval_status='approved' and d.referrer_association_permanent
    and d.auth_user_id<>auth.uid() and r.auth_user_id=auth.uid() and r.status='active'
    and (r.referrer_approval_status='approved' or (r.referrer_approval_status='not_required'
      and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  for update of p for share of d,r;
  if not found or v_part.decision not in ('pending',p_decision) then
    raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
  end if;
  select * into strict v_dependent from public.voiceup_accounts where account_id=v_part.account_id;
  if v_part.decision=p_decision then return p_decision; end if;
  if p_decision='rejected' then
    update public.voiceup_dependent_participations set decision='rejected',decided_at=v_now
    where participation_id=p_participation_id;
    return p_decision;
  end if;

  -- Preserve canonical public-writer lock order and re-read both policies.
  select data into v_workspace from public.voiceup_workspaces where id=p_workspace_id for update;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_decision_denied'; end if;
  select i.campaign,i.slug,i.campaign->>'consentText' into v_campaign,v_slug,v_consent
  from public.voiceup_public_campaign_index i
  join public.voiceup_campaign_identity_registry c on c.workspace_id=i.workspace_id
    and c.campaign_id=i.campaign_id and c.normalized_slug=lower(btrim(i.slug))
  where i.workspace_id=p_workspace_id and i.campaign_id=p_campaign_id and i.status='Published'
    and i.campaign->>'status'='Published' and i.campaign->>'id'=c.campaign_id
    and lower(btrim(i.campaign->>'slug'))=c.normalized_slug
  for update of i;
  if not found or nullif(btrim(v_consent),'') is null or v_consent is distinct from v_part.consent_text
     or v_campaign->'screenOtpEnabled' is distinct from 'false'::jsonb
     or v_campaign->'smsOtpEnabled' is distinct from 'false'::jsonb
     or jsonb_typeof(v_campaign->'requiredFields') is distinct from 'array'
     or (v_campaign->'requiredFields') ?| array['phone','email'] then
    raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
  end if;
  v_location:=public.voiceup_cp1_enforce_dependent_geography(v_campaign,v_workspace,v_part.location_reference);
  v_profile:=public.voiceup_cp1_project_dependent_location_profile(v_part.profile,v_location);
  for v_required in select value#>>'{}' from jsonb_array_elements(v_campaign->'requiredFields') loop
    if v_required is null or not (v_required=any(array['name','address','postalCode','country','state','district','block','panchayat']))
       or nullif(btrim(v_profile->>v_required),'') is null then
      raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
    end if;
  end loop;

  v_signers:=coalesce(v_workspace->'signers','[]'::jsonb);
  if jsonb_typeof(v_signers)<>'array' then raise exception using errcode='23514',message='voiceup:canonical_state_invalid'; end if;
  if exists(select 1 from jsonb_array_elements(v_signers) s where s->>'campaignId'=p_campaign_id
      and s->>'dependentAccountId'=v_part.account_id::text) then
    raise exception using errcode='23505',message='voiceup:dependent_canonical_conflict';
  end if;
  if coalesce((v_campaign->>'maxSignersAllowed')::integer,0)>0 and (
      select count(*) from jsonb_array_elements(v_signers) existing
      where existing->>'campaignId'=p_campaign_id and (
        coalesce(existing->>'supportSubmittedAt','')<>'' or (existing->>'source'='online' and existing->>'status'='verified')
      ))>=(v_campaign->>'maxSignersAllowed')::integer then
    raise exception using errcode='22023',message='voiceup:campaign_limit_reached';
  end if;
  if coalesce((v_workspace#>>'{organization,monthlySignatureLimit}')::integer,0)
      +coalesce((v_workspace#>>'{organization,bonusSignatureCredits}')::integer,0)>0 and (
      select count(*) from jsonb_array_elements(v_signers) monthly_signer
      where left(coalesce(monthly_signer->>'supportSubmittedAt',monthly_signer->>'signedAt',''),7)=to_char(v_now,'YYYY-MM')
    )>=coalesce((v_workspace#>>'{organization,monthlySignatureLimit}')::integer,0)
      +coalesce((v_workspace#>>'{organization,bonusSignatureCredits}')::integer,0) then
    raise exception using errcode='22023',message='voiceup:monthly_limit_reached';
  end if;
  select normalized_value into v_chosen from public.voiceup_account_identifiers
  where account_id=v_part.account_id and identifier_kind='chosen_user_id' and active for share;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_decision_denied'; end if;

  v_supporter_id:='sig-dep-'||replace(gen_random_uuid()::text,'-','');
  v_signer:=jsonb_strip_nulls(v_profile||jsonb_build_object(
    'locationReference',v_location,'id',v_supporter_id,'campaignId',p_campaign_id,
    'name',coalesce(nullif(btrim(v_profile->>'name'),''),v_chosen),
    'phone','','email','','canonicalPhone','',
    'otpVerified',false,'phoneOwnershipVerified',false,'emailOwnershipVerified',false,
    'verificationMethod','dependent_referrer_approval','dependentAccountId',v_part.account_id,
    'source','online','status','verified','createdAt',v_now,'signedAt',v_now,
    'supportSubmittedAt',v_now,'profileUpdatedAt',v_now,
    'consentAccepted',true,'consentTextSnapshot',v_part.consent_text,
    'consentVersion','dependent-referrer-v1','consentAcceptedAt',v_part.submitted_at,
    'consentSource','dependent_account','consentCampaignId',p_campaign_id,
    'consentWorkspaceId',p_workspace_id,
    'consents',jsonb_build_object('campaignSupport',jsonb_build_object(
      'granted',true,'recordedAt',v_part.submitted_at,'version','dependent-referrer-v1',
      'captureSource','dependent_account','campaignId',p_campaign_id,'supporterId',v_supporter_id))));
  v_signers:=jsonb_build_array(v_signer)||v_signers;
  select jsonb_build_object(
    'total',count(*) filter(where s->>'campaignId'=p_campaign_id),
    'verified',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='verified'),
    'pending',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='pending'),
    'duplicates',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='duplicate'),
    'online',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'source'='online'),
    'scanned',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'source'='scan'),
    'digitalSupporters',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='verified'
      and (s->>'source'='online' or coalesce(s->>'digitalSupportedAt','')<>'')),
    'paperRecordsDigitised',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'source' in ('scan','field')),
    'verifiedSupporters',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='verified'),
    'activeGeographyCoverage',count(distinct concat_ws('|',s#>>'{locationReference,authority}',
      s#>>'{locationReference,sourceDataset}',s#>>'{locationReference,datasetVersion}',
      s#>>'{locationReference,canonicalNodeId}')) filter(where s->>'campaignId'=p_campaign_id
        and s->>'status'='verified' and s#>>'{locationReference,verificationState}'='canonical_verified')
  ) into v_metrics from jsonb_array_elements(v_signers) s;
  v_target:=greatest(coalesce((v_campaign->>'maxSignersAllowed')::integer,0),coalesce((v_campaign->>'goal')::integer,0));
  v_metrics:=v_metrics||jsonb_build_object(
    'paperRecordsReceived',greatest(coalesce((v_metrics->>'paperRecordsDigitised')::integer,0),(
      select count(*) from jsonb_array_elements(coalesce(v_workspace->'scanItems','[]'::jsonb)) x where x->>'campaignId'=p_campaign_id)),
    'paperRecordsPending',(select count(*) from jsonb_array_elements(coalesce(v_workspace->'scanItems','[]'::jsonb)) x
      where x->>'campaignId'=p_campaign_id and x->>'status'='Needs review'),
    'progress',case when v_target>0 then least(100,round((v_metrics->>'verified')::numeric*100/v_target)) else 0 end);
  v_audit:=jsonb_build_object('id','audit-'||replace(gen_random_uuid()::text,'-',''),
    'action','dependent_participation.approved','campaignId',p_campaign_id,'supporterId',v_supporter_id,
    'createdAt',v_now,'source','dependent_referrer_approval');
  select coalesce(jsonb_agg(item order by ordinality),'[]'::jsonb) into v_audit_logs
  from jsonb_array_elements(jsonb_build_array(v_audit)||coalesce(v_workspace->'auditLogs','[]'::jsonb))
    with ordinality as bounded(item,ordinality) where ordinality<=500;
  update public.voiceup_workspaces set data=v_workspace||jsonb_build_object('signers',v_signers,'auditLogs',v_audit_logs),
    updated_at=v_now where id=p_workspace_id;
  update public.voiceup_public_campaign_index set metrics=coalesce(metrics,'{}'::jsonb)||v_metrics,updated_at=v_now
    where workspace_id=p_workspace_id and campaign_id=p_campaign_id;
  insert into public.voiceup_account_supporter_links(
    account_id,workspace_id,campaign_id,supporter_id,historical_campaign_slug,linked_by_auth_user_id
  ) values(v_part.account_id,p_workspace_id,p_campaign_id,v_supporter_id,v_slug,v_dependent.auth_user_id);
  update public.voiceup_accounts set profile_completion_status='complete',updated_at=v_now where account_id=v_part.account_id;
  update public.voiceup_dependent_participations set decision='approved',decided_at=v_now,
    profile=v_profile,location_reference=v_location,canonical_supporter_id=v_supporter_id,canonical_applied_at=v_now
    where participation_id=p_participation_id;
  return p_decision;
end;
$$;

revoke all on function public.voiceup_submit_dependent_participation_v3(text,text,text,boolean,jsonb,jsonb)
  from public,anon,service_role;
grant execute on function public.voiceup_submit_dependent_participation_v3(text,text,text,boolean,jsonb,jsonb)
  to authenticated;
revoke all on function public.voiceup_submit_dependent_participation_v2(text,text,text,boolean,jsonb)
  from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
