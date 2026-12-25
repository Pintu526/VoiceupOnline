# VoiceUp Engine — Independent Review Change Inventory

Regenerated 22 Dec 2026 after the final corrections. Workspace `D:\VoiceUp-Integration`. **Nothing is committed, pushed or deployed, and no hosted database was changed.**

## Baselines (ENG-IR-006)

| Baseline | Commit | Meaning |
| --- | --- | --- |
| Earlier implementation baseline | `1164bf0` | Base used by the first Engine implementation reports |
| Independent review snapshot | `86b12e71b45d7dd8f96820cf04acf584110f15dc` | Commit the independent review was made against |
| Subsequent commits | `3ec0b00`, `ae71868`, `b2e3ea3` | Other workstreams; no Engine files. `b2e3ea3` also commits the two `fix_dependent_*` migrations |
| HEAD reviewed for ENG-IR-011 to 013 | `ae71868d54acfbd67ee8e6a46c978b9cd317a5c6` | |
| Current HEAD | `a5384a568075c142f21459303c794b6119c60953` | Branch `development/voiceup-master` |
| Engine corrections | uncommitted | ENG-IR-001 to ENG-IR-013 exist only in the working tree |

## Findings

| Finding | Before | After | Source | Test |
| --- | --- | --- | --- | --- |
| ENG-IR-001 | Two first saves of a draft could overwrite each other | Saves lock the application; the second gets a conflict | `20261221130000`, lines 14–72 | engineReviewCorrections |
| ENG-IR-002 | Caller could set approver and time | Database sets both; unknown fields refused | `20261221130000`, lines 75–94; `commands.ts` line 114 | engineReviewCorrections |
| ENG-IR-003 | Malformed or inherited action names reached dispatch | Allowlisted, field-checked, HTTP 400 before the database | `commands.ts` lines 248 and 267; `voiceup-engine/index.ts` | PartA |
| ENG-IR-004 | Deployment used an unpinned CLI image | CLI 2.109.1 pinned by SHA-256 and checked first | `supabase-cli.mjs`; `deploy-engine-dev.ps1` | PartA |
| ENG-IR-005 | Breaking upgrades confirmed only in the browser | Database demands an acknowledgement of the exact releases | `20261222010000`, lines 9–117 | PartA |
| ENG-IR-006 | Baselines mixed in the evidence | One baseline table | this document | document |
| ENG-IR-007 | Any hash certified a release | Fresh, passing, bound evidence and an independent human reviewer | `20261222030000`, lines 19–126 | PartB |
| ENG-IR-008 | A key replayed for a different request | Key bound to its request; differences are EN409 | `20261222030000`, from line 129 | PartB |
| ENG-IR-009 | `engine.installation.read` opened the seller and provider portals | One permission per portal, decided by the database | `20261222110000`, lines 17–57; `blueprint.ts` 43–45; `RuntimeApplication.tsx` 115; `client.ts` 82; `drafts.ts` 126–138 | PartC |
| ENG-IR-010 | Runtime rebuilt capabilities with `configuration: {}` | Allowlisted public configuration served and validated; the rest stays on the server | `20261222110000`, lines 127–149 and the runtime function from 151; `registryValidation.ts` 116; `contracts.ts` 40 and 51; `projection.ts` 48 and 79–94 | PartC |
| ENG-IR-011 | A legacy key with an unknown version replayed for any version | Version recovered from agreeing append-only evidence, otherwise refused | `20261222130000`, lines 18-28 and 58-78 | Final |
| ENG-IR-012 | Older roles matched by name, all or nothing per release | Confirmed per membership by an administrator, audited; role by role | `20261222130000`, lines 121-227; `client.ts` portalReview, confirmPortalAccess | Final |
| ENG-IR-013 | Publishing an earlier configuration again was refused by the database | The existing immutable release is returned and the reuse audited | `20261222130000`, lines 279-287 | Final |

## Files (75)

"Delta" marks files changed for ENG-IR-011 to 013.

