-- CampaignOS P0: Private Individual Appeal Document Archive Metadata
-- Links supporter-consented PDF/UTF-8 appeal artifacts to voiceup_individual_appeals
-- inside private storage (no public URLs), preserving consent ownership, SHA-256 integrity,
-- version tracking, and explicit canvas-rasterization accessibility disclosure.
-- Timestamp strictly above 20261223010000.

begin;

create table if not exists public.voiceup_individual_appeal_documents (
  id uuid primary key default gen_random_uuid(),
  appeal_id uuid not null references public.voiceup_individual_appeals(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  storage_bucket text not null default 'campaign-private' check (storage_bucket = 'campaign-private'),
  storage_path text not null unique check (char_length(storage_path) between 10 and 400 and storage_path like 'appeals/%'),
  document_version integer not null default 1 check (document_version >= 1),
  mime_type text not null check (mime_type in ('application/pdf', 'text/plain;charset=utf-8')),
  locale text not null check (locale in ('en', 'hi', 'or')),
  byte_size integer not null check (byte_size > 0 and byte_size <= 10485760),
  sha256_hash text not null check (sha256_hash ~ '^[0-9a-f]{64}$'),
  is_canvas_rasterized boolean not null default false,
  accessibility_note text not null default '' check (char_length(accessibility_note) <= 500),
  created_at timestamptz not null default clock_timestamp()
);

create index if not exists idx_voiceup_appeal_docs_appeal
  on public.voiceup_individual_appeal_documents (appeal_id, document_version desc, created_at desc);

alter table public.voiceup_individual_appeal_documents enable row level security;
revoke all on public.voiceup_individual_appeal_documents from public, anon, authenticated;

create or replace function public.voiceup_register_appeal_document(
  p_appeal_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_locale text,
  p_byte_size integer,
  p_sha256_hash text,
  p_is_canvas_rasterized boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_appeal public.voiceup_individual_appeals%rowtype;
  v_account_user uuid;
  v_next_ver integer;
  v_row public.voiceup_individual_appeal_documents%rowtype;
  v_expected_prefix text;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'appeal_doc_auth_required';
  end if;

  select ap.* into v_appeal
  from public.voiceup_individual_appeals ap
  where ap.id = p_appeal_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'appeal_doc_denied';
  end if;

  select a.auth_user_id into v_account_user
  from public.voiceup_account_supporter_links l
  join public.voiceup_accounts a on a.account_id = l.account_id
  where l.link_id = v_appeal.ownership_link_id;

  if v_account_user is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'appeal_doc_denied';
  end if;
  if v_appeal.withdrawn_at is not null then
    raise exception using errcode = '42501', message = 'appeal_consent_withdrawn';
  end if;

  v_expected_prefix := 'appeals/' || auth.uid()::text || '/' || p_appeal_id::text || '/';
  if p_storage_path is null or left(p_storage_path, length(v_expected_prefix)) <> v_expected_prefix then
    raise exception using errcode = '22023', message = 'appeal_doc_path_invalid';
  end if;

  select coalesce(max(document_version), 0) + 1 into v_next_ver
  from public.voiceup_individual_appeal_documents
  where appeal_id = p_appeal_id;

  insert into public.voiceup_individual_appeal_documents (
    appeal_id, owner_user_id, storage_bucket, storage_path, document_version,
    mime_type, locale, byte_size, sha256_hash, is_canvas_rasterized, accessibility_note
  ) values (
    p_appeal_id, auth.uid(), 'campaign-private', p_storage_path, v_next_ver,
    p_mime_type, p_locale, p_byte_size, lower(p_sha256_hash),
    coalesce(p_is_canvas_rasterized, false),
    case when coalesce(p_is_canvas_rasterized, false)
      then 'Canvas-rasterized PDF preserves Indic script shaping; text selection/screen-reader searchability is limited. Use paired UTF-8 .txt for accessible text.'
      else 'UTF-8 plain text copy suitable for screen readers and full-text search.'
    end
  ) returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'appealId', v_row.appeal_id,
    'storageBucket', v_row.storage_bucket,
    'storagePath', v_row.storage_path,
    'documentVersion', v_row.document_version,
    'mimeType', v_row.mime_type,
    'locale', v_row.locale,
    'byteSize', v_row.byte_size,
    'sha256Hash', v_row.sha256_hash,
    'isCanvasRasterized', v_row.is_canvas_rasterized,
    'accessibilityNote', v_row.accessibility_note,
    'createdAt', v_row.created_at
  );
end;
$$;

revoke all on function public.voiceup_register_appeal_document(uuid, text, text, text, integer, text, boolean) from public, anon;
grant execute on function public.voiceup_register_appeal_document(uuid, text, text, text, integer, text, boolean) to authenticated;

create or replace function public.voiceup_list_appeal_documents(p_appeal_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account_user uuid;
  v_docs jsonb;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'appeal_doc_auth_required';
  end if;
  select a.auth_user_id into v_account_user
  from public.voiceup_individual_appeals ap
  join public.voiceup_account_supporter_links l on l.link_id = ap.ownership_link_id
  join public.voiceup_accounts a on a.account_id = l.account_id
  where ap.id = p_appeal_id;
  if not found or v_account_user is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'appeal_doc_denied';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id,
    'storageBucket', d.storage_bucket,
    'storagePath', d.storage_path,
    'documentVersion', d.document_version,
    'mimeType', d.mime_type,
    'locale', d.locale,
    'byteSize', d.byte_size,
    'sha256Hash', d.sha256_hash,
    'isCanvasRasterized', d.is_canvas_rasterized,
    'accessibilityNote', d.accessibility_note,
    'createdAt', d.created_at
  ) order by d.document_version desc), '[]'::jsonb)
  into v_docs
  from public.voiceup_individual_appeal_documents d
  where d.appeal_id = p_appeal_id and d.owner_user_id = auth.uid();

  return v_docs;
end;
$$;

revoke all on function public.voiceup_list_appeal_documents(uuid) from public, anon;
grant execute on function public.voiceup_list_appeal_documents(uuid) to authenticated;

commit;
