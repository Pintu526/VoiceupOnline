-- Reverses 20261222110000 (Development only): restores the 20261219010000 publication and 20261221110000 runtime functions,
-- which contain the ENG-IR-009 and ENG-IR-010 gaps. No data is touched. Releases already published with portal
-- permissions stay valid, but new ones declaring them are refused until the migration is applied again.
begin;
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
  v_actions := array['engine.installation.read', 'engine.installation.manage', 'engine.members.read', 'engine.members.manage']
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
    'version', v.version, 'etag', v.dna_sha256,
    'configuration', jsonb_build_object('schemaVersion', v.dna -> 'schemaVersion', 'key', v.dna -> 'key',
      'applicationType', v.dna -> 'applicationType', 'defaultLocale', v.dna -> 'defaultLocale',
      'locales', v.dna -> 'locales', 'pages', v.dna -> 'pages',
      'capabilities', (select coalesce(jsonb_agg(e -> 'key'), '[]') from jsonb_array_elements(v.dna -> 'capabilities') e)),
    'contracts', jsonb_build_object(
      'applicationTypes', coalesce((select jsonb_agg(jsonb_build_object('key', t.type_key, 'offerings', to_jsonb(t.offerings))
        order by t.type_key) from engine.application_type t), '[]'),
      'capabilities', coalesce((select jsonb_agg(c.contract order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'capability'), '[]'),
      'services', coalesce((select jsonb_agg(c.contract order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'service'), '[]'),
      'components', coalesce((select jsonb_agg(c.contract order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'component'), '[]')));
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

drop function public.voiceup_engine_portal(uuid, text);
drop function engine.portal_access(uuid, uuid, text);
drop function engine.portal_action(text);
drop function engine.public_configuration(jsonb);
drop function engine.public_contract(jsonb);
drop function engine.pick(jsonb, text[]);
drop function engine.public_fields(jsonb);
commit;
