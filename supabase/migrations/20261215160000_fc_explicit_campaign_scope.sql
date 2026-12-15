alter table public.voiceup_field_collection_assignments
  add column if not exists campaign_wide boolean
  not null default false;

alter table public.voiceup_field_collection_assignments
  add constraint fc_campaign_wide_coordinator_only
  check (
    not campaign_wide
    or operational_role = 'coordinator'
  );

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
  v_campaign_wide boolean := false;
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

  v_campaign_wide := v_effective_role = 'campaign_admin'
    or (
      v_effective_role = 'coordinator'
      and exists (
        select 1
        from public.voiceup_field_collection_assignments fa
        where fa.workspace_id = p_workspace_id
          and fa.campaign_id = p_campaign_id
          and fa.actor_user_id = v_actor
          and fa.operational_role = 'coordinator'
          and fa.status = 'active'
          and fa.campaign_wide = true
      )
    );

  if not v_campaign_wide
     and v_effective_role in ('coordinator', 'reviewer') then
    v_jurisdiction_path := coalesce(
      case when v_fc_role = v_effective_role
        then nullif(v_fc_path, '{}'::text[]) end,
      case when v_organise_role = v_effective_role
        then nullif(v_organise_path, '{}'::text[]) end,
      '{}'::text[]
    );
  end if;

  if v_campaign_wide then
    v_jurisdiction_path := '{}'::text[];
  elsif v_effective_role in ('coordinator', 'reviewer')
    and coalesce(cardinality(v_jurisdiction_path), 0) = 0 then
    return jsonb_build_object(
      'authorized', false,
      'reason', 'fc_jurisdiction_required'
    );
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
    'jurisdictionScoped', not v_campaign_wide,
    'campaignWide', v_campaign_wide,
    'jurisdictionPath', to_jsonb(v_jurisdiction_path)
  );
end;
$$;

-- Restrict privileged worker operations to the backend service.
do $$
declare
  r record;
begin
  for r in
    select oid::regprocedure as signature
    from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in (
        'voiceup_fc_dequeue_jobs_v1',
        'voiceup_fc_dequeue_campaign_jobs_v1',
        'voiceup_fc_heartbeat_job_v1',
        'voiceup_fc_complete_job_v1',
        'voiceup_fc_fail_job_v1',
        'voiceup_fc_reap_expired_leases_v1',
        'voiceup_fc_service_persist_job_rows_v1'
      )
  loop
    execute format(
      'revoke execute on function %s from public, anon, authenticated',
      r.signature
    );
    execute format(
      'grant execute on function %s to service_role',
      r.signature
    );
  end loop;
