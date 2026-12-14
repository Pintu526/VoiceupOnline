# Migration Dependency Analysis & Rollback Runbook

## Exact Dependency Order (Do NOT Execute Without Explicit Owner Authorization)
1. `20260720010000_field_collection_atomic_approval.sql` (normalized review/supporter/ledger/audit baseline + compatibility trigger)
2. `20260720040000_field_collection_approval_insert_fix.sql`
3. `20261211120000_fc07_2_authoritative_duplicate_identity_protection.sql` (canonical phone/email helpers `voiceup_normalize_indian_phone`, `voiceup_identity_key`)
4. `20261211130000_fc08_atomic_idempotent_batch_approval.sql`
5. `20261211150000_fc09_consent_private_evidence_attribution.sql`
6. `20261211160000_fc10_communications_and_supporter_activation.sql`
7. `20261213010000_fc15_20_scale_sheets_and_direct_access.sql` (batches, sheets, rows, jobs, Force RLS, `voiceup_fc_actor_authorization`)
8. `20261213020000_fc_operational_closure_and_ai.sql` (source_documents, persistence_attempts, assignments, layout_templates, correction_rules, hardened lease/upsert/approve RPCs)

## Pre-Migration Mandatory Backup
```bash
pg_dump "$TARGET_DB_URL" --format=custom --file="voiceup_pre_fc_$(date +%Y%m%d_%H%M%S).dump"
```

## Additive Rollback Procedure (Zero Data Destruction First)
Because `20261213010000` and `20261213020000` are additive relative to prior CampaignOS tables:
1. Disable Edge Function traffic / scheduled worker cron first.
2. Restore pre-migration snapshot (`pg_restore --clean --if-exists`) on dedicated staging/isolated instance OR drop only new FC15–FC-R06 objects in reverse dependency order if rolling back prior to production writes:
```sql
begin;
drop table if exists public.voiceup_field_collection_persistence_attempts cascade;
drop table if exists public.voiceup_field_collection_source_documents cascade;
drop table if exists public.voiceup_field_collection_correction_rules cascade;
drop table if exists public.voiceup_field_collection_layout_templates cascade;
drop table if exists public.voiceup_field_collection_assignments cascade;
drop table if exists public.voiceup_field_collection_jobs cascade;
drop table if exists public.voiceup_field_collection_rows cascade;
drop table if exists public.voiceup_field_collection_sheets cascade;
drop table if exists public.voiceup_field_collection_batches cascade;
commit;
```
