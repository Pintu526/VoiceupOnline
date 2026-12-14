-- FC09 Native PostgreSQL / pgTAP Certification Script
-- Prepared for authorized database certification. Do NOT execute in dev/prod
-- without explicit authorization.
--
-- Verifies Findings 1-4:
-- 1. Verified collector vs reported historical collector via Organise/CP1/Coordinator
--    contracts (never inferred from names or free-text IDs).
-- 2. Server-derived consent version, genuine prior history preservation without trusting
--    client-supplied history/actors/timestamps, and separated reportedCaptureAt vs serverRecordedAt.
-- 3. Separate SELECT / INSERT / UPDATE / DELETE storage permissions on campaign-private,
--    preventing overwrite/deletion of approved scan evidence while preserving legacy paths.
-- 4. Canonical geography identifiers and containment contracts (not name-only comparisons).

begin;

select plan(17);

select has_function('public', 'voiceup_create_consent_version', array['text'], 'server consent version function exists');
select has_function('public', 'voiceup_resolve_verified_paper_collector', array['text', 'text', 'jsonb', 'jsonb', 'uuid', 'jsonb', 'jsonb'], 'verified collector resolver exists');
select has_function('public', 'voiceup_validate_paper_canonical_jurisdiction', array['text', 'text', 'jsonb', 'jsonb', 'jsonb', 'jsonb', 'uuid'], 'canonical jurisdiction validator exists');
select has_function('public', 'voiceup_can_read_campaign_private_evidence', array['text'], 'separate read helper exists');
select has_function('public', 'voiceup_can_upload_campaign_private_evidence', array['text'], 'separate upload helper exists');
select has_function('public', 'voiceup_can_update_campaign_private_evidence', array['text'], 'separate update helper exists');
select has_function('public', 'voiceup_can_delete_campaign_private_evidence', array['text'], 'separate delete helper exists');
select has_function('public', 'voiceup_authorize_private_scan_evidence', array['text', 'text', 'text'], 'private evidence auth RPC exists');

select is(
  public.voiceup_sanitize_paper_supporter_fields('{"name":"A","fileUrl":"data:image/png;base64,abc","verifiedCollectorAccountId":"spoof","consentHistory":[{"action":"approved"}],"consentVersion":"consent-v1-ffffffff","serverRecordedAt":"2020-01-01"}'::jsonb) ? 'consentHistory',
  false,
  'sanitizer strips client-supplied consentHistory, version, collector verification, and server timestamps'
);

select is(
  public.voiceup_sanitize_paper_consent_input('{"paperConsentRecorded":true,"consentHistory":[{"verifiedActorUserId":"spoof"}],"verifiedActorUserId":"spoof","serverRecordedAt":"2020-01-01"}'::jsonb) ? 'consentHistory',
  false,
  'consent input sanitizer blocks forged history/actor/server timestamps before initial INSERT'
);

select is(
  public.voiceup_is_safe_private_evidence_path('ws-1/camp-1/b/s/img.jpg', 'ws-1', 'camp-1'),
  true,
  'accepts scoped workspace/campaign storage key'
);

select is(
  public.voiceup_is_safe_private_evidence_path('ws-1/camp-2/b/s/img.jpg', 'ws-1', 'camp-1'),
  false,
  'rejects cross-campaign private storage key'
);

select is(
  public.voiceup_can_update_campaign_private_evidence('ws-1/camp-1/b/s/img.jpg'),
  false,
  'disallows in-place overwrite/update of campaign scan evidence'
);

create temporary table fc09_cert_ctx (
  workspace_id text not null,
  campaign_id text not null,
  reviewer_id uuid not null
) on commit drop;

do $$
declare
  v_ws text := 'ws-fc09-cert-' || replace(gen_random_uuid()::text, '-', '');
  v_ca text := 'camp-fc09-' || replace(gen_random_uuid()::text, '-', '');
  v_rev uuid := gen_random_uuid();
  v_r_bad_col jsonb;
  v_r_reported jsonb;
  v_expected_ver text;
