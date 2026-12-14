-- Forward-only CP2 extension. No signer, wallet, principal or historical revision rewrite.
begin;
alter function public.voiceup_campaign_studio_configuration(jsonb) rename to voiceup_campaign_studio_configuration_v3;
alter function public.voiceup_campaign_studio_validate_configuration(jsonb) rename to voiceup_campaign_studio_validate_configuration_v3;

create function public.voiceup_cp2_extended_configuration_keys() returns text[] language sql immutable set search_path=pg_catalog as $$
 select array['objectives','authorityTargetLevel','authoritySelectionMode','selectedAuthorityId','geographyMode','campaignScope',
 'country','state','district','block','panchayat','location','postalCode','locationReference','signerLocationRestrictionLevel',
 'heroImage','heroImagePosition','heroImageZoom','campaignVideoUrl','donationEnabled','donationUpiId','donationQrImage',
 'donationPaymentDetails','donationAllowOneTime','donationAllowRecurring'];
$$;
create function public.voiceup_campaign_studio_configuration(p_campaign jsonb)
returns jsonb language sql immutable set search_path=pg_catalog,public as $$
 select public.voiceup_campaign_studio_configuration_v3(p_campaign) ||
   (select jsonb_object_agg(k,p_campaign->k) from unnest(public.voiceup_cp2_extended_configuration_keys()) k);
