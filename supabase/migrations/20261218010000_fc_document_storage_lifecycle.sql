-- Field Collection: separate document preservation from OCR.
-- Apply together with the storage confirmation and client changes.
-- Existing sheet records remain unchanged.

begin;

alter table public.voiceup_field_collection_sheets
  drop constraint if exists voiceup_field_collection_sheets_ocr_status_check;

alter table public.voiceup_field_collection_sheets
  add constraint voiceup_field_collection_sheets_ocr_status_check
  check (ocr_status in (
    'awaiting_upload',
    'stored',
    'queued',
    'processing',
    'ocr_complete',
    'consensus_ready',
    'needs_review',
    'failed'
  ));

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



  -- Serialize duplicate registration across batches before checking the unique digest.
  perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array('fc_sheet_digest', p_workspace_id, p_campaign_id, lower(btrim(p_file_sha256)))::text, 0));

  select * into v_existing
  from public.voiceup_field_collection_sheets s
  where s.workspace_id = p_workspace_id
    and s.campaign_id = p_campaign_id
    and s.file_sha256 = lower(btrim(p_file_sha256))
  limit 1;

  if found then
    -- Resume incomplete or confirmed storage owned by the same uploader
    -- in the same authorized batch.
    if v_existing.ocr_status in ('awaiting_upload', 'stored')
       and v_existing.batch_id = p_batch_id
       and v_existing.collector_user_id = coalesce(v_batch.collector_user_id, auth.uid())
       and v_existing.byte_size = p_byte_size
       and v_existing.source_kind = p_source_kind
       and v_existing.source_page_number = greatest(1, coalesce(p_source_page_number, 1))
       and v_existing.original_document_id is not distinct from v_orig_doc_id
    then
      return jsonb_build_object(
        'accepted', true,
        'duplicateImage', false,
        'resumedUpload', true,
        'sheet', to_jsonb(v_existing)
      );
    end if;

    return jsonb_build_object(
      'accepted', false,
      'duplicateImage', true,
      'reason', 'fc_duplicate_sheet_image',
      'existingSheetId', v_existing.sheet_id,
      'existingBatchId', v_existing.batch_id,
      'fileSha256', v_existing.file_sha256
    );
  end if;

  -- FC-L05: Enforce the existing canonical private evidence path.
  if p_private_storage_path is distinct from (
    coalesce(nullif(left(regexp_replace(p_workspace_id, '[^a-zA-Z0-9._-]', '_', 'g'), 120), ''), 'file')
    || '/' ||
    coalesce(nullif(left(regexp_replace(p_campaign_id, '[^a-zA-Z0-9._-]', '_', 'g'), 120), ''), 'file')
    || '/batches/' ||
    p_batch_id::text
    || '/' ||
    left(p_file_sha256, 16)
    || '-' ||
    greatest(1, coalesce(p_source_page_number, 1))::text
    || '-' ||
    coalesce(nullif(left(regexp_replace(p_source_filename, '[^a-zA-Z0-9._-]', '_', 'g'), 120), ''), 'file')
  )
  or p_private_storage_path is null
  or p_private_storage_path ~ '(^|/)\.{1,2}(/|$)'
  then
    raise exception using
      errcode = 'P0001',
      message = 'fc_invalid_storage_path';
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
    'awaiting_upload') returning * into v_sheet;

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


create or replace function public.voiceup_fc_confirm_sheet_upload_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_sheet_id uuid,
  p_request_ocr boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_sheet public.voiceup_field_collection_sheets%rowtype;
  v_active_queue_depth bigint;
  v_max_queue_depth constant bigint := 50000;