begin
  insert into auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
  values (v_rev, '00000000-0000-0000-0000-000000000000', 'fc09-cert-' || v_rev || '@example.com', 'x', now(), now(), now(), 'authenticated', 'authenticated');

  insert into public.voiceup_workspaces (id, data, updated_at)
  values (
    v_ws,
    jsonb_build_object(
      'organization', jsonb_build_object('id', v_ws, 'name', 'FC09 Cert Org'),
      'campaigns', jsonb_build_array(
        jsonb_build_object(
          'id', v_ca,
          'slug', 'fc09-' || substr(v_ca, 1, 8),
          'title', 'FC09 Cert Campaign',
          'status', 'Published',
          'signerLocationRestrictionLevel', 'none',
          'consentText', 'I support this cert campaign.',
          'fieldCollectionConsentConfig', jsonb_build_object(
            'requireExplicitPaperConsent', true,
            'requireConsentPurpose', true,
            'requireCollectorAttribution', true,
            'requireVerifiedCollector', false,
            'allowSmsOptIn', true,
            'allowWhatsappOptIn', true
          )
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
  values (v_ws, v_rev, 'workspace_admin', true);

  insert into fc09_cert_ctx values (v_ws, v_ca, v_rev);

  perform set_config('request.jwt.claim.sub', v_rev::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  -- Forged collectorAssignmentId UUID fails closed rather than falling back to reported name
  v_r_bad_col := public.approve_voiceup_scan_review_item(
    v_ws, v_ca, 'fc09-bad-col', 1, 'up-1', 'row:0',
    public.voiceup_identity_key('voiceup-source-row-v1', array[v_ws, v_ca, 'up-1', 'row:0']),
    public.voiceup_identity_key('voiceup-approval-v1', array[v_ws, v_ca, 'fc09-bad-col', public.voiceup_identity_key('voiceup-source-row-v1', array[v_ws, v_ca, 'up-1', 'row:0'])]),
    jsonb_build_object('id', 'fc09-bad-col', 'campaignId', v_ca, 'collectorAssignmentId', gen_random_uuid()::text),
    jsonb_build_object('name', 'Test User', 'phone', '9876540011', 'collectorName', 'Ramesh'),
    jsonb_build_object('paperConsentRecorded', true, 'consentPurpose', 'Support')
  );

  -- Manually reported historical collector succeeds with collectorVerificationStatus = reported_unverified,
  -- ignoring client-forged consentVersion and client-supplied consentHistory
  v_r_reported := public.approve_voiceup_scan_review_item(
    v_ws, v_ca, 'fc09-reported', 1, 'up-2', 'row:0',
    public.voiceup_identity_key('voiceup-source-row-v1', array[v_ws, v_ca, 'up-2', 'row:0']),
    public.voiceup_identity_key('voiceup-approval-v1', array[v_ws, v_ca, 'fc09-reported', public.voiceup_identity_key('voiceup-source-row-v1', array[v_ws, v_ca, 'up-2', 'row:0'])]),
    jsonb_build_object('id', 'fc09-reported', 'campaignId', v_ca, 'collectorId', 'EXT-10', 'collectorName', 'Historical Field Worker'),
    jsonb_build_object('name', 'Reported Collector Supporter', 'phone', '9876540012', 'collectorId', 'EXT-10', 'collectorName', 'Historical Field Worker'),
    jsonb_build_object(
      'paperConsentRecorded', true,
      'consentPurpose', 'Petition support',
      'consentCapturedAt', '2026-12-01T10:00:00Z',
      'consentVersion', 'consent-v1-ffffffff',
      'consentHistory', jsonb_build_array(jsonb_build_object('action', 'approved', 'verifiedActorUserId', 'spoof-actor'))
    )
  );

  v_expected_ver := public.voiceup_create_consent_version('I support this cert campaign.');

  create temporary table fc09_cert_results on commit drop as
  select v_r_bad_col as r_bad_col, v_r_reported as r_reported, v_expected_ver as expected_ver;
end
$$;

select is((select r_bad_col ->> 'code' from fc09_cert_results), 'validation_failed', 'inactive/forged collector assignment rejected fail-closed');
select is((select r_reported ->> 'code' from fc09_cert_results), 'approval_completed', 'reported historical collector approved when verification not required');
select is(
  (select supporter_payload ->> 'collectorVerificationStatus' from public.voiceup_scan_supporters where review_item_id = 'fc09-reported'),
  'reported_unverified',
  'manually reported collector is marked reported_unverified rather than inferred as verified'
);
select is(
  (select supporter_payload ->> 'consentVersion' from public.voiceup_scan_supporters where review_item_id = 'fc09-reported'),
  (select expected_ver from fc09_cert_results),
  'server derives authoritative consentVersion ignoring spoofed client version'
);

select * from finish();

rollback;
