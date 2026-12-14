# Exact Deliverable Inventory

## Source, Scripts, Tests, SQL & Edge Function
- `source/src/documentIntelligence/pdfIngestion.ts`
- `source/src/documentIntelligence/layoutUnderstanding.ts`
- `source/src/documentIntelligence/smartCapture.ts`
- `source/src/documentIntelligence/consensus.ts`
- `source/src/documentIntelligence/index.ts`
- `source/src/documentCamera/DocumentCamera.tsx`
- `source/src/fieldCollection/types.ts`
- `source/src/fieldCollection/portalClient.ts`
- `source/src/fieldCollection/ingest.ts`
- `source/src/fieldCollection/evidenceIntegrity.ts`
- `source/src/fieldCollection/ocrOutcome.ts`
- `source/src/fieldCollection/queueWorker.ts`
- `source/src/fieldCollection/headlessQueueRunner.ts`
- `source/src/fieldCollection/unattendedOcrWorker.ts`
- `source/src/fieldCollection/exceptionCopilot.ts`
- `source/src/fieldCollection/duplicateIntelligence.ts`
- `source/src/fieldCollection/adaptiveLearning.ts`
- `source/src/fieldCollection/qualitySupervisor.ts`
- `source/src/fieldCollection/workAllocation.ts`
- `source/src/fieldCollection/operationsAdvisor.ts`
- `source/src/fieldCollection/nlOperationsAssistant.ts`
- `source/src/fieldCollection/i18n.ts`
- `source/src/fieldCollection/MobileEvidenceReview.tsx`
- `source/src/fieldCollection/OperationsCommandCenter.tsx`
- `source/src/fieldCollection/FieldCollectionPortal.tsx`
- `source/src/fieldCollection/index.ts`
- `source/scripts/fc-unattended-ocr-worker.mjs`
- `source/tests/fc_phase_a_c_closure.test.mjs`
- `source/tests/fc_scale_and_accuracy_benchmark.mjs`
- `source/supabase/migrations/20261213010000_fc15_20_scale_sheets_and_direct_access.sql`
- `source/supabase/migrations/20261213020000_fc_operational_closure_and_ai.sql`
- `source/supabase/functions/voiceup-field-collection/index.ts`
- `source/supabase/tests/fc_portal_atomic_certification.sql`
- `source/supabase/tests/fc_native_concurrent_certification.mjs`

## Dependency Manifests
- `source/package.json`
- `source/package-lock.json`

## Reversible Patches
- `patches/field-collection-master-closure-20261213.patch`
- `patches/dependencies-pdfjs-dist.patch`
- `patches/shared-routing-reviewer.patch`

## Reports, Runbooks & Logs
- `README.md`
- `REQUIREMENT_ACCEPTANCE_MATRIX.md`
- `SECURITY_REVIEW_REPORT.md`
- `UNATTENDED_OCR_WORKER_RUNBOOK.md`
- `SCALE_AND_OCR_BENCHMARK_REPORT.md`
- `MIGRATION_AND_ROLLBACK_RUNBOOK.md`
- `SHARED_INTEGRATION_RECONCILIATION.md`
- `CONSOLIDATED_EXECUTION_AUTHORIZATION_REQUEST.md`
- `logs/*.log` (6 verified post-edit execution logs)
- `screenshots/*.png` (7 verified desktop & mobile PNG screenshots)