begin
  v_auth := public.voiceup_fc_actor_authorization(
    p_workspace_id, p_campaign_id
  );

  if not coalesce((v_auth ->> 'canCapture')::boolean, false) then
    raise exception using
      errcode = '42501',
      message = 'fc_capture_forbidden';
  end if;

  select * into v_sheet
  from public.voiceup_field_collection_sheets s
  where s.sheet_id = p_sheet_id
    and s.workspace_id = p_workspace_id
    and s.campaign_id = p_campaign_id
    and (
      s.collector_user_id = auth.uid()
      or (v_auth ->> 'operationalRole') = 'campaign_admin'
      or (
        (v_auth ->> 'operationalRole') = 'coordinator'
        and (
          coalesce((v_auth ->> 'campaignWide')::boolean, false)
          or (
            cardinality(s.jurisdiction_path) > 0
            and public.voiceup_organise_path_contains(
              array(select jsonb_array_elements_text(
                coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)
              )),
              s.jurisdiction_path
            )
          )
        )
      )
    )
  for update;

  if not found then
    raise exception using
      errcode = '42501',
      message = 'fc_sheet_not_authorized';
  end if;

  if not exists (
    select 1
    from storage.objects o
    where o.bucket_id = 'campaign-private'
      and o.name = v_sheet.private_storage_path
      and o.metadata ->> 'size' = v_sheet.byte_size::text
  ) then
    return jsonb_build_object(
      'confirmed', false,
      'reason', 'fc_storage_object_not_confirmed'
    );
  end if;

  if v_sheet.ocr_status = 'awaiting_upload' then
    update public.voiceup_field_collection_sheets
    set ocr_status = 'stored'
    where sheet_id = p_sheet_id
    returning * into v_sheet;
  end if;

  if p_request_ocr is true
     and v_sheet.ocr_status = 'stored'
  then
    if not exists (
      select 1
      from public.voiceup_field_collection_jobs j
      where j.workspace_id = p_workspace_id
        and j.campaign_id = p_campaign_id
        and j.sheet_id = p_sheet_id
        and j.job_kind = 'ocr_extract'
    ) then
      perform pg_advisory_xact_lock(
        hashtextextended(
          jsonb_build_array(
            'fc_ocr_queue',
            p_workspace_id,
            p_campaign_id
          )::text,
          0
        )
      );

      select count(*) into v_active_queue_depth
      from public.voiceup_field_collection_jobs j
      where j.workspace_id = p_workspace_id
        and j.campaign_id = p_campaign_id
        and j.status in (
          'queued', 'leased', 'retry_scheduled'
        );

      if v_active_queue_depth >= v_max_queue_depth then
        return jsonb_build_object(
          'confirmed', true,
          'sheetId', v_sheet.sheet_id,
          'ocrStatus', v_sheet.ocr_status,
          'ocrScheduled', false,
          'reason', 'fc_admission_backpressure_active',
          'retryAfterSeconds', 30
        );
      end if;

      insert into public.voiceup_field_collection_jobs (
        workspace_id, campaign_id, batch_id,
        sheet_id, job_kind, status, payload
      ) values (
        p_workspace_id, p_campaign_id, v_sheet.batch_id,
        p_sheet_id, 'ocr_extract', 'queued',
        jsonb_build_object(
          'sourceKind', v_sheet.source_kind,
          'pageNumber', v_sheet.source_page_number,
          'originalDocumentId', v_sheet.original_document_id,
          'originalDocumentSha256', v_sheet.original_document_sha256
        )
      );
    end if;

    update public.voiceup_field_collection_sheets
    set ocr_status = 'queued'
    where sheet_id = p_sheet_id
    returning * into v_sheet;
  end if;

  return jsonb_build_object(
    'confirmed', true,
    'sheetId', v_sheet.sheet_id,
    'ocrStatus', v_sheet.ocr_status,
    'ocrScheduled', p_request_ocr is true and v_sheet.ocr_status in ('queued', 'processing')
  );
end;
$$;

revoke all on function
  public.voiceup_fc_confirm_sheet_upload_v1(text, text, uuid, boolean)
  from public, anon;

grant execute on function
  public.voiceup_fc_confirm_sheet_upload_v1(text, text, uuid, boolean)
  to authenticated;

commit;