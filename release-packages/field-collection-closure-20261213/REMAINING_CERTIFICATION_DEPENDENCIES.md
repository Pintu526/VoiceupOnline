# Remaining Certification Dependencies

1. **Database Migration Execution**: Apply `supabase/migrations/20261213010000_fc15_20_scale_sheets_and_direct_access.sql` and `supabase/migrations/20261213020000_fc_operational_closure_and_ai.sql` in the target authorized Supabase project.
2. **Edge Function & Scheduled Worker Secret**: Deploy `supabase/functions/voiceup-field-collection/index.ts` and optionally configure `FC_DURABLE_WORKER_SECRET` if unattended `pg_cron` / webhook ticks will invoke `run_durable_worker_tick`.
3. **Shared Routing & Dependency Review**: Desktop Codex review of `patches/shared-routing-reviewer.patch`, `package.json`, and `package-lock.json` (`pdfjs-dist ^6.5.438`).
4. **Native Scale, Concurrency & Accuracy Certification (Required before 100M Production Sign-Off)**:
   - Execute sequential pgTAP suites (`supabase/tests/fc08_atomic_batch_approval_certification.sql` and `supabase/tests/fc_portal_atomic_certification.sql`) against real PostgreSQL.
   - Execute concurrent multi-session PostgreSQL certification (`FC_CERT_DATABASE_URL=... node supabase/tests/fc_native_concurrent_certification.mjs`) against an authorized PostgreSQL instance.
   - Benchmark 100M-row partitioning, keyset pagination latency, and `SKIP LOCKED` concurrent worker throughput under production DB hardware.
   - Measure real handwritten English, Hindi, and Odia OCR field accuracy on representative physical signature sheets.
   - Complete final security & penetration review.
