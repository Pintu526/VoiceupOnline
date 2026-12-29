-- Forward-only P0-2 migration (V2): include secondaryAuthorityIds & ccAuthorityIds in Campaign Studio v5 configuration.
-- Least-privilege ACLs: explicitly revokes PUBLIC/anon/authenticated and grants EXECUTE only to service_role
-- on every new and renamed function. `voiceup_cp2_validate_extended_scope` remains SECURITY DEFINER with
-- fixed `search_path = pg_catalog, public`.
-- Preserves historical v1-v4 snapshots, checksums, signers, wallets, and authorityLockedBySaas enforcement.
-- LOCAL PATCH ONLY — DO NOT APPLY TO SHARED DEVELOPMENT WITHOUT OWNER APPROVAL.
begin;

alter function public.voiceup_cp2_extended_configuration_keys() rename to voiceup_cp2_extended_configuration_keys_v4;
alter function public.voiceup_campaign_studio_validate_configuration(jsonb) rename to voiceup_campaign_studio_validate_configuration_v4;
alter function public.voiceup_cp2_validate_extended_scope(text, text, jsonb) rename to voiceup_cp2_validate_extended_scope_v4;

create function public.voiceup_cp2_extended_configuration_keys()
returns text[] language sql immutable set search_path = pg_catalog as $$
  select public.voiceup_cp2_extended_configuration_keys_v4() || array['secondaryAuthorityIds', 'ccAuthorityIds'];
$$;

create function public.voiceup_campaign_studio_validate_configuration(p_configuration jsonb)
returns boolean language plpgsql immutable set search_path = pg_catalog, public as $$
declare
  k text;
  v jsonb;
  elem jsonb;
  seen text[];
begin
  if not coalesce(public.voiceup_campaign_studio_validate_configuration_v4(
    p_configuration - array['secondaryAuthorityIds', 'ccAuthorityIds']
  ), false) then
    return false;
  end if;
  foreach k in array array['secondaryAuthorityIds', 'ccAuthorityIds'] loop
    v := p_configuration -> k;
    if v is null or v = 'null'::jsonb then continue; end if;
    if jsonb_typeof(v) <> 'array' then return false; end if;
    if jsonb_array_length(v) > 50 then return false; end if;
    seen := array[]::text[];
    for elem in select * from jsonb_array_elements(v) loop
      if jsonb_typeof(elem) <> 'string' or btrim(elem #>> '{}') = '' or char_length(elem #>> '{}') > 256 then
        return false;
      end if;
      if (elem #>> '{}') = any(seen) then
        return false;
      end if;
      seen := seen || (elem #>> '{}');
    end loop;
  end loop;
  return true;
end;
$$;

create function public.voiceup_cp2_validate_extended_scope(p_workspace_id text, p_campaign_id text, p_configuration jsonb)
returns void language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  w jsonb;
  c jsonb;
  r text;
  k text;
  aid text;
begin
  perform public.voiceup_cp2_validate_extended_scope_v4(
    p_workspace_id,
    p_campaign_id,
    p_configuration - array['secondaryAuthorityIds', 'ccAuthorityIds']
  );
  r := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id);
  select data into strict w from public.voiceup_workspaces where id = p_workspace_id;
  select value into strict c from jsonb_array_elements(w->'campaigns') where value->>'id' = p_campaign_id;
  if r = 'campaign_admin' and c->'authorityLockedBySaas' = 'true'::jsonb then
    foreach k in array array['secondaryAuthorityIds', 'ccAuthorityIds'] loop
      if p_configuration->k is distinct from c->k then
        raise exception using errcode = '42501', message = 'campaign_studio_configuration_locked';
      end if;
    end loop;
  end if;
  foreach k in array array['secondaryAuthorityIds', 'ccAuthorityIds'] loop
    if jsonb_typeof(p_configuration->k) = 'array' then
      for aid in select jsonb_array_elements_text(p_configuration->k) loop
        if not exists (
          select 1 from jsonb_array_elements(coalesce(w->'authorities', '[]'::jsonb)) a
           where a->>'id' = aid
        ) then
          raise exception using errcode = '22023', message = 'campaign_studio_authority_invalid';
        end if;
      end loop;
    end if;
  end loop;
end;
$$;

-- Least-privilege grants & revocations on ALL renamed (_v4) and new (v5) functions.
-- Campaign Studio editor RPCs run as SECURITY DEFINER (postgres owner), so internal calls remain unaffected.
revoke all on function
  public.voiceup_cp2_extended_configuration_keys_v4(),
  public.voiceup_campaign_studio_validate_configuration_v4(jsonb),
  public.voiceup_cp2_validate_extended_scope_v4(text, text, jsonb),
  public.voiceup_cp2_extended_configuration_keys(),
  public.voiceup_campaign_studio_validate_configuration(jsonb),
  public.voiceup_cp2_validate_extended_scope(text, text, jsonb)
  from public, anon, authenticated;

grant execute on function
  public.voiceup_cp2_extended_configuration_keys_v4(),
  public.voiceup_campaign_studio_validate_configuration_v4(jsonb),
  public.voiceup_cp2_validate_extended_scope_v4(text, text, jsonb),
  public.voiceup_cp2_extended_configuration_keys(),
  public.voiceup_campaign_studio_validate_configuration(jsonb),
  public.voiceup_cp2_validate_extended_scope(text, text, jsonb)
  to service_role;

commit;
