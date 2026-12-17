-- GENERATED. PUBLIC UPLOADER verification for hosted DEVELOPMENT only. Applies 20261217010000_fc_public_uploader_access.sql + 20261217020000_fc_public_uploader_hardening.sql in ONE transaction and ROLLS BACK.
BEGIN;

DO $pre$
DECLARE bad text[] := '{}'; v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['voiceup_field_collection_assignments','voiceup_field_collection_batches','voiceup_field_collection_sheets','voiceup_field_collection_source_documents','voiceup_campaign_identity_registry','voiceup_public_campaign_index'] LOOP
    IF to_regclass('public.' || v) IS NULL THEN bad := bad || ('required table missing ' || v); END IF;
  END LOOP;
  FOREACH v IN ARRAY ARRAY['voiceup_fc_actor_authorization','voiceup_organise_path_contains'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=v) THEN bad := bad || ('required function missing ' || v); END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='voiceup_field_collection_batches' AND column_name='location_reference') THEN bad := bad || 'batches.location_reference missing'::text; END IF;
  IF array_length(bad,1) > 0 THEN RAISE EXCEPTION 'PUBLIC UPLOADER PREFLIGHT FAIL: %', bad; END IF;
  RAISE NOTICE 'PUBLIC UPLOADER PREFLIGHT PASS';
END $pre$;

-- ===== 20261217010000_fc_public_uploader_access.sql =====
-- Restricted authenticated uploader access for Field Collection (incremental; no existing object is altered).
-- Reuses the existing 'collector' operational role: collectors can capture/upload and see ONLY their own
-- batches/sheets (cross-collector writes are rejected by the existing RPCs; campaign_wide is coordinator-only).
-- A non-administrator may self-register as a collector ONLY for a campaign whose administrator opted in,
-- and only with a confirmed email identity. There is no anonymous endpoint.

create table if not exists public.voiceup_fc_public_uploader_settings (
  workspace_id text not null,
  campaign_id text not null,
  enabled boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, campaign_id)
);
alter table public.voiceup_fc_public_uploader_settings enable row level security;
revoke all on public.voiceup_fc_public_uploader_settings from public, anon, authenticated;

