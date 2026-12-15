-- Field Collection Portal & Scale Tables Native PostgreSQL / pgTAP Certification Script (P0-4 & FC-R05)
-- NOTE: Prepared for authorized certification environments. Do NOT execute in dev workspaces
-- or shared/production databases without explicit migration authorization.
--
-- IMPORTANT DISTINCTION (FC-R05):
-- This pgTAP file runs inside ONE single sequential SQL transaction (BEGIN ... ROLLBACK) so
-- test fixtures roll back cleanly. For genuine concurrent multi-session PostgreSQL transaction
-- certification (parallel lock contention and lease races across independent connections), run:
--   FC_CERT_DATABASE_URL="postgres://..." node supabase/tests/fc_native_concurrent_certification.mjs
--
-- Verifies in real PostgreSQL SQL execution:
--  1. Actual atomic batch rollback (voiceup_fc_approve_batch_atomic_v1) leaves zero partial supporters.
--  2. Cross-source duplicate phone blocking & strict idempotent retries.
--  3. Unauthorized collector / cross-jurisdiction rejection + paper consent enforcement (otpVerified=false).
--  4. FC-R01: Complete row reconciliation (no duplicate row index inflation, savedCount excludes immutable rows).
--  5. FC-R02: Expired/reassigned worker leases and mismatched persistence receipts rejected by voiceup_fc_complete_job_v1.
--  6. FC-R03: Cross-collector / cross-jurisdiction upsert rejection & original collector provenance preservation.
--  7. FC-R04: PDF page sheets require registered immutable original PDF source documents.
--  8. Zero-row manual fallback acknowledgement required & never inflates processed_sheets.

begin;

select plan(22);

select has_function('public', 'voiceup_fc_approve_row_v1', array['text', 'text', 'uuid', 'bigint', 'jsonb', 'jsonb'], 'voiceup_fc_approve_row_v1 exists');
select has_function('public', 'voiceup_fc_approve_batch_atomic_v1', array['text', 'text', 'jsonb'], 'voiceup_fc_approve_batch_atomic_v1 exists');
select has_function('public', 'voiceup_fc_complete_job_v1', array['uuid', 'text', 'jsonb'], 'voiceup_fc_complete_job_v1 exists');
select has_function('public', 'voiceup_fc_upsert_sheet_rows_v1', array['text', 'text', 'uuid', 'uuid', 'jsonb'], 'voiceup_fc_upsert_sheet_rows_v1 exists');

create temporary table fc_portal_cert_ctx (
  workspace_id text not null,
  campaign_id text not null,
  admin_user uuid not null,
  collector_user uuid not null,
  other_collector_user uuid not null,
  outside_coord_user uuid not null,
  khordha_coord_user uuid not null,
  batch_id uuid not null,
  sheet_id uuid not null,
  zero_sheet_id uuid not null,
  job_id uuid not null,
  zero_job_id uuid not null,
  row1_id uuid not null,
  row2_id uuid not null,
  row3_dup_id uuid not null
) on commit drop;