| Category | Path | Status | Lines | SHA-256 (16) | Delta |
| --- | --- | --- | --- | --- | --- |
| Deployment script | `scripts/engine/compose-engine-dev-apply.mjs` | new | 81 | `1a7f07731a2da5c5` | yes |
| Deployment script | `scripts/engine/deploy-engine-dev.ps1` | new | 253 | `b6ff8fab72bac3c3` | |
| Deployment script | `scripts/engine/dev-connection.mjs` | new | 81 | `10bd07d61a5c18f1` | |
| Deployment script | `scripts/engine/generate-registry-seed.mjs` | new | 38 | `e87db1a53e4888c2` | |
| Deployment script | `scripts/engine/supabase-cli.mjs` | new | 91 | `09c04998bc33abb2` | |
| Document | `docs/engine/COMPETITIVE_EVIDENCE.md` | new | 57 | `523fc67e8df7074f` | |
| Document | `docs/engine/DEVELOPMENT_DEPLOYMENT.md` | new | 75 | `116084073ddd68ec` | yes |
| Document | `docs/engine/ENGINE_REQUIREMENTS_REGISTER.md` | new | 296 | `8b4eb396e5af35b1` | yes |
| Document | `docs/engine/EXECUTION_PLAN.md` | new | 168 | `94d2794a21d33cf3` | |
| Document | `docs/engine/MEASUREMENT_LOG.md` | new | 160 | `4054165a5cc46d46` | yes |
| Document | `docs/engine/REVIEW_CHANGE_INVENTORY.md` | new | this file | n/a | yes |
| Document | `docs/engine/STAGING_ACCEPTANCE.md` | new | 35 | `1ad6844f4ef8b2ef` | yes |
| Document | `docs/engine/requirements/COMPETITIVE_REQUIREMENTS.json` | new | 2332 | `830894c3cf001c81` | |
| Document | `docs/engine/requirements/TAXONOMY.json` | new | 229 | `22ccb796e6f6dfda` | |
| Edge Function | `supabase/functions/voiceup-engine/index.ts` | new | 33 | `048337eec8c2b484` | |
| Hosting route | `public/_redirects` | new | 2 | `549b7eb355838575` | |
| Migration | `supabase/migrations/20261219010000_engine_platform_foundation.sql` | new | 918 | `be1ba56dcb321c25` | |
| Migration | `supabase/migrations/20261219010100_engine_registry_seed.sql` | new | 40 | `c39b61508907fe39` | |
| Migration | `supabase/migrations/20261221090000_engine_runtime_contracts_etag.sql` | new | 59 | `24975fdf88b93a33` | |
| Migration | `supabase/migrations/20261221110000_engine_owner_drafts_runtime_cache.sql` | new | 145 | `2c84b4499462f7bc` | |
| Migration | `supabase/migrations/20261221130000_engine_review_corrections.sql` | new | 96 | `324fa392668729d1` | |
| Migration | `supabase/migrations/20261222010000_engine_activation_acknowledgement.sql` | new | 117 | `510360b66a5b98ad` | |
| Migration | `supabase/migrations/20261222030000_engine_part_b_corrections.sql` | new | 255 | `e07a42866495a2de` | |
| Migration | `supabase/migrations/20261222110000_engine_part_c_corrections.sql` | new | 218 | `fbd8d140130ffaef` | |
| Migration | `supabase/migrations/20261222130000_engine_final_corrections.sql` | new | 313 | `f6937de7c78dc282` | yes |
| Rollback | `supabase/rollbacks/20261219010000_engine_platform_foundation.rollback.sql` | new | 13 | `e104999349f27dfe` | |
| Rollback | `supabase/rollbacks/20261221090000_engine_runtime_contracts_etag.rollback.sql` | new | 29 | `c9c12c5efa6c59ba` | |
| Rollback | `supabase/rollbacks/20261221110000_engine_owner_drafts_runtime_cache.rollback.sql` | new | 54 | `8c0449cc904c37c3` | |
| Rollback | `supabase/rollbacks/20261221130000_engine_review_corrections.rollback.sql` | new | 46 | `c2a320a30caa0bcf` | |
| Rollback | `supabase/rollbacks/20261222010000_engine_activation_acknowledgement.rollback.sql` | new | 37 | `94f7731e07a3fad6` | |
| Rollback | `supabase/rollbacks/20261222030000_engine_part_b_corrections.rollback.sql` | new | 88 | `fb61428b4ea2d44f` | |
| Rollback | `supabase/rollbacks/20261222110000_engine_part_c_corrections.rollback.sql` | new | 128 | `aa57b4dbd3d6114e` | |
| Rollback | `supabase/rollbacks/20261222130000_engine_final_corrections.rollback.sql` | new | 167 | `81e3a2e509e520b8` | yes |
| Source | `src/engine/blueprint.ts` | modified (+52 -1) | 180 | `ceda898da33743e2` | |
| Source | `src/engine/contracts.ts` | modified (+13 -0) | 104 | `4d6ccaa61d5aaf02` | |
| Source | `src/engine/owner/CreateApplication.tsx` | modified (+8 -2) | 272 | `48fbd11c3a09efd1` | |
| Source | `src/engine/owner/LiveApplications.tsx` | new | 99 | `a8412334266dbf48` | |
| Source | `src/engine/owner/OwnerApplication.tsx` | modified (+52 -12) | 293 | `7beecb8fc07eec99` | |
| Source | `src/engine/owner/accountDrafts.ts` | new | 80 | `efb6c5885073445f` | |
| Source | `src/engine/owner/copy.ts` | modified (+36 -1) | 206 | `dc54475aba18094b` | |
| Source | `src/engine/owner/drafts.ts` | modified (+8 -2) | 156 | `92200b81d48e87c4` | |
| Source | `src/engine/owner/main.tsx` | modified (+9 -3) | 20 | `21e5d53083b86e81` | |
| Source | `src/engine/owner/owner.css` | modified (+6 -0) | 204 | `d53ad95029993ca6` | |
| Source | `src/engine/owner/ownerJourney.ts` | new | 164 | `9d5fc24329a5a467` | |
| Source | `src/engine/owner/useOwnerAccount.ts` | new | 43 | `589e17f4fa024d82` | |
| Source | `src/engine/platform/client.ts` | new | 101 | `e7681d2e4f457159` | yes |
| Source | `src/engine/platform/commands.ts` | new | 271 | `f2d1e577f15e615f` | yes |
| Source | `src/engine/registryValidation.ts` | modified (+29 -2) | 191 | `3464f2bd881933c8` | |
| Source | `src/engine/requirements/improvement.ts` | new | 94 | `9961d5ccf2e633dd` | |
| Source | `src/engine/requirements/intelligence.ts` | new | 99 | `fe7b3873d09b61dc` | |
| Source | `src/engine/requirements/model.ts` | new | 197 | `ec0361db9ead7daa` | |
| Source | `src/engine/requirements/traceability.ts` | new | 111 | `cd2e70089931cf6e` | |
| Source | `src/engine/runtime/RuntimeApplication.tsx` | new | 211 | `d1edbf044232c14e` | |
| Source | `src/engine/runtime/copy.ts` | new | 51 | `ce125519c3fad84f` | |
| Source | `src/engine/runtime/projection.ts` | new | 118 | `6ab6e37c026503e7` | |
| Source | `src/engine/runtime/renderers.ts` | new | 25 | `94d9a2dbc573feaf` | |
| Source | `src/engine/runtime/route.ts` | new | 60 | `07878bc016b8088b` | |
| Source | `src/engine/runtime/runtime.css` | new | 22 | `207b324c72f3ca7b` | |
| Source | `src/engine/runtime/upgradeImpact.ts` | new | 63 | `597ad953ffff23a3` | |
| Test | `tests/engineDeployScript.test.mjs` | new | 110 | `fec7189db1b6927c` | yes |
| Test | `tests/engineDevConnection.test.mjs` | new | 161 | `c2d47e7deb070af2` | |
| Test | `tests/enginePlatformCommands.test.mjs` | new | 104 | `d9a71806aea5faf2` | |
| Test | `tests/enginePlatformNative.test.mjs` | new | 370 | `ca3efc591ba5c56d` | yes |
| Test | `tests/engineReviewCorrections.test.mjs` | new | 129 | `374faa1f5aaea8f5` | |
| Test | `tests/engineReviewCorrectionsFinal.test.mjs` | new | 317 | `61b2dbbdd38e3d19` | yes |
| Test | `tests/engineReviewCorrectionsPartA.test.mjs` | new | 288 | `0ecfd68c0fe74c92` | |
| Test | `tests/engineReviewCorrectionsPartB.test.mjs` | new | 199 | `ab823c3491ed3583` | yes |
| Test | `tests/engineReviewCorrectionsPartC.test.mjs` | new | 344 | `2df98d6e4b7e41c3` | yes |
| Test | `tests/engineRuntimeOwnerJourney.test.mjs` | new | 671 | `c4d8b45a54ea175d` | |
| Test | `tests/support/engine-db-bootstrap.sql` | new | 29 | `e90ed00d8bbeb5de` | |
| Test | `tests/support/engineDb.mjs` | new | 92 | `d9fe453d581824d6` | yes |
| Verification SQL | `supabase/verification/engine_compatibility_report.sql` | new | 16 | `36b4a71aa0fb948d` | yes |
| Verification SQL | `supabase/verification/engine_foundation_dev_preflight.sql` | new | 79 | `14068df5cf9e7867` | yes |
| Verification SQL | `supabase/verification/engine_foundation_dev_smoke.sql` | new | 92 | `40b180e58f73c82b` | yes |
| Verification SQL | `supabase/verification/participant_services_dev_ledger_reconciliation.sql` | modified (+27 -3) | 337 | `320ee8ed11b2d447` | yes |