-- Campaign administrators opt a campaign in or out. Authorization comes from the existing actor authorization.
create or replace function public.voiceup_fc_set_public_uploads_v1(
  p_workspace_id text, p_campaign_id text, p_enabled boolean
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_auth jsonb;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'authentication_required'; end if;
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if coalesce((v_auth ->> 'authorized')::boolean, false) is not true
     or v_auth ->> 'operationalRole' is distinct from 'campaign_admin' then
    raise exception using errcode = '42501', message = 'campaign_admin_required';
  end if;
  insert into public.voiceup_fc_public_uploader_settings (workspace_id, campaign_id, enabled, updated_by, updated_at)
  values (p_workspace_id, p_campaign_id, coalesce(p_enabled, false), auth.uid(), now())
  on conflict (workspace_id, campaign_id)
  do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('workspaceId', p_workspace_id, 'campaignId', p_campaign_id, 'enabled', coalesce(p_enabled, false));
end $$;

-- Self-registration of the caller as a restricted uploader (collector). Idempotent; never reactivates a
-- paused/revoked assignment; never escalates an existing higher role.
create or replace function public.voiceup_fc_join_as_uploader_v1(
  p_workspace_id text, p_campaign_id text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_actor uuid := auth.uid();
  v_enabled boolean;
  v_confirmed boolean;
  v_existing text;
  v_auth jsonb;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'authentication_required'; end if;

  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if coalesce((v_auth ->> 'authorized')::boolean, false) is true then
    return jsonb_build_object('joined', false, 'alreadyAuthorized', true, 'operationalRole', v_auth ->> 'operationalRole');
  end if;

  select enabled into v_enabled from public.voiceup_fc_public_uploader_settings
   where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  if coalesce(v_enabled, false) is not true then
    raise exception using errcode = '42501', message = 'public_uploads_not_enabled';
  end if;

  select (email_confirmed_at is not null) into v_confirmed from auth.users where id = v_actor;
  if coalesce(v_confirmed, false) is not true then
    raise exception using errcode = '42501', message = 'verified_email_required';
  end if;

  select status into v_existing from public.voiceup_field_collection_assignments
   where workspace_id = p_workspace_id and campaign_id = p_campaign_id
     and actor_user_id = v_actor and operational_role = 'collector';
  if v_existing is not null and v_existing <> 'active' then
    raise exception using errcode = '42501', message = 'uploader_access_suspended';
  end if;

  insert into public.voiceup_field_collection_assignments
    (workspace_id, campaign_id, actor_user_id, operational_role, jurisdiction_path, status, assigned_by)
  values (p_workspace_id, p_campaign_id, v_actor, 'collector', '{}'::text[], 'active', null)
  on conflict (workspace_id, campaign_id, actor_user_id, operational_role) do nothing;

  return jsonb_build_object('joined', true, 'operationalRole', 'collector');
end $$;

revoke all on function public.voiceup_fc_set_public_uploads_v1(text, text, boolean) from public, anon;
revoke all on function public.voiceup_fc_join_as_uploader_v1(text, text) from public, anon;
grant execute on function public.voiceup_fc_set_public_uploads_v1(text, text, boolean) to authenticated;
grant execute on function public.voiceup_fc_join_as_uploader_v1(text, text) to authenticated;

-- ============================================================================
-- Own-document history and authorized original downloads (read-only RPCs).
-- Visibility: campaign_admin = all; reviewer/coordinator = own + inside their jurisdiction path;
-- collector/volunteer (restricted uploader) = ONLY documents they uploaded.
-- ============================================================================
create or replace function public.voiceup_fc_can_see_document_v1(
  p_auth jsonb, p_owner uuid, p_batch_path text[]
) returns boolean
language sql stable set search_path = pg_catalog, public as $$
  select coalesce((p_auth ->> 'authorized')::boolean, false) and (
    p_auth ->> 'operationalRole' = 'campaign_admin'
    or (p_owner is not null and p_owner = auth.uid())
    or (p_auth ->> 'operationalRole' in ('reviewer', 'coordinator')
        and public.voiceup_organise_path_contains(
              coalesce(array(select jsonb_array_elements_text(coalesce(p_auth -> 'jurisdictionPath', '[]'::jsonb))), '{}'::text[]),
              coalesce(p_batch_path, '{}'::text[])))
  )
$$;

create or replace function public.voiceup_fc_list_my_documents_v1(
  p_workspace_id text, p_campaign_id text, p_limit integer default 50
) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_auth jsonb; v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_out jsonb;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'authentication_required'; end if;
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if coalesce((v_auth ->> 'authorized')::boolean, false) is not true then
    raise exception using errcode = '42501', message = 'operational_role_required';
  end if;
  select coalesce(jsonb_agg(to_jsonb(d) order by d."createdAt" desc), '[]'::jsonb) into v_out from (
    select * from (
      select 'source_pdf'::text as kind, s.document_id::text as id, s.source_filename as filename, s.byte_size as "byteSize",
             s.file_sha256 as sha256, s.page_count as "pageCount", s.batch_id::text as "batchId", s.created_at as "createdAt",
             (s.collector_user_id = auth.uid()) as "ownedByMe"
        from public.voiceup_field_collection_source_documents s
        left join public.voiceup_field_collection_batches b on b.batch_id = s.batch_id
       where s.workspace_id = p_workspace_id and s.campaign_id = p_campaign_id
         and public.voiceup_fc_can_see_document_v1(v_auth, s.collector_user_id, b.jurisdiction_path)
      union all
      select 'sheet', h.sheet_id::text, h.source_filename, h.byte_size, h.file_sha256, 1, h.batch_id::text, h.created_at,
             (h.collector_user_id = auth.uid())
        from public.voiceup_field_collection_sheets h
        left join public.voiceup_field_collection_batches b on b.batch_id = h.batch_id
       where h.workspace_id = p_workspace_id and h.campaign_id = p_campaign_id
         and public.voiceup_fc_can_see_document_v1(v_auth, h.collector_user_id, b.jurisdiction_path)
    ) u order by "createdAt" desc limit v_limit
  ) d;
  return v_out;
end $$;

create or replace function public.voiceup_fc_authorize_document_download_v1(
  p_workspace_id text, p_campaign_id text, p_kind text, p_id uuid
) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_auth jsonb; v_path text; v_name text; v_owner uuid; v_bpath text[]; v_found boolean := false;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'authentication_required'; end if;
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if coalesce((v_auth ->> 'authorized')::boolean, false) is not true then
    raise exception using errcode = '42501', message = 'document_download_forbidden';
  end if;
  if p_kind = 'source_pdf' then
    select s.private_storage_path, s.source_filename, s.collector_user_id, b.jurisdiction_path, true
      into v_path, v_name, v_owner, v_bpath, v_found
      from public.voiceup_field_collection_source_documents s
      left join public.voiceup_field_collection_batches b on b.batch_id = s.batch_id
     where s.document_id = p_id and s.workspace_id = p_workspace_id and s.campaign_id = p_campaign_id and s.upload_verified;
  elsif p_kind = 'sheet' then
    select h.private_storage_path, h.source_filename, h.collector_user_id, b.jurisdiction_path, true
      into v_path, v_name, v_owner, v_bpath, v_found
      from public.voiceup_field_collection_sheets h
      left join public.voiceup_field_collection_batches b on b.batch_id = h.batch_id
     where h.sheet_id = p_id and h.workspace_id = p_workspace_id and h.campaign_id = p_campaign_id;
  else
    raise exception using errcode = '22023', message = 'invalid_document_kind';
  end if;
  -- Same error for "missing" and "not yours" so ids cannot be probed across uploaders.
  if not coalesce(v_found, false) or not public.voiceup_fc_can_see_document_v1(v_auth, v_owner, v_bpath) then
    raise exception using errcode = '42501', message = 'document_download_forbidden';
  end if;
  return jsonb_build_object('bucket', 'campaign-private', 'path', v_path, 'filename', v_name);
end $$;

revoke all on function public.voiceup_fc_can_see_document_v1(jsonb, uuid, text[]) from public, anon, authenticated;
revoke all on function public.voiceup_fc_list_my_documents_v1(text, text, integer) from public, anon;
revoke all on function public.voiceup_fc_authorize_document_download_v1(text, text, text, uuid) from public, anon;
grant execute on function public.voiceup_fc_list_my_documents_v1(text, text, integer) to authenticated;
grant execute on function public.voiceup_fc_authorize_document_download_v1(text, text, text, uuid) to authenticated;


-- ===== 20261217020000_fc_public_uploader_hardening.sql =====
-- Hardening of restricted public uploader access (incremental; depends on 20261217010000).
-- GSAA-04: public uploaders are distinguishable from appointed staff; disabling public uploads pauses ONLY them.
-- GSAA-03: server-side collection-geography requirement for public-uploader batches.
-- GSAA-05: keyset-paginated, filterable document archive; originals distinguishable from derived page images.
-- Server-side public campaign resolution by slug (no workspace id is trusted from a URL).

do $$ begin
  if to_regclass('public.voiceup_fc_public_uploader_settings') is null
     or to_regprocedure('public.voiceup_fc_join_as_uploader_v1(text,text)') is null then
    raise exception 'fc_public_uploader_hardening: migration 20261217010000 must be applied first';
  end if;
  if to_regclass('public.voiceup_public_campaign_index') is null
     or to_regclass('public.voiceup_campaign_identity_registry') is null then
    raise exception 'fc_public_uploader_hardening: public campaign index / identity registry missing';
  end if;
end $$;

alter table public.voiceup_field_collection_assignments
  add column if not exists access_source text not null default 'appointed',
  add column if not exists paused_reason text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'voiceup_fc_assignments_access_source_check') then
    alter table public.voiceup_field_collection_assignments
      add constraint voiceup_fc_assignments_access_source_check check (access_source in ('appointed', 'public_uploader'));
  end if;
end $$;

-- A public uploader is only ever a 'collector' (never a higher role).
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'voiceup_fc_assignments_public_uploader_collector_only') then
    alter table public.voiceup_field_collection_assignments
      add constraint voiceup_fc_assignments_public_uploader_collector_only
      check (access_source <> 'public_uploader' or operational_role = 'collector');
  end if;