end;
$$;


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
     and v_batch.collector_user_id is distinct from v_actor
     and not (
       (v_auth ->> 'operationalRole') = 'coordinator'
       and (coalesce((v_auth ->> 'campaignWide')::boolean, false) or (cardinality(v_batch.jurisdiction_path) > 0 and public.voiceup_organise_path_contains(v_actor_jur, v_batch.jurisdiction_path)))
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
    if v_existing.batch_id is distinct from p_batch_id then
      return jsonb_build_object(
        'accepted', false,
        'alreadyStored', true,
        'reason', 'fc_duplicate_document'
      );
    end if;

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
  if v_batch.collector_user_id is distinct from auth.uid()
     and (v_auth ->> 'operationalRole') <> 'campaign_admin'
     and not (
       (v_auth ->> 'operationalRole') = 'coordinator'
       and (coalesce((v_auth ->> 'campaignWide')::boolean, false) or (cardinality(v_batch.jurisdiction_path) > 0 and public.voiceup_organise_path_contains(v_actor_jur, v_batch.jurisdiction_path)))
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
      and d.file_sha256 = v_orig_sha
      and d.batch_id = p_batch_id
      and d.upload_verified = true;
    if not found then
      raise exception using errcode = 'P0002', message = 'fc_pdf_original_evidence_not_found';
    end if;
    if coalesce(p_source_page_number, 1) < 1
       or coalesce(p_source_page_number, 1) > v_source_doc.page_count then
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

  if not coalesce((v_auth ->> 'campaignWide')::boolean, false) then
    if cardinality(v_row.jurisdiction_path) = 0
       or public.voiceup_organise_path_contains(v_jur_path, v_row.jurisdiction_path) is not true then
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

  if not coalesce((v_auth ->> 'campaignWide')::boolean, false) then
    if cardinality(v_row.jurisdiction_path) = 0
       or public.voiceup_organise_path_contains(v_jur_path, v_row.jurisdiction_path) is not true then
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
            coalesce((v_auth ->> 'campaignWide')::boolean, false)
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

  if not coalesce((v_auth ->> 'campaignWide')::boolean, false) then
    if cardinality(v_batch.jurisdiction_path) = 0
       or public.voiceup_organise_path_contains(v_jur_path, v_batch.jurisdiction_path) is not true then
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
          and (coalesce((v_auth ->> 'campaignWide')::boolean, false) or public.voiceup_organise_path_contains(v_jur_path, r.jurisdiction_path))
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

  select v_summary || jsonb_build_object(
    'activeQueueDepth', count(*) filter (
      where j.status in ('queued', 'leased', 'retry_scheduled')
    ),
    'failedJobsCount', count(*) filter (
      where j.status in ('retry_scheduled', 'dead_letter')
    )
  ) into v_summary
  from public.voiceup_field_collection_jobs j
  join public.voiceup_field_collection_batches b
    on b.batch_id = j.batch_id
    and b.workspace_id = j.workspace_id
    and b.campaign_id = j.campaign_id
  where j.workspace_id = p_workspace_id
    and j.campaign_id = p_campaign_id
    and (
      coalesce((v_auth ->> 'campaignWide')::boolean, false)
      or b.collector_user_id = auth.uid()
      or (
        v_role in ('coordinator', 'reviewer')
        and coalesce(cardinality(v_jur_path), 0) > 0
        and coalesce(cardinality(b.jurisdiction_path), 0) > 0
        and public.voiceup_organise_path_contains(
          v_jur_path, b.jurisdiction_path
        ) is true
      )
    );

  return v_summary;
end;
$$;


drop policy if exists "fc_batches_actor_read" on public.voiceup_field_collection_batches;
create policy "fc_batches_actor_read"
on public.voiceup_field_collection_batches
for select
to authenticated
using (
  coalesce((public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'authorized')::boolean, false)
  and (
    coalesce((public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'campaignWide')::boolean, false)
    or collector_user_id = auth.uid()
    or (
      (public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'operationalRole') in ('coordinator', 'reviewer')
      and cardinality(jurisdiction_path) > 0
      and public.voiceup_organise_path_contains(
        array(select jsonb_array_elements_text(public.voiceup_fc_actor_authorization(workspace_id, campaign_id) -> 'jurisdictionPath')),
        jurisdiction_path
      )
    )
  )
);

drop policy if exists "fc_sheets_actor_read" on public.voiceup_field_collection_sheets;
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
        coalesce((public.voiceup_fc_actor_authorization(b.workspace_id, b.campaign_id) ->> 'campaignWide')::boolean, false)
        or b.collector_user_id = auth.uid()
        or (
          (public.voiceup_fc_actor_authorization(b.workspace_id, b.campaign_id) ->> 'operationalRole') in ('coordinator', 'reviewer')
          and cardinality(b.jurisdiction_path) > 0
          and public.voiceup_organise_path_contains(
            array(select jsonb_array_elements_text(public.voiceup_fc_actor_authorization(b.workspace_id, b.campaign_id) -> 'jurisdictionPath')),
            b.jurisdiction_path
          )
        )
      )
  )
);