## Migrations (full SHA-256, pinned by tests)

| Migration | Kind | SHA-256 |
| --- | --- | --- |
| `20261219010000_engine_platform_foundation` | Historical | `be1ba56dcb321c25f8fd1e01984ecd48e69d8f1b231a42b64d371a7aca5baff7` |
| `20261219010100_engine_registry_seed` | Historical | `c39b61508907fe3902ef9225573754191d2e65ec7ace887fc3c15983e1f6438f` |
| `20261221090000_engine_runtime_contracts_etag` | Forward | `24975fdf88b93a3329b379d1b114c82c2e85a285e82b2270a42f29410545b379` |
| `20261221110000_engine_owner_drafts_runtime_cache` | Forward | `2c84b4499462f7bc62daf6266d63027b548753fb61254ccbd2d3df6be005b7be` |
| `20261221130000_engine_review_corrections` | Forward | `324fa392668729d1dc4fc333fbe1227ec1acf5fc0af668272db327abb62c7906` |
| `20261222010000_engine_activation_acknowledgement` | Forward | `510360b66a5b98adaf4e9c43599112b8c33785c6136413c47ef88cc28a12c7a4` |
| `20261222030000_engine_part_b_corrections` | Forward | `e07a42866495a2de37388a44e28c5f429489c81ba598b906a2d3a2d325e47e84` |
| `20261222110000_engine_part_c_corrections` | Forward | `fbd8d140130ffaef922b1ca01c677c9a0ee98af7d9434df7549b0acc14825a22` |
| `20261222130000_engine_final_corrections` | Forward | `f6937de7c78dc2828c0716ebd982ff4b2c98bca3f5d4b8828c6dc21c34faae58` |