end $$;

-- ---------------------------------------------------------------- opt-in / opt-out
create or replace function public.voiceup_fc_set_public_uploads_v1(
  p_workspace_id text, p_campaign_id text, p_enabled boolean
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_auth jsonb; v_changed integer := 0;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'authentication_required'; end if;
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if coalesce((v_auth ->> 'authorized')::boolean, false) is not true
     or v_auth ->> 'operationalRole' is distinct from 'campaign_admin' then
    raise exception using errcode = '42501', message = 'campaign_admin_required';
  end if;
  insert into public.voiceup_fc_public_uploader_settings (workspace_id, campaign_id, enabled, updated_by, updated_at)
  values (p_workspace_id, p_campaign_id, coalesce(p_enabled, false), auth.uid(), now())
  on conflict (workspace_id, campaign_id)
  do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now();

  if coalesce(p_enabled, false) then
    -- Restore only those paused BY the opt-out; admin-revoked/suspended uploaders stay as they are.
    update public.voiceup_field_collection_assignments
       set status = 'active', paused_reason = null, updated_at = now()
     where workspace_id = p_workspace_id and campaign_id = p_campaign_id
       and access_source = 'public_uploader' and status = 'paused' and paused_reason = 'public_uploads_disabled';
  else
    update public.voiceup_field_collection_assignments
       set status = 'paused', paused_reason = 'public_uploads_disabled', updated_at = now()
     where workspace_id = p_workspace_id and campaign_id = p_campaign_id
       and access_source = 'public_uploader' and status = 'active';
  end if;
  get diagnostics v_changed = row_count;
  return jsonb_build_object('workspaceId', p_workspace_id, 'campaignId', p_campaign_id,
                            'enabled', coalesce(p_enabled, false), 'publicUploadersChanged', v_changed);
end $$;

-- ---------------------------------------------------------------- self-registration
create or replace function public.voiceup_fc_join_as_uploader_v1(
  p_workspace_id text, p_campaign_id text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_actor uuid := auth.uid(); v_enabled boolean; v_confirmed boolean; v_auth jsonb;
  v_status text; v_source text; v_reason text;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'authentication_required'; end if;

  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if coalesce((v_auth ->> 'authorized')::boolean, false) is true then
    return jsonb_build_object('joined', false, 'alreadyAuthorized', true, 'operationalRole', v_auth ->> 'operationalRole');
  end if;

  -- Lock the setting row so a concurrent opt-out cannot interleave with registration.
  select enabled into v_enabled from public.voiceup_fc_public_uploader_settings
   where workspace_id = p_workspace_id and campaign_id = p_campaign_id for share;
  if coalesce(v_enabled, false) is not true then
    raise exception using errcode = '42501', message = 'public_uploads_not_enabled';
  end if;
  if not exists (select 1 from public.voiceup_campaign_identity_registry r
                  where r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id)
     or not exists (select 1 from public.voiceup_public_campaign_index i
                     where i.workspace_id = p_workspace_id and i.campaign_id = p_campaign_id and i.status = 'Published') then
    raise exception using errcode = '42501', message = 'campaign_not_published';
  end if;
  select (email_confirmed_at is not null) into v_confirmed from auth.users where id = v_actor;
  if coalesce(v_confirmed, false) is not true then
    raise exception using errcode = '42501', message = 'verified_email_required';
  end if;

  select status, access_source, paused_reason into v_status, v_source, v_reason
    from public.voiceup_field_collection_assignments
   where workspace_id = p_workspace_id and campaign_id = p_campaign_id
     and actor_user_id = v_actor and operational_role = 'collector' for update;
  if found then
    -- Re-enable only what the opt-out itself paused; never resurrect admin-suspended/revoked access.
    if v_status = 'paused' and v_source = 'public_uploader' and v_reason = 'public_uploads_disabled' then
      update public.voiceup_field_collection_assignments set status = 'active', paused_reason = null, updated_at = now()
       where workspace_id = p_workspace_id and campaign_id = p_campaign_id and actor_user_id = v_actor and operational_role = 'collector';
      return jsonb_build_object('joined', true, 'operationalRole', 'collector', 'reactivated', true);
    end if;
    raise exception using errcode = '42501', message = 'uploader_access_suspended';
  end if;

  insert into public.voiceup_field_collection_assignments
    (workspace_id, campaign_id, actor_user_id, operational_role, jurisdiction_path, status, assigned_by, access_source)
  values (p_workspace_id, p_campaign_id, v_actor, 'collector', '{}'::text[], 'active', null, 'public_uploader')
  on conflict (workspace_id, campaign_id, actor_user_id, operational_role) do nothing;
  return jsonb_build_object('joined', true, 'operationalRole', 'collector');
end $$;

-- Public, read-only resolver: slug -> trusted workspace/campaign scope, ONLY for published campaigns that opted in.
create or replace function public.voiceup_fc_resolve_public_campaign_scope_v1(p_slug text)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object('workspaceId', i.workspace_id, 'campaignId', i.campaign_id, 'slug', i.slug)
    from public.voiceup_public_campaign_index i
    join public.voiceup_fc_public_uploader_settings s on s.workspace_id = i.workspace_id and s.campaign_id = i.campaign_id
   where i.slug = lower(btrim(coalesce(p_slug, ''))) and i.status = 'Published' and s.enabled
   limit 1
$$;

-- ---------------------------------------------------------------- server-side geography requirement
create or replace function public.voiceup_fc_enforce_public_uploader_location()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_user uuid := coalesce(new.collector_user_id, auth.uid()); v_loc jsonb := new.location_reference; v_class text;
begin
  if v_user is null or not exists (
       select 1 from public.voiceup_field_collection_assignments a
        where a.workspace_id = new.workspace_id and a.campaign_id = new.campaign_id and a.actor_user_id = v_user
          and a.access_source = 'public_uploader' and a.operational_role = 'collector')
     or exists (  -- appointed staff / admins keep their existing workflows untouched
       select 1 from public.voiceup_field_collection_assignments a
        where a.workspace_id = new.workspace_id and a.campaign_id = new.campaign_id and a.actor_user_id = v_user
          and a.access_source = 'appointed' and a.status = 'active') then
    return new;
  end if;
  if v_loc is null or jsonb_typeof(v_loc) <> 'object' then
    raise exception using errcode = '23514', message = 'collection_location_required';
  end if;
  v_class := v_loc ->> 'locationClass';
  if v_class = 'unknown_historical' then return new; end if;   -- explicit, never invented
  if v_class not in ('rural', 'urban')
     or coalesce(btrim(v_loc ->> 'country'), '') = '' or coalesce(btrim(v_loc ->> 'state'), '') = ''
     or coalesce(btrim(v_loc ->> 'district'), '') = '' or coalesce(btrim(v_loc ->> 'block'), '') = '' then
    raise exception using errcode = '23514', message = 'collection_location_incomplete';
  end if;
  return new;
end $$;
drop trigger if exists voiceup_fc_public_uploader_location on public.voiceup_field_collection_batches;
create trigger voiceup_fc_public_uploader_location
  before insert on public.voiceup_field_collection_batches
  for each row execute function public.voiceup_fc_enforce_public_uploader_location();

-- ---------------------------------------------------------------- document archive (own / admin) with keyset pagination
create or replace function public.voiceup_fc_document_actor_v1(p_workspace_id text, p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v jsonb;
begin
  v := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if coalesce((v ->> 'authorized')::boolean, false) then return v; end if;
  -- A public uploader paused by the opt-out keeps read/download access to THEIR OWN submitted documents.
  if exists (select 1 from public.voiceup_field_collection_assignments a
              where a.workspace_id = p_workspace_id and a.campaign_id = p_campaign_id and a.actor_user_id = auth.uid()
                and a.operational_role = 'collector' and a.access_source = 'public_uploader'
                and a.status = 'paused' and a.paused_reason = 'public_uploads_disabled') then
    return jsonb_build_object('authorized', true, 'operationalRole', 'collector', 'ownOnly', true);
  end if;
  return v;
end $$;

create or replace function public.voiceup_fc_list_documents_page_v1(
  p_workspace_id text, p_campaign_id text,
  p_limit integer default 50,
  p_after_created timestamptz default null, p_after_id text default null,
  p_media text default null,            -- 'pdf' | 'image'
  p_origin text default null,           -- 'original' | 'derived_page'
  p_from timestamptz default null, p_to timestamptz default null,
  p_batch uuid default null, p_uploader uuid default null,
  p_state text default null, p_district text default null
) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_auth jsonb; v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_admin boolean; v_rows jsonb; v_n integer;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'authentication_required'; end if;
  v_auth := public.voiceup_fc_document_actor_v1(p_workspace_id, p_campaign_id);
  if coalesce((v_auth ->> 'authorized')::boolean, false) is not true then
    raise exception using errcode = '42501', message = 'operational_role_required';
  end if;
  v_admin := v_auth ->> 'operationalRole' = 'campaign_admin';
  if p_uploader is not null and not v_admin and p_uploader is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'uploader_filter_requires_admin';
  end if;
  if p_media is not null and p_media not in ('pdf', 'image') then raise exception using errcode = '22023', message = 'invalid_media_filter'; end if;
  if p_origin is not null and p_origin not in ('original', 'derived_page') then raise exception using errcode = '22023', message = 'invalid_origin_filter'; end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x."createdAt" desc, x.id desc), '[]'::jsonb), count(*)
    into v_rows, v_n
  from (
    select * from (
      select 'source_pdf'::text as kind, s.document_id::text as id, s.source_filename as filename, s.byte_size as "byteSize",
             s.file_sha256 as sha256, s.page_count as "pageCount", s.batch_id::text as "batchId", s.created_at as "createdAt",
             (s.collector_user_id = auth.uid()) as "ownedByMe", true as "isOriginal", 'pdf'::text as "mediaType",
             case when v_admin then s.collector_user_id::text end as "uploaderId",
             b.location_reference ->> 'state' as state, b.location_reference ->> 'district' as district,
             s.collector_user_id as _owner, b.jurisdiction_path as _path
        from public.voiceup_field_collection_source_documents s
        left join public.voiceup_field_collection_batches b on b.batch_id = s.batch_id
       where s.workspace_id = p_workspace_id and s.campaign_id = p_campaign_id
      union all
      select 'sheet', h.sheet_id::text, h.source_filename, h.byte_size, h.file_sha256, 1, h.batch_id::text, h.created_at,
             (h.collector_user_id = auth.uid()), (h.source_kind <> 'pdf_page'), 'image',
             case when v_admin then h.collector_user_id::text end,
             b.location_reference ->> 'state', b.location_reference ->> 'district', h.collector_user_id, b.jurisdiction_path
        from public.voiceup_field_collection_sheets h
        left join public.voiceup_field_collection_batches b on b.batch_id = h.batch_id
       where h.workspace_id = p_workspace_id and h.campaign_id = p_campaign_id
    ) u
    where public.voiceup_fc_can_see_document_v1(v_auth, u._owner, u._path)
      and (p_after_created is null or (u."createdAt", u.id) < (p_after_created, coalesce(p_after_id, 'ffffffff')))
      and (p_media is null or u."mediaType" = p_media)
      and (p_origin is null or (p_origin = 'original' and u."isOriginal") or (p_origin = 'derived_page' and not u."isOriginal"))
      and (p_from is null or u."createdAt" >= p_from) and (p_to is null or u."createdAt" < p_to)
      and (p_batch is null or u."batchId" = p_batch::text)
      and (p_uploader is null or u._owner = p_uploader)
      and (p_state is null or lower(u.state) = lower(p_state))
      and (p_district is null or lower(u.district) = lower(p_district))
    order by u."createdAt" desc, u.id desc
    limit v_limit + 1
  ) x;
  return jsonb_build_object(
    'items', (select coalesce(jsonb_agg(e - '_owner' - '_path'), '[]'::jsonb) from (select e from jsonb_array_elements(v_rows) with ordinality t(e, o) where o <= v_limit order by o) q),
    'hasMore', v_n > v_limit,
    'nextCursor', case when v_n > v_limit then
        (select jsonb_build_object('createdAt', e ->> 'createdAt', 'id', e ->> 'id') from jsonb_array_elements(v_rows) with ordinality t(e, o) where o = v_limit)
      end);
end $$;

-- Authorization for downloads now also honours the paused-public-uploader own-documents rule.
create or replace function public.voiceup_fc_authorize_document_download_v1(
  p_workspace_id text, p_campaign_id text, p_kind text, p_id uuid
) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_auth jsonb; v_path text; v_name text; v_owner uuid; v_bpath text[]; v_found boolean := false;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'authentication_required'; end if;
  v_auth := public.voiceup_fc_document_actor_v1(p_workspace_id, p_campaign_id);
  if coalesce((v_auth ->> 'authorized')::boolean, false) is not true then
    raise exception using errcode = '42501', message = 'document_download_forbidden';
  end if;
  if p_kind = 'source_pdf' then
    select s.private_storage_path, s.source_filename, s.collector_user_id, b.jurisdiction_path, true
      into v_path, v_name, v_owner, v_bpath, v_found
      from public.voiceup_field_collection_source_documents s
      left join public.voiceup_field_collection_batches b on b.batch_id = s.batch_id
     where s.document_id = p_id and s.workspace_id = p_workspace_id and s.campaign_id = p_campaign_id and s.upload_verified;
  elsif p_kind = 'sheet' then
    select h.private_storage_path, h.source_filename, h.collector_user_id, b.jurisdiction_path, true
      into v_path, v_name, v_owner, v_bpath, v_found
      from public.voiceup_field_collection_sheets h
      left join public.voiceup_field_collection_batches b on b.batch_id = h.batch_id
     where h.sheet_id = p_id and h.workspace_id = p_workspace_id and h.campaign_id = p_campaign_id;
  else
    raise exception using errcode = '22023', message = 'invalid_document_kind';
  end if;
  if not coalesce(v_found, false) or not public.voiceup_fc_can_see_document_v1(v_auth, v_owner, v_bpath) then
    raise exception using errcode = '42501', message = 'document_download_forbidden';
  end if;
  return jsonb_build_object('bucket', 'campaign-private', 'path', v_path, 'filename', v_name);
end $$;

revoke all on function public.voiceup_fc_set_public_uploads_v1(text, text, boolean) from public, anon;
revoke all on function public.voiceup_fc_join_as_uploader_v1(text, text) from public, anon;
revoke all on function public.voiceup_fc_document_actor_v1(text, text) from public, anon, authenticated;
revoke all on function public.voiceup_fc_enforce_public_uploader_location() from public, anon, authenticated;
revoke all on function public.voiceup_fc_list_documents_page_v1(text, text, integer, timestamptz, text, text, text, timestamptz, timestamptz, uuid, uuid, text, text) from public, anon;
revoke all on function public.voiceup_fc_authorize_document_download_v1(text, text, text, uuid) from public, anon;
revoke all on function public.voiceup_fc_resolve_public_campaign_scope_v1(text) from public;
grant execute on function public.voiceup_fc_set_public_uploads_v1(text, text, boolean) to authenticated;
grant execute on function public.voiceup_fc_join_as_uploader_v1(text, text) to authenticated;
grant execute on function public.voiceup_fc_list_documents_page_v1(text, text, integer, timestamptz, text, text, text, timestamptz, timestamptz, uuid, uuid, text, text) to authenticated;
grant execute on function public.voiceup_fc_authorize_document_download_v1(text, text, text, uuid) to authenticated;
grant execute on function public.voiceup_fc_resolve_public_campaign_scope_v1(text) to anon, authenticated;



DO $pp$
DECLARE bad text[] := '{}';
BEGIN
  IF has_function_privilege('anon', 'public.voiceup_fc_join_as_uploader_v1(text,text)', 'EXECUTE') THEN bad := bad || 'anon can join'::text; END IF;
  IF has_function_privilege('anon', 'public.voiceup_fc_list_documents_page_v1(text,text,integer,timestamptz,text,text,text,timestamptz,timestamptz,uuid,uuid,text,text)', 'EXECUTE') THEN bad := bad || 'anon can list documents'::text; END IF;
  IF has_function_privilege('anon', 'public.voiceup_fc_authorize_document_download_v1(text,text,text,uuid)', 'EXECUTE') THEN bad := bad || 'anon can authorize downloads'::text; END IF;
  IF has_function_privilege('anon', 'public.voiceup_fc_set_public_uploads_v1(text,text,boolean)', 'EXECUTE') THEN bad := bad || 'anon can change opt-in'::text; END IF;
  IF NOT has_function_privilege('anon', 'public.voiceup_fc_resolve_public_campaign_scope_v1(text)', 'EXECUTE') THEN bad := bad || 'resolver not public'::text; END IF;
  IF NOT has_function_privilege('authenticated', 'public.voiceup_fc_join_as_uploader_v1(text,text)', 'EXECUTE') THEN bad := bad || 'authenticated cannot join'::text; END IF;
  IF has_function_privilege('authenticated', 'public.voiceup_fc_can_see_document_v1(jsonb,uuid,text[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.voiceup_fc_document_actor_v1(text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.voiceup_fc_enforce_public_uploader_location()', 'EXECUTE') THEN bad := bad || 'internal helper client-callable'::text; END IF;
  IF has_table_privilege('anon', 'public.voiceup_fc_public_uploader_settings', 'SELECT') OR has_table_privilege('authenticated', 'public.voiceup_fc_public_uploader_settings', 'SELECT') THEN bad := bad || 'settings table readable'::text; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='voiceup_fc_public_uploader_location' AND NOT tgisinternal) THEN bad := bad || 'geography trigger missing'::text; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='voiceup_field_collection_assignments' AND column_name='access_source') THEN bad := bad || 'access_source missing'::text; END IF;
  IF EXISTS (SELECT 1 FROM public.voiceup_field_collection_assignments WHERE access_source <> 'appointed') THEN bad := bad || 'unexpected non-appointed assignment before opt-in'::text; END IF;
  IF array_length(bad,1) > 0 THEN RAISE EXCEPTION 'PUBLIC UPLOADER POST-CHECK FAIL: %', bad; END IF;
  RAISE NOTICE 'PUBLIC UPLOADER POST-CHECKS PASS';
END $pp$;
ROLLBACK;
SELECT 'PUBLIC UPLOADER VERIFICATION PASSED - nothing kept' AS result;
