-- VoiceUp Engine forward migration (21 Dec 2026): AR-03 backward-compatible runtime rendering and AR-04 HTTP ETag.
-- Replaces public.voiceup_engine_runtime (same signature, same grants, same errors). Historical migrations
-- 20261219010000 and 20261219010100 are not modified.
--
-- AR-03: the projection now carries the exact contracts pinned by the active release (application type, capabilities,
-- services, components) as stored immutably in engine.capability_release. Clients render a release with the contracts it
-- was published with, so a later registry or frontend upgrade cannot break or silently change an installed release.
-- AR-04: PostgREST receives an ETag (hash of the whole projection) and Cache-Control: no-cache; a GET whose
-- If-None-Match equals the current ETag gets 304 without a body.
begin;

create or replace function public.voiceup_engine_runtime(p_slug text default null, p_host text default null)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare inst engine.installation; v engine.application_version; app engine.application;
  v_result jsonb; v_etag text; v_headers jsonb; v_match text;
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
      -- All registered application types: pinned contracts list the types they support, and a closed registry needs them.
      'applicationTypes', coalesce((select jsonb_agg(jsonb_build_object('key', t.type_key, 'offerings', to_jsonb(t.offerings))
        order by t.type_key) from engine.application_type t), '[]'),
      'capabilities', coalesce((select jsonb_agg(c.contract order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'capability'), '[]'),
      'services', coalesce((select jsonb_agg(c.contract order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'service'), '[]'),
      'components', coalesce((select jsonb_agg(c.contract order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'component'), '[]')));
  v_etag := '"' || engine.sha256(v_result) || '"';
  v_match := nullif(current_setting('request.headers', true), '')::jsonb ->> 'if-none-match';
  v_headers := jsonb_build_array(jsonb_build_object('ETag', v_etag), jsonb_build_object('Cache-Control', 'no-cache'));
  perform set_config('response.headers', v_headers::text, true);
  if v_match is not null and v_match in (v_etag, 'W/' || v_etag) then
    perform set_config('response.status', '304', true);
    return null;
  end if;
  return v_result;
end $$;

commit;
