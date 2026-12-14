-- VoiceUp Field Collection FC15–FC20: 100M-Scale Paginated Batches/Sheets/Rows,
-- Durable Processing Queue, SHA-256 Evidence Deduplication & Direct Coordinator/Collector Portal RPCs.
-- Strictly additive forward migration. NOT EXECUTED automatically; requires explicit migration authorization.
begin;

-- ============================================================================
-- 1. Normalized, Keyset-Indexed Tables Decoupled From voiceup_workspaces.data
-- ============================================================================
create table if not exists public.voiceup_field_collection_batches (
  batch_id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  collector_user_id uuid references auth.users(id) on delete set null,
  collector_account_id uuid references public.voiceup_accounts(account_id) on delete set null,
  coordinator_id uuid,
  jurisdiction_id text,
  jurisdiction_path text[] not null default '{}'::text[],
  location_reference jsonb,
  capture_source text not null default 'mixed'
    check (capture_source in ('camera', 'upload', 'pdf', 'manual', 'mixed')),
  status text not null default 'draft'
    check (status in ('draft', 'uploading', 'queued', 'processing', 'ready_for_review', 'partially_approved', 'completed', 'failed')),
  total_sheets integer not null default 0 check (total_sheets >= 0),
  processed_sheets integer not null default 0 check (processed_sheets >= 0),
  total_rows integer not null default 0 check (total_rows >= 0),
  approved_rows integer not null default 0 check (approved_rows >= 0),
  failed_rows integer not null default 0 check (failed_rows >= 0),
  client_batch_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists voiceup_fc_batches_client_key_uq
  on public.voiceup_field_collection_batches (workspace_id, campaign_id, collector_user_id, client_batch_key)
  where client_batch_key is not null;

create index if not exists voiceup_fc_batches_collector_cursor_idx
  on public.voiceup_field_collection_batches (workspace_id, campaign_id, collector_user_id, updated_at desc, batch_id desc);

create index if not exists voiceup_fc_batches_status_cursor_idx
  on public.voiceup_field_collection_batches (workspace_id, campaign_id, status, updated_at desc, batch_id desc);

create table if not exists public.voiceup_field_collection_sheets (
  sheet_id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.voiceup_field_collection_batches(batch_id) on delete cascade,
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  collector_user_id uuid references auth.users(id) on delete set null,
  source_kind text not null check (source_kind in ('camera', 'upload', 'pdf_page')),
  source_filename text not null,
  source_page_number integer not null default 1 check (source_page_number >= 1),
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  byte_size bigint not null check (byte_size > 0 and byte_size <= 52428800),
  private_storage_bucket text not null default 'campaign-private'
    check (private_storage_bucket = 'campaign-private'),
  private_storage_path text not null
    check (private_storage_path !~* '^data:' and length(btrim(private_storage_path)) > 0),
  image_width integer check (image_width is null or image_width > 0),
  image_height integer check (image_height is null or image_height > 0),
  quality_score numeric(5,2) not null default 0 check (quality_score >= 0 and quality_score <= 100),
  quality_status text not null default 'pending'
    check (quality_status in ('pending', 'acceptable', 'warn_blur', 'warn_glare', 'warn_skew', 'warn_framing', 'rejected_retake')),
  blur_score numeric(8,4),
  glare_ratio numeric(6,4),
  skew_degrees numeric(6,2),
  ocr_status text not null default 'queued'
    check (ocr_status in ('queued', 'processing', 'ocr_complete', 'consensus_ready', 'needs_review', 'failed')),
  ocr_provider text,
  ocr_attempts integer not null default 0 check (ocr_attempts >= 0),
  last_error text,
  next_retry_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists voiceup_fc_sheets_campaign_sha256_uq
  on public.voiceup_field_collection_sheets (workspace_id, campaign_id, file_sha256);

create index if not exists voiceup_fc_sheets_batch_page_idx
  on public.voiceup_field_collection_sheets (batch_id, created_at asc, source_page_number asc, sheet_id asc);

create index if not exists voiceup_fc_sheets_ocr_queue_idx
  on public.voiceup_field_collection_sheets (workspace_id, campaign_id, ocr_status, next_retry_at, created_at asc);

create table if not exists public.voiceup_field_collection_rows (
  row_id uuid primary key default gen_random_uuid(),
  sheet_id uuid not null references public.voiceup_field_collection_sheets(sheet_id) on delete cascade,
  batch_id uuid not null references public.voiceup_field_collection_batches(batch_id) on delete cascade,
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  collector_user_id uuid references auth.users(id) on delete set null,
  collector_account_id uuid references public.voiceup_accounts(account_id) on delete set null,
  jurisdiction_id text,
  jurisdiction_path text[] not null default '{}'::text[],
  sheet_row_index integer not null check (sheet_row_index >= 1),
  reported_serial_number integer,
  missing_before_row boolean not null default false,
  extracted_fields jsonb not null default '{}'::jsonb,
  candidate_values jsonb not null default '{}'::jsonb,
  field_confidences jsonb not null default '{}'::jsonb,
  conflicting_fields text[] not null default '{}'::text[],
  missing_fields text[] not null default '{}'::text[],
  evidence_bbox jsonb,
  consensus_confidence numeric(5,4) not null default 0 check (consensus_confidence >= 0 and consensus_confidence <= 1),
  review_status text not null default 'needs_review'
    check (review_status in ('pending', 'needs_review', 'approved', 'rejected', 'duplicate_blocked', 'failed')),
  failure_reason text,
  supporter_id text,
  linked_review_item_id text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  row_version bigint not null default 1 check (row_version >= 1),
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (sheet_id, sheet_row_index)
);

create index if not exists voiceup_fc_rows_review_keyset_idx
  on public.voiceup_field_collection_rows (workspace_id, campaign_id, review_status, created_at desc, row_id desc);

create index if not exists voiceup_fc_rows_collector_keyset_idx
  on public.voiceup_field_collection_rows (workspace_id, campaign_id, collector_user_id, created_at desc, row_id desc);

create unique index if not exists voiceup_fc_rows_idempotency_uq
  on public.voiceup_field_collection_rows (workspace_id, campaign_id, idempotency_key)
  where idempotency_key is not null;

create table if not exists public.voiceup_field_collection_jobs (
  job_id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  batch_id uuid references public.voiceup_field_collection_batches(batch_id) on delete cascade,
  sheet_id uuid references public.voiceup_field_collection_sheets(sheet_id) on delete cascade,
  job_kind text not null check (job_kind in ('ocr_extract', 'consensus_reconcile', 'batch_approve', 'notification_dispatch')),
  status text not null default 'queued'
    check (status in ('queued', 'leased', 'succeeded', 'retry_scheduled', 'dead_letter')),
  priority integer not null default 100,
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  lease_owner text,
  leased_until timestamptz,
  available_at timestamptz not null default now(),
  last_error text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists voiceup_fc_jobs_dequeue_idx
  on public.voiceup_field_collection_jobs (status, available_at asc, priority asc, created_at asc)
  where status in ('queued', 'retry_scheduled');

create index if not exists voiceup_fc_jobs_campaign_status_idx
  on public.voiceup_field_collection_jobs (workspace_id, campaign_id, status, updated_at desc);

-- ============================================================================
-- 2. Strict Force-RLS & Direct Collector/Coordinator Operational Authorization
-- ============================================================================
alter table public.voiceup_field_collection_batches enable row level security;
alter table public.voiceup_field_collection_batches force row level security;
alter table public.voiceup_field_collection_sheets enable row level security;
alter table public.voiceup_field_collection_sheets force row level security;
alter table public.voiceup_field_collection_rows enable row level security;
alter table public.voiceup_field_collection_rows force row level security;
alter table public.voiceup_field_collection_jobs enable row level security;
alter table public.voiceup_field_collection_jobs force row level security;

revoke all on
  public.voiceup_field_collection_batches,
  public.voiceup_field_collection_sheets,
  public.voiceup_field_collection_rows,
  public.voiceup_field_collection_jobs
  from public, anon, authenticated;

-- Derive caller's server-authoritative operational Field Collection capabilities
-- WITHOUT requiring Campaign Admin membership or Campaign Admin shell.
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
  v_coord_id uuid;
  v_coord_role text;
  v_is_workspace_admin boolean := false;
  v_is_campaign_admin boolean := false;
  v_is_coordinator boolean := false;
  v_is_collector boolean := false;
  v_can_capture boolean := false;
  v_can_review boolean := false;
  v_can_approve boolean := false;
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
    order by case when a.role_id = 'coordinator' then 1 else 2 end
    limit 1;
  end if;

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

  v_is_coordinator := (v_organise_role = 'coordinator') or (v_coord_id is not null and coalesce(v_coord_role, '') <> 'volunteer');
  v_is_collector := (v_organise_role = 'volunteer') or (v_coord_id is not null);

  if v_is_workspace_admin then
    v_effective_role := 'campaign_admin';
    v_can_capture := true;
    v_can_review := true;
    v_can_approve := true;
  elsif v_is_campaign_admin then
    v_effective_role := 'campaign_admin';
    v_can_capture := true;
    v_can_review := true;
    v_can_approve := true;
  elsif v_is_coordinator then
    v_effective_role := 'coordinator';
    v_can_capture := true;
    v_can_review := true;
    v_can_approve := public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id);
    v_jurisdiction_path := coalesce(v_organise_path, '{}'::text[]);
  elsif v_is_collector then
    v_effective_role := 'collector';
    v_can_capture := true;
    v_can_review := false;
    v_can_approve := false;
    v_jurisdiction_path := coalesce(v_organise_path, '{}'::text[]);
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
    'jurisdictionScoped', (v_effective_role in ('coordinator', 'collector')),
    'jurisdictionPath', to_jsonb(v_jurisdiction_path)
  );
end;
$$;

create policy "fc_batches_actor_read"
on public.voiceup_field_collection_batches
for select
to authenticated
using (
  coalesce((public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'authorized')::boolean, false)
  and (
    (public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'operationalRole') = 'campaign_admin'
    or collector_user_id = auth.uid()
    or (
      (public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'operationalRole') = 'coordinator'
      and cardinality(jurisdiction_path) > 0
      and public.voiceup_organise_path_contains(
        array(select jsonb_array_elements_text(public.voiceup_fc_actor_authorization(workspace_id, campaign_id) -> 'jurisdictionPath')),
        jurisdiction_path
      )
    )
  )
);

create policy "fc_sheets_actor_read"
on public.voiceup_field_collection_sheets
for select
to authenticated
using (
  exists (
    select 1 from public.voiceup_field_collection_batches b
    where b.batch_id = voiceup_field_collection_sheets.batch_id
      and coalesce((public.voiceup_fc_actor_authorization(b.workspace_id, b.campaign_id) ->> 'authorized')::boolean, false)
      and (
        (public.voiceup_fc_actor_authorization(b.workspace_id, b.campaign_id) ->> 'operationalRole') = 'campaign_admin'
        or b.collector_user_id = auth.uid()
        or (
          (public.voiceup_fc_actor_authorization(b.workspace_id, b.campaign_id) ->> 'operationalRole') = 'coordinator'
          and cardinality(b.jurisdiction_path) > 0
          and public.voiceup_organise_path_contains(
            array(select jsonb_array_elements_text(public.voiceup_fc_actor_authorization(b.workspace_id, b.campaign_id) -> 'jurisdictionPath')),
            b.jurisdiction_path
          )
        )
      )
  )
);

create policy "fc_rows_actor_read"
on public.voiceup_field_collection_rows
for select
to authenticated
using (
  coalesce((public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'authorized')::boolean, false)
  and (
    (public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'operationalRole') = 'campaign_admin'
    or collector_user_id = auth.uid()
    or (
      (public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'operationalRole') = 'coordinator'
      and cardinality(jurisdiction_path) > 0
      and public.voiceup_organise_path_contains(
        array(select jsonb_array_elements_text(public.voiceup_fc_actor_authorization(workspace_id, campaign_id) -> 'jurisdictionPath')),
        jurisdiction_path
      )
    )
  )
);

-- ============================================================================
-- 3. Scoped Paginated Portal RPCs (FC-A / FC15–FC19)
-- ============================================================================
create or replace function public.voiceup_fc_create_or_resume_batch_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_capture_source text default 'mixed',
  p_client_batch_key text default null,
  p_location_reference jsonb default null
)
returns public.voiceup_field_collection_batches
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_batch public.voiceup_field_collection_batches%rowtype;
  v_jur_path text[];
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'canCapture')::boolean, false) then
    raise exception using errcode = '42501', message = coalesce(v_auth ->> 'reason', 'fc_capture_forbidden');
  end if;

  if nullif(btrim(coalesce(p_client_batch_key, '')), '') is not null then
    select * into v_batch
    from public.voiceup_field_collection_batches b
    where b.workspace_id = p_workspace_id
      and b.campaign_id = p_campaign_id
      and b.collector_user_id = (v_auth ->> 'actorUserId')::uuid
      and b.client_batch_key = p_client_batch_key
    limit 1;
    if found then
      return v_batch;
    end if;
  end if;

  v_jur_path := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  insert into public.voiceup_field_collection_batches (
    workspace_id, campaign_id, collector_user_id, collector_account_id,
    coordinator_id, jurisdiction_path, location_reference, capture_source, client_batch_key
  ) values (
    p_workspace_id,
    p_campaign_id,
    (v_auth ->> 'actorUserId')::uuid,
    nullif(v_auth ->> 'accountId', '')::uuid,
    nullif(v_auth ->> 'coordinatorId', '')::uuid,
    coalesce(v_jur_path, '{}'::text[]),
    p_location_reference,
    case when p_capture_source in ('camera', 'upload', 'pdf', 'manual', 'mixed') then p_capture_source else 'mixed' end,
    nullif(btrim(coalesce(p_client_batch_key, '')), '')
  )
  returning * into v_batch;

  return v_batch;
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

  if v_batch.collector_user_id <> auth.uid() and (v_auth ->> 'operationalRole') <> 'campaign_admin' then
    raise exception using errcode = '42501', message = 'fc_batch_ownership_mismatch';
  end if;

  -- Backpressure guard for high-volume 100M ingestion bursts
  select count(*) into v_active_queue_depth
  from public.voiceup_field_collection_jobs j
  where j.workspace_id = p_workspace_id
    and j.campaign_id = p_campaign_id
    and j.status in ('queued', 'leased', 'retry_scheduled');

  if v_active_queue_depth >= v_max_queue_depth then
    return jsonb_build_object(
      'accepted', false,
      'reason', 'fc_queue_backpressure_active',
      'activeQueueDepth', v_active_queue_depth,
      'retryAfterSeconds', 30
    );
  end if;

  -- Campaign-scoped SHA-256 duplicate image detection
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
    source_kind, source_filename, source_page_number, file_sha256, byte_size,
    private_storage_bucket, private_storage_path, image_width, image_height,
    quality_score, quality_status, blur_score, glare_ratio, skew_degrees, ocr_status
  ) values (
    p_batch_id,
    p_workspace_id,
    p_campaign_id,
    auth.uid(),
    p_source_kind,
    btrim(p_source_filename),
    greatest(1, coalesce(p_source_page_number, 1)),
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
    jsonb_build_object('sourceKind', v_sheet.source_kind, 'pageNumber', v_sheet.source_page_number)
  );

  update public.voiceup_field_collection_batches
  set total_sheets = total_sheets + 1,
      status = case when status = 'draft' then 'uploading' else status end,
      updated_at = now()
  where batch_id = p_batch_id;

  return jsonb_build_object(
    'accepted', true,
    'duplicateImage', false,
    'sheet', to_jsonb(v_sheet)
  );