The two historical migrations have the same hashes as in the first evidence package. The forward migration test also refuses any forward migration that alters or removes foundation tables.

## Test infrastructure and Field Collection changes (22 Dec 2026, after the Engine corrections)

Not Engine functionality; review and stage separately. `tests/support/engineDb.mjs` (listed above) also stops its server when setup fails.

| Path | Change | Lines | SHA-256 (16) |
| --- | --- | --- | --- |
| `tests/support/nativePg.mjs` | Ports from the operating system, bounded retry, UTF-8 cluster, encoding check, safe cleanup | 105 | `be54271db1821078` |
| `tests/nativePgHarness.test.mjs` | New: tests of the helper, process cleanup, Hindi and Odia | 141 | `047f18650b29cfb3` |
| `tests/pncNativeConcurrency.test.mjs` | Uses the shared helper; assertions unchanged | 60 | `72aa9cc7397a795c` |
| `tests/support/fcOpsDb.mjs` | Applies the dashboard migration | 77 | `41b0a1367323acb4` |
| `tests/fcDashboardEquivalence.test.mjs` | New: dashboard output equals the previous version | 106 | `309cc38d39acf9aa` |
| `tests/publicCampaignBranding.test.mjs` | One source check expects the null-safe form | 39 | `36ec7a806fb225c7` |
| `tests/publicSigningConsentEnforcement.test.mjs` | Three source checks expect the null-safe form | 561 | `6b26853216fe60b3` |
| `supabase/migrations/20261222150000_fc_dashboard_single_scan.sql` | New Field Collection forward migration | 133 | `c1c96199ffaaf449` |
| `supabase/rollbacks/20261222150000_fc_dashboard_single_scan.rollback.sql` | Its rollback | 115 | `e575cc16df9d9dec` |

Migration `20261222150000_fc_dashboard_single_scan` full SHA-256: `c1c96199ffaaf449b8fce311fa10de900d3159f7f3e988cc840413d28c3cb0c4`. It is not in the participant services package (five fixed migrations) nor in the Engine deployment list, so it needs its own approved application to Development. The ledger check also gained the other workstream's committed `20261222104500_align_screen_otp_email_required_fields`.

## Excluded: other work in the same folder

Not part of this change set and not modified. The two migrations were committed by the other workstream in `b2e3ea3`:

- `supabase/migrations/20261222090000_fix_dependent_identity_provider_id.sql` (SHA-256 `85d0c5ac51bcd568d33a5fe4495b5cfd97d4a60a48a6dc486f4303d29907b399`)
- `supabase/migrations/20261222091500_fix_dependent_deferred_email_confirm.sql` (SHA-256 `b344694b927e91810b96692d09a5a1a03b8b88aef8d8a59db38b8c4eb16d783f`)
- `.campaignos-validation-9f0a1c4/`, `dist-acceptance/`, `data/fc-storage-04-recovery-20261218/`, `docs/requirements/`, `release-packages/`, `.digit-tmp.mjs`, `scripts/.dbg*.mjs`

The ledger check lists both migrations, as authorized. Its generated companion `participant_services_dev_ledger_reconciliation_sql_editor.sql` still lists 133 files. Running `pncVerificationScript` with PGlite rewrites it; after each verification run the committed content was put back.

## Test evidence

See MEASUREMENT_LOG.md, increment 12: 2,345 tests, 2,334 passed, 11 skipped, 0 failed on PostgreSQL 16.16.

## Unresolved

1. Independent delta review before any commit.
2. On Windows: `npm run build`, the regression, and the Field Collection performance test.
3. Hosted Development deployment, then Cloudflare browser acceptance.
4. No screen yet for granting portal roles or confirming older ones; both need a function call.
5. `20261222150000_fc_dashboard_single_scan` needs its own approved application to Development.
6. Seller and provider portals still have no commerce or service functions, as instructed.

## Staging of exactly this change set (after review only; not executed)