drop policy if exists "fc_rows_actor_read" on public.voiceup_field_collection_rows;
create policy "fc_rows_actor_read"
on public.voiceup_field_collection_rows
for select
to authenticated
using (
  coalesce((public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'authorized')::boolean, false)
  and (
    coalesce((public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'campaignWide')::boolean, false)
    or collector_user_id = auth.uid()
    or (
      (public.voiceup_fc_actor_authorization(workspace_id, campaign_id) ->> 'operationalRole') in ('coordinator', 'reviewer')
      and cardinality(jurisdiction_path) > 0
      and public.voiceup_organise_path_contains(
        array(select jsonb_array_elements_text(public.voiceup_fc_actor_authorization(workspace_id, campaign_id) -> 'jurisdictionPath')),
        jurisdiction_path
      )
    )
  )
);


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

  if not coalesce((v_auth ->> 'campaignWide')::boolean, false)
     and (
       v_role in ('coordinator', 'reviewer')
       or coalesce(cardinality(v_actor_jur), 0) > 0
     ) then
    if coalesce(cardinality(v_target_jur), 0) = 0
       or public.voiceup_organise_path_contains(v_actor_jur, v_target_jur) is not true then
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
    and leased_until > clock_timestamp()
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
  perform pg_advisory_xact_lock(
    hashtextextended(
      'fc-queue:' || p_workspace_id || ':' || p_campaign_id,
      0
    )
  );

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


create or replace function public.voiceup_fc_dequeue_scoped_jobs_v1(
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
  v_auth jsonb;
  v_active_leases bigint;
  v_max_concurrent constant bigint := 50;
  v_safe_limit integer;
begin
  v_auth := public.voiceup_fc_actor_authorization(
    p_workspace_id, p_campaign_id
  );

  if auth.uid() is null
     or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or not (
       coalesce((v_auth ->> 'canCapture')::boolean, false)
       or coalesce((v_auth ->> 'canReview')::boolean, false)
     )
     or p_worker_id is null
     or not starts_with(p_worker_id, auth.uid()::text || ':')
     or p_job_kind is distinct from 'ocr_extract' then
    raise exception using errcode = '42501',
      message = 'fc_worker_forbidden';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      'fc-queue:' || p_workspace_id || ':' || p_campaign_id,
      0
    )
  );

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
      and exists (
        select 1
        from public.voiceup_field_collection_batches b
        where b.batch_id = j.batch_id
          and b.workspace_id = j.workspace_id
          and b.campaign_id = j.campaign_id
          and (
            coalesce((v_auth ->> 'campaignWide')::boolean, false)
            or b.collector_user_id = auth.uid()
            or (
              (v_auth ->> 'operationalRole') in ('coordinator', 'reviewer')
              and cardinality(b.jurisdiction_path) > 0
              and jsonb_array_length(v_auth -> 'jurisdictionPath') > 0
              and public.voiceup_organise_path_contains(
                array(select jsonb_array_elements_text(v_auth -> 'jurisdictionPath')),
                b.jurisdiction_path
              )
            )
          )
      )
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

revoke all on function public.voiceup_fc_dequeue_scoped_jobs_v1(
  text,text,text,text,integer,integer
) from public, anon, authenticated;

grant execute on function public.voiceup_fc_dequeue_scoped_jobs_v1(
  text,text,text,text,integer,integer
) to authenticated;



-- FC private evidence path protection

alter table public.voiceup_field_collection_sheets
add constraint fc_sheet_private_path_scope
check (
  starts_with(
    private_storage_path,
    left(regexp_replace(workspace_id, '[^a-zA-Z0-9._-]', '_', 'g'), 120)
    || '/' ||
    left(regexp_replace(campaign_id, '[^a-zA-Z0-9._-]', '_', 'g'), 120)
    || '/batches/' || batch_id::text || '/'
  )
  and private_storage_path !~ '(^|/)[.]{1,2}(/|$)'
) not valid;