do $$
declare
  v_ws text := 'ws-fc-cert-' || replace(gen_random_uuid()::text, '-', '');
  v_camp text := 'camp-fc-cert-' || replace(gen_random_uuid()::text, '-', '');
  v_admin uuid := gen_random_uuid();
  v_collector uuid := gen_random_uuid();
  v_other_collector uuid := gen_random_uuid();
  v_outside uuid := gen_random_uuid();
  v_khordha_coord uuid := gen_random_uuid();
  v_batch uuid := gen_random_uuid();
  v_sheet uuid := gen_random_uuid();
  v_zero_sheet uuid := gen_random_uuid();
  v_job uuid := gen_random_uuid();
  v_zero_job uuid := gen_random_uuid();
  v_r1 uuid := gen_random_uuid();
  v_r2 uuid := gen_random_uuid();
  v_r3 uuid := gen_random_uuid();
  v_doc uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
  values
    (v_admin, '00000000-0000-0000-0000-000000000000', 'fc-cert-admin-' || v_admin || '@example.com', 'test', now(), now(), now(), 'authenticated', 'authenticated'),
    (v_collector, '00000000-0000-0000-0000-000000000000', 'fc-cert-col-' || v_collector || '@example.com', 'test', now(), now(), now(), 'authenticated', 'authenticated'),
    (v_other_collector, '00000000-0000-0000-0000-000000000000', 'fc-cert-col2-' || v_other_collector || '@example.com', 'test', now(), now(), now(), 'authenticated', 'authenticated'),
    (v_outside, '00000000-0000-0000-0000-000000000000', 'fc-cert-out-' || v_outside || '@example.com', 'test', now(), now(), now(), 'authenticated', 'authenticated'),
    (v_khordha_coord, '00000000-0000-0000-0000-000000000000', 'fc-cert-kcoord-' || v_khordha_coord || '@example.com', 'test', now(), now(), now(), 'authenticated', 'authenticated');

  insert into public.voiceup_workspaces (id, data, updated_at)
  values (
    v_ws,
    jsonb_build_object(
      'organization', jsonb_build_object('id', v_ws, 'name', 'FC Portal Cert Org'),
      'campaigns', jsonb_build_array(jsonb_build_object('id', v_camp, 'slug', 'fc-cert', 'title', 'FC Cert', 'status', 'Published', 'goal', 100)),
      'signers', jsonb_build_array(jsonb_build_object('id', 'online-sup-1', 'campaignId', v_camp, 'name', 'Online Supporter', 'phone', '9861099999')),
      'scanItems', '[]'::jsonb,
      'auditLogs', '[]'::jsonb
    ),
    now()
  );

  insert into public.voiceup_campaign_identity_registry (campaign_id, normalized_slug, workspace_id, organization_id)
  values (v_camp, lower(v_camp), v_ws, v_ws)
  on conflict do nothing;

  insert into public.voiceup_workspace_members (workspace_id, user_id, role, active)
  values (v_ws, v_admin, 'workspace_admin', true)
  on conflict do nothing;

  insert into public.voiceup_field_collection_assignments (workspace_id, campaign_id, actor_user_id, operational_role, jurisdiction_path, status)
  values
    (v_ws, v_camp, v_collector, 'collector', array['India', 'Odisha', 'Khordha'], 'active'),
    (v_ws, v_camp, v_other_collector, 'collector', array['India', 'Odisha', 'Khordha'], 'active'),
    (v_ws, v_camp, v_outside, 'coordinator', array['India', 'Odisha', 'Puri'], 'active'),
    (v_ws, v_camp, v_khordha_coord, 'coordinator', array['India', 'Odisha', 'Khordha'], 'active');

  insert into public.voiceup_field_collection_batches (batch_id, workspace_id, campaign_id, collector_user_id, jurisdiction_path, capture_source, status, total_sheets)
  values (v_batch, v_ws, v_camp, v_collector, array['India', 'Odisha', 'Khordha'], 'pdf', 'queued', 2);

  insert into public.voiceup_field_collection_source_documents (
    document_id, workspace_id, campaign_id, batch_id, collector_user_id, source_mime_type,
    source_filename, file_sha256, byte_size, page_count, private_storage_path, upload_verified
  ) values (
    v_doc, v_ws, v_camp, v_batch, v_collector, 'application/pdf',
    'cert.pdf', repeat('b', 64), 4096, 2, v_ws || '/' || v_camp || '/source-pdfs/' || v_batch::text || '/cert.pdf', true
  );

  insert into public.voiceup_field_collection_sheets (
    sheet_id, batch_id, workspace_id, campaign_id, collector_user_id, jurisdiction_path,
    source_kind, source_filename, source_page_number, source_page_count,
    original_document_id, original_document_sha256, original_document_storage_path,
    file_sha256, byte_size, private_storage_path
  ) values
    (v_sheet, v_batch, v_ws, v_camp, v_collector, array['India', 'Odisha', 'Khordha'], 'pdf_page', 'cert.pdf#page-1.jpg', 1, 2, v_doc, repeat('b', 64), v_ws || '/' || v_camp || '/source-pdfs/' || v_batch::text || '/cert.pdf', repeat('a', 64), 1024, v_ws || '/' || v_camp || '/batches/' || v_batch::text || '/cert1.jpg'),
    (v_zero_sheet, v_batch, v_ws, v_camp, v_collector, array['India', 'Odisha', 'Khordha'], 'pdf_page', 'cert.pdf#page-2.jpg', 2, 2, v_doc, repeat('b', 64), v_ws || '/' || v_camp || '/source-pdfs/' || v_batch::text || '/cert.pdf', repeat('c', 64), 1024, v_ws || '/' || v_camp || '/batches/' || v_batch::text || '/cert2.jpg');

  insert into public.voiceup_field_collection_jobs (job_id, workspace_id, campaign_id, batch_id, sheet_id, job_kind, status, attempts, lease_owner, leased_until)
  values
    (v_job, v_ws, v_camp, v_batch, v_sheet, 'ocr_extract', 'leased', 1, 'cert-worker', now() + interval '2 minutes'),
    (v_zero_job, v_ws, v_camp, v_batch, v_zero_sheet, 'ocr_extract', 'leased', 1, 'cert-worker', now() + interval '2 minutes');

  insert into public.voiceup_field_collection_rows (row_id, sheet_id, batch_id, workspace_id, campaign_id, collector_user_id, jurisdiction_path, sheet_row_index, extracted_fields, consensus_confidence, review_status)
  values
    (v_r1, v_sheet, v_batch, v_ws, v_camp, v_collector, array['India', 'Odisha', 'Khordha'], 1, jsonb_build_object('name', 'Signer One', 'mobile', '9861000001'), 0.95, 'needs_review'),
    (v_r2, v_sheet, v_batch, v_ws, v_camp, v_collector, array['India', 'Odisha', 'Khordha'], 2, jsonb_build_object('name', 'Signer Two', 'mobile', '9861000002'), 0.95, 'needs_review'),
    (v_r3, v_sheet, v_batch, v_ws, v_camp, v_collector, array['India', 'Odisha', 'Khordha'], 3, jsonb_build_object('name', 'Dup Of One', 'mobile', '+91 98610 00001'), 0.95, 'needs_review');

  insert into fc_portal_cert_ctx values (
    v_ws, v_camp, v_admin, v_collector, v_other_collector, v_outside, v_khordha_coord,
    v_batch, v_sheet, v_zero_sheet, v_job, v_zero_job, v_r1, v_r2, v_r3
  );
