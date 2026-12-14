-- VoiceUp Field Collection Operational Closure & AI Governance Migration (Phase A & C)
-- Strictly additive forward migration. NOT EXECUTED automatically; requires explicit migration authorization.
begin;

-- ============================================================================
-- 1. Operational Role & Assignment Extensions (Collector, Volunteer, Reviewer, Coordinator, Admin)
-- ============================================================================
alter table public.voiceup_field_collection_batches
  add column if not exists assigned_reviewer_user_id uuid references auth.users(id) on delete set null,
  add column if not exists assigned_collector_user_id uuid references auth.users(id) on delete set null,
  add column if not exists layout_template_id uuid,
  add column if not exists layout_version integer;

create index if not exists voiceup_fc_batches_reviewer_idx
  on public.voiceup_field_collection_batches (workspace_id, campaign_id, assigned_reviewer_user_id, updated_at desc);

create table if not exists public.voiceup_field_collection_assignments (
  assignment_id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  actor_user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid references public.voiceup_accounts(account_id) on delete set null,
  operational_role text not null check (operational_role in ('collector', 'volunteer', 'reviewer', 'coordinator')),
  jurisdiction_path text[] not null default '{}'::text[],
  daily_target integer not null default 100 check (daily_target between 1 and 50000),
  status text not null default 'active' check (status in ('active', 'paused', 'revoked')),
  assigned_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, campaign_id, actor_user_id, operational_role)
);

create table if not exists public.voiceup_field_collection_layout_templates (
  template_id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  template_name text not null,
  version integer not null default 1 check (version >= 1),
  column_map jsonb not null default '{}'::jsonb,
  header_defaults jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  approved_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, campaign_id, template_name, version)
);

create table if not exists public.voiceup_field_collection_correction_rules (
  rule_id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  field_name text not null check (field_name in ('village', 'district', 'state', 'header_label')),
  source_pattern text not null check (length(btrim(source_pattern)) between 1 and 120),
  replacement_value text not null check (length(btrim(replacement_value)) between 1 and 120),
  version integer not null default 1 check (version >= 1),
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.voiceup_field_collection_sheets
  add column if not exists original_document_id uuid,
  add column if not exists original_document_sha256 text,
  add column if not exists original_document_storage_path text,
  add column if not exists source_page_count integer check (source_page_count is null or source_page_count >= 1),
  add column if not exists assigned_reviewer_user_id uuid references auth.users(id) on delete set null,
  add column if not exists jurisdiction_path text[] not null default '{}'::text[],
  add column if not exists last_persistence_attempt_id uuid,
  add column if not exists last_expected_row_count integer,
  add column if not exists last_zero_rows_manual boolean not null default false;

create table if not exists public.voiceup_field_collection_source_documents (
  document_id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  batch_id uuid references public.voiceup_field_collection_batches(batch_id) on delete cascade,
  collector_user_id uuid references auth.users(id) on delete set null,
  source_mime_type text not null check (source_mime_type = 'application/pdf'),
  source_filename text not null,
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  byte_size bigint not null check (byte_size > 0 and byte_size <= 104857600),
  page_count integer not null check (page_count >= 1),
  private_storage_bucket text not null default 'campaign-private'
    check (private_storage_bucket = 'campaign-private'),
  private_storage_path text not null
    check (private_storage_path !~* '^data:' and length(btrim(private_storage_path)) > 0),
  page_dimensions jsonb not null default '[]'::jsonb,
  upload_verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists voiceup_fc_source_docs_campaign_sha256_uq
  on public.voiceup_field_collection_source_documents (workspace_id, campaign_id, file_sha256);

create table if not exists public.voiceup_field_collection_persistence_attempts (
  attempt_id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  sheet_id uuid not null references public.voiceup_field_collection_sheets(sheet_id) on delete cascade,
  job_id uuid references public.voiceup_field_collection_jobs(job_id) on delete set null,
  worker_id text,
  expected_unique_rows integer not null check (expected_unique_rows >= 0),
  expected_row_indexes integer[] not null default '{}'::integer[],
  inserted_count integer not null default 0 check (inserted_count >= 0),
  updated_count integer not null default 0 check (updated_count >= 0),
  preserved_immutable_count integer not null default 0 check (preserved_immutable_count >= 0),
  conflict_count integer not null default 0 check (conflict_count >= 0),
  reconciled_count integer not null default 0 check (reconciled_count >= 0),
  zero_rows_routed_to_manual boolean not null default false,
  complete_reconciliation boolean not null default false,
  actor_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists voiceup_fc_persistence_attempts_sheet_idx
  on public.voiceup_field_collection_persistence_attempts (sheet_id, created_at desc);

alter table public.voiceup_field_collection_assignments enable row level security;
alter table public.voiceup_field_collection_assignments force row level security;
alter table public.voiceup_field_collection_layout_templates enable row level security;
alter table public.voiceup_field_collection_layout_templates force row level security;
alter table public.voiceup_field_collection_correction_rules enable row level security;
alter table public.voiceup_field_collection_correction_rules force row level security;
alter table public.voiceup_field_collection_source_documents enable row level security;
alter table public.voiceup_field_collection_source_documents force row level security;
alter table public.voiceup_field_collection_persistence_attempts enable row level security;
alter table public.voiceup_field_collection_persistence_attempts force row level security;

revoke all on
  public.voiceup_field_collection_assignments,
  public.voiceup_field_collection_layout_templates,
  public.voiceup_field_collection_correction_rules,
  public.voiceup_field_collection_source_documents,
  public.voiceup_field_collection_persistence_attempts
  from public, anon, authenticated;

-- Extend actor authorization to cleanly recognize Reviewer, Authorized Volunteer, Collector, Coordinator, Campaign Admin
create or replace function public.voiceup_fc_actor_authorization(
  p_workspace_id text,
  p_campaign_id text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_account_id uuid;
  v_cp2_role text;
  v_organise_role text;
  v_organise_path text[];
  v_fc_role text;
  v_fc_path text[];
  v_coord_id uuid;
  v_coord_role text;
  v_is_workspace_admin boolean := false;
  v_is_campaign_admin boolean := false;
  v_is_coordinator boolean := false;
  v_is_reviewer boolean := false;
  v_is_collector boolean := false;
  v_can_capture boolean := false;
  v_can_review boolean := false;
  v_can_approve boolean := false;
  v_can_assign boolean := false;
  v_effective_role text := 'none';
  v_jurisdiction_path text[] := '{}'::text[];
begin
  if v_actor is null then
    return jsonb_build_object('authorized', false, 'reason', 'authentication_required');
  end if;

  if not exists (
    select 1 from public.voiceup_campaign_identity_registry reg
    where reg.workspace_id = p_workspace_id
      and reg.campaign_id = p_campaign_id
  ) then
    return jsonb_build_object('authorized', false, 'reason', 'campaign_not_found');
  end if;

  select acc.account_id
  into v_account_id
  from public.voiceup_accounts acc
  where acc.auth_user_id = v_actor and acc.status = 'active'
  limit 1;

  v_cp2_role := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id);
  v_is_workspace_admin := coalesce(public.voiceup_is_platform_admin(), false)
    or v_cp2_role in ('platform_owner', 'workspace_admin');
  v_is_campaign_admin := v_cp2_role = 'campaign_admin';

  if v_account_id is not null then
    select a.role_id, coalesce(a.jurisdiction_path, '{}'::text[])
    into v_organise_role, v_organise_path
    from public.voiceup_role_assignments a
    where a.workspace_id = p_workspace_id
      and a.tenant_id = p_workspace_id
      and a.campaign_id = p_campaign_id
      and a.account_id = v_account_id
      and a.status = 'active'
    order by case a.role_id
      when 'coordinator' then 1
      when 'reviewer' then 2
      else 3
    end
    limit 1;
  end if;

  select fa.operational_role, coalesce(fa.jurisdiction_path, '{}'::text[])
  into v_fc_role, v_fc_path
  from public.voiceup_field_collection_assignments fa
  where fa.workspace_id = p_workspace_id
    and fa.campaign_id = p_campaign_id
    and fa.actor_user_id = v_actor
    and fa.status = 'active'
  order by case fa.operational_role
    when 'coordinator' then 1
    when 'reviewer' then 2
    when 'collector' then 3
    else 4
  end
  limit 1;

  select c.id, c.role
  into v_coord_id, v_coord_role
  from public.voiceup_coordinators c
  join public.voiceup_coordinator_campaigns cc
    on cc.coordinator_id = c.id
   and cc.workspace_id = c.workspace_id
  where c.workspace_id = p_workspace_id
    and cc.campaign_id = p_campaign_id
    and cc.active = true
    and c.auth_user_id = v_actor
    and c.status = 'active'
    and c.deleted_at is null
  limit 1;

  v_is_coordinator := (v_organise_role = 'coordinator')
    or (v_fc_role = 'coordinator')
    or (v_coord_id is not null and coalesce(v_coord_role, '') not in ('volunteer', 'reviewer'));
  v_is_reviewer := (v_organise_role = 'reviewer')
    or (v_fc_role = 'reviewer')
    or (v_coord_id is not null and v_coord_role = 'reviewer')
    or (v_cp2_role = 'reviewer');
  v_is_collector := (v_organise_role in ('volunteer', 'collector'))
    or (v_fc_role in ('collector', 'volunteer'))
    or (v_coord_id is not null);

  if v_is_workspace_admin or v_is_campaign_admin then
    v_effective_role := 'campaign_admin';
    v_can_capture := true;
    v_can_review := true;
    v_can_approve := true;
    v_can_assign := true;
  elsif v_is_coordinator then
    v_effective_role := 'coordinator';
    v_can_capture := true;
    v_can_review := true;
    v_can_approve := public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) or (v_coord_id is not null) or (v_organise_role = 'coordinator');
    v_can_assign := true;
    v_jurisdiction_path := coalesce(nullif(v_fc_path, '{}'::text[]), v_organise_path, '{}'::text[]);
  elsif v_is_reviewer then
    v_effective_role := 'reviewer';
    v_can_capture := false;
    v_can_review := true;
    v_can_approve := true;
    v_can_assign := false;
    v_jurisdiction_path := coalesce(nullif(v_fc_path, '{}'::text[]), v_organise_path, '{}'::text[]);
  elsif v_is_collector then
    v_effective_role := case when v_organise_role = 'volunteer' or v_fc_role = 'volunteer' or v_coord_role = 'volunteer' then 'volunteer' else 'collector' end;
    v_can_capture := true;
    v_can_review := false;
    v_can_approve := false;
    v_can_assign := false;
    v_jurisdiction_path := coalesce(nullif(v_fc_path, '{}'::text[]), v_organise_path, '{}'::text[]);
  else
    return jsonb_build_object('authorized', false, 'reason', 'operational_role_required');
  end if;

  return jsonb_build_object(
    'authorized', true,
    'workspaceId', p_workspace_id,
    'campaignId', p_campaign_id,
    'actorUserId', v_actor,
    'accountId', v_account_id,
    'coordinatorId', v_coord_id,
    'operationalRole', v_effective_role,
    'canCapture', v_can_capture,
    'canReview', v_can_review,
    'canApprove', v_can_approve,
    'canAssign', v_can_assign,
    'jurisdictionScoped', (v_effective_role in ('coordinator', 'reviewer', 'collector', 'volunteer')),
    'jurisdictionPath', to_jsonb(v_jurisdiction_path)
  );
end;
$$;

-- ============================================================================
-- 2. Durable PDF Source Documents, Worker Lease, Completion, Reaping & Backpressure RPCs
-- ============================================================================
create or replace function public.voiceup_fc_register_source_document_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_batch_id uuid,
  p_source_filename text,
  p_file_sha256 text,
  p_byte_size bigint,
  p_page_count integer,
  p_private_storage_path text,
  p_page_dimensions jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_batch public.voiceup_field_collection_batches%rowtype;
  v_existing public.voiceup_field_collection_source_documents%rowtype;
  v_doc public.voiceup_field_collection_source_documents%rowtype;
  v_actor_jur text[];
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'canCapture')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_capture_forbidden';
  end if;

  if p_private_storage_path ~* '^data:' then
    raise exception using errcode = '22023', message = 'fc_inline_base64_forbidden';
  end if;

  select * into v_batch
  from public.voiceup_field_collection_batches b
  where b.batch_id = p_batch_id
    and b.workspace_id = p_workspace_id
    and b.campaign_id = p_campaign_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'fc_batch_not_found';
  end if;

  v_actor_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));
  if (v_auth ->> 'operationalRole') <> 'campaign_admin'
     and v_batch.collector_user_id <> v_actor
     and not (
       (v_auth ->> 'operationalRole') = 'coordinator'
       and (cardinality(v_actor_jur) = 0 or (cardinality(v_batch.jurisdiction_path) > 0 and public.voiceup_organise_path_contains(v_actor_jur, v_batch.jurisdiction_path)))
     ) then
    raise exception using errcode = '42501', message = 'fc_batch_ownership_mismatch';
  end if;

  select * into v_existing
  from public.voiceup_field_collection_source_documents d
  where d.workspace_id = p_workspace_id
    and d.campaign_id = p_campaign_id
    and d.file_sha256 = lower(btrim(p_file_sha256))
  limit 1;

  if found then
    return jsonb_build_object(
      'accepted', true,
      'alreadyStored', true,
      'uploadVerified', v_existing.upload_verified,
      'document', to_jsonb(v_existing)
    );
  end if;

  insert into public.voiceup_field_collection_source_documents (
    workspace_id, campaign_id, batch_id, collector_user_id,
    source_mime_type, source_filename, file_sha256, byte_size, page_count,
    private_storage_bucket, private_storage_path, page_dimensions, upload_verified
  ) values (
    p_workspace_id,
    p_campaign_id,
    p_batch_id,
    coalesce(v_batch.collector_user_id, v_actor),
    'application/pdf',
    btrim(p_source_filename),
    lower(btrim(p_file_sha256)),
    p_byte_size,
    greatest(1, coalesce(p_page_count, 1)),
    'campaign-private',
    btrim(p_private_storage_path),
    coalesce(p_page_dimensions, '[]'::jsonb),
    false
  )
  returning * into v_doc;

  return jsonb_build_object(
    'accepted', true,
    'alreadyStored', false,
    'uploadVerified', false,
    'document', to_jsonb(v_doc)
  );
