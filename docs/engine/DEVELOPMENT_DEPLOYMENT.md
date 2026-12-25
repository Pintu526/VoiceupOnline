# VoiceUp Engine — Development Deployment Steps (R0)

Target: Supabase project `ravweavcfrpiykfgtmbf` (Development) only. Production is never touched. Workspace `D:\VoiceUp-Integration`, branch `development/voiceup-master`.

## What is deployed

| Item | Kind | Changed since 18 Dec? | How it is applied |
| --- | --- | --- | --- |
| `20261219010000_engine_platform_foundation.sql` | Historical migration | No | Only if preflight reports `ENGINE_NOT_APPLIED`; with 20261219010100 in one transaction with ledger rows. SHA-256 `be1ba56dcb321c25f8fd1e01984ecd48e69d8f1b231a42b64d371a7aca5baff7` |
| `20261219010100_engine_registry_seed.sql` | Historical migration | No | Same transaction. SHA-256 `c39b61508907fe3902ef9225573754191d2e65ec7ace887fc3c15983e1f6438f` |
| `20261221090000_engine_runtime_contracts_etag.sql` | **New forward migration** (AR-03, AR-04) | New | If `FORWARD_PENDING 20261221090000`; own transaction and ledger row. SHA-256 `24975fdf88b93a3329b379d1b114c82c2e85a285e82b2270a42f29410545b379` |
| `20261221110000_engine_owner_drafts_runtime_cache.sql` | **New forward migration** (R2 owner drafts, private caching, RFC 9110 If-None-Match) | New | If `FORWARD_PENDING 20261221110000`; after 20261221090000; own transaction and ledger row. SHA-256 `2c84b4499462f7bc62daf6266d63027b548753fb61254ccbd2d3df6be005b7be` |
| `20261221130000_engine_review_corrections.sql` | **New forward migration** (ENG-IR-001 draft serialization, ENG-IR-002 authoritative approval) | New | If `FORWARD_PENDING 20261221130000`; after 20261221110000; own transaction and ledger row. SHA-256 `324fa392668729d1dc4fc333fbe1227ec1acf5fc0af668272db327abb62c7906` |
| `20261222010000_engine_activation_acknowledgement.sql` | **New forward migration** (ENG-IR-005) | New | If `FORWARD_PENDING 20261222010000`; after 20261221130000; own transaction and ledger row. SHA-256 `510360b66a5b98adaf4e9c43599112b8c33785c6136413c47ef88cc28a12c7a4` |
| `20261222030000_engine_part_b_corrections.sql` | **New forward migration** (ENG-IR-007, ENG-IR-008) | New | If `FORWARD_PENDING 20261222030000`; after 20261222010000; own transaction and ledger row. SHA-256 `e07a42866495a2de37388a44e28c5f429489c81ba598b906a2d3a2d325e47e84` |
| `20261222110000_engine_part_c_corrections.sql` | **New forward migration** (ENG-IR-009, ENG-IR-010) | New | If `FORWARD_PENDING 20261222110000`; after 20261222030000; own transaction and ledger row. SHA-256 `fbd8d140130ffaef922b1ca01c677c9a0ee98af7d9434df7549b0acc14825a22` |
| `20261222130000_engine_final_corrections.sql` | **New forward migration** (ENG-IR-011, 012, 013) | New | If `FORWARD_PENDING 20261222130000`; after 20261222110000; own transaction and ledger row. SHA-256 `f6937de7c78dc2828c0716ebd982ff4b2c98bca3f5d4b8828c6dc21c34faae58` |
| `20261224090000_engine_commercial_hierarchy.sql` | **New forward migration** (SaaS businesses, plans, licences) | New, **awaiting independent review** | If `FORWARD_PENDING 20261224090000`; after 20261222130000; own transaction and ledger row. SHA-256 `e4e4b4ae514d32f606d1ca33066cc847a95dfb062a84c32fe0c43d396f532a86` |
| `20261224093000_engine_marketplace_operations.sql` | **New forward migration** (listings, orders, quotations) | New, **awaiting independent review** | If `FORWARD_PENDING 20261224093000`; after 20261224090000; own transaction and ledger row. SHA-256 `4d093cd80808aa4c4be2b4d83a1b3b640cac6c5d93ed935849395205da06eb7a` |
| `supabase/functions/voiceup-engine` | Edge Function | **Yes, by bundle:** `index.ts` changed for ENG-IR-003, and it bundles `src/engine/platform/commands.ts` and the kernel, changed for ENG-IR-002, 003, 007, 009 and 010 | Deployed by `-Step Deploy` |
| Frontend (`src/engine/**`, `public/_redirects`) | Static site | Yes (R1, R2, AR-03 client) | Cloudflare staging build from the reviewed commit; not part of this script |

**Order:** deploy the database and Edge Function before the frontend. The new frontend asks `voiceup_engine_portal` for portal admission; against an older database the portals show an error and admit nobody (public browsing still works).

**Before deploying:** run `supabase/verification/engine_compatibility_report.sql` in the Development SQL Editor (read-only). It counts members whose portal access needs confirmation (ENG-IR-012) and installations without a provisioning run (ENG-IR-011). An error that `engine.installation` does not exist means nothing is affected.

**After deploying, if members need confirmation:** an installation administrator lists them with `voiceup_engine_portal_review` and confirms each with `voiceup_engine_confirm_portal_access` (membership, portal, true, reason), using their own signed-in session. Until then those members enter no portal.

