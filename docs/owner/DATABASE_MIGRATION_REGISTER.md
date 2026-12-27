# Database Migration Register (Development `ravweavcfrpiykfgtmbf`)

- **Verified Read-Only:** 2026-12-27 IST via `npx supabase db query --linked`
- **Total Applied Rows in `supabase_migrations.schema_migrations`:** **`85`**
- **Earliest Ledger Row:** `20261129040000_automatic_trial_expiry_pause`
- **Latest Ledger Row:** `20261225070000_engine_invitation_role_hardening`
- **Shared DB Migrations Executed in This Handover:** **ZERO**

## Key Explicitly Verified Migrations

| Version | Name | Dev Ledger Status | Relevance |
|---------|------|-------------------|-----------|
| `20261129040000` | `automatic_trial_expiry_pause` | **APPLIED (`PASS`)** | Explains why `odisha-cow-slaughter-prevention-act-2024` transitioned to `Paused` after trial expiry (`2026-11-26`). |
| `20261213041000` | `authority_intelligence_public_projection` | **APPLIED (`PASS`)** | Trigger `voiceup_strip_authority_research_from_public_index()` verified verbatim: strips private `intelligence` while keeping all 147 public MLA routing fields in order. |
| `20261215030000` | `voiceup_development_reconciled_baseline` | **APPLIED (`PASS`)** | Reconciled CampaignOS baseline. |
| `20261222090000` | `fix_dependent_identity_provider_id` | **APPLIED (`PASS`)** | Dependent identity fix (still pending Auth Log confirmation for `C1-DEF-04`). |
| `20261222091500` | `fix_dependent_deferred_email_confirm` | **APPLIED (`PASS`)** | Dependent deferred email confirm fix. |
| `20261222150000` | `fc_dashboard_single_scan` | **APPLIED (`PASS`)** | Field Collection dashboard RPC. |
| `20261223000000` | `fund_server_ledger` | **APPLIED (`PASS`)** | PostgreSQL paise Fund ledger. |
| `20261223010000` | `prove_server_evidence` | **APPLIED (`PASS`)** | Prove milestones & evidence registry. |
| `20261223020000` | `appeal_private_pdf_archive` | **APPLIED (`PASS`)** | Private SHA-256 archived appeal letters. |
| `20261223030000` | `citizen_reminder_preferences` | **APPLIED (`PASS`)** | Opt-in reminder preferences. |
| `20261224090000` – `20261224187000` | 32 Engine feature migrations | **APPLIED (`PASS`)** | All 32 applied sequentially on `ravweavcfrpiykfgtmbf` (`8a8c16f`). |
| `20261225010000` | `fc_approval_projection` | **APPLIED (`PASS`)** | Field Collection approval projection. |
| **`20261225020000`** | **`campaign_studio_zoom_percent`** | **APPLIED (`PASS`)** | **Explicitly verified present in `supabase_migrations.schema_migrations`.** |
| `20261225030000` | `petition_owner_recipient` | **APPLIED (`PASS`)** | Returns `selectedAuthorityId` in `voiceup_read_owned_supporter_dashboard`. |
| `20261225040000` | `appeal_owner_storage` | **APPLIED (`PASS`)** | Owner storage RLS for private appeal vault. |
| `20261225050000` | `ir01_campaign_studio_bounded_conflict` | **APPLIED (`PASS`)** | Bounded deterministic conflict handling (`IR-01`). |
| `20261225060000` | `ir01_postgrest_pt409_conflict` | **APPLIED (`PASS`)** | PostgREST `PT409` status mapping (`IR-01`). |
| `20261225070000` | `engine_invitation_role_hardening` | **APPLIED (`PASS`)** | Hardened Engine invitation role assignment. |

## Pending Local Draft Migrations (NOT Applied to Shared Dev DB)

| Version | File | Status | Purpose |
|---------|------|--------|---------|
| **`20261227010000`** | `supabase/migrations/20261227010000_public_portal_directory.sql` | **LOCAL DRAFT ONLY (Pending owner review)** | Creates `voiceup_public_portals`, `voiceup_public_portal_workspaces` (organisation-level opt-in), `voiceup_public_portal_campaigns` (campaign opt-in/exclusion/override), deny-by-default RLS, `voiceup_list_public_portal_campaigns` (reads organiser `featured`/`displayOrder`, includes `heroImagePosition`/`block`, strips `data:` URIs), `voiceup_resolve_public_portal_campaign`, `voiceup_read_public_portal_participation_summary`, and 3 `service_role`-only admin RPCs. |

## Odisha Electoral Authority Migration Requirement
- **New DB migrations required:** **`0`**. All 147 MLA `AuthorityRule` rows persist inside `voiceup_workspaces.data` (`375,427 B` full) and project cleanly to `voiceup_public_campaign_index.authorities` (`119,464 B` stripped via `20261213041000`).

## Pre-Engine Recoverable Backup Reference
- `D:\VoiceUp-Checkpoints\dev-db-before-engine-20261225\dev_public_engine_migrations.dump` (`5.00 MB`, `-Fc -Z 6`, SHA-256 `7117AD6D4E9922DF65EB5796D30980F6E054E82AB913EABC77290871AF58B2E0`, isolated PG 17 restore passed `DATA_ERRS=0`).
