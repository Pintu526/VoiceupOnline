-- GENERATED. READ-ONLY. Run against DEVELOPMENT first. Shows which prerequisites are already deployed.
SELECT * FROM (VALUES
  ('20261211160000 FC10 communications/activation', to_regclass('public.voiceup_paper_supporter_activation_grants') IS NOT NULL AND to_regclass('public.voiceup_field_collection_communication_outbox') IS NOT NULL),
  ('20261212030000 security remediation (claim fn)', EXISTS (SELECT 1 FROM pg_proc WHERE proname='voiceup_claim_paper_supporter_activation')),
  ('20261213010000 FC15-20 rows/sheets tables', to_regclass('public.voiceup_field_collection_rows') IS NOT NULL AND to_regclass('public.voiceup_field_collection_sheets') IS NOT NULL),
  ('20261215160000 explicit campaign scope (authorization fn)', EXISTS (SELECT 1 FROM pg_proc WHERE proname='voiceup_fc_actor_authorization') AND EXISTS (SELECT 1 FROM pg_proc WHERE proname='voiceup_fc_approve_row_v1')),
  ('20261216010000 permission sync', to_regclass('public.voiceup_participant_communication_suppressions') IS NOT NULL OR to_regclass('public.voiceup_participant_notification_batches') IS NOT NULL),
  ('20261216020000 notification centre', EXISTS (SELECT 1 FROM pg_proc WHERE proname='voiceup_queue_participant_notifications')),
  ('20261216030000 delivery outcome', EXISTS (SELECT 1 FROM pg_proc WHERE proname='voiceup_record_participant_delivery_outcome')),
  ('20261216040000 profile completion', to_regclass('public.voiceup_participant_profile_submissions') IS NOT NULL),
  ('20261216050000 collector attestation', to_regclass('public.voiceup_fc_row_collector_attestations') IS NOT NULL),
  ('20261216065000 teams/allocation/geography/pipeline', to_regclass('public.voiceup_fc_review_leases') IS NOT NULL),
  ('20261216090000 paper certificate status', EXISTS (SELECT 1 FROM pg_proc WHERE proname='voiceup_get_my_paper_certificate_status_v1')),
  ('20261216080000 template header signature', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='voiceup_field_collection_layout_templates' AND column_name='header_signature'))
) AS t(migration, present) ORDER BY 1;