end;
$$;

create or replace function public.voiceup_fc_confirm_source_document_upload_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_document_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'canCapture')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_capture_forbidden';
  end if;

  update public.voiceup_field_collection_source_documents d
  set upload_verified = true,
      updated_at = clock_timestamp()
  where d.document_id = p_document_id
    and d.workspace_id = p_workspace_id
    and d.campaign_id = p_campaign_id
    and (
      d.collector_user_id = v_actor
      or (v_auth ->> 'operationalRole') in ('campaign_admin', 'coordinator')
    );

  return found;
end;
$$;

create or replace function public.voiceup_fc_register_sheet_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_batch_id uuid,
  p_source_kind text,
  p_source_filename text,
  p_source_page_number integer,
  p_file_sha256 text,
  p_byte_size bigint,
  p_private_storage_path text,
  p_quality jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_batch public.voiceup_field_collection_batches%rowtype;
  v_existing public.voiceup_field_collection_sheets%rowtype;
  v_sheet public.voiceup_field_collection_sheets%rowtype;
  v_source_doc public.voiceup_field_collection_source_documents%rowtype;
  v_orig_doc_id uuid := nullif(p_quality ->> 'originalDocumentId', '')::uuid;
  v_orig_sha text := lower(nullif(btrim(p_quality ->> 'originalDocumentSha256'), ''));
  v_actor_jur text[];
  v_active_queue_depth bigint;
  v_max_queue_depth constant bigint := 50000;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'canCapture')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_capture_forbidden';
  end if;

  if p_private_storage_path ~* '^data:' then
    raise exception using errcode = '22023', message = 'fc_inline_base64_forbidden';
  end if;

  select * into v_batch
  from public.voiceup_field_collection_batches b
  where b.batch_id = p_batch_id
    and b.workspace_id = p_workspace_id
    and b.campaign_id = p_campaign_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'fc_batch_not_found';
  end if;

  v_actor_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));
  if v_batch.collector_user_id <> auth.uid()
     and (v_auth ->> 'operationalRole') <> 'campaign_admin'
     and not (
       (v_auth ->> 'operationalRole') = 'coordinator'
       and (cardinality(v_actor_jur) = 0 or (cardinality(v_batch.jurisdiction_path) > 0 and public.voiceup_organise_path_contains(v_actor_jur, v_batch.jurisdiction_path)))
     ) then
    raise exception using errcode = '42501', message = 'fc_batch_ownership_mismatch';
  end if;

  -- FC-R04: Every rendered PDF page MUST reference an immutable original PDF stored in source documents with valid page range.
  if p_source_kind = 'pdf_page' then
    if v_orig_doc_id is null or v_orig_sha is null then
      raise exception using errcode = '22023', message = 'fc_pdf_original_evidence_required';
    end if;
    select * into v_source_doc
    from public.voiceup_field_collection_source_documents d
    where d.document_id = v_orig_doc_id
      and d.workspace_id = p_workspace_id
      and d.campaign_id = p_campaign_id
      and d.file_sha256 = v_orig_sha;
    if not found then
      raise exception using errcode = 'P0002', message = 'fc_pdf_original_evidence_not_found';
    end if;
    if coalesce(p_source_page_number, 1) > v_source_doc.page_count then
      raise exception using errcode = '22023', message = 'fc_pdf_page_number_out_of_bounds';
    end if;
  end if;

  select count(*) into v_active_queue_depth
  from public.voiceup_field_collection_jobs j
  where j.workspace_id = p_workspace_id
    and j.campaign_id = p_campaign_id
    and j.status in ('queued', 'leased', 'retry_scheduled');

  if v_active_queue_depth >= v_max_queue_depth then
    return jsonb_build_object(
      'accepted', false,
      'reason', 'fc_admission_backpressure_active',
      'activeQueueDepth', v_active_queue_depth,
      'retryAfterSeconds', 30
    );
  end if;

  select * into v_existing
  from public.voiceup_field_collection_sheets s
  where s.workspace_id = p_workspace_id
    and s.campaign_id = p_campaign_id
    and s.file_sha256 = lower(btrim(p_file_sha256))
  limit 1;

  if found then
    return jsonb_build_object(
      'accepted', false,
      'duplicateImage', true,
      'reason', 'fc_duplicate_sheet_image',
      'existingSheetId', v_existing.sheet_id,
      'existingBatchId', v_existing.batch_id,
      'fileSha256', v_existing.file_sha256
    );
  end if;

  insert into public.voiceup_field_collection_sheets (
    batch_id, workspace_id, campaign_id, collector_user_id,
    assigned_reviewer_user_id, jurisdiction_path,
    source_kind, source_filename, source_page_number, source_page_count,
    original_document_id, original_document_sha256, original_document_storage_path,
    file_sha256, byte_size, private_storage_bucket, private_storage_path,
    image_width, image_height, quality_score, quality_status, blur_score, glare_ratio, skew_degrees, ocr_status
  ) values (
    p_batch_id,
    p_workspace_id,
    p_campaign_id,
    coalesce(v_batch.collector_user_id, auth.uid()),
    v_batch.assigned_reviewer_user_id,
    coalesce(v_batch.jurisdiction_path, '{}'::text[]),
    p_source_kind,
    btrim(p_source_filename),
    greatest(1, coalesce(p_source_page_number, 1)),
    coalesce(nullif((p_quality ->> 'sourcePageCount')::integer, 0), v_source_doc.page_count),
    v_source_doc.document_id,
    v_source_doc.file_sha256,
    v_source_doc.private_storage_path,
    lower(btrim(p_file_sha256)),
    p_byte_size,
    'campaign-private',
    btrim(p_private_storage_path),
    nullif((p_quality ->> 'width')::integer, 0),
    nullif((p_quality ->> 'height')::integer, 0),
    least(100, greatest(0, coalesce((p_quality ->> 'overallScore')::numeric, 0))),
    coalesce(nullif(p_quality ->> 'status', ''), 'acceptable'),
    (p_quality ->> 'blurScore')::numeric,
    (p_quality ->> 'glareRatio')::numeric,
    (p_quality ->> 'skewDegrees')::numeric,
    'queued'
  )
  returning * into v_sheet;

  insert into public.voiceup_field_collection_jobs (
    workspace_id, campaign_id, batch_id, sheet_id, job_kind, status, payload
  ) values (
    p_workspace_id, p_campaign_id, p_batch_id, v_sheet.sheet_id, 'ocr_extract', 'queued',
    jsonb_build_object(
      'sourceKind', v_sheet.source_kind,
      'pageNumber', v_sheet.source_page_number,
      'originalDocumentId', v_sheet.original_document_id,
      'originalDocumentSha256', v_sheet.original_document_sha256
    )
  );

  update public.voiceup_field_collection_batches
  set total_sheets = total_sheets + 1,
      status = case when status = 'draft' then 'uploading' else status end,
      updated_at = clock_timestamp()
  where batch_id = p_batch_id;

  return jsonb_build_object(
    'accepted', true,
    'duplicateImage', false,
    'sheet', to_jsonb(v_sheet)
  );
end;
$$;

create or replace function public.voiceup_fc_reap_expired_leases_v1(
  p_workspace_id text default null,
  p_campaign_id text default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_requeued integer := 0;
  v_dead integer := 0;
  v_job public.voiceup_field_collection_jobs%rowtype;
  v_next_status text;
begin
  for v_job in
    select *
    from public.voiceup_field_collection_jobs j
    where j.status = 'leased'
      and j.leased_until is not null
      and j.leased_until <= clock_timestamp()
      and (p_workspace_id is null or j.workspace_id = p_workspace_id)
      and (p_campaign_id is null or j.campaign_id = p_campaign_id)
    order by j.leased_until asc
    limit greatest(1, least(500, coalesce(p_limit, 100)))
    for update skip locked
  loop
    v_next_status := case when v_job.attempts < v_job.max_attempts then 'retry_scheduled' else 'dead_letter' end;

    update public.voiceup_field_collection_jobs
    set status = v_next_status,
        lease_owner = null,
        leased_until = null,
        available_at = case
          when v_job.attempts <= 1 then coalesce(v_job.available_at, v_job.created_at) - interval '1 millisecond'
          else clock_timestamp() + make_interval(secs => greatest(5, 15 * v_job.attempts))
        end,
        last_error = 'lease_expired_reclaimed',
        updated_at = clock_timestamp()
    where job_id = v_job.job_id;

    if v_job.sheet_id is not null then
      update public.voiceup_field_collection_sheets
      set ocr_status = case when v_next_status = 'dead_letter' then 'failed' else 'queued' end,
          last_error = 'lease_expired_reclaimed',
          updated_at = clock_timestamp()
      where sheet_id = v_job.sheet_id
        and ocr_status not in ('consensus_ready', 'needs_review');
    end if;

    if v_next_status = 'dead_letter' then
      v_dead := v_dead + 1;
    else
      v_requeued := v_requeued + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'reapedTotal', v_requeued + v_dead,
    'requeued', v_requeued,
    'deadLettered', v_dead
  );
end;
$$;

create or replace function public.voiceup_fc_queue_backpressure_status_v1(
  p_workspace_id text,
  p_campaign_id text
)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with counts as (
    select
      count(*) filter (where status = 'queued')::bigint as queued_count,
      count(*) filter (where status = 'leased' and leased_until > clock_timestamp())::bigint as active_leased_count,
      count(*) filter (where status = 'leased' and leased_until <= clock_timestamp())::bigint as expired_lease_count,
      count(*) filter (where status = 'retry_scheduled')::bigint as retry_count,
      count(*) filter (where status = 'dead_letter')::bigint as dead_letter_count
    from public.voiceup_field_collection_jobs
    where workspace_id = p_workspace_id
      and campaign_id = p_campaign_id
  )
  select jsonb_build_object(
    'queued', queued_count,
    'activeLeased', active_leased_count,
    'expiredLeases', expired_lease_count,
    'retryScheduled', retry_count,
    'deadLetter', dead_letter_count,
    'maxConcurrentLeases', 50,
    'maxAdmissionQueueDepth', 50000,
    'admissionBackpressureActive', ((queued_count + active_leased_count + retry_count) >= 50000),
    'processingThrottled', (active_leased_count >= 50),
    'backpressureActive', (active_leased_count >= 50),
    'recommendedWorkerLimit', greatest(0, least(10, 50 - active_leased_count::integer))
  )
  from counts;
$$;

create or replace function public.voiceup_fc_dequeue_campaign_jobs_v1(
  p_worker_id text,
  p_workspace_id text,
  p_campaign_id text,
  p_job_kind text default 'ocr_extract',
  p_limit integer default 10,
  p_lease_seconds integer default 120
)
returns setof public.voiceup_field_collection_jobs
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_active_leases bigint;
  v_max_concurrent constant bigint := 50;
  v_safe_limit integer;
begin
  perform public.voiceup_fc_reap_expired_leases_v1(p_workspace_id, p_campaign_id, 100);

  select count(*) into v_active_leases
  from public.voiceup_field_collection_jobs j
  where j.workspace_id = p_workspace_id
    and j.campaign_id = p_campaign_id
    and j.status = 'leased'
    and j.leased_until > clock_timestamp();

  v_safe_limit := least(greatest(1, least(25, coalesce(p_limit, 10))), greatest(0, (v_max_concurrent - v_active_leases)::integer));
  if v_safe_limit <= 0 then
    return;
  end if;

  return query
  with picked as (
    select j.job_id
    from public.voiceup_field_collection_jobs j
    where j.workspace_id = p_workspace_id
      and j.campaign_id = p_campaign_id
      and j.status in ('queued', 'retry_scheduled')
      and j.job_kind = p_job_kind
      and j.available_at <= clock_timestamp()
      and j.attempts < j.max_attempts
    order by j.priority asc, j.available_at asc, j.created_at asc
    limit v_safe_limit
    for update skip locked
  )
  update public.voiceup_field_collection_jobs j
  set status = 'leased',
      lease_owner = p_worker_id,
      leased_until = clock_timestamp() + make_interval(secs => greatest(15, least(600, coalesce(p_lease_seconds, 120)))),
      attempts = j.attempts + 1,
      updated_at = clock_timestamp()
  from picked
  where j.job_id = picked.job_id
  returning j.*;
end;
$$;

