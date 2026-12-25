-- Reverses 20261224090000 (Development only): restores the 20261222110000 runtime and portal functions and removes the
-- commercial hierarchy. Refuses while any SaaS business exists, so commercial records are never dropped silently; export
-- and remove them deliberately first. Marketplaces stay as ordinary installations.
begin;
do $$ begin
  if exists (select 1 from engine.saas_business) then raise exception 'SaaS businesses exist; rollback refused.'; end if;
end $$;
drop trigger membership_seats on engine.membership;
create or replace function public.voiceup_engine_runtime(p_slug text default null, p_host text default null)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare inst engine.installation; v engine.application_version; app engine.application;
  v_result jsonb; v_etag text; v_match text; v_tag text; v_hit boolean := false;
begin
  if p_host is not null then
    select i.* into inst from engine.installation_domain d join engine.installation i using (installation_id)
      where d.hostname = lower(p_host) and d.verified_at is not null;
  elsif p_slug is not null then
    select * into inst from engine.installation where slug = lower(p_slug) and status <> 'failed';
  end if;
  if inst.installation_id is null or inst.status in ('provisioning', 'failed', 'archived') then
    perform engine.fail('404', 'installation_not_found');
  end if;
  if inst.status = 'suspended' then perform engine.fail('503', 'installation_unavailable'); end if;
  select * into v from engine.application_version where application_id = inst.application_id and version = inst.active_version;
  select * into app from engine.application where application_id = inst.application_id;
  v_result := jsonb_build_object(
    'installationId', inst.installation_id, 'slug', inst.slug, 'releaseClass', inst.release_class,
    'readinessLabel', case when inst.release_class = 'production' then 'production_certified' else 'persistent_application' end,
    'application', jsonb_build_object('key', app.application_key, 'name', app.name),
    'version', v.version,
    'configuration', jsonb_build_object('schemaVersion', v.dna -> 'schemaVersion', 'key', v.dna -> 'key',
      'applicationType', v.dna -> 'applicationType', 'defaultLocale', v.dna -> 'defaultLocale',
      'locales', v.dna -> 'locales', 'pages', v.dna -> 'pages',
      'capabilities', (select coalesce(jsonb_agg(e -> 'key'), '[]') from jsonb_array_elements(v.dna -> 'capabilities') e),
      'capabilityConfiguration', engine.public_configuration(v.dna -> 'capabilities'),
      'serviceConfiguration', engine.public_configuration(v.dna -> 'services')),
    'contracts', jsonb_build_object(
      'applicationTypes', coalesce((select jsonb_agg(jsonb_build_object('key', t.type_key, 'offerings', to_jsonb(t.offerings))
        order by t.type_key) from engine.application_type t), '[]'),
      'capabilities', coalesce((select jsonb_agg(engine.public_contract(c.contract) order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'capability'), '[]'),
      'services', coalesce((select jsonb_agg(engine.public_contract(c.contract) order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'service'), '[]'),
      'components', coalesce((select jsonb_agg(engine.public_contract(c.contract) order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'component'), '[]')));
  -- Digest of public content only: the release's DNA hash would let callers test guesses of private configuration.
  v_result := v_result || jsonb_build_object('etag', engine.sha256(v_result));
  -- The ETag covers the whole projection, including the installation identity, so it never matches another tenant's.
  v_etag := '"' || engine.sha256(v_result) || '"';
  v_match := nullif(current_setting('request.headers', true), '')::jsonb ->> 'if-none-match';
  if v_match is not null then
    foreach v_tag in array string_to_array(v_match, ',') loop
      v_tag := btrim(v_tag);
      if v_tag = '*' or regexp_replace(v_tag, '^W/', '') = v_etag then v_hit := true; end if;
    end loop;
  end if;
  perform set_config('response.headers', jsonb_build_array(jsonb_build_object('ETag', v_etag),
    jsonb_build_object('Cache-Control', 'private, no-cache')) ::text, true);
  if v_hit then
    perform set_config('response.status', '304', true);
    return null;
  end if;
  return v_result;
end $$;

create or replace function public.voiceup_engine_portal(p_installation_id uuid, p_portal text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_access jsonb;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if engine.portal_action(p_portal) is null then perform engine.fail('400', 'invalid_portal'); end if;
  select jsonb_agg(jsonb_build_object('role', a.role_key, 'scope', to_jsonb(a.scope_path)) order by a.role_key, a.scope_path)
    into v_access from engine.portal_access(auth.uid(), p_installation_id, p_portal) a;
  if v_access is null then perform engine.fail('403', 'portal_forbidden'); end if;
  if p_portal in ('seller', 'provider') and not exists (
      select 1 from engine.installation i
      join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version
      join engine.application_type t on t.type_key = v.dna ->> 'applicationType'
      where i.installation_id = p_installation_id
        and case p_portal when 'seller' then 'product' else 'service' end = any(t.offerings)) then
    perform engine.fail('404', 'portal_not_offered');
  end if;
  return jsonb_build_object('installationId', p_installation_id, 'portal', p_portal, 'access', v_access);
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and (p.proname like 'voiceup\_engine\_saas\_%' or p.proname like 'voiceup\_engine\_commercial\_%'
        or p.proname in ('voiceup_engine_territories', 'voiceup_engine_marketplace_licence')) loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;
drop table engine.commercial_invitation, engine.commercial_event, engine.licence_grant, engine.commercial_subscription, engine.marketplace,
  engine.commercial_plan, engine.saas_category, engine.saas_member, engine.saas_business, engine.saas_blueprint, engine.territory_region cascade;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'engine' and p.proname = any(array['commercial_plan_guard', 'covers', 'overlaps', 'only_keys', 'text_path', 'territory_valid',
        'business_live', 'marketplace_live', 'subscription_limit', 'saas_can', 'can_issue', 'marketplace_feature', 'marketplace_covers', 'participant_covers',
        'business_lock', 'require_no_conflict', 'log_commerce', 'check_branding', 'check_categories', 'apply_grants', 'portal_holders', 'enforce_seats', 'marketplace_usage',
        'grants_json', 'invite', 'my_verified_email', 'require_marketplace_slot']) loop
    execute format('drop function if exists %s cascade', f.sig);
  end loop;
end $$;
commit;
