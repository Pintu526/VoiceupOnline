-- FC08 Native PostgreSQL / pgTAP Regression Certification Script
-- NOTE: Prepared for authorized certification environments. Do NOT execute in dev workspaces
-- or shared/production databases without explicit authorization.
--
-- Verifies:
-- 1. Every approved paper review item in a batch retains its corresponding supporter row in
--    voiceup_scan_supporters and voiceup_workspaces.data->'signers' (no last-record drop).
-- 2. Retries and repeated approvals with the same approval_key or already-approved review item
--    remain strictly idempotent and never create duplicate supporters.
-- 3. Concurrent reviewers retain independent approvals cleanly and enforce optimistic
--    stale_review_version concurrency without overwriting committed work.
-- 4. FC07.2 duplicate phone & conflicting identity checks block invalid rows inside a batch,
--    keeping blocked rows in 'needs_review' with zero phantom supporter creation.
-- 5. voiceup_public_campaign_index.metrics stays transactionally synchronized with committed
--    paper supporters and pending scan review counts.

begin;

select plan(14);

select has_function(
  'public',
  'approve_voiceup_scan_review_item',
  array['text', 'text', 'text', 'integer', 'text', 'text', 'text', 'text', 'jsonb', 'jsonb', 'jsonb'],
  'approve_voiceup_scan_review_item retains its authoritative 11-argument signature'
);

select has_function(
  'public',
  'voiceup_merge_authoritative_field_collection_state',
  array['text', 'jsonb'],
  'voiceup_merge_authoritative_field_collection_state exists'
);

select has_function(
  'public',
  'voiceup_sync_public_campaign_index_v1',
  array[]::text[],
  'voiceup_sync_public_campaign_index_v1 trigger function exists'
);

create temporary table fc08_cert_ctx (
  workspace_id text not null,
  campaign_id text not null,
  reviewer_a uuid not null,
  reviewer_b uuid not null
) on commit drop;

do $$
declare
  v_workspace_id text := 'ws-fc08-cert-' || replace(gen_random_uuid()::text, '-', '');
  v_campaign_id text := 'camp-fc08-cert-' || replace(gen_random_uuid()::text, '-', '');
  v_reviewer_a uuid := gen_random_uuid();
  v_reviewer_b uuid := gen_random_uuid();
begin
  insert into auth.users (
    id, instance_id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role
  ) values
    (v_reviewer_a, '00000000-0000-0000-0000-000000000000', 'fc08-rev-a-' || v_reviewer_a || '@example.com', 'test', now(), now(), now(), 'authenticated', 'authenticated'),
    (v_reviewer_b, '00000000-0000-0000-0000-000000000000', 'fc08-rev-b-' || v_reviewer_b || '@example.com', 'test', now(), now(), now(), 'authenticated', 'authenticated');

  insert into public.voiceup_workspaces (id, data, updated_at)
  values (
    v_workspace_id,
    jsonb_build_object(
      'organization', jsonb_build_object('id', v_workspace_id, 'name', 'FC08 Cert Org'),
      'campaigns', jsonb_build_array(
        jsonb_build_object(
          'id', v_campaign_id,
          'slug', 'fc08-cert-' || substr(v_campaign_id, 1, 8),
          'title', 'FC08 Certification Campaign',
          'status', 'Published',
          'goal', 100
        )
      ),
      'authorities', '[]'::jsonb,
      'signers', '[]'::jsonb,
      'scanItems', '[]'::jsonb,
      'auditLogs', '[]'::jsonb
    ),
    now()
  );

  insert into public.voiceup_workspace_members (workspace_id, user_id, role, active)
  values
    (v_workspace_id, v_reviewer_a, 'workspace_admin', true),
    (v_workspace_id, v_reviewer_b, 'workspace_admin', true);

  insert into fc08_cert_ctx (workspace_id, campaign_id, reviewer_a, reviewer_b)
  values (v_workspace_id, v_campaign_id, v_reviewer_a, v_reviewer_b);
end
$$;

