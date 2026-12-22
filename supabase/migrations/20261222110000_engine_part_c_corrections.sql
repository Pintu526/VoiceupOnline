-- VoiceUp Engine forward migration (22 Dec 2026): independent review corrections part C. Earlier migrations unchanged.
--
-- ENG-IR-009 (P1, portal permissions): the seller and provider portals were admitted by engine.installation.read, which
-- any member role may hold. Each portal now has its own permission (engine.portal.<portal>.access; the administration
-- portal keeps engine.installation.manage), and public.voiceup_engine_portal is the server-side admission every portal
-- uses. Nothing is granted here. Releases published before this contract declare no portal permission in any role; for
-- those only, a membership in a role whose key is exactly customer, seller or provider keeps its matching portal.
--
-- ENG-IR-010 (P1, runtime configuration): the runtime projection carried capability keys without configuration, and the
-- browser rebuilt them with {}. A versioned contract now names its public configuration fields (publicConfiguration);
-- the projection carries exactly those values, and the projected contract's schema lists exactly those fields. All other
-- configuration stays server-side: neither its values nor its field names are projected.
begin;

-- ---------------------------------------------------------------- ENG-IR-009

create function engine.portal_action(p_portal text) returns text language sql immutable set search_path = pg_catalog as $$
  select case p_portal when 'customer' then 'engine.portal.customer.access' when 'seller' then 'engine.portal.seller.access'
    when 'provider' then 'engine.portal.provider.access' when 'admin' then 'engine.installation.manage' end
$$;

-- The caller's memberships that admit them to a portal, each with its scope (a regional seller is admitted for the region).
create function engine.portal_access(p_user uuid, p_installation uuid, p_portal text)
returns table (role_key text, scope_path text[]) language sql stable set search_path = pg_catalog, engine as $$
  select m.role_key, m.scope_path
  from engine.installation i
  join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version
  join engine.membership m on m.installation_id = i.installation_id and m.status = 'active'
  where i.installation_id = p_installation and i.status = 'active' and m.account_id = engine.actor_account(p_user)
    and engine.portal_action(p_portal) is not null
    and (p_portal <> 'admin' or cardinality(m.scope_path) = 0)
    and (m.role_key = 'installation-admin'
      or coalesce(v.roles -> m.role_key, '[]'::jsonb) ? engine.portal_action(p_portal)
      or (p_portal <> 'admin' and m.role_key = p_portal and v.roles ? m.role_key
          and not exists (select 1 from jsonb_each(v.roles) r, jsonb_array_elements_text(r.value) a where a like 'engine.portal.%')))
$$;

-- Server-side portal admission. Unknown installations, other tenants and missing permissions are indistinguishable (403).
create function public.voiceup_engine_portal(p_installation_id uuid, p_portal text)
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