create or replace function public.voiceup_fc_heartbeat_job_v1(
  p_job_id uuid,
  p_worker_id text,
  p_lease_seconds integer default 120
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.voiceup_field_collection_jobs
  set leased_until = clock_timestamp() + make_interval(secs => greatest(15, least(600, coalesce(p_lease_seconds, 120)))),
      updated_at = clock_timestamp()
  where job_id = p_job_id
    and status = 'leased'
    and lease_owner = p_worker_id
    and leased_until is not null
    and leased_until > clock_timestamp();
  return found;
end;
$$;

create or replace function public.voiceup_fc_complete_job_v1(
  p_job_id uuid,
  p_worker_id text,
  p_result jsonb default '{}'::jsonb
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_job public.voiceup_field_collection_jobs%rowtype;
  v_sheet public.voiceup_field_collection_sheets%rowtype;
  v_attempt public.voiceup_field_collection_persistence_attempts%rowtype;
  v_attempt_id uuid := nullif(btrim(coalesce(p_result ->> 'persistenceAttemptId', '')), '')::uuid;
  v_lease_attempt integer := nullif(btrim(coalesce(p_result ->> 'leaseAttempt', '')), '')::integer;
  v_expected_count_input integer := nullif(btrim(coalesce(p_result ->> 'expectedRowCount', '')), '')::integer;
  v_extracted_rows integer := coalesce((p_result ->> 'extractedRows')::integer, 0);
  v_zero_row_manual boolean := coalesce((p_result ->> 'zeroRowsRoutedToManual')::boolean, coalesce(p_result ->> 'outcome', '') = 'zero_rows_manual_required');
  v_actual_distinct_rows integer := 0;
begin
  select * into v_job
  from public.voiceup_field_collection_jobs
  where job_id = p_job_id
  for update;

  if not found then
    return false;
  end if;

  -- FC-R02: Reject stale, expired, or reassigned leases explicitly
  if v_job.status <> 'leased'
     or v_job.lease_owner is distinct from p_worker_id
     or v_job.leased_until is null
     or v_job.leased_until <= clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'fc_job_lease_lost_or_expired';
  end if;

  if v_lease_attempt is not null and v_lease_attempt <> v_job.attempts then
    raise exception using errcode = 'P0001', message = 'fc_job_lease_attempt_mismatch';
  end if;

  -- FC-R02 / P0-3: Require authoritative persistence evidence matching complete reconciliation of the current attempt.
  if v_job.job_kind = 'ocr_extract' and v_job.sheet_id is not null then
    select * into v_sheet
    from public.voiceup_field_collection_sheets s
    where s.sheet_id = v_job.sheet_id
    for update;

    if not found or v_attempt_id is null or v_sheet.last_persistence_attempt_id is distinct from v_attempt_id then
      raise exception using errcode = 'P0001', message = 'fc_job_completion_requires_persisted_rows';
    end if;

    select * into v_attempt
    from public.voiceup_field_collection_persistence_attempts a
    where a.attempt_id = v_attempt_id
      and a.sheet_id = v_job.sheet_id;

    if not found or not v_attempt.complete_reconciliation or v_attempt.conflict_count > 0 then
      raise exception using errcode = 'P0001', message = 'fc_job_completion_incomplete_persistence';
    end if;

    if v_expected_count_input is not null and v_expected_count_input <> v_attempt.expected_unique_rows then
      raise exception using errcode = 'P0001', message = 'fc_job_completion_row_count_mismatch';
    end if;

    if v_attempt.expected_unique_rows = 0 then
      if not v_attempt.zero_rows_routed_to_manual
         or not v_zero_row_manual
         or v_extracted_rows <> 0
         or not exists (
           select 1 from public.voiceup_field_collection_rows r
           where r.sheet_id = v_job.sheet_id
             and r.review_status = 'needs_review'
             and r.failure_reason = 'zero_rows_extracted_manual_required'
         ) then
        raise exception using errcode = 'P0001', message = 'fc_job_completion_requires_manual_acknowledgement';
      end if;
    else
      if v_zero_row_manual or v_attempt.reconciled_count <> v_attempt.expected_unique_rows then
        raise exception using errcode = 'P0001', message = 'fc_job_completion_incomplete_persistence';
      end if;

      select count(distinct r.sheet_row_index)::integer
      into v_actual_distinct_rows
      from public.voiceup_field_collection_rows r
      where r.sheet_id = v_job.sheet_id
        and r.sheet_row_index = any(v_attempt.expected_row_indexes);

      if v_actual_distinct_rows < v_attempt.expected_unique_rows then
        raise exception using errcode = 'P0001', message = 'fc_job_completion_requires_persisted_rows';
      end if;
    end if;
  end if;

  update public.voiceup_field_collection_jobs
  set status = 'succeeded',
      payload = coalesce(payload, '{}'::jsonb) || coalesce(p_result, '{}'::jsonb),
      leased_until = null,
      last_error = case when v_zero_row_manual then 'zero_rows_extracted_manual_required' else null end,
      updated_at = clock_timestamp()
  where job_id = v_job.job_id;

  if v_job.sheet_id is not null then
    update public.voiceup_field_collection_sheets
    set ocr_status = case when v_zero_row_manual then 'needs_review' else 'consensus_ready' end,
        ocr_provider = coalesce(nullif(p_result ->> 'provider', ''), ocr_provider),
        last_error = case when v_zero_row_manual then 'OCR extracted 0 rows; original evidence retained for manual transcription or retry.' else null end,
        updated_at = clock_timestamp()
    where sheet_id = v_job.sheet_id;
  end if;

  if v_job.batch_id is not null then
    update public.voiceup_field_collection_batches b
    set processed_sheets = (
          select count(*) from public.voiceup_field_collection_sheets s
          where s.batch_id = b.batch_id and s.ocr_status in ('ocr_complete', 'consensus_ready')
        ),
        status = case
          when exists (
            select 1 from public.voiceup_field_collection_sheets s
            where s.batch_id = b.batch_id and s.ocr_status in ('queued', 'processing')
          ) then 'processing'
          else 'ready_for_review'
        end,
        updated_at = clock_timestamp()
    where b.batch_id = v_job.batch_id;
  end if;

  return true;
end;
$$;

create or replace function public.voiceup_fc_fail_job_v1(
  p_job_id uuid,
  p_worker_id text,
  p_error text,
  p_retry_delay_seconds integer default 30
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_job public.voiceup_field_collection_jobs%rowtype;
  v_next_status text;
begin
  select * into v_job
  from public.voiceup_field_collection_jobs
  where job_id = p_job_id
    and status = 'leased'
    and lease_owner = p_worker_id
  for update;

  if not found then
    return 'not_found';
  end if;

  v_next_status := case when v_job.attempts < v_job.max_attempts then 'retry_scheduled' else 'dead_letter' end;

  update public.voiceup_field_collection_jobs
  set status = v_next_status,
      lease_owner = null,
      leased_until = null,
      available_at = clock_timestamp() + make_interval(secs => greatest(5, 15 * greatest(1, v_job.attempts))),
      last_error = left(coalesce(p_error, 'worker_error'), 1000),
      updated_at = clock_timestamp()
  where job_id = p_job_id;

  if v_job.sheet_id is not null then
    update public.voiceup_field_collection_sheets
    set ocr_status = case when v_next_status = 'dead_letter' then 'failed' else 'queued' end,
        ocr_attempts = ocr_attempts + 1,
        last_error = left(coalesce(p_error, 'worker_error'), 1000),
        updated_at = clock_timestamp()
    where sheet_id = v_job.sheet_id;
  end if;

  return v_next_status;
end;
$$;

-- ============================================================================
-- 3. Atomic, Idempotent Row Approval -> Authoritative Supporter Creation
-- ============================================================================
create or replace function public.voiceup_fc_approve_row_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_row_id uuid,
  p_expected_version bigint,
  p_fields jsonb default null,
  p_consent jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_jur_path text[];
  v_row public.voiceup_field_collection_rows%rowtype;
  v_sheet public.voiceup_field_collection_sheets%rowtype;
  v_fields jsonb;
  v_name text;
  v_raw_phone text;
  v_raw_email text;
  v_norm_phone text;
  v_norm_email text;
  v_norm_name text;
  v_paper_consent boolean;
  v_upload_fp text;
  v_source_row_fp text;
  v_approval_key text;
  v_identity_key text;
  v_review_item_id text;
  v_supporter_id text;
  v_dup_supporter_id text;
  v_supporter_payload jsonb;
  v_review_payload jsonb;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'canApprove')::boolean, false) then
    return jsonb_build_object('code', 'unauthorized', 'blocking', true, 'message', 'Approval permission required.', 'rowId', p_row_id);
  end if;

  v_role := v_auth ->> 'operationalRole';
  v_jur_path := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  perform pg_advisory_xact_lock(hashtext(p_workspace_id || ':' || p_campaign_id || ':' || p_row_id::text));

  select * into v_row
  from public.voiceup_field_collection_rows r
  where r.row_id = p_row_id
    and r.workspace_id = p_workspace_id
    and r.campaign_id = p_campaign_id
  for update;

  if not found then
    return jsonb_build_object('code', 'review_item_not_found', 'blocking', true, 'message', 'Row not found.', 'rowId', p_row_id);
  end if;

  if v_role <> 'campaign_admin' and cardinality(v_jur_path) > 0 then
    if cardinality(v_row.jurisdiction_path) = 0
       or not public.voiceup_organise_path_contains(v_jur_path, v_row.jurisdiction_path) then
      return jsonb_build_object('code', 'unauthorized', 'blocking', true, 'message', 'Row is outside your authorized jurisdiction.', 'rowId', p_row_id);
    end if;
  end if;

  select * into v_sheet from public.voiceup_field_collection_sheets where sheet_id = v_row.sheet_id;
  if v_role = 'reviewer' and v_sheet.assigned_reviewer_user_id is not null and v_sheet.assigned_reviewer_user_id <> v_actor then
    return jsonb_build_object('code', 'unauthorized', 'blocking', true, 'message', 'Row is assigned to another reviewer.', 'rowId', p_row_id);
  end if;

  -- Idempotent retry: already approved returns the existing supporter without duplication
  if v_row.review_status = 'approved' and v_row.supporter_id is not null then
    return jsonb_build_object(
      'code', 'approval_already_completed',
      'blocking', false,
      'message', 'Row already approved; existing supporter preserved.',
      'rowId', v_row.row_id,
      'supporterId', v_row.supporter_id,
      'rowVersion', v_row.row_version
    );
  end if;

  if p_expected_version is not null and v_row.row_version <> p_expected_version then
    return jsonb_build_object(
      'code', 'stale_review_version',
      'blocking', true,
      'message', 'Row was modified concurrently. Refresh and try again.',
      'rowId', v_row.row_id,
      'rowVersion', v_row.row_version
    );
  end if;

  v_paper_consent := coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false);
  if not v_paper_consent then
    return jsonb_build_object(
      'code', 'consent_missing',
      'blocking', true,
      'message', 'Explicit physical paper signature consent attestation is mandatory; digital OTP is never fabricated.',
      'rowId', v_row.row_id
    );
  end if;

  v_fields := coalesce(p_fields, v_row.extracted_fields, '{}'::jsonb);
  v_name := btrim(coalesce(v_fields ->> 'name', ''));
  if length(v_name) < 2 then
    return jsonb_build_object('code', 'validation_failed', 'blocking', true, 'message', 'Valid signer name is required.', 'rowId', v_row.row_id);
  end if;

  v_raw_phone := coalesce(v_fields ->> 'mobile', v_fields ->> 'phone', '');
  v_raw_email := coalesce(v_fields ->> 'email', '');
  v_norm_phone := public.voiceup_normalize_indian_phone(v_raw_phone);
  v_norm_email := public.voiceup_normalize_email(v_raw_email);
  v_norm_name := public.voiceup_normalize_person_name(v_name);

  if btrim(v_raw_phone) <> '' and v_norm_phone is null then
    return jsonb_build_object('code', 'validation_failed', 'blocking', true, 'message', 'Mobile number must be a valid 10-digit Indian number.', 'rowId', v_row.row_id);
  end if;

  -- Serialize concurrent approvals across distinct rows sharing the same canonical phone/email so second writer returns structured duplicate_blocked
  if v_norm_phone is not null then
    perform pg_advisory_xact_lock(hashtext(p_workspace_id || ':' || p_campaign_id || ':phone:' || v_norm_phone));
  end if;
  if v_norm_email is not null then
    perform pg_advisory_xact_lock(hashtext(p_workspace_id || ':' || p_campaign_id || ':email:' || v_norm_email));
  end if;

  -- Check paper supporter duplicates (campaign-scoped canonical phone/email)
  if v_norm_phone is not null then
    select s.supporter_id into v_dup_supporter_id
    from public.voiceup_scan_supporters s
    where s.workspace_id = p_workspace_id
      and s.campaign_id = p_campaign_id
      and s.normalized_phone = v_norm_phone
    limit 1;
    if v_dup_supporter_id is not null then
      update public.voiceup_field_collection_rows
      set review_status = 'duplicate_blocked',
          failure_reason = 'exact_phone_duplicate_blocked',
          row_version = row_version + 1,
          updated_at = clock_timestamp()
      where row_id = v_row.row_id;
      return jsonb_build_object(
        'code', 'exact_phone_duplicate_blocked',
        'blocking', true,
        'message', 'Duplicate canonical mobile number already exists in this campaign.',
        'rowId', v_row.row_id,
        'matchedSupporterId', v_dup_supporter_id
      );
    end if;

    -- Also check online campaign signers in voiceup_workspaces.data->'signers'
    select sg ->> 'id' into v_dup_supporter_id
    from public.voiceup_workspaces w,
         jsonb_array_elements(case when jsonb_typeof(w.data -> 'signers') = 'array' then w.data -> 'signers' else '[]'::jsonb end) sg
    where w.id = p_workspace_id
      and sg ->> 'campaignId' = p_campaign_id
      and public.voiceup_normalize_indian_phone(coalesce(sg ->> 'phone', sg ->> 'mobile', '')) = v_norm_phone
    limit 1;
    if v_dup_supporter_id is not null then
      update public.voiceup_field_collection_rows
      set review_status = 'duplicate_blocked',
          failure_reason = 'online_phone_duplicate_blocked',
          row_version = row_version + 1,
          updated_at = clock_timestamp()
      where row_id = v_row.row_id;
      return jsonb_build_object(
        'code', 'exact_phone_duplicate_blocked',
        'blocking', true,
        'message', 'Canonical mobile number already matches an existing online campaign supporter.',
        'rowId', v_row.row_id,
        'matchedSupporterId', v_dup_supporter_id
      );
    end if;
  end if;

  if v_norm_email is not null then
    select s.supporter_id into v_dup_supporter_id
    from public.voiceup_scan_supporters s
    where s.workspace_id = p_workspace_id
      and s.campaign_id = p_campaign_id
      and s.normalized_email = v_norm_email
    limit 1;
    if v_dup_supporter_id is not null then
      update public.voiceup_field_collection_rows
      set review_status = 'duplicate_blocked',
          failure_reason = 'verified_email_duplicate_blocked',
          row_version = row_version + 1,
          updated_at = clock_timestamp()
      where row_id = v_row.row_id;
      return jsonb_build_object(
        'code', 'verified_email_duplicate_blocked',
        'blocking', true,
        'message', 'Duplicate email already exists in this campaign.',
        'rowId', v_row.row_id,
        'matchedSupporterId', v_dup_supporter_id
      );
    end if;
  end if;

  select * into v_sheet from public.voiceup_field_collection_sheets where sheet_id = v_row.sheet_id;

  v_review_item_id := 'fcrow-' || v_row.row_id::text;
  v_supporter_id := 'fcsup-' || replace(gen_random_uuid()::text, '-', '');
  v_upload_fp := public.voiceup_identity_key('voiceup-upload-v1', array[p_workspace_id, p_campaign_id, coalesce(v_sheet.file_sha256, v_row.sheet_id::text), coalesce(v_sheet.byte_size::text, '0'), coalesce(v_sheet.source_page_number::text, '1')]);
  v_source_row_fp := public.voiceup_identity_key('voiceup-source-row-v1', array[p_workspace_id, p_campaign_id, v_upload_fp, 'row:' || v_row.sheet_row_index::text]);
  v_approval_key := public.voiceup_identity_key('voiceup-approval-v1', array[p_workspace_id, p_campaign_id, v_review_item_id, v_source_row_fp]);
  v_identity_key := case
    when v_norm_phone is not null then public.voiceup_identity_key('voiceup-supporter-phone-v1', array[p_workspace_id, p_campaign_id, v_norm_phone])
    when v_norm_email is not null then public.voiceup_identity_key('voiceup-supporter-email-v1', array[p_workspace_id, p_campaign_id, v_norm_email])
    else public.voiceup_identity_key('voiceup-supporter-source-name-v1', array[p_workspace_id, p_campaign_id, v_norm_name, v_source_row_fp])
  end;

  v_review_payload := jsonb_build_object(
    'id', v_review_item_id,
    'campaignId', p_campaign_id,
    'fileName', coalesce(v_sheet.source_filename, 'sheet.jpg'),
    'privateStoragePath', coalesce(v_sheet.private_storage_path, ''),
    'sourceBatchId', v_row.batch_id::text,
    'collectorUserId', v_row.collector_user_id,
    'collectorAccountId', v_row.collector_account_id,
    'status', 'Approved',
    'supporterId', v_supporter_id
  );

  -- Physical participation remains explicitly distinct from digitally verified identity (never manufactures OTP)
  v_supporter_payload := jsonb_build_object(
    'id', v_supporter_id,
    'campaignId', p_campaign_id,
    'name', v_name,
    'phone', coalesce(v_norm_phone, ''),
    'email', coalesce(v_norm_email, ''),
    'address', coalesce(v_fields ->> 'village', ''),
    'district', coalesce(v_fields ->> 'district', ''),
    'state', coalesce(v_fields ->> 'state', ''),
    'sourceType', 'paper_field_collection',
    'verificationStatus', 'paper_pending_confirmation',
    'otpVerified', false,
    'digitalIdentityVerified', false,
    'paperConsentRecorded', true,
    'consentSource', 'paper_field_collection',
    'smsConsent', coalesce((p_consent ->> 'smsConsent')::boolean, false),
    'whatsappConsent', coalesce((p_consent ->> 'whatsappConsent')::boolean, false),
    'noOngoingCommunications', coalesce((p_consent ->> 'noOngoingCommunications')::boolean, false),
    'collectorUserId', v_row.collector_user_id,
    'collectorAccountId', v_row.collector_account_id,
    'approvedByUserId', v_actor,
    'privateEvidencePath', coalesce(v_sheet.private_storage_path, ''),
    'evidenceBbox', v_row.evidence_bbox,
    'sourceScanItemId', v_review_item_id,
    'createdAt', now()
  );

  -- Stage review item as needs_review first to satisfy voiceup_scan_review_item_integrity & supporter FK
  insert into public.voiceup_scan_review_items (
    review_item_id, workspace_id, campaign_id, upload_fingerprint, source_row_fingerprint,
    status, raw_fields, normalized_name, normalized_email, normalized_phone,
    consent, review_payload, supporter_id, approval_key, version
  ) values (
    v_review_item_id, p_workspace_id, p_campaign_id, v_upload_fp, v_source_row_fp,
    'needs_review', v_fields, v_norm_name, v_norm_email, v_norm_phone,
    coalesce(p_consent, '{}'::jsonb) || jsonb_build_object('paperConsentRecorded', true, 'consentSource', 'paper_field_collection'),
    v_review_payload - 'supporterId' || jsonb_build_object('status', 'Needs Review'),
    null, v_approval_key, 1
  )
  on conflict (review_item_id) do update
    set raw_fields = excluded.raw_fields,
        updated_at = now();

  insert into public.voiceup_scan_supporters (
    supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint,
    supporter_identity_key, normalized_name, normalized_email, normalized_phone,
    raw_fields, supporter_payload
  ) values (
    v_supporter_id, p_workspace_id, p_campaign_id, v_review_item_id, v_source_row_fp,
    v_identity_key, v_norm_name, v_norm_email, v_norm_phone,
    v_fields, v_supporter_payload
  );

  update public.voiceup_scan_review_items
  set status = 'approved',
      review_payload = v_review_payload,
      supporter_id = coalesce(public.voiceup_scan_review_items.supporter_id, v_supporter_id),
      approval_key = v_approval_key,
      updated_at = now()
  where review_item_id = v_review_item_id;

  insert into public.voiceup_scan_approval_ledger (
    approval_key, review_item_id, workspace_id, campaign_id, source_row_fingerprint,
    supporter_id, actor_user_id, duplicate_decision, result_status
  ) values (
    v_approval_key, v_review_item_id, p_workspace_id, p_campaign_id, v_source_row_fp,
    v_supporter_id, v_actor, 'unique_approved', 'approval_completed'
  );

  update public.voiceup_field_collection_rows
  set extracted_fields = v_fields,
      review_status = 'approved',
      failure_reason = null,
      supporter_id = v_supporter_id,
      linked_review_item_id = v_review_item_id,
      reviewed_by = v_actor,
      reviewed_at = clock_timestamp(),
      row_version = row_version + 1,
      updated_at = clock_timestamp()
  where row_id = v_row.row_id;

  update public.voiceup_field_collection_batches b
  set approved_rows = (
        select count(*) from public.voiceup_field_collection_rows r
        where r.batch_id = b.batch_id and r.review_status = 'approved'
      ),
      status = case
        when exists (
          select 1 from public.voiceup_field_collection_rows r
          where r.batch_id = b.batch_id and r.review_status in ('pending', 'needs_review')
        ) then 'partially_approved'
        else 'completed'
      end,
      updated_at = clock_timestamp()
  where b.batch_id = v_row.batch_id;

  insert into public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, source_row_fingerprint, result_code, audit_payload
  ) values (
    v_actor, p_workspace_id, p_campaign_id, v_review_item_id, v_supporter_id,
    v_approval_key, v_source_row_fp, 'approval_completed',
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'action', 'fc.row.approved',
      'actor', v_actor::text,
      'campaignId', p_campaign_id,
      'description', 'Approved physical signature row with paper consent & preserved evidence.',
      'createdAt', now(),
      'metadata', jsonb_build_object('rowId', v_row.row_id, 'batchId', v_row.batch_id, 'supporterId', v_supporter_id)
    )
  );

  return jsonb_build_object(
    'code', 'approval_completed',
    'blocking', false,
    'message', 'Physical signature approved and supporter created without fabricating digital OTP.',
    'rowId', v_row.row_id,
    'supporterId', v_supporter_id,
    'rowVersion', v_row.row_version + 1
  );
