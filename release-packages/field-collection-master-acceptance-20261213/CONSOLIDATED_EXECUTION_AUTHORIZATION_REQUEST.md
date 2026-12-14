# Consolidated Execution Authorization Request (Blocked Gates Only)

Everything locally implementable within Field Collection ownership is complete and verified locally. The following external actions are **BLOCKED** pending explicit owner authorization and target environment credentials:

1. **Database Migration Authorization (Isolated Certification DB First -> Production)**:
   - Authorize applying `supabase/migrations/20261213010000_fc15_20_scale_sheets_and_direct_access.sql` and `supabase/migrations/20261213020000_fc_operational_closure_and_ai.sql` after `pg_dump`.
2. **Native Certification Execution**:
   - Provide `FC_CERT_DATABASE_URL` for an isolated PostgreSQL + pgTAP database to execute:
     - Sequential pgTAP: `psql "$FC_CERT_DATABASE_URL" -f supabase/tests/fc_portal_atomic_certification.sql` (plus `fc08`, `fc09`, `fc10` sql suites)
     - Concurrent Multi-Session Suite: `FC_CERT_DATABASE_URL="..." node supabase/tests/fc_native_concurrent_certification.mjs`
3. **Edge Function & Unattended Worker Deployment**:
   - Authorize deploying `supabase/functions/voiceup-field-collection/index.ts`, setting `FC_DURABLE_WORKER_SECRET`, provisioning container/VM hosting for `scripts/fc-unattended-ocr-worker.mjs`, and staging free local `.traineddata.gz` packs (`eng`, `hin`, `ori`) into `FC_TESSDATA_DIR`.
4. **Physical OCR Accuracy & 100M Load Certification**:
   - Provide authorized anonymized handwritten sheet specimens (EN/HI/OR) for ground-truth OCR accuracy measurement and 100M partitioned PostgreSQL throughput hardware.
5. **Specification Clarification Request**:
   - Confirm whether approved requirements beyond `FC01–FC20` and `FC-A` exist for IDs `FC-B–FC-H`, as no specifications for `FC-B–FC-H` were present in the repository.