-- Publication accepts the three portal permissions as core actions; otherwise identical to 20261219010000.
create or replace function public.voiceup_engine_publish_version(p_actor uuid, p_application_key text, p_expected_draft_revision bigint,
  p_preview_sha256 text, p_compiled jsonb, p_approval jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare app engine.application; d engine.application_draft; v_pins text[]; v_actions text[]; v_roles jsonb;
  v_version integer; v_missing text[]; v_closure text[];
begin
  perform engine.bind_actor(p_actor);
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  select * into app from engine.application where application_key = p_application_key for update;
  if not found then perform engine.fail('404', 'application_not_found'); end if;
  select * into d from engine.application_draft where application_id = app.application_id;
  if not found then perform engine.fail('404', 'draft_not_found'); end if;
  if d.revision <> p_expected_draft_revision then perform engine.fail('409', 'draft_revision_conflict', d.revision::text); end if;
  if d.dna_sha256 <> p_preview_sha256 then perform engine.fail('409', 'preview_hash_mismatch'); end if;
  if jsonb_array_length(d.issues) > 0 then perform engine.fail('422', 'draft_has_issues'); end if;
  if jsonb_typeof(p_compiled -> 'pins') <> 'array' or jsonb_typeof(p_compiled -> 'roles') <> 'object' then
    perform engine.fail('400', 'invalid_compiled_summary');
  end if;
  v_pins := array(select distinct jsonb_array_elements_text(p_compiled -> 'pins') order by 1);
  v_roles := p_compiled -> 'roles';
  -- Every pin registered and not revoked.
  select coalesce(array_agg(p), '{}') into v_missing from unnest(v_pins) p
    left join engine.capability_release c on c.contract_key = p where c.contract_key is null or c.certification = 'revoked';
  if cardinality(v_missing) > 0 then perform engine.fail('422', 'unregistered_pin', array_to_string(v_missing, ',')); end if;
  -- Pins must be exactly what the stored DNA declares (capabilities, services, components).
  if v_pins is distinct from array(select distinct k from (
       select e ->> 'key' k from jsonb_array_elements(d.dna -> 'capabilities') e
       union all select e ->> 'key' from jsonb_array_elements(d.dna -> 'services') e
       union all select c ->> 'key' from jsonb_array_elements(d.dna -> 'pages') pg, jsonb_array_elements(pg -> 'components') c) x order by 1) then
    perform engine.fail('422', 'pins_do_not_match_dna');
  end if;
  -- Dependency closure: every dependency and service of a pinned capability or component is pinned.
  select coalesce(array_agg(distinct d2), '{}') into v_closure from engine.capability_release c,
    unnest(c.dependencies || c.services) d2 where c.contract_key = any(v_pins) and not (d2 = any(v_pins));
  if cardinality(v_closure) > 0 then perform engine.fail('422', 'unpinned_dependency', array_to_string(v_closure, ',')); end if;
  -- Roles: reserved role absent, every granted action is core or required by a pinned service.
  v_actions := array['engine.installation.read', 'engine.installation.manage', 'engine.members.read', 'engine.members.manage',
      'engine.portal.customer.access', 'engine.portal.seller.access', 'engine.portal.provider.access']
    || coalesce((select array_agg(distinct a) from engine.capability_release c, unnest(c.actions) a where c.contract_key = any(v_pins)), '{}');
  if v_roles ? 'installation-admin' then perform engine.fail('422', 'reserved_role'); end if;
  if exists (select 1 from jsonb_each(v_roles) r, jsonb_array_elements_text(r.value) a where not (a = any(v_actions)))
     or exists (select 1 from jsonb_each(v_roles) r where jsonb_typeof(r.value) <> 'array') then
    perform engine.fail('422', 'role_action_not_provided');
  end if;
  if v_roles is distinct from coalesce((select jsonb_object_agg(r ->> 'key', r -> 'permissions')
       from jsonb_array_elements(coalesce(d.dna -> 'access' -> 'roles', '[]')) r), '{}'::jsonb) then
    perform engine.fail('422', 'roles_do_not_match_dna');
  end if;
  if exists (select 1 from engine.application_version where application_id = app.application_id and dna_sha256 = d.dna_sha256) then
    perform engine.fail('409', 'version_already_published');
  end if;
  select coalesce(max(version), 0) + 1 into v_version from engine.application_version where application_id = app.application_id;
  insert into engine.application_version (application_id, version, schema_version, dna, dna_sha256, pins, roles, actions,
    readiness, source_draft_revision, approval, published_by)
  values (app.application_id, v_version, d.dna ->> 'schemaVersion', d.dna, d.dna_sha256, v_pins, v_roles,
    array(select distinct a from unnest(v_actions) a order by 1), engine.effective_readiness(v_pins), d.revision,
    coalesce(p_approval, '{}'), p_actor);
  update engine.application set status = 'active', updated_at = now() where application_id = app.application_id and status = 'draft';
  perform engine.audit(null, app.application_id, p_actor, 'application.version_published', v_version::text,
    jsonb_build_object('sha256', d.dna_sha256, 'draftRevision', d.revision));
  return jsonb_build_object('version', v_version, 'sha256', d.dna_sha256,
    'readiness', engine.effective_readiness(v_pins));
end $$;

-- ---------------------------------------------------------------- ENG-IR-010

-- Public configuration fields of a contract: allowlisted, declared in its schema, and never named like a credential.
create function engine.public_fields(p_contract jsonb) returns text[] language sql immutable set search_path = pg_catalog as $$
  select array(select f from jsonb_array_elements_text(coalesce(p_contract -> 'publicConfiguration', '[]')) f
    where coalesce(p_contract #> '{configuration,fields}', '{}') ? f
      and f !~* '(secret|token|password|passwd|credential|private|api[._-]?key)' order by 1)
$$;

create function engine.pick(p_object jsonb, p_keys text[]) returns jsonb language sql immutable set search_path = pg_catalog as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}') from jsonb_each(coalesce(p_object, '{}')) e where e.key = any(p_keys)
$$;

-- The contract as clients see it: the configuration schema reduced to its public fields.
create function engine.public_contract(p_contract jsonb) returns jsonb language sql immutable set search_path = pg_catalog, engine as $$
  select case when p_contract ? 'configuration' then
    jsonb_set(p_contract, '{configuration,fields}', engine.pick(p_contract #> '{configuration,fields}', engine.public_fields(p_contract)))
      || case when p_contract ? 'publicConfiguration' then jsonb_build_object('publicConfiguration', to_jsonb(engine.public_fields(p_contract))) else '{}' end
    else p_contract end
$$;

-- {contract key: public configuration} for the pinned capabilities or services of a release.
create function engine.public_configuration(p_entries jsonb) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_object_agg(e ->> 'key', engine.pick(e -> 'configuration', engine.public_fields(c.contract))), '{}')
  from jsonb_array_elements(coalesce(p_entries, '[]')) e join engine.capability_release c on c.contract_key = e ->> 'key'
$$;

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

revoke all on function engine.portal_action(text), engine.portal_access(uuid, uuid, text), engine.public_fields(jsonb),
  engine.pick(jsonb, text[]), engine.public_contract(jsonb), engine.public_configuration(jsonb),
  public.voiceup_engine_portal(uuid, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.voiceup_engine_portal(uuid, text) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.voiceup_engine_portal(uuid, text) to authenticated; end if;
end $$;

commit;