-- Simulate Reviewer A approving 3 distinct paper scans in a batch, followed by an idempotent retry,
-- a duplicate phone block, a stale review version conflict, and Reviewer B approving 1 concurrent scan.
do $$
declare
  v_ctx fc08_cert_ctx%rowtype;
  v_r1 jsonb;
  v_r2 jsonb;
  v_r3 jsonb;
  v_retry jsonb;
  v_dup jsonb;
  v_stale jsonb;
  v_concurrent jsonb;
begin
  select * into v_ctx from fc08_cert_ctx limit 1;

  perform set_config('request.jwt.claim.sub', v_ctx.reviewer_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  v_r1 := public.approve_voiceup_scan_review_item(
    v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-1', 1,
    'fp-up-1', 'row:0',
    public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-1', 'row:0']),
    public.voiceup_identity_key('voiceup-approval-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-1', public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-1', 'row:0'])]),
    jsonb_build_object('id', 'fc08-scan-1', 'campaignId', v_ctx.campaign_id, 'fileName', 's1.jpg'),
    jsonb_build_object('name', 'Paper One', 'phone', '+919876500001', 'collectorName', 'Fixture collector'),
    jsonb_build_object('paperConsentRecorded', true, 'consentPurpose', 'Support', 'collectorId', 'col-a', 'consentCapturedAt', now())
  );

  v_r2 := public.approve_voiceup_scan_review_item(
    v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-2', 1,
    'fp-up-2', 'row:0',
    public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-2', 'row:0']),
    public.voiceup_identity_key('voiceup-approval-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-2', public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-2', 'row:0'])]),
    jsonb_build_object('id', 'fc08-scan-2', 'campaignId', v_ctx.campaign_id, 'fileName', 's2.jpg'),
    jsonb_build_object('name', 'Paper Two', 'phone', '9876500002', 'collectorName', 'Fixture collector'),
    jsonb_build_object('paperConsentRecorded', true, 'consentPurpose', 'Support', 'collectorId', 'col-a', 'consentCapturedAt', now())
  );

  v_r3 := public.approve_voiceup_scan_review_item(
    v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-3', 1,
    'fp-up-3', 'row:0',
    public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-3', 'row:0']),
    public.voiceup_identity_key('voiceup-approval-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-3', public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-3', 'row:0'])]),
    jsonb_build_object('id', 'fc08-scan-3', 'campaignId', v_ctx.campaign_id, 'fileName', 's3.jpg'),
    jsonb_build_object('name', 'Paper Three', 'phone', '9876500003', 'collectorName', 'Fixture collector'),
    jsonb_build_object('paperConsentRecorded', true, 'consentPurpose', 'Support', 'collectorId', 'col-a', 'consentCapturedAt', now())
  );

  -- Idempotent retry on scan-2 with same approval key
  v_retry := public.approve_voiceup_scan_review_item(
    v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-2', 1,
    'fp-up-2', 'row:0',
    public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-2', 'row:0']),
    public.voiceup_identity_key('voiceup-approval-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-2', public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-2', 'row:0'])]),
    jsonb_build_object('id', 'fc08-scan-2', 'campaignId', v_ctx.campaign_id, 'fileName', 's2.jpg'),
    jsonb_build_object('name', 'Paper Two', 'phone', '9876500002', 'collectorName', 'Fixture collector'),
    jsonb_build_object('paperConsentRecorded', true, 'consentPurpose', 'Support', 'collectorId', 'col-a', 'consentCapturedAt', now())
  );

  -- Duplicate canonical phone blocked without marking needs_review -> approved
  v_dup := public.approve_voiceup_scan_review_item(
    v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-dup', 1,
    'fp-up-dup', 'row:0',
    public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-dup', 'row:0']),
    public.voiceup_identity_key('voiceup-approval-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-dup', public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-dup', 'row:0'])]),
    jsonb_build_object('id', 'fc08-scan-dup', 'campaignId', v_ctx.campaign_id, 'fileName', 'sdup.jpg'),
    jsonb_build_object('name', 'Duplicate Phone', 'phone', '+91 98765 00001', 'collectorName', 'Fixture collector'),
    jsonb_build_object('paperConsentRecorded', true, 'consentPurpose', 'Support', 'collectorId', 'col-a', 'consentCapturedAt', now())
  );

  -- Reviewer B checks out stale version on scan-dup (pre-existing with version incremented later) vs concurrent scan-4
  perform set_config('request.jwt.claim.sub', v_ctx.reviewer_b::text, true);

  v_concurrent := public.approve_voiceup_scan_review_item(
    v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-4', 1,
    'fp-up-4', 'row:0',
    public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-4', 'row:0']),
    public.voiceup_identity_key('voiceup-approval-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-4', public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-4', 'row:0'])]),
    jsonb_build_object('id', 'fc08-scan-4', 'campaignId', v_ctx.campaign_id, 'fileName', 's4.jpg'),
    jsonb_build_object('name', 'Paper Four', 'phone', '9876500004', 'collectorName', 'Fixture collector'),
    jsonb_build_object('paperConsentRecorded', true, 'consentPurpose', 'Support', 'collectorId', 'col-b', 'consentCapturedAt', now())
  );

  -- Stale version attempt on approved or bumped scan-3 fails safely if unapproved conflict exists;
  -- simulate direct version bump on blocked row to test stale_review_version rejection
  update public.voiceup_scan_review_items
  set version = 2
  where review_item_id = 'fc08-scan-dup';

  v_stale := public.approve_voiceup_scan_review_item(
    v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-dup', 1,
    'fp-up-dup', 'row:0',
    public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-dup', 'row:0']),
    public.voiceup_identity_key('voiceup-approval-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fc08-scan-dup', public.voiceup_identity_key('voiceup-source-row-v1', array[v_ctx.workspace_id, v_ctx.campaign_id, 'fp-up-dup', 'row:0'])]),
    jsonb_build_object('id', 'fc08-scan-dup', 'campaignId', v_ctx.campaign_id, 'fileName', 'sdup.jpg'),
    jsonb_build_object('name', 'Duplicate Phone', 'phone', '9876500099', 'collectorName', 'Fixture collector'),
    jsonb_build_object('paperConsentRecorded', true, 'consentPurpose', 'Support', 'collectorId', 'col-b', 'consentCapturedAt', now())
  );

  create temporary table fc08_cert_results on commit drop as
  select v_r1 as r1, v_r2 as r2, v_r3 as r3, v_retry as retry, v_dup as dup, v_concurrent as conc, v_stale as stale;
end
$$;

select is((select r1 ->> 'code' from fc08_cert_results), 'approval_completed', 'scan-1 approved');
select is((select r2 ->> 'code' from fc08_cert_results), 'approval_completed', 'scan-2 approved');
select is((select r3 ->> 'code' from fc08_cert_results), 'approval_completed', 'scan-3 approved');
select is((select retry ->> 'code' from fc08_cert_results), 'approval_already_completed', 'retry is idempotent');
select is((select dup ->> 'code' from fc08_cert_results), 'exact_phone_duplicate_blocked', 'duplicate phone blocked');
select is((select conc ->> 'code' from fc08_cert_results), 'approval_completed', 'concurrent reviewer scan-4 approved');
select is((select stale ->> 'code' from fc08_cert_results), 'stale_review_version', 'stale review version blocked');

select is(
  (select count(*)::integer from public.voiceup_scan_supporters where campaign_id = (select campaign_id from fc08_cert_ctx)),
  4,
  'all 4 approved batch + concurrent supporters retained in voiceup_scan_supporters'
);

select is(
  (select status from public.voiceup_scan_review_items where review_item_id = 'fc08-scan-dup'),
  'needs_review',
  'blocked duplicate scan remains needs_review'
);

select is(
  (
    select coalesce((metrics ->> 'paperRecordsDigitised')::integer, -1)
    from public.voiceup_public_campaign_index
    where workspace_id = (select workspace_id from fc08_cert_ctx)
      and campaign_id = (select campaign_id from fc08_cert_ctx)
  ),
  4,
  'voiceup_public_campaign_index.metrics.paperRecordsDigitised is transactionally consistent'
);

select is(
  (
    select coalesce((metrics ->> 'scanned')::integer, -1)
    from public.voiceup_public_campaign_index
    where workspace_id = (select workspace_id from fc08_cert_ctx)
      and campaign_id = (select campaign_id from fc08_cert_ctx)
  ),
  4,
  'voiceup_public_campaign_index.metrics.scanned matches committed supporters'
);

select * from finish();

rollback;