end;
$$;

-- Keyset-paginated review row feed (never loads full campaign datasets or workspace JSON)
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
      'sourceFilename', s.source_filename,
      'sourcePageNumber', s.source_page_number
    ) as item
    from public.voiceup_field_collection_rows r
    join public.voiceup_field_collection_sheets s on s.sheet_id = r.sheet_id
    where r.workspace_id = p_workspace_id
      and r.campaign_id = p_campaign_id
      and (p_status is null or r.review_status = p_status)
      and (
        v_role = 'campaign_admin'
        or r.collector_user_id = auth.uid()
        or (
          v_role = 'coordinator'
          and cardinality(r.jurisdiction_path) > 0
          and public.voiceup_organise_path_contains(v_jur_path, r.jurisdiction_path)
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

-- Durable SKIP LOCKED dequeue with bounded concurrency for OCR/consensus/approval workers
create or replace function public.voiceup_fc_dequeue_jobs_v1(
  p_worker_id text,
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
  v_safe_limit integer := greatest(1, least(50, coalesce(p_limit, 10)));
begin
  return query
  with picked as (
    select j.job_id
    from public.voiceup_field_collection_jobs j
    where (
      j.status in ('queued', 'retry_scheduled')
      or (j.status = 'leased' and j.leased_until < clock_timestamp())
    )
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

revoke all on function
  public.voiceup_fc_actor_authorization(text, text),
  public.voiceup_fc_create_or_resume_batch_v1(text, text, text, text, jsonb),
  public.voiceup_fc_register_sheet_v1(text, text, uuid, text, text, integer, text, bigint, text, jsonb),
  public.voiceup_fc_list_review_rows_v1(text, text, text, timestamptz, uuid, integer),
  public.voiceup_fc_dequeue_jobs_v1(text, text, integer, integer)
  from public, anon;

grant execute on function
  public.voiceup_fc_actor_authorization(text, text),
  public.voiceup_fc_create_or_resume_batch_v1(text, text, text, text, jsonb),
  public.voiceup_fc_register_sheet_v1(text, text, uuid, text, text, integer, text, bigint, text, jsonb),
  public.voiceup_fc_list_review_rows_v1(text, text, text, timestamptz, uuid, integer)
  to authenticated;

grant execute on function
  public.voiceup_fc_dequeue_jobs_v1(text, text, integer, integer)
  to service_role;

commit;
