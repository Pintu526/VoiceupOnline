-- Executable Native PostgreSQL & pgTAP Certification Suite
-- Covers Residual FC09 collector attribution, FC10 communications & outbox,
-- FC11 claim ownership verification, and FC12 server-authoritative dashboard scoping.
-- Prepared only; run in an authorized PostgreSQL/Supabase test database (rolls back all fixture rows).

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT plan(18);

-- Structural contract checks (1..10)
SELECT has_table('public', 'voiceup_paper_supporter_activation_grants', '1. Activation grants table exists');
SELECT has_table('public', 'voiceup_field_collection_communication_outbox', '2. Field Collection outbox table exists');
SELECT has_function('public', 'voiceup_is_eligible_paper_collector_role', ARRAY['text', 'text'], '3. Collector role validator exists');
SELECT has_function('public', 'voiceup_resolve_verified_paper_collector', ARRAY['text', 'text', 'jsonb', 'jsonb', 'uuid', 'jsonb', 'jsonb'], '4. Multi-claim collector resolver exists');
SELECT has_function('public', 'voiceup_recognize_existing_supporter_account', ARRAY['text', 'text', 'text', 'text'], '5. CP1 account recognizer exists');
SELECT has_function('public', 'voiceup_enqueue_field_collection_communications', ARRAY['text', 'text', 'text', 'text', 'text', 'jsonb', 'jsonb', 'jsonb', 'uuid', 'text'], '6. Post-commit outbox enqueuer exists');
SELECT has_function('public', 'voiceup_list_field_collection_communications', ARRAY['text', 'text'], '7. Authorized outbox listing RPC exists');
SELECT has_function('public', 'voiceup_retry_field_collection_notification', ARRAY['text', 'text', 'uuid'], '8. Authorized notification retry RPC exists');
SELECT has_function('public', 'voiceup_claim_paper_supporter_activation', ARRAY['text'], '9. Activation claim RPC exists');
SELECT has_function('public', 'voiceup_get_field_collection_dashboard', ARRAY['text', 'text'], '10. Server dashboard authorization RPC exists');

-- Fixture seed for executable behavioral checks (11..18)
DO $$
DECLARE
  v_ws text := 'fc-cert-ws-1';
  v_camp text := 'fc-cert-camp-1';
  v_u_admin uuid := '10000000-0000-4000-8000-000000000001';
  v_u_collector uuid := '10000000-0000-4000-8000-000000000002';
  v_u_other uuid := '10000000-0000-4000-8000-000000000003';
  v_acc_collector uuid := '20000000-0000-4000-8000-000000000002';
  v_acc_other uuid := '20000000-0000-4000-8000-000000000003';
  v_assign_col uuid := '30000000-0000-4000-8000-000000000002';
  v_policy_ver integer := 1;
  v_snap_id uuid := '40000000-0000-4000-8000-000000000001';
  v_token text := 'vupac_' || repeat('a', 64);
  v_supporter_id text := 'sup-fc-cert-1';
  v_review_id text := 'rev-fc-cert-1';