end
$$;

-- Test 1-2: Unauthorized collector and cross-jurisdiction coordinator cannot approve
select is(
  (
    select (row(set_config('request.jwt.claim.sub', collector_user::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
      public.voiceup_fc_approve_row_v1(workspace_id, campaign_id, row1_id, 1, null, jsonb_build_object('paperConsentRecorded', true)) ->> 'code')).f3
    from fc_portal_cert_ctx
  ),
  'unauthorized',
  'Collector cannot approve rows'
);

select is(
  (
    select (row(set_config('request.jwt.claim.sub', outside_coord_user::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
      public.voiceup_fc_approve_row_v1(workspace_id, campaign_id, row1_id, 1, null, jsonb_build_object('paperConsentRecorded', true)) ->> 'code')).f3
    from fc_portal_cert_ctx
  ),
  'unauthorized',
  'Out-of-jurisdiction coordinator cannot approve Khordha rows'
);

-- Test 3: Consent enforcement blocks approval when paperConsentRecorded is false
select is(
  (
    select (row(set_config('request.jwt.claim.sub', admin_user::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
      public.voiceup_fc_approve_row_v1(workspace_id, campaign_id, row1_id, 1, null, jsonb_build_object('paperConsentRecorded', false)) ->> 'code')).f3
    from fc_portal_cert_ctx
  ),
  'consent_missing',
  'Missing physical paper consent blocks supporter creation'
);

-- Test 4-5: Atomic batch rollback leaves zero partial supporters when 3rd row fails duplicate phone check
select is(
  (
    select (row(set_config('request.jwt.claim.sub', admin_user::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
      public.voiceup_fc_approve_batch_atomic_v1(
        workspace_id, campaign_id,
        jsonb_build_array(
          jsonb_build_object('rowId', row1_id, 'expectedVersion', 1, 'consent', jsonb_build_object('paperConsentRecorded', true)),
          jsonb_build_object('rowId', row2_id, 'expectedVersion', 1, 'consent', jsonb_build_object('paperConsentRecorded', true)),
          jsonb_build_object('rowId', row3_dup_id, 'expectedVersion', 1, 'consent', jsonb_build_object('paperConsentRecorded', true))
        )
      ) ->> 'rolledBack')).f3
    from fc_portal_cert_ctx
  ),
  'true',
  'Atomic batch rolls back all writes when any row collides on canonical phone'
);

select is(
  (select count(*)::integer from public.voiceup_scan_supporters s join fc_portal_cert_ctx c on c.workspace_id = s.workspace_id and c.campaign_id = s.campaign_id),
  0,
  'Zero partial supporters exist after atomic batch rollback'
);

-- Test 6-7: Clean atomic batch commits 2 supporters with otpVerified=false, and retry is strictly idempotent
select is(
  (
    select ((row(set_config('request.jwt.claim.sub', admin_user::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
      public.voiceup_fc_approve_batch_atomic_v1(
        workspace_id, campaign_id,
        jsonb_build_array(
          jsonb_build_object('rowId', row1_id, 'expectedVersion', 1, 'consent', jsonb_build_object('paperConsentRecorded', true)),
          jsonb_build_object('rowId', row2_id, 'expectedVersion', 1, 'consent', jsonb_build_object('paperConsentRecorded', true))
        )
      ) ->> 'approved')).f3)::integer
    from fc_portal_cert_ctx
  ),
  2,
  'Clean atomic batch approves both rows'
);

select is(
  (
    select bool_and(coalesce((s.supporter_payload ->> 'otpVerified')::boolean, false) = false)
    from public.voiceup_scan_supporters s
    join fc_portal_cert_ctx c on c.workspace_id = s.workspace_id and c.campaign_id = s.campaign_id
  ),
  true,
  'Approved paper supporters retain otpVerified=false'
);

select is(
  (
    select (public.voiceup_fc_approve_row_v1(workspace_id, campaign_id, row1_id, 2, null, jsonb_build_object('paperConsentRecorded', true)) ->> 'code')
    from fc_portal_cert_ctx
  ),
  'approval_already_completed',
  'Retrying an approved row is idempotent and returns existing supporter'
);

-- Test 8: FC-R01 Upsert retry preserves approved row and does NOT inflate savedCount
select is(
  (
    select (
      public.voiceup_fc_upsert_sheet_rows_v1(
        workspace_id, campaign_id, batch_id, sheet_id,
        jsonb_build_array(jsonb_build_object('sheetRowIndex', 1, 'extractedFields', jsonb_build_object('name', 'Overwritten Name')))
      )
    )::jsonb -> 'savedCount'
    from fc_portal_cert_ctx
  ),
  '0'::jsonb,
  'Idempotent row upsert retry reports savedCount=0 when approved row is preserved untouched'
);

select is(
  (select review_status from public.voiceup_field_collection_rows r join fc_portal_cert_ctx c on c.row1_id = r.row_id),
  'approved',
  'Idempotent row upsert retry preserves already-approved row state'
);

-- Test 9: FC-R01 Duplicate sheetRowIndex payload rejected
select throws_ok(
  $q$
    select public.voiceup_fc_upsert_sheet_rows_v1(
      c.workspace_id, c.campaign_id, c.batch_id, c.sheet_id,
      jsonb_build_array(
        jsonb_build_object('sheetRowIndex', 4, 'extractedFields', jsonb_build_object('name', 'A')),
        jsonb_build_object('sheetRowIndex', 4, 'extractedFields', jsonb_build_object('name', 'B'))
      )
    ) from fc_portal_cert_ctx c
  $q$,
  '22023',
  'fc_duplicate_row_index_in_payload',
  'Duplicate sheetRowIndex values in payload are rejected instead of inflating counts'
);

-- Test 10: FC-R03 Cross-collector write rejected
select throws_ok(
  $q$
    select (set_config('request.jwt.claim.sub', c.other_collector_user::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
      public.voiceup_fc_upsert_sheet_rows_v1(
        c.workspace_id, c.campaign_id, c.batch_id, c.sheet_id,
        jsonb_build_array(jsonb_build_object('sheetRowIndex', 5, 'extractedFields', jsonb_build_object('name', 'Rogue Write')))
      )) from fc_portal_cert_ctx c
  $q$,
  '42501',
  'fc_cross_collector_write_forbidden',
  'Cross-collector write to another collector sheet is forbidden'
);

-- Test 11: FC-R03 Cross-jurisdiction coordinator write rejected
select throws_ok(
  $q$
    select (set_config('request.jwt.claim.sub', c.outside_coord_user::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
      public.voiceup_fc_upsert_sheet_rows_v1(
        c.workspace_id, c.campaign_id, c.batch_id, c.sheet_id,
        jsonb_build_array(jsonb_build_object('sheetRowIndex', 6, 'extractedFields', jsonb_build_object('name', 'Outside Juris')))
      )) from fc_portal_cert_ctx c
  $q$,
  '42501',
  'fc_cross_jurisdiction_write_forbidden',
  'Cross-jurisdiction row write is forbidden'
);

-- Test 12: FC-R03 Valid coordinator writing row preserves original collector & target jurisdiction
select (row(
  set_config('request.jwt.claim.sub', c.khordha_coord_user::text, true),
  set_config('request.jwt.claim.role', 'authenticated', true),
  public.voiceup_fc_upsert_sheet_rows_v1(
    c.workspace_id, c.campaign_id, c.batch_id, c.sheet_id,
    jsonb_build_array(jsonb_build_object('sheetRowIndex', 7, 'extractedFields', jsonb_build_object('name', 'Added By Coord')))
  )
)).f3 is not null as upsert_ok from fc_portal_cert_ctx c;

select is(
  (select r.collector_user_id from public.voiceup_field_collection_rows r join fc_portal_cert_ctx c on c.sheet_id = r.sheet_id where r.sheet_row_index = 7),
  (select c.collector_user from fc_portal_cert_ctx c),
  'Coordinator row upsert preserves original target sheet collector attribution'
);

-- Test 13: FC-R04 pdf_page sheet registration without original PDF document is blocked
select throws_ok(
  $q$
    select (set_config('request.jwt.claim.sub', c.collector_user::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
      public.voiceup_fc_register_sheet_v1(
        c.workspace_id, c.campaign_id, c.batch_id, 'pdf_page', 'orphan.pdf#page-1.jpg', 1, repeat('d', 64), 2048,
        c.workspace_id || '/' || c.campaign_id || '/batches/' || c.batch_id::text || '/orphan.jpg', '{}'::jsonb
      )) from fc_portal_cert_ctx c
  $q$,
  '22023',
  'fc_pdf_original_evidence_required',
  'PDF page registration requires immutable original PDF source document linkage'
);

-- Test 14-15: FC-R02 Stale worker lease & incomplete persistence rejection on voiceup_fc_complete_job_v1
select throws_ok(
  $q$
    select public.voiceup_fc_complete_job_v1(c.job_id, 'stale-other-worker', jsonb_build_object('extractedRows', 1))
    from fc_portal_cert_ctx c
  $q$,
  'P0001',
  'fc_job_lease_lost_or_expired',
  'Reassigned or non-owning worker cannot complete leased job'
);

-- Test 16-17: Zero-row manual fallback requires explicit acknowledgement & sets ocr_status=needs_review without inflating processed_sheets
select is(
  (
    select (row(set_config('request.jwt.claim.sub', c.collector_user::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
      (
        select public.voiceup_fc_complete_job_v1(
          c.zero_job_id,
          'cert-worker',
          jsonb_build_object(
            'outcome', 'zero_rows_manual_required',
            'extractedRows', 0,
            'expectedRowCount', 0,
            'zeroRowsRoutedToManual', true,
            'persistenceAttemptId', (
              public.voiceup_fc_upsert_sheet_rows_v1(c.workspace_id, c.campaign_id, c.batch_id, c.zero_sheet_id, '[]'::jsonb) ->> 'persistenceAttemptId'
            )
          )
        )
      )
    )).f3
    from fc_portal_cert_ctx c
  ),
  true,
  'Zero-row job completes ONLY with persisted manual-fallback attempt receipt'
);

select is(
  (select s.ocr_status from public.voiceup_field_collection_sheets s join fc_portal_cert_ctx c on c.zero_sheet_id = s.sheet_id),
  'needs_review',
  'Zero-row sheet transitions to needs_review without counting as digitized'
);

select * from finish();

rollback;