end;
$$;

create or replace function public.voiceup_fc_reject_or_correct_row_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_row_id uuid,
  p_expected_version bigint,
  p_action text,
  p_fields jsonb default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_jur_path text[];
  v_row public.voiceup_field_collection_rows%rowtype;
  v_sheet public.voiceup_field_collection_sheets%rowtype;
  v_next_status text;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'canReview')::boolean, false) then
    return jsonb_build_object('code', 'unauthorized', 'blocking', true, 'message', 'Review permission required.');
  end if;
  v_role := v_auth ->> 'operationalRole';
  v_jur_path := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  if p_action not in ('reject', 'correct_and_requeue', 'save_draft') then
    return jsonb_build_object('code', 'validation_failed', 'blocking', true, 'message', 'Invalid row review action.');
  end if;

  if p_action = 'reject' and length(btrim(coalesce(p_reason, ''))) = 0 then
    return jsonb_build_object('code', 'validation_failed', 'blocking', true, 'message', 'Rejection reason is required.');
  end if;

  select * into v_row
  from public.voiceup_field_collection_rows r
  where r.row_id = p_row_id
    and r.workspace_id = p_workspace_id
    and r.campaign_id = p_campaign_id
  for update;

  if not found then
    return jsonb_build_object('code', 'review_item_not_found', 'blocking', true, 'message', 'Row not found.');
  end if;

  if v_role <> 'campaign_admin' and cardinality(v_jur_path) > 0 then
    if cardinality(v_row.jurisdiction_path) = 0
       or not public.voiceup_organise_path_contains(v_jur_path, v_row.jurisdiction_path) then
      return jsonb_build_object('code', 'unauthorized', 'blocking', true, 'message', 'Row is outside your authorized jurisdiction.');
    end if;
  end if;

  select * into v_sheet from public.voiceup_field_collection_sheets where sheet_id = v_row.sheet_id;
  if v_role = 'reviewer' and v_sheet.assigned_reviewer_user_id is not null and v_sheet.assigned_reviewer_user_id <> v_actor then
    return jsonb_build_object('code', 'unauthorized', 'blocking', true, 'message', 'Row is assigned to another reviewer.');
  end if;

  if v_row.review_status = 'approved' then
    return jsonb_build_object('code', 'already_approved', 'blocking', true, 'message', 'Approved rows cannot be overwritten.');
  end if;

  if p_expected_version is not null and v_row.row_version <> p_expected_version then
    return jsonb_build_object('code', 'stale_review_version', 'blocking', true, 'message', 'Row version conflict; refresh queue.');
  end if;

  v_next_status := case
    when p_action = 'reject' then 'rejected'
    when p_action = 'correct_and_requeue' then 'needs_review'
    else v_row.review_status
  end;

  update public.voiceup_field_collection_rows
  set extracted_fields = coalesce(p_fields, extracted_fields),
      review_status = v_next_status,
      failure_reason = case when p_action = 'reject' then btrim(p_reason) when p_action = 'correct_and_requeue' then null else failure_reason end,
      reviewed_by = v_actor,
      reviewed_at = clock_timestamp(),
      row_version = row_version + 1,
      updated_at = clock_timestamp()
  where row_id = v_row.row_id
  returning * into v_row;

  insert into public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, review_item_id, result_code, audit_payload
  ) values (
    v_actor, p_workspace_id, p_campaign_id, 'fcrow-' || v_row.row_id::text, p_action,
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'action', 'fc.row.' || p_action,
      'actor', v_actor::text,
      'campaignId', p_campaign_id,
      'createdAt', now(),
      'metadata', jsonb_build_object('rowId', v_row.row_id, 'reason', p_reason)
    )
  );

  return jsonb_build_object(
    'code', 'updated',
    'blocking', false,
    'rowId', v_row.row_id,
    'reviewStatus', v_row.review_status,
    'rowVersion', v_row.row_version
  );
