-- VoiceUp Engine forward migration (21 Dec 2026, R2 closure and AR-04 refinement). Historical migrations unchanged.
--
-- 1. Server-backed owner drafts (R2): the owner's editable application description is stored per application with an
--    expected-revision check, so drafts persist across browsers and concurrent edits never overwrite each other. The
--    DNA draft, releases and installations of FW1-FW2 are unchanged; publishing still compiles DNA from this source.
-- 2. Runtime HTTP caching (AR-04): Cache-Control becomes "private, no-cache" (no shared cache may store a projection),
--    and If-None-Match follows RFC 9110: a comma-separated list, weak comparison, and "*".
begin;

create table engine.owner_draft (
  application_id uuid primary key references engine.application(application_id) on delete cascade,
  revision bigint not null check (revision > 0),
  source jsonb not null check (jsonb_typeof(source) = 'object' and octet_length(source::text) <= 16384),
  updated_by uuid not null,
  updated_at timestamptz not null default now()
);
alter table engine.owner_draft enable row level security;
alter table engine.owner_draft force row level security;
revoke all on engine.owner_draft from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on engine.owner_draft from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on engine.owner_draft from authenticated'; end if;
end $$;

-- Saves the owner draft at the expected revision (null creates it). The source's id must match the application key
-- ("draft-<id>"). A stale save fails with EN409 and the current revision; the caller keeps its edits.
create function public.voiceup_engine_save_owner_draft(p_application_key text, p_expected_revision bigint, p_source jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); app engine.application; cur engine.owner_draft; v_revision bigint;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  if jsonb_typeof(p_source) is distinct from 'object' or octet_length(p_source::text) > 16384 then perform engine.fail('400', 'invalid_draft'); end if;
  if 'draft-' || (p_source ->> 'id') is distinct from p_application_key then perform engine.fail('422', 'draft_key_mismatch'); end if;
  select * into app from engine.application where application_key = p_application_key;
  if not found then perform engine.fail('404', 'application_not_found'); end if;
  select * into cur from engine.owner_draft where application_id = app.application_id for update;
  if (found and cur.revision is distinct from p_expected_revision) or (not found and p_expected_revision is not null) then
    perform engine.fail('409', 'draft_revision_conflict', coalesce(cur.revision::text, 'none'));
  end if;
  v_revision := coalesce(cur.revision, 0) + 1;
  insert into engine.owner_draft (application_id, revision, source, updated_by) values (app.application_id, v_revision, p_source, v_actor)
  on conflict (application_id) do update set revision = excluded.revision, source = excluded.source,
    updated_by = excluded.updated_by, updated_at = now();
  perform engine.audit(null, app.application_id, v_actor, 'owner_draft.saved', p_application_key, jsonb_build_object('revision', v_revision));
  return jsonb_build_object('applicationKey', p_application_key, 'revision', v_revision);
end $$;

-- Owner drafts the caller administers, newest first, with the latest release version (null when never published).
create function public.voiceup_engine_owner_drafts()
returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('applicationKey', a.application_key, 'name', a.name, 'revision', d.revision,
      'source', d.source, 'updatedAt', d.updated_at,
      'latestVersion', (select max(v.version) from engine.application_version v where v.application_id = a.application_id))
    order by d.updated_at desc), '[]')
  from engine.owner_draft d join engine.application a using (application_id)
  where auth.uid() is not null and engine.is_application_admin(a.application_key)
$$;

-- Removes only the owner draft. The application, its releases and installations are kept (they may be live).
create function public.voiceup_engine_delete_owner_draft(p_application_key text, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); app engine.application; cur engine.owner_draft;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  select * into app from engine.application where application_key = p_application_key;
  if not found then perform engine.fail('404', 'application_not_found'); end if;
  select * into cur from engine.owner_draft where application_id = app.application_id for update;
  if not found or cur.revision is distinct from p_expected_revision then
    perform engine.fail('409', 'draft_revision_conflict', coalesce(cur.revision::text, 'none'));
  end if;
  delete from engine.owner_draft where application_id = app.application_id;
  perform engine.audit(null, app.application_id, v_actor, 'owner_draft.deleted', p_application_key, jsonb_build_object('revision', cur.revision));
  return jsonb_build_object('applicationKey', p_application_key, 'deleted', true);
end $$;

-- Runtime projection: unchanged content (20261221090000); cache headers refined.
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

revoke all on function public.voiceup_engine_save_owner_draft(text, bigint, jsonb), public.voiceup_engine_owner_drafts(),
  public.voiceup_engine_delete_owner_draft(text, bigint) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.voiceup_engine_save_owner_draft(text, bigint, jsonb), public.voiceup_engine_owner_drafts(),
      public.voiceup_engine_delete_owner_draft(text, bigint) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.voiceup_engine_save_owner_draft(text, bigint, jsonb), public.voiceup_engine_owner_drafts(),
      public.voiceup_engine_delete_owner_draft(text, bigint) to authenticated;
  end if;
end $$;

commit;
