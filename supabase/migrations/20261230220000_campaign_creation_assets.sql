-- Private objects only. Delivery goes through verified membership or the canonical published projection.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('voiceup-creation-private','voiceup-creation-private',false,2097152,array['application/octet-stream'])
on conflict (id) do nothing;
do $$ begin
  if not exists(select 1 from storage.buckets where id='voiceup-creation-private' and not public) then
    raise exception 'Creation storage must be private';
  end if;
end $$;
create policy "Creation files only through scoped service" on storage.objects as restrictive
for all to anon, authenticated using (bucket_id <> 'voiceup-creation-private')
with check (bucket_id <> 'voiceup-creation-private');

-- Preserve old hashes by omitting the key on legacy campaigns. Existing revision checks still apply.
alter function public.voiceup_campaign_studio_configuration(jsonb) rename to voiceup_campaign_studio_configuration_pre_assets;
alter function public.voiceup_campaign_studio_validate_configuration(jsonb) rename to voiceup_campaign_studio_validate_pre_assets;
create function public.voiceup_campaign_studio_configuration(p_campaign jsonb)
returns jsonb language sql immutable set search_path=pg_catalog,public as $$
  select public.voiceup_campaign_studio_configuration_pre_assets(p_campaign) ||
    case when p_campaign ? 'campaignMedia' then jsonb_build_object('campaignMedia',p_campaign->'campaignMedia') else '{}'::jsonb end;
$$;
create function public.voiceup_campaign_studio_validate_configuration(p_configuration jsonb)
returns boolean language plpgsql immutable set search_path=pg_catalog,public as $$
declare f jsonb; files jsonb:=p_configuration->'campaignMedia'; images int:=0;
begin
  if public.voiceup_campaign_studio_validate_pre_assets(p_configuration-'campaignMedia') is not true then return false; end if;
  if files is null then return true; end if;
  if jsonb_typeof(files)<>'array' or jsonb_array_length(files)>5 or octet_length(files::text)>12000 then return false; end if;
  if (select count(distinct x->>'id') from jsonb_array_elements(files) x)<>jsonb_array_length(files) then return false; end if;
  for f in select value from jsonb_array_elements(files) loop
    if jsonb_typeof(f)<>'object' or not (f ?& array['id','name','size','mime','alt']) or
       jsonb_typeof(f->'size')<>'number' or jsonb_typeof(f->'alt')<>'string' or
       jsonb_typeof(f->'name')<>'string' or jsonb_typeof(f->'id')<>'string' or
       (f->>'mime'<>'image/jpeg' and f->>'alt'<>'') or f-array['id','name','size','mime','alt'] <> '{}'::jsonb or
       coalesce(f->>'id','') !~ '^[a-f0-9]{64}$' or coalesce(f->>'size','') !~ '^[1-9][0-9]{0,6}$' or (f->>'size')::int>2097152 or
       char_length(coalesce(f->>'name','')) not between 1 and 140 or char_length(coalesce(f->>'alt',''))>240 or
       coalesce(f->>'mime','') not in ('image/jpeg','application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document') then return false; end if;
    if f->>'mime'='image/jpeg' then images:=images+1; if nullif(btrim(f->>'alt'),'') is null then return false; end if; end if;
  end loop;
  return images<=1 and jsonb_array_length(files)-images<=4;
end $$;
revoke all on function public.voiceup_campaign_studio_configuration(jsonb),public.voiceup_campaign_studio_validate_configuration(jsonb) from public,anon,authenticated;
grant execute on function public.voiceup_campaign_studio_configuration(jsonb),public.voiceup_campaign_studio_validate_configuration(jsonb) to service_role;
commit;