alter table public.voiceup_field_collection_source_documents
add constraint fc_document_private_path_scope
check (
  batch_id is not null
  and starts_with(
    private_storage_path,
    left(regexp_replace(workspace_id, '[^a-zA-Z0-9._-]', '_', 'g'), 120)
    || '/' ||
    left(regexp_replace(campaign_id, '[^a-zA-Z0-9._-]', '_', 'g'), 120)
    || '/source-pdfs/' || batch_id::text || '/'
  )
  and private_storage_path !~ '(^|/)[.]{1,2}(/|$)'
) not valid;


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
    and exists (
      select 1
      from public.voiceup_field_collection_batches b
      where b.batch_id = d.batch_id
        and b.workspace_id = d.workspace_id
        and b.campaign_id = d.campaign_id
        and (
          d.collector_user_id = v_actor
          or coalesce((v_auth ->> 'campaignWide')::boolean, false)
          or (
            (v_auth ->> 'operationalRole') = 'coordinator'
            and cardinality(b.jurisdiction_path) > 0
            and jsonb_array_length(v_auth -> 'jurisdictionPath') > 0
            and public.voiceup_organise_path_contains(
              array(select jsonb_array_elements_text(v_auth -> 'jurisdictionPath')),
              b.jurisdiction_path
            )
          )
        )
    )
    and exists (
      select 1
      from storage.objects o
      where o.bucket_id = 'campaign-private'
        and o.name = d.private_storage_path
        and o.metadata ->> 'size' = d.byte_size::text
    );

  return found;
end;
$$;

create or replace function public.voiceup_fc_retry_failed_jobs_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_batch_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_role text;
  v_path text[];
  v_count bigint;
begin
  v_auth := public.voiceup_fc_actor_authorization(
    p_workspace_id, p_campaign_id
  );

  if auth.uid() is null
    or not coalesce((v_auth ->> 'authorized')::boolean, false)
    or not (
      coalesce((v_auth ->> 'canCapture')::boolean, false)
      or coalesce((v_auth ->> 'canReview')::boolean, false)
      or coalesce((v_auth ->> 'canAssign')::boolean, false)
    )
  then
    raise exception using
      errcode = '42501',
      message = 'fc_retry_forbidden';
  end if;

  v_role := v_auth ->> 'operationalRole';

  v_path := array(
    select jsonb_array_elements_text(
      coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)
    )
  );

  perform pg_advisory_xact_lock(
    hashtextextended(
      'fc-queue:' || p_workspace_id || ':' || p_campaign_id,
      0
    )
  );

  update public.voiceup_field_collection_jobs j
  set status = 'queued',
      attempts = 0,
      lease_owner = null,
      leased_until = null,
      available_at = clock_timestamp(),
      last_error = null,
      updated_at = clock_timestamp()
  from public.voiceup_field_collection_batches b
  where j.workspace_id = p_workspace_id
    and j.campaign_id = p_campaign_id
    and b.batch_id = j.batch_id
    and b.workspace_id = j.workspace_id
    and b.campaign_id = j.campaign_id
    and (p_batch_id is null or b.batch_id = p_batch_id)
    and j.status in ('retry_scheduled', 'dead_letter')
    and (
      coalesce((v_auth ->> 'campaignWide')::boolean, false)
      or b.collector_user_id = auth.uid()
      or (
        v_role in ('coordinator', 'reviewer')
        and coalesce(cardinality(v_path), 0) > 0
        and coalesce(cardinality(b.jurisdiction_path), 0) > 0
        and public.voiceup_organise_path_contains(
          v_path, b.jurisdiction_path
        ) is true
      )
    );

  get diagnostics v_count = row_count;

  return jsonb_build_object('requeued', v_count);
end;
$$;

revoke all on function
  public.voiceup_fc_retry_failed_jobs_v1(text,text,uuid)
  from public, anon, authenticated;

grant execute on function
  public.voiceup_fc_retry_failed_jobs_v1(text,text,uuid)
  to authenticated;