```powershell
git add -- docs/engine/COMPETITIVE_EVIDENCE.md docs/engine/DEVELOPMENT_DEPLOYMENT.md docs/engine/ENGINE_REQUIREMENTS_REGISTER.md docs/engine/EXECUTION_PLAN.md docs/engine/MEASUREMENT_LOG.md docs/engine/REVIEW_CHANGE_INVENTORY.md docs/engine/STAGING_ACCEPTANCE.md docs/engine/requirements/COMPETITIVE_REQUIREMENTS.json docs/engine/requirements/TAXONOMY.json public/_redirects scripts/engine/compose-engine-dev-apply.mjs scripts/engine/deploy-engine-dev.ps1 scripts/engine/dev-connection.mjs scripts/engine/generate-registry-seed.mjs scripts/engine/supabase-cli.mjs src/engine/blueprint.ts src/engine/contracts.ts src/engine/owner/CreateApplication.tsx src/engine/owner/LiveApplications.tsx src/engine/owner/OwnerApplication.tsx src/engine/owner/accountDrafts.ts src/engine/owner/copy.ts src/engine/owner/drafts.ts src/engine/owner/main.tsx src/engine/owner/owner.css src/engine/owner/ownerJourney.ts src/engine/owner/useOwnerAccount.ts src/engine/platform/client.ts src/engine/platform/commands.ts src/engine/registryValidation.ts src/engine/requirements/improvement.ts src/engine/requirements/intelligence.ts src/engine/requirements/model.ts src/engine/requirements/traceability.ts src/engine/runtime/RuntimeApplication.tsx src/engine/runtime/copy.ts src/engine/runtime/projection.ts src/engine/runtime/renderers.ts src/engine/runtime/route.ts src/engine/runtime/runtime.css src/engine/runtime/upgradeImpact.ts supabase/functions/voiceup-engine/index.ts supabase/migrations/20261219010000_engine_platform_foundation.sql supabase/migrations/20261219010100_engine_registry_seed.sql supabase/migrations/20261221090000_engine_runtime_contracts_etag.sql supabase/migrations/20261221110000_engine_owner_drafts_runtime_cache.sql supabase/migrations/20261221130000_engine_review_corrections.sql supabase/migrations/20261222010000_engine_activation_acknowledgement.sql supabase/migrations/20261222030000_engine_part_b_corrections.sql supabase/migrations/20261222110000_engine_part_c_corrections.sql supabase/migrations/20261222130000_engine_final_corrections.sql supabase/rollbacks/20261219010000_engine_platform_foundation.rollback.sql supabase/rollbacks/20261221090000_engine_runtime_contracts_etag.rollback.sql supabase/rollbacks/20261221110000_engine_owner_drafts_runtime_cache.rollback.sql supabase/rollbacks/20261221130000_engine_review_corrections.rollback.sql supabase/rollbacks/20261222010000_engine_activation_acknowledgement.rollback.sql supabase/rollbacks/20261222030000_engine_part_b_corrections.rollback.sql supabase/rollbacks/20261222110000_engine_part_c_corrections.rollback.sql supabase/rollbacks/20261222130000_engine_final_corrections.rollback.sql supabase/verification/engine_compatibility_report.sql supabase/verification/engine_foundation_dev_preflight.sql supabase/verification/engine_foundation_dev_smoke.sql supabase/verification/participant_services_dev_ledger_reconciliation.sql tests/engineDeployScript.test.mjs tests/engineDevConnection.test.mjs tests/enginePlatformCommands.test.mjs tests/enginePlatformNative.test.mjs tests/engineReviewCorrections.test.mjs tests/engineReviewCorrectionsFinal.test.mjs tests/engineReviewCorrectionsPartA.test.mjs tests/engineReviewCorrectionsPartB.test.mjs tests/engineReviewCorrectionsPartC.test.mjs tests/engineRuntimeOwnerJourney.test.mjs tests/support/engine-db-bootstrap.sql tests/support/engineDb.mjs
```

## SaaS manufacturing increment (24 Dec 2026)

A separate change set, on top of `caafd7f`. Files, hashes, patch, tests and rollback: `release-packages/engine-saas-20261224/`.