end;
$$;

-- ============================================================================
-- 4. Operational Management, Allocation, Templates & Summary RPCs
-- ============================================================================
create or replace function public.voiceup_fc_list_review_rows_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_status text default 'needs_review',
  p_cursor_created_at timestamptz default null,
  p_cursor_row_id uuid default null,
  p_limit integer default 25
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_safe_limit integer := greatest(1, least(100, coalesce(p_limit, 25)));
  v_role text;
  v_jur_path text[];
  v_rows jsonb;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'authorized')::boolean, false) then
    raise exception using errcode = '42501', message = coalesce(v_auth ->> 'reason', 'fc_access_denied');
  end if;

  v_role := v_auth ->> 'operationalRole';
  v_jur_path := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into v_rows
  from (
    select jsonb_build_object(
      'rowId', r.row_id,
      'sheetId', r.sheet_id,
      'batchId', r.batch_id,
      'sheetRowIndex', r.sheet_row_index,
      'reportedSerialNumber', r.reported_serial_number,
      'missingBeforeRow', r.missing_before_row,
      'extractedFields', r.extracted_fields,
      'candidateValues', r.candidate_values,
      'fieldConfidences', r.field_confidences,
      'conflictingFields', to_jsonb(r.conflicting_fields),
      'missingFields', to_jsonb(r.missing_fields),
      'evidenceBbox', r.evidence_bbox,
      'consensusConfidence', r.consensus_confidence,
      'reviewStatus', r.review_status,
      'failureReason', r.failure_reason,
      'supporterId', r.supporter_id,
      'rowVersion', r.row_version,
      'createdAt', r.created_at,
      'privateStoragePath', s.private_storage_path,
      'fileSha256', s.file_sha256,
      'byteSize', s.byte_size,
      'sourceFilename', s.source_filename,
      'sourcePageNumber', s.source_page_number,
      'sourcePageCount', s.source_page_count,
      'originalDocumentId', s.original_document_id,
      'originalDocumentSha256', s.original_document_sha256,
      'originalDocumentStoragePath', s.original_document_storage_path
    ) as item
    from public.voiceup_field_collection_rows r
    join public.voiceup_field_collection_sheets s on s.sheet_id = r.sheet_id
    join public.voiceup_field_collection_batches b on b.batch_id = r.batch_id
    where r.workspace_id = p_workspace_id
      and r.campaign_id = p_campaign_id
      and (p_status is null or r.review_status = p_status)
      and (
        v_role = 'campaign_admin'
        or r.collector_user_id = auth.uid()
        or b.assigned_reviewer_user_id = auth.uid()
        or (
          v_role in ('coordinator', 'reviewer')
          and (
            cardinality(v_jur_path) = 0
            or (cardinality(r.jurisdiction_path) > 0 and public.voiceup_organise_path_contains(v_jur_path, r.jurisdiction_path))
          )
        )
      )
      and (
        p_cursor_created_at is null
        or (r.created_at, r.row_id) < (p_cursor_created_at, p_cursor_row_id)
      )
    order by r.created_at desc, r.row_id desc
    limit v_safe_limit
  ) sub;

  return jsonb_build_object(
    'items', v_rows,
    'limit', v_safe_limit,
    'operationalRole', v_role
  );
end;
$$;

create or replace function public.voiceup_fc_allocate_work_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_batch_id uuid,
  p_assigned_reviewer_user_id uuid default null,
  p_assigned_collector_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_jur_path text[];
  v_batch public.voiceup_field_collection_batches%rowtype;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'canAssign')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_assignment_forbidden';
  end if;
  v_role := v_auth ->> 'operationalRole';
  v_jur_path := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  select * into v_batch
  from public.voiceup_field_collection_batches b
  where b.batch_id = p_batch_id
    and b.workspace_id = p_workspace_id
    and b.campaign_id = p_campaign_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'fc_batch_not_found';
  end if;

  if v_role <> 'campaign_admin' and cardinality(v_jur_path) > 0 then
    if cardinality(v_batch.jurisdiction_path) = 0
       or not public.voiceup_organise_path_contains(v_jur_path, v_batch.jurisdiction_path) then
      raise exception using errcode = '42501', message = 'fc_cross_jurisdiction_assignment_forbidden';
    end if;
  end if;

  update public.voiceup_field_collection_batches
  set assigned_reviewer_user_id = coalesce(p_assigned_reviewer_user_id, assigned_reviewer_user_id),
      assigned_collector_user_id = coalesce(p_assigned_collector_user_id, assigned_collector_user_id),
      updated_at = clock_timestamp()
  where batch_id = p_batch_id
  returning * into v_batch;

  if p_assigned_reviewer_user_id is not null then
    update public.voiceup_field_collection_sheets
    set assigned_reviewer_user_id = p_assigned_reviewer_user_id,
        updated_at = clock_timestamp()
    where batch_id = p_batch_id
      and workspace_id = p_workspace_id
      and campaign_id = p_campaign_id;
  end if;

  insert into public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, result_code, audit_payload
  ) values (
    v_actor, p_workspace_id, p_campaign_id, 'work_reallocated',
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'action', 'fc.work.reallocated',
      'actor', v_actor::text,
      'campaignId', p_campaign_id,
      'createdAt', now(),
      'metadata', jsonb_build_object(
        'batchId', p_batch_id,
        'assignedReviewerUserId', p_assigned_reviewer_user_id,
        'assignedCollectorUserId', p_assigned_collector_user_id
      )
    )
  );

  return to_jsonb(v_batch);
end;
$$;

create or replace function public.voiceup_fc_operational_summary_v1(
  p_workspace_id text,
  p_campaign_id text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_role text;
  v_jur_path text[];
  v_summary jsonb;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'authorized')::boolean, false) then
    raise exception using errcode = '42501', message = coalesce(v_auth ->> 'reason', 'fc_access_denied');
  end if;
  v_role := v_auth ->> 'operationalRole';
  v_jur_path := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  with scoped_rows as (
    select r.*
    from public.voiceup_field_collection_rows r
    where r.workspace_id = p_workspace_id
      and r.campaign_id = p_campaign_id
      and (
        v_role = 'campaign_admin'
        or r.collector_user_id = auth.uid()
        or (
          v_role in ('coordinator', 'reviewer')
          and (cardinality(v_jur_path) = 0 or public.voiceup_organise_path_contains(v_jur_path, r.jurisdiction_path))
        )
      )
  )
  select jsonb_build_object(
    'totalRows', count(*),
    'pendingReviewRows', count(*) filter (where review_status in ('pending', 'needs_review')),
    'approvedRows', count(*) filter (where review_status = 'approved'),
    'rejectedRows', count(*) filter (where review_status = 'rejected'),
    'duplicateBlockedRows', count(*) filter (where review_status = 'duplicate_blocked'),
    'failedRows', count(*) filter (where review_status = 'failed'),
    'todayProcessedRows', count(*) filter (where created_at >= date_trunc('day', now()))
  ) into v_summary
  from scoped_rows;

  return v_summary;
end;
$$;