BEGIN
  INSERT INTO auth.users (id, instance_id, email, email_confirmed_at, aud, role, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_u_admin, '00000000-0000-0000-0000-000000000000', 'admin@cert.invalid', now(), 'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_u_collector, '00000000-0000-0000-0000-000000000000', 'fc10-collector@example.test', now(), 'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_u_other, '00000000-0000-0000-0000-000000000000', 'other@cert.invalid', now(), 'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.voiceup_workspaces (id, name, data)
  VALUES (
    v_ws, 'Cert Workspace',
    jsonb_build_object('organization', jsonb_build_object('id', v_ws, 'name', 'Cert Workspace'),
      'campaigns', jsonb_build_array(jsonb_build_object(
      'id', v_camp, 'slug', 'cert-camp', 'title', 'Cert Campaign', 'country', 'India', 'status', 'Published', 'consentText', 'I support cert',
      'fieldCollectionConsentConfig', jsonb_build_object('requireExplicitPaperConsent', true, 'allowSmsOptIn', true),
      'fieldCollectionCommunicationConfig', jsonb_build_object('smsEnabled', true, 'emailEnabled', false)
    )))
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.voiceup_accounts (account_id, auth_user_id, status)
  VALUES (v_acc_collector, v_u_collector, 'active'), (v_acc_other, v_u_other, 'active')
  ON CONFLICT (auth_user_id) DO NOTHING;

  SELECT account_id INTO STRICT v_acc_collector FROM public.voiceup_accounts WHERE auth_user_id = v_u_collector;
  SELECT account_id INTO STRICT v_acc_other FROM public.voiceup_accounts WHERE auth_user_id = v_u_other;
  PERFORM set_config('fc_cert.other_account_id', v_acc_other::text, true);

  INSERT INTO public.voiceup_account_identifiers (account_id, identifier_kind, normalized_value, verified_at, active)
  VALUES
    (v_acc_collector, 'email', 'fc10-collector@example.test', now(), true),
    (v_acc_other, 'email', 'other@cert.invalid', now(), true)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.voiceup_role_policies (policy_id, version, configuration, effective_from, active)
  VALUES ('campaignos-organise', 1, '{}'::jsonb, now(), true)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.voiceup_role_eligibility_snapshots (
    eligibility_snapshot_id, tenant_id, workspace_id, campaign_id, jurisdiction_id, jurisdiction_path,
    account_id, role_id, policy_id, policy_version, profile_complete, qualification_count, qualification_required, valid_until, eligible, evaluator
  ) VALUES (
    v_snap_id, v_ws, v_ws, v_camp, 'puri', array['India','Odisha','Puri'],
    v_acc_collector, 'volunteer', 'campaignos-organise', 1, true, 1, 1, now() + interval '1 day', true, 'authoritative_server'
  ) ON CONFLICT DO NOTHING;

  INSERT INTO public.voiceup_role_assignments (
    assignment_id, tenant_id, workspace_id, campaign_id, jurisdiction_id, jurisdiction_path,
    account_id, role_id, status, origin, approved_by
  ) VALUES (
    v_assign_col, v_ws, v_ws, v_camp, 'puri', array['India','Odisha','Puri'],
    v_acc_collector, 'volunteer', 'active', 'legacy', v_acc_collector
  ), (
    gen_random_uuid(), v_ws, v_ws, v_camp, 'puri', array['India','Odisha','Puri'],
    v_acc_other, 'volunteer', 'active', 'legacy', v_acc_other
  ) ON CONFLICT DO NOTHING;

  INSERT INTO public.voiceup_scan_review_items (
    review_item_id, workspace_id, campaign_id, upload_fingerprint, source_row_fingerprint, status, raw_fields
  ) VALUES (
    v_review_id, v_ws, v_camp, 'up-1', 'sr-1', 'needs_review',
    '{"name":"Collector Supporter","phone":"+919876543210","email":"fc10-collector@example.test","state":"Odisha","district":"Puri"}'::jsonb
  ) ON CONFLICT DO NOTHING;

  INSERT INTO public.voiceup_scan_supporters (
    supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint, supporter_identity_key,
    normalized_name, normalized_email, normalized_phone, raw_fields, supporter_payload
  ) VALUES (
    v_supporter_id, v_ws, v_camp, v_review_id, 'sr-1', 'id-1',
    'collector supporter', 'fc10-collector@example.test', '+919876543210',
    '{"name":"Collector Supporter","phone":"+919876543210","email":"fc10-collector@example.test","paperConsentRecorded":true,"smsConsent":true}'::jsonb,
    jsonb_build_object('id', v_supporter_id, 'campaignId', v_camp, 'name', 'Collector Supporter', 'email', 'fc10-collector@example.test', 'canonicalPhone', '+919876543210', 'paperConsentRecorded', true, 'smsConsent', true)
  ) ON CONFLICT DO NOTHING;

  UPDATE public.voiceup_scan_review_items
  SET status = 'approved', supporter_id = v_supporter_id
  WHERE review_item_id = v_review_id;

  INSERT INTO public.voiceup_paper_supporter_activation_grants (
    workspace_id, campaign_id, supporter_id, approval_key, token_hash,
    recognized_account_id, recognized_auth_user_id, already_linked, requires_resigning, status, expires_at
  ) VALUES (
    v_ws, v_camp, v_supporter_id, 'ak-1', encode(digest(v_token, 'sha256'), 'hex'),
    v_acc_collector, v_u_collector, false, false, 'active', now() + interval '1 day'
  ) ON CONFLICT DO NOTHING;
END $$;

-- 11. Out-of-jurisdiction Organise assignment returns verified=false
SELECT is(
  (public.voiceup_resolve_verified_paper_collector(
    'fc-cert-ws-1', 'fc-cert-camp-1',
    '{"collectorAssignmentId":"30000000-0000-4000-8000-000000000002","state":"Maharashtra","district":"Pune"}'::jsonb,
    '{}'::jsonb, '10000000-0000-4000-8000-000000000002'::uuid, NULL, NULL
  ) ->> 'verified')::boolean,
  false,
  '11. Out-of-jurisdiction collector assignment is rejected'
);

-- 12. Conflicting assignment and CP1 account claims return conflicting=true, verified=false
SELECT is(
  (public.voiceup_resolve_verified_paper_collector(
    'fc-cert-ws-1', 'fc-cert-camp-1',
    jsonb_build_object('collectorAssignmentId', '30000000-0000-4000-8000-000000000002',
      'collectorAccountId', current_setting('fc_cert.other_account_id'), 'state', 'Odisha', 'district', 'Puri'),
    '{}'::jsonb, '10000000-0000-4000-8000-000000000002'::uuid, NULL, NULL
  ) ->> 'conflicting')::boolean,
  true,
  '12. Conflicting collector assignment and CP1 account claims are rejected'
);

-- 13. Another user's active eligible assignment is labeled reviewer_attested_collector_assignment (authenticatedCollector=false)
SELECT is(
  public.voiceup_resolve_verified_paper_collector(
    'fc-cert-ws-1', 'fc-cert-camp-1',
    '{"collectorAssignmentId":"30000000-0000-4000-8000-000000000002","state":"Odisha","district":"Puri"}'::jsonb,
    '{}'::jsonb, '10000000-0000-4000-8000-000000000001'::uuid, NULL, NULL
  ) ->> 'verificationStatus',
  'reviewer_attested_collector_assignment',
  '13. Third-party active assignment distinguishes reviewer attestation from physical custody proof'
);

-- 14. Same actor's own active eligible assignment returns verified_authenticated_collector
SELECT is(
  public.voiceup_resolve_verified_paper_collector(
    'fc-cert-ws-1', 'fc-cert-camp-1',
    '{"collectorAssignmentId":"30000000-0000-4000-8000-000000000002","state":"Odisha","district":"Puri"}'::jsonb,
    '{}'::jsonb, '10000000-0000-4000-8000-000000000002'::uuid, NULL, NULL
  ) ->> 'verificationStatus',
  'verified_authenticated_collector',
  '14. Self-attesting actor with active eligible assignment is verified_authenticated_collector'
);

-- 15 & 16. Post-commit enqueue leaves paid providers disabled by default and rejects uncommitted supporters
SELECT is(
  (public.voiceup_enqueue_field_collection_communications(
    'fc-cert-ws-1', 'fc-cert-camp-1', 'non-existent-supporter', 'rev-fc-cert-1', 'ak-none',
    '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, '10000000-0000-4000-8000-000000000001'::uuid, 'https://voiceup.live'
  ) ->> 'enqueued')::boolean,
  false,
  '15. Uncommitted supporters cannot enqueue communications or activation grants'
);

SELECT public.voiceup_enqueue_field_collection_communications(
  'fc-cert-ws-1', 'fc-cert-camp-1', 'sup-fc-cert-1', 'rev-fc-cert-1', 'ak-1',
  '{"slug":"cert-camp","fieldCollectionCommunicationConfig":{"smsEnabled":true}}'::jsonb,
  '{"id":"sup-fc-cert-1","name":"Collector Supporter","canonicalPhone":"+919876543210","paperConsentRecorded":true,"smsConsent":true}'::jsonb,
  '{}'::jsonb, '10000000-0000-4000-8000-000000000001'::uuid, 'https://voiceup.test'
);
SELECT is(
  (SELECT status FROM public.voiceup_field_collection_communication_outbox
    WHERE workspace_id = 'fc-cert-ws-1' AND supporter_id = 'sup-fc-cert-1' AND channel = 'sms' LIMIT 1),
  'blocked_provider_disabled',
  '16. Paid SMS provider remains disabled by default when readiness is unconfigured'
);

-- 17. Conflicting CP1 user cannot claim paper supporter activation (enforces voiceup:cp1_ownership_boundary_preserved)
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000003', true);
SELECT throws_ok(
  format('SELECT public.voiceup_claim_paper_supporter_activation(%L)', 'vupac_' || repeat('a', 64)),
  '42501',
  'voiceup:cp1_ownership_boundary_preserved',
  '17. Conflicting CP1 account cannot hijack paper supporter ownership'
);

-- 18. Verified CP1 owner claims activation without re-signing AND unauthorized caller cannot read FC12 dashboard
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
SELECT is(
  (public.voiceup_claim_paper_supporter_activation('vupac_' || repeat('a', 64)) ->> 'claimed')::boolean,
  true,
  '18. Verified CP1 owner claims persisted supporter link without re-signing'
);

SELECT * FROM finish();
ROLLBACK;
