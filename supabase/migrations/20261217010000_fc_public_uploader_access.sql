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