-- All-or-nothing atomic batch approval RPC (zero partial batch approvals)
create or replace function public.voiceup_fc_approve_batch_atomic_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_item jsonb;
  v_res jsonb;
  v_outcomes jsonb := '[]'::jsonb;
  v_approved integer := 0;
  v_already integer := 0;
  v_failed_code text;
  v_failed_msg text;
  v_failed_row text;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('code', 'validation_failed', 'blocking', true, 'message', 'Batch items array is required.');
  end if;

  begin
    for v_item in select value from jsonb_array_elements(p_items) value loop
      v_res := public.voiceup_fc_approve_row_v1(
        p_workspace_id,
        p_campaign_id,
        (v_item ->> 'rowId')::uuid,
        nullif(v_item ->> 'expectedVersion', '')::bigint,
        v_item -> 'fields',
        coalesce(v_item -> 'consent', '{}'::jsonb)
      );
      if coalesce((v_res ->> 'blocking')::boolean, false) then
        v_failed_code := coalesce(v_res ->> 'code', 'batch_item_failed');
        v_failed_msg := coalesce(v_res ->> 'message', 'Batch item failed validation or duplicate check.');
        v_failed_row := coalesce(v_res ->> 'rowId', '');
        raise exception using errcode = 'P0001', message = v_failed_code || ':' || v_failed_msg;
      end if;
      v_outcomes := v_outcomes || jsonb_build_array(v_res);
      if (v_res ->> 'code') = 'approval_already_completed' then
        v_already := v_already + 1;
      else
        v_approved := v_approved + 1;
      end if;
    end loop;
  exception
    when others then
      -- PL/pgSQL subtransaction automatically rolled back every row inserted/updated inside the inner BEGIN block
      return jsonb_build_object(
        'code', coalesce(v_failed_code, 'batch_rolled_back'),
        'blocking', true,
        'rolledBack', true,
        'failedRowId', v_failed_row,
        'message', coalesce(v_failed_msg, sqlerrm),
        'approved', 0,
        'alreadyApproved', 0,
        'outcomes', '[]'::jsonb
      );
  end;

  return jsonb_build_object(
    'code', 'batch_approval_completed',
    'blocking', false,
    'rolledBack', false,
    'approved', v_approved,
    'alreadyApproved', v_already,
    'outcomes', v_outcomes
  );
end;
$$;

-- Shared internal core for complete row persistence reconciliation (never granted directly to client roles).
create or replace function public.voiceup_fc_apply_rows_core_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_batch_id uuid,
  p_sheet_id uuid,
  p_job_id uuid,
  p_worker_id text,
  p_actor_user_id uuid,
  p_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_sheet public.voiceup_field_collection_sheets%rowtype;
  v_batch public.voiceup_field_collection_batches%rowtype;
  v_target_collector uuid;
  v_target_account uuid;
  v_target_jur text[];
  v_item jsonb;
  v_idx integer := 0;
  v_row_index integer;
  v_seen_indexes integer[] := '{}'::integer[];
  v_reconciled_indexes integer[] := '{}'::integer[];
  v_was_inserted boolean;
  v_existing_status text;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_preserved_immutable integer := 0;
  v_conflicts integer := 0;
  v_zero_row boolean := false;
  v_expected_unique integer := 0;
  v_reconciled integer := 0;
  v_complete boolean := false;
  v_attempt_id uuid;
begin
  select s.* into v_sheet
  from public.voiceup_field_collection_sheets s
  where s.sheet_id = p_sheet_id
    and s.batch_id = p_batch_id
    and s.workspace_id = p_workspace_id
    and s.campaign_id = p_campaign_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'fc_sheet_not_found';
  end if;

  select b.* into v_batch
  from public.voiceup_field_collection_batches b
  where b.batch_id = p_batch_id
    and b.workspace_id = p_workspace_id
    and b.campaign_id = p_campaign_id;

  v_target_collector := coalesce(v_sheet.collector_user_id, v_batch.collector_user_id);
  v_target_account := v_batch.collector_account_id;
  v_target_jur := coalesce(nullif(v_sheet.jurisdiction_path, '{}'::text[]), v_batch.jurisdiction_path, '{}'::text[]);

  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    v_zero_row := true;
    v_expected_unique := 0;

    insert into public.voiceup_field_collection_rows (
      sheet_id, batch_id, workspace_id, campaign_id, collector_user_id, collector_account_id,
      jurisdiction_id, jurisdiction_path, sheet_row_index, extracted_fields, missing_fields,
      consensus_confidence, review_status, failure_reason, idempotency_key
    ) values (
      p_sheet_id, p_batch_id, p_workspace_id, p_campaign_id, v_target_collector, v_target_account,
      v_batch.jurisdiction_id, v_target_jur, 1, '{}'::jsonb, array['name', 'mobile', 'village', 'district', 'state'],
      0, 'needs_review', 'zero_rows_extracted_manual_required', p_sheet_id::text || ':row:1'
    )
    on conflict (sheet_id, sheet_row_index) do update
      set failure_reason = 'zero_rows_extracted_manual_required',
          updated_at = clock_timestamp()
      where public.voiceup_field_collection_rows.review_status in ('pending', 'needs_review', 'failed')
    returning (xmax = 0) into v_was_inserted;

    if found then
      if v_was_inserted then
        v_inserted := 1;
      else
        v_updated := 1;
      end if;
    else
      select r.review_status into v_existing_status
      from public.voiceup_field_collection_rows r
      where r.sheet_id = p_sheet_id and r.sheet_row_index = 1;
      if v_existing_status in ('approved', 'rejected', 'duplicate_blocked') then
        v_preserved_immutable := 1;
      else
        v_conflicts := 1;
      end if;
    end if;

    v_complete := (v_conflicts = 0);

    update public.voiceup_field_collection_sheets
    set ocr_status = 'needs_review',
        last_error = 'OCR extracted 0 rows; original evidence retained for manual transcription or retry.',
        updated_at = clock_timestamp()
    where sheet_id = p_sheet_id;
  else
    for v_item in select value from jsonb_array_elements(p_rows) value loop
      v_idx := v_idx + 1;
      v_row_index := coalesce(nullif(v_item ->> 'sheetRowIndex', '')::integer, v_idx);
      if v_row_index < 1 then
        raise exception using errcode = '22023', message = 'fc_invalid_row_index';
      end if;
      if v_row_index = any(v_seen_indexes) then
        raise exception using errcode = '22023', message = 'fc_duplicate_row_index_in_payload';
      end if;
      v_seen_indexes := array_append(v_seen_indexes, v_row_index);
    end loop;

    v_expected_unique := cardinality(v_seen_indexes);
    v_idx := 0;

    for v_item in select value from jsonb_array_elements(p_rows) value loop
      v_idx := v_idx + 1;
      v_row_index := coalesce(nullif(v_item ->> 'sheetRowIndex', '')::integer, v_idx);
      v_was_inserted := null;

      insert into public.voiceup_field_collection_rows (
        sheet_id, batch_id, workspace_id, campaign_id, collector_user_id, collector_account_id,
        jurisdiction_id, jurisdiction_path, sheet_row_index, reported_serial_number, missing_before_row,
        extracted_fields, candidate_values, field_confidences, conflicting_fields, missing_fields,
        evidence_bbox, consensus_confidence, review_status, idempotency_key
      ) values (
        p_sheet_id,
        p_batch_id,
        p_workspace_id,
        p_campaign_id,
        v_target_collector,
        v_target_account,
        v_batch.jurisdiction_id,
        v_target_jur,
        v_row_index,
        nullif(v_item ->> 'reportedSerialNumber', '')::integer,
        coalesce((v_item ->> 'missingBeforeRow')::boolean, false),
        coalesce(v_item -> 'extractedFields', '{}'::jsonb),
        coalesce(v_item -> 'candidateValues', '{}'::jsonb),
        coalesce(v_item -> 'fieldConfidences', '{}'::jsonb),
        array(select jsonb_array_elements_text(coalesce(v_item -> 'conflictingFields', '[]'::jsonb))),
        array(select jsonb_array_elements_text(coalesce(v_item -> 'missingFields', '[]'::jsonb))),
        v_item -> 'evidenceBbox',
        least(1, greatest(0, coalesce((v_item ->> 'consensusConfidence')::numeric, 0))),
        'needs_review',
        coalesce(nullif(v_item ->> 'idempotencyKey', ''), p_sheet_id::text || ':row:' || v_row_index::text)
      )
      on conflict (sheet_id, sheet_row_index) do update
        set reported_serial_number = excluded.reported_serial_number,
            missing_before_row = excluded.missing_before_row,
            extracted_fields = excluded.extracted_fields,
            candidate_values = excluded.candidate_values,
            field_confidences = excluded.field_confidences,
            conflicting_fields = excluded.conflicting_fields,
            missing_fields = excluded.missing_fields,
            evidence_bbox = excluded.evidence_bbox,
            consensus_confidence = excluded.consensus_confidence,
            failure_reason = null,
            updated_at = clock_timestamp()
        where public.voiceup_field_collection_rows.review_status in ('pending', 'needs_review', 'failed')
      returning (xmax = 0) into v_was_inserted;

      if found then
        if v_was_inserted then
          v_inserted := v_inserted + 1;
        else
          v_updated := v_updated + 1;
        end if;
        v_reconciled_indexes := array_append(v_reconciled_indexes, v_row_index);
      else
        select r.review_status into v_existing_status
        from public.voiceup_field_collection_rows r
        where r.sheet_id = p_sheet_id and r.sheet_row_index = v_row_index;

        if v_existing_status in ('approved', 'rejected', 'duplicate_blocked') then
          v_preserved_immutable := v_preserved_immutable + 1;
          v_reconciled_indexes := array_append(v_reconciled_indexes, v_row_index);
        else
          v_conflicts := v_conflicts + 1;
        end if;
      end if;
    end loop;

    v_reconciled := v_inserted + v_updated + v_preserved_immutable;
    v_complete := (v_conflicts = 0 and v_reconciled = v_expected_unique);

    if not v_complete then
      raise exception using errcode = 'P0001', message = 'fc_incomplete_row_reconciliation';
    end if;

    update public.voiceup_field_collection_sheets
    set ocr_status = 'consensus_ready',
        last_error = null,
        updated_at = clock_timestamp()
    where sheet_id = p_sheet_id;
  end if;

  insert into public.voiceup_field_collection_persistence_attempts (
    workspace_id, campaign_id, sheet_id, job_id, worker_id, expected_unique_rows, expected_row_indexes,
    inserted_count, updated_count, preserved_immutable_count, conflict_count,
    reconciled_count, zero_rows_routed_to_manual, complete_reconciliation, actor_user_id
  ) values (
    p_workspace_id, p_campaign_id, p_sheet_id, p_job_id, p_worker_id, v_expected_unique, coalesce(v_reconciled_indexes, '{}'::integer[]),
    v_inserted, v_updated, v_preserved_immutable, v_conflicts,
    case when v_zero_row then 0 else v_inserted + v_updated + v_preserved_immutable end,
    v_zero_row, v_complete, p_actor_user_id
  )
  returning attempt_id into v_attempt_id;

  update public.voiceup_field_collection_sheets
  set last_persistence_attempt_id = v_attempt_id,
      last_expected_row_count = v_expected_unique,
      last_zero_rows_manual = v_zero_row,
      updated_at = clock_timestamp()
  where sheet_id = p_sheet_id;

  update public.voiceup_field_collection_batches b
  set total_rows = (select count(*) from public.voiceup_field_collection_rows r where r.batch_id = b.batch_id),
      processed_sheets = (select count(*) from public.voiceup_field_collection_sheets s where s.batch_id = b.batch_id and s.ocr_status in ('ocr_complete', 'consensus_ready')),
      status = 'ready_for_review',
      updated_at = clock_timestamp()
  where b.batch_id = p_batch_id;

  return jsonb_build_object(
    'savedCount', v_inserted + v_updated,
    'expectedUniqueRowCount', v_expected_unique,
    'insertedCount', v_inserted,
    'updatedCount', v_updated,
    'preservedImmutableCount', v_preserved_immutable,
    'conflictCount', v_conflicts,
    'failedCount', v_conflicts,
    'missingRowIndexes', '[]'::jsonb,
    'reconciledRowIndexes', to_jsonb(coalesce(v_reconciled_indexes, '{}'::integer[])),
    'persistenceAttemptId', v_attempt_id,
    'completeReconciliation', v_complete,
    'zeroRowsRoutedToManual', v_zero_row
  );