$$;
create function public.voiceup_campaign_studio_validate_configuration(p_configuration jsonb)
returns boolean language plpgsql immutable set search_path=pg_catalog,public as $$
declare k text; v jsonb; choices jsonb := '{"authorityTargetLevel":["district","state","country"],"authoritySelectionMode":["admin_enforced","public_choice"],"geographyMode":["india_detailed","global"],"campaignScope":["local","city","state_province","national","global"],"signerLocationRestrictionLevel":["none","state","district","block","panchayat"]}';
begin
 if not coalesce(public.voiceup_campaign_studio_validate_configuration_v3(p_configuration-public.voiceup_cp2_extended_configuration_keys()),false) then return false; end if;
 foreach k in array public.voiceup_cp2_extended_configuration_keys() loop
  v:=p_configuration->k;
  if v is null or v='null'::jsonb then continue; end if;
  if k in ('donationEnabled','donationAllowOneTime','donationAllowRecurring') then
   if jsonb_typeof(v)<>'boolean' then return false; end if;
  elsif k='heroImageZoom' then
   if jsonb_typeof(v)<>'number' then return false; end if;
   if (v#>>'{}')::numeric not between 0.1 and 5 then return false; end if;
  elsif k='locationReference' then
   if jsonb_typeof(v)<>'object' or coalesce(v->>'verificationState','') not in ('canonical_verified','legacy_unresolved','unverified_custom','unverified_observation') then return false; end if;
  else
   if jsonb_typeof(v)<>'string' or char_length(v#>>'{}')>(case when k in ('heroImage','donationQrImage') then 2000000 when k in ('objectives','donationPaymentDetails') then 12000 else 2048 end) then return false; end if;
   if choices?k and not (choices->k @> jsonb_build_array(v)) then return false; end if;
   if k in ('heroImage','campaignVideoUrl','donationQrImage') and v#>>'{}'<>'' and
      not ((v#>>'{}') ~ '^https://[^[:space:]<>]+$' or (v#>>'{}') ~ '^/[^/[:space:]<>]'
        or (k in ('heroImage','donationQrImage') and (v#>>'{}') ~ '^data:image/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$')) then return false; end if;
  end if;
 end loop;
 return true;
end;
$$;

create function public.voiceup_cp2_configuration_context(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare w jsonb; c jsonb;
begin
 if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is null then
  raise exception using errcode='42501',message='campaign_studio_forbidden'; end if;
 select data into strict w from public.voiceup_workspaces where id=p_workspace_id;
 select value into strict c from jsonb_array_elements(w->'campaigns') where value->>'id'=p_campaign_id;
 return jsonb_build_object('slug',c->>'slug','organizationName',w#>>'{organization,name}',
  'authorities',coalesce((select jsonb_agg(jsonb_build_object('id',a->>'id','name',a->>'name','level',a->>'level','category',a->>'category'))
    from jsonb_array_elements(coalesce(w->'authorities','[]'::jsonb)) a),'[]'::jsonb));
end;
$$;

create function public.voiceup_cp2_validate_extended_scope(p_workspace_id text,p_campaign_id text,p_configuration jsonb)
returns void language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare w jsonb; c jsonb; a jsonb; r text; loc jsonb; j jsonb; k text; label text;
 geo_keys text[]:=array['country','state','district','block','panchayat','locationReference','geographyMode','campaignScope'];
begin
 r:=public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id);
 if r is null then raise exception using errcode='42501',message='campaign_studio_forbidden'; end if;
 select data into strict w from public.voiceup_workspaces where id=p_workspace_id;
 select value into strict c from jsonb_array_elements(w->'campaigns') where value->>'id'=p_campaign_id;
 loc:=nullif(p_configuration->'locationReference','null'::jsonb);
 if loc is not null then
  if loc->>'verificationState'='canonical_verified' then loc:=public.voiceup_validate_persisted_location_reference_v1(loc);
  elsif loc is distinct from nullif(c->'locationReference','null'::jsonb) then
   raise exception using errcode='22023',message='campaign_studio_canonical_location_required';
  else loc:=null; end if;
 end if;
 if loc is not null then
  foreach k in array array['country','state','district','block','panchayat'] loop
   -- Same compatibility projection as CanonicalLocationLegacyAdapter: urban
   -- local bodies occupy block, gram panchayats and wards occupy panchayat.
   select node->>'labelSnapshot' into label
    from jsonb_array_elements((loc->'lineageSnapshot')||jsonb_build_array(loc)) with ordinality items(node,ordinal)
    where (k not in ('block','panchayat') and node->>'level'=k)
      or (k='block' and (node->>'level'='block' or node->>'entityKind' in
        ('municipality','municipal_corporation','nagar_panchayat','notified_area_council','town_panchayat','other_local_body')))
      or (k='panchayat' and (node->>'entityKind'='gram_panchayat' or node->>'level'='ward'))
    order by ordinal desc limit 1;
   -- Preserve an exact pre-existing tuple during unrelated copy edits. Changing
   -- its reference OR label requires the canonical projection; no new labels
   -- or jurisdiction can be obtained from this compatibility exception.
   if label is not null and label is distinct from p_configuration->>k
     and (nullif(p_configuration->'locationReference','null'::jsonb) is distinct from nullif(c->'locationReference','null'::jsonb)
       or nullif(p_configuration->k,'null'::jsonb) is distinct from nullif(c->k,'null'::jsonb)) then
    raise exception using errcode='22023',message='campaign_studio_location_label_mismatch'; end if;
   if label is null and nullif(p_configuration->>k,'') is not null and
     (p_configuration->>k is distinct from c->>k or (k<>'country' and nullif(p_configuration->'locationReference','null'::jsonb) is distinct from nullif(c->'locationReference','null'::jsonb))) then
    raise exception using errcode='22023',message='campaign_studio_location_label_mismatch'; end if;
  end loop;
 end if;
 if exists(select 1 from unnest(geo_keys) key where p_configuration->key is distinct from public.voiceup_campaign_studio_configuration(c)->key)
    and not (p_configuration->>'campaignScope'='global' and coalesce(p_configuration->>'signerLocationRestrictionLevel','none')='none')
    and loc is null then raise exception using errcode='22023',message='campaign_studio_canonical_location_required'; end if;
 if c->>'status'='Draft' and nullif(p_configuration->>'campaignScope','') is not null
    and p_configuration->>'campaignScope'<>'global' and loc is null then
  -- Saving a partial draft is allowed; the publication caller marks its context.
  if current_setting('voiceup.cp2.publishing',true)='true' then
   raise exception using errcode='22023',message='campaign_studio_canonical_location_required'; end if;
 end if;
 if r='campaign_admin' then
  if c->'authorityLockedBySaas'='true'::jsonb and exists(select 1 from unnest(array['authorityTargetLevel','authoritySelectionMode','selectedAuthorityId']) key
    where p_configuration->key is distinct from public.voiceup_campaign_studio_configuration(c)->key) then
    raise exception using errcode='42501',message='campaign_studio_configuration_locked'; end if;
  if c->'donationLockedBySaas'='true'::jsonb and exists(select 1 from jsonb_each(p_configuration) item where item.key like 'donation%'
    and item.value is distinct from public.voiceup_campaign_studio_configuration(c)->item.key) then
    raise exception using errcode='42501',message='campaign_studio_configuration_locked'; end if;
  select cp2_jurisdiction into j from public.workspace_resource_members where workspace_id=p_workspace_id and resource_id=p_campaign_id
   and user_id=auth.uid() and application_key='voiceup' and resource_type='campaign' and role='campaign_admin' and active and revoked_at is null;
  if j is not null and not public.voiceup_cp2_jurisdiction_covers(j,loc) then
   raise exception using errcode='42501',message='campaign_studio_jurisdiction_forbidden'; end if;
 end if;
 if nullif(p_configuration->>'selectedAuthorityId','') is not null then
  select value into a from jsonb_array_elements(coalesce(w->'authorities','[]'::jsonb))
   where value->>'id'=p_configuration->>'selectedAuthorityId';
  if a is null and p_configuration->>'selectedAuthorityId'=c->>'selectedAuthorityId' and not exists(
    select 1 from unnest(geo_keys||array['authorityTargetLevel','authoritySelectionMode','category']) key
    where p_configuration->key is distinct from public.voiceup_campaign_studio_configuration(c)->key) then
   -- Preserve an unchanged historical binding without inventing its authority.
   return;
  end if;
  if a is null or (a->>'category' not in ('Any',p_configuration->>'category'))
    or (a->>'level' not in ('any',p_configuration->>'authorityTargetLevel')) then
    raise exception using errcode='22023',message='campaign_studio_authority_invalid'; end if;
  if nullif(a->'jurisdictionLocationReference','null'::jsonb) is not null then
   if not public.voiceup_cp2_jurisdiction_covers(a->'jurisdictionLocationReference',loc) then
    raise exception using errcode='22023',message='campaign_studio_authority_jurisdiction_invalid'; end if;
  else
   foreach k in array array['state','district','block','panchayat'] loop
    if nullif(a->>k,'') is not null and a->>k is distinct from p_configuration->>k then
     raise exception using errcode='22023',message='campaign_studio_authority_jurisdiction_invalid'; end if;
   end loop;
  end if;
 end if;
end;
$$;

-- Preserve old checksums and snapshots; only new saves use configuration v4.
do $upgrade$
declare n text; definition text; marker text; extra text := 'public.voiceup_cp2_extended_configuration_keys()';
begin
 foreach n in array array['voiceup_campaign_studio_editor_save(text,text,uuid,text,jsonb,uuid)',
  'voiceup_campaign_studio_editor_publish(text,text,uuid,text)'] loop
  definition:=pg_get_functiondef(('public.'||n)::regprocedure);
  marker:='if not public.voiceup_campaign_studio_validate_configuration(v_configuration)';
  if strpos(definition,marker)=0 then raise exception 'CP2 revision validation contract changed'; end if;
  definition:=replace(definition,marker,
   case when n like '%editor_publish%' then 'perform set_config(''voiceup.cp2.publishing'',''true'',true);' || chr(10) else '' end ||
   'perform public.voiceup_cp2_validate_extended_scope(p_workspace_id,p_campaign_id,v_configuration);' || chr(10) || '  ' || marker);
  if n like '%editor_save%' then
   if strpos(definition,'''configurationVersion'', 3')=0 then raise exception 'CP2 save version contract changed'; end if;
   definition:=replace(definition,'''configurationVersion'', 3','''configurationVersion'', 4');
  else
   marker:='case when v_revision.snapshot->>''configurationVersion'' = ''3'' then v_current';
   if strpos(definition,marker)=0 then raise exception 'CP2 publish checksum contract changed'; end if;
   definition:=replace(definition,marker,'case when v_revision.snapshot->>''configurationVersion'' = ''4'' then v_current when v_revision.snapshot->>''configurationVersion'' = ''3'' then v_current - '||extra);
   definition:=replace(definition,'when v_revision.snapshot->>''configurationVersion'' = ''2'' then v_current - array',
     'when v_revision.snapshot->>''configurationVersion'' = ''2'' then v_current - '||extra||' - array');
   -- Canonical locationReference is deliberately PRIVATE in the established
   -- public projection. Verify the full persisted configuration separately,
   -- and compare the public row to the exact existing sanitizer output.
   marker:='public.voiceup_campaign_studio_configuration(projection.campaign) = v_configuration';
   if strpos(definition,marker)=0 then raise exception 'CP2 public projection contract changed'; end if;
   definition:=replace(definition,marker,
    'public.voiceup_campaign_studio_configuration(projection.campaign) = public.voiceup_campaign_studio_configuration(public.voiceup_sanitize_public_campaign_v1(v_next_campaign))');
  end if;
  execute definition;
 end loop;
end;
$upgrade$;
revoke all on function public.voiceup_campaign_studio_configuration_v3(jsonb),public.voiceup_campaign_studio_validate_configuration_v3(jsonb),
 public.voiceup_cp2_configuration_context(text,text),public.voiceup_cp2_validate_extended_scope(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_configuration_context(text,text) to authenticated;
commit;