**Not in this deployment:** `20261222090000_fix_dependent_identity_provider_id` and `20261222091500_fix_dependent_deferred_email_confirm` belong to another workstream. They are listed in the shared ledger check only; this script never applies them.

No historical migration is modified or re-applied. Any later schema correction is a new forward migration added to `ENGINE_DEV_FORWARD` in `scripts/engine/compose-engine-dev-apply.mjs` (the preflight and smoke files list it too; a test enforces this).

## Supabase CLI (ENG-IR-004)

The script uses the official Supabase CLI 2.109.1 Linux AMD64 release archive, pinned by SHA-256 `36d87b7fe6b4bcfe89ac47a4354e526cff22480224de426d7b370f6934556976`, downloaded once to `%TEMP%\voiceup-supabase-cli-2.109.1`, verified and re-extracted on every run, and executed in the Debian-based `postgres:17` image with the repository mounted read-only. Before any database change it checks the CLI version and, with one read-only Management API request, that the access token can read exactly `ravweavcfrpiykfgtmbf`. A token scoped to that project is enough; the account-wide project list is not requested. Overrides: `VOICEUP_SUPABASE_CMD` (local CLI), `SUPABASE_CLI_IMAGE` (CLI image), `SUPABASE_CLI_RUNNER_IMAGE` (runner for the pinned binary). Read-only check: `.\scripts\engine\deploy-engine-dev.ps1 -Step Cli`.

## Steps

1. Offline checks and a read-only look at the current state (no change is made):

```powershell
Set-Location D:\VoiceUp-Integration; Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force; .\scripts\engine\deploy-engine-dev.ps1 -Step Check; .\scripts\engine\deploy-engine-dev.ps1 -Step Preflight
```

Expected: `PASS: offline Engine checks.` then `Foundation applied: True|False. Pending forward migrations: 20261221090000, 20261221110000, 20261221130000, 20261222010000, 20261222030000, 20261222110000, 20261222130000|...|none.` The connection string is asked for once per PowerShell window.

2. Deploy (checks the CLI first, then applies only what step 1 reported as pending, after typing `APPLY-ENGINE-DEV`; then deploys the Edge Function and runs the read-only smoke):

```powershell
.\scripts\engine\deploy-engine-dev.ps1 -Step Deploy
```

Expected: `Pending Engine migrations: ...`, one `Applied ...` line per transaction, the Supabase CLI deploy output for `voiceup-engine`, then only `PASS` notices including `PASS runtime serves release contracts and ETag (20261221090000)` `PASS owner drafts and private runtime caching (20261221110000)` `PASS draft creation serialized and approval metadata authoritative (20261221130000)`, `PASS certification evidence contract and provisioning idempotency records (20261222030000)` `PASS portal permissions and public configuration projection (20261222110000)` and `PASS final review corrections (20261222130000)`, and a final `ROLLBACK` of the smoke transaction. Running step 2 again reports `nothing to do` for migrations.

3. Record the evidence: the console output of steps 1 and 2 (no secrets are printed). The register's R0 row moves to DEVELOPMENT VERIFIED only with that output.

## If something fails

| Message | Meaning | Action |
| --- | --- | --- |
| `Could not reach the Development database` | Network or Docker; credentials kept | Run the same command again |
| `rejected the user or password` | Credentials cleared | Run again and paste the Session pooler string once |
| `Engine foundation is not applied; forward migration refused` | Ordering protection | Should not happen through `-Step Deploy`; report it |
| `already recorded in the migration ledger` | Replay protection | Nothing applied; run `-Step Preflight` |

Rollback of forward migrations (Development only, newest first, if review requires; verified natively to restore exactly the previous schema): `supabase/rollbacks/20261222130000_engine_final_corrections.rollback.sql` (removes portal confirmations; their audit events stay), then `supabase/rollbacks/20261222110000_engine_part_c_corrections.rollback.sql` (restores the ENG-IR-009 and ENG-IR-010 gaps), then `supabase/rollbacks/20261222030000_engine_part_b_corrections.rollback.sql`, then `supabase/rollbacks/20261222010000_engine_activation_acknowledgement.rollback.sql`, then `supabase/rollbacks/20261221130000_engine_review_corrections.rollback.sql` (restores the ENG-IR-001 race; not recommended), then `supabase/rollbacks/20261221110000_engine_owner_drafts_runtime_cache.rollback.sql` (drops owner drafts: export them first) then `supabase/rollbacks/20261221090000_engine_runtime_contracts_etag.rollback.sql`, each with deletion of its ledger row in the same transaction. Releases, installations and memberships are not touched.

## Baselines (ENG-IR-006)

| Baseline | Commit | Meaning |
| --- | --- | --- |
| Earlier implementation baseline | `1164bf0` | Base used by the first Engine implementation reports |
| Independent review snapshot | `86b12e71b45d7dd8f96820cf04acf584110f15dc` | Commit the independent review was made against |
| Subsequent commits | `3ec0b00`, `ae71868`, `b2e3ea3` | Other workstreams; no Engine files. `b2e3ea3` also commits the two `fix_dependent_*` migrations |
| HEAD reviewed for ENG-IR-011 to 013 | `ae71868d54acfbd67ee8e6a46c978b9cd317a5c6` | |
| Current HEAD | `b2e3ea32e8a5d63d8f5b0b4bb342c8614b0f186d` | Branch `development/voiceup-master` |
| Engine corrections | uncommitted | ENG-IR-001 to ENG-IR-013 exist only in the working tree |