end;
$$;

-- FC-R01 & FC-R03: Idempotent row upsert enforcing target-sheet ownership, assignment,
-- authoritative jurisdiction/collector provenance, strict duplicate index detection, and exact reconciliation counts.
create or replace function public.voiceup_fc_upsert_sheet_rows_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_batch_id uuid,
  p_sheet_id uuid,
  p_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_actor_jur text[];
  v_sheet public.voiceup_field_collection_sheets%rowtype;
  v_batch public.voiceup_field_collection_batches%rowtype;
  v_target_collector uuid;
  v_target_reviewer uuid;
  v_target_jur text[];
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'authorized')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_row_write_forbidden';
  end if;

  v_role := coalesce(v_auth ->> 'operationalRole', 'none');
  if v_role not in ('campaign_admin', 'coordinator', 'reviewer', 'collector', 'volunteer')
     or (not coalesce((v_auth ->> 'canCapture')::boolean, false) and not coalesce((v_auth ->> 'canReview')::boolean, false)) then
    raise exception using errcode = '42501', message = 'fc_row_write_forbidden';
  end if;

  select s.* into v_sheet
  from public.voiceup_field_collection_sheets s
  where s.sheet_id = p_sheet_id
    and s.batch_id = p_batch_id
    and s.workspace_id = p_workspace_id
    and s.campaign_id = p_campaign_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'fc_sheet_not_found';
  end if;

  select b.* into v_batch
  from public.voiceup_field_collection_batches b
  where b.batch_id = p_batch_id
    and b.workspace_id = p_workspace_id
    and b.campaign_id = p_campaign_id;

  v_target_collector := coalesce(v_sheet.collector_user_id, v_batch.collector_user_id);
  v_target_reviewer := coalesce(v_sheet.assigned_reviewer_user_id, v_batch.assigned_reviewer_user_id);
  v_target_jur := coalesce(nullif(v_sheet.jurisdiction_path, '{}'::text[]), v_batch.jurisdiction_path, '{}'::text[]);
  v_actor_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  if v_role in ('collector', 'volunteer') and v_target_collector is distinct from v_actor then
    raise exception using errcode = '42501', message = 'fc_cross_collector_write_forbidden';
  end if;

  if v_role = 'reviewer' and v_target_reviewer is not null and v_target_reviewer is distinct from v_actor then
    raise exception using errcode = '42501', message = 'fc_reviewer_assignment_mismatch';
  end if;

  if v_role <> 'campaign_admin' and coalesce(cardinality(v_actor_jur), 0) > 0 then
    if coalesce(cardinality(v_target_jur), 0) = 0
       or not public.voiceup_organise_path_contains(v_actor_jur, v_target_jur) then
      raise exception using errcode = '42501', message = 'fc_cross_jurisdiction_write_forbidden';
    end if;
  end if;

  return public.voiceup_fc_apply_rows_core_v1(
    p_workspace_id,
    p_campaign_id,
    p_batch_id,
    p_sheet_id,
    null,
    null,
    v_actor,
    p_rows
  );
end;
$$;

-- FC-R06: Service-role only durable persistence entry point for background/cron workers running outside browser sessions.
create or replace function public.voiceup_fc_service_persist_job_rows_v1(
  p_job_id uuid,
  p_worker_id text,
  p_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_job public.voiceup_field_collection_jobs%rowtype;
begin
  select * into v_job
  from public.voiceup_field_collection_jobs j
  where j.job_id = p_job_id
    and j.status = 'leased'
    and j.lease_owner = p_worker_id
    and j.leased_until is not null
    and j.leased_until > clock_timestamp()
  for update;

  if not found or v_job.sheet_id is null or v_job.batch_id is null then
    raise exception using errcode = 'P0001', message = 'fc_job_lease_lost_or_expired';
  end if;

  return public.voiceup_fc_apply_rows_core_v1(
    v_job.workspace_id,
    v_job.campaign_id,
    v_job.batch_id,
    v_job.sheet_id,
    v_job.job_id,
    p_worker_id,
    null,
    p_rows
  );
end;
$$;

revoke all on function
  public.voiceup_fc_apply_rows_core_v1(text, text, uuid, uuid, uuid, text, uuid, jsonb),
  public.voiceup_fc_register_source_document_v1(text, text, uuid, text, text, bigint, integer, text, jsonb),
  public.voiceup_fc_confirm_source_document_upload_v1(text, text, uuid),
  public.voiceup_fc_register_sheet_v1(text, text, uuid, text, text, integer, text, bigint, text, jsonb),
  public.voiceup_fc_reap_expired_leases_v1(text, text, integer),
  public.voiceup_fc_queue_backpressure_status_v1(text, text),
  public.voiceup_fc_dequeue_campaign_jobs_v1(text, text, text, text, integer, integer),
  public.voiceup_fc_heartbeat_job_v1(uuid, text, integer),
  public.voiceup_fc_complete_job_v1(uuid, text, jsonb),
  public.voiceup_fc_fail_job_v1(uuid, text, text, integer),
  public.voiceup_fc_upsert_sheet_rows_v1(text, text, uuid, uuid, jsonb),
  public.voiceup_fc_service_persist_job_rows_v1(uuid, text, jsonb),
  public.voiceup_fc_approve_row_v1(text, text, uuid, bigint, jsonb, jsonb),
  public.voiceup_fc_approve_batch_atomic_v1(text, text, jsonb),
  public.voiceup_fc_reject_or_correct_row_v1(text, text, uuid, bigint, text, jsonb, text),
  public.voiceup_fc_allocate_work_v1(text, text, uuid, uuid, uuid),
  public.voiceup_fc_operational_summary_v1(text, text)
  from public, anon;

revoke all on function
  public.voiceup_fc_apply_rows_core_v1(text, text, uuid, uuid, uuid, text, uuid, jsonb),
  public.voiceup_fc_service_persist_job_rows_v1(uuid, text, jsonb)
  from authenticated;

grant execute on function
  public.voiceup_fc_reap_expired_leases_v1(text, text, integer),
  public.voiceup_fc_queue_backpressure_status_v1(text, text),
  public.voiceup_fc_dequeue_campaign_jobs_v1(text, text, text, text, integer, integer),
  public.voiceup_fc_heartbeat_job_v1(uuid, text, integer),
  public.voiceup_fc_complete_job_v1(uuid, text, jsonb),
  public.voiceup_fc_fail_job_v1(uuid, text, text, integer),
  public.voiceup_fc_service_persist_job_rows_v1(uuid, text, jsonb)
  to service_role;

grant execute on function
  public.voiceup_fc_register_source_document_v1(text, text, uuid, text, text, bigint, integer, text, jsonb),
  public.voiceup_fc_confirm_source_document_upload_v1(text, text, uuid),
  public.voiceup_fc_register_sheet_v1(text, text, uuid, text, text, integer, text, bigint, text, jsonb),
  public.voiceup_fc_queue_backpressure_status_v1(text, text),
  public.voiceup_fc_upsert_sheet_rows_v1(text, text, uuid, uuid, jsonb),
  public.voiceup_fc_approve_row_v1(text, text, uuid, bigint, jsonb, jsonb),
  public.voiceup_fc_approve_batch_atomic_v1(text, text, jsonb),
  public.voiceup_fc_reject_or_correct_row_v1(text, text, uuid, bigint, text, jsonb, text),
  public.voiceup_fc_allocate_work_v1(text, text, uuid, uuid, uuid),
  public.voiceup_fc_operational_summary_v1(text, text)
  to authenticated;

create index if not exists voiceup_fc_jobs_campaign_dequeue_idx
  on public.voiceup_field_collection_jobs (workspace_id, campaign_id, job_kind, priority asc, available_at asc, created_at asc)
  where status in ('queued', 'retry_scheduled');

commit;
