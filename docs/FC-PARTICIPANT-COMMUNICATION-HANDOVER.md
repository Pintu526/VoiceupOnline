# Field Collection and Participant Services: requirements tracker

Single owner: Claude (Codex is not active). Branch `development/voiceup-master`. Development only. No Production changes, no live bulk messaging, no migrations applied.

Status values: PASS (verified with evidence), FAIL, NOT TESTED (code written, not compiled or run), NOT STARTED.
Nothing below is PASS. The terminal was unavailable (device out of disk space), so no `tsc`, tests, build or migration run has happened. The operator verifies independently.

## Corrections made in this pass

| # | Issue | Result |
|---|---|---|
| 1 | Manual entry saved against a sheet from a different batch | Fixed in `FieldCollectionPortal.tsx`: a `sheetBatchRef` records the batch each server sheet was registered in; manual save uses that batch and refuses (inputs preserved) when it cannot be confirmed. NOT TESTED |
| 2 | SQL names and contracts unverified | Checked against `20260720010000` (scan tables), `20261211160000` (outbox, grants, FC12 dashboard, recognition, claim) and `20261119022000` (phone normalizer). Outbox columns, status list, `attempt_count 0..5`, `max_attempts`, `next_attempt_at`, `provider_message_id`, `sent_at` confirmed. `voiceup_organise_path_contains` and `voiceup_field_collection_batches` are still guarded by an existence check in migration 01 (not independently confirmed). NOT TESTED |
| 3 | Abandoned sending jobs | Migration 03 adds `voiceup_recover_abandoned_participant_deliveries`: the lease is `status='sending' AND updated_at` (the outbox has no lease column). Expired rows re-queue with linear backoff and a counted attempt; exhausted attempts, or rows older than 23 h (provider idempotency window), fail. Tests are never auto re-sent. The worker calls it first. NOT TESTED |
| 4 | JSX shim | Portal now uses `React.ReactNode`. `jsxElementShim.d.ts` is emptied; delete the file |
| 5 | Preserve every portal feature | Handler and tab inventory compared with the previous file: all 15 handlers (ensureBatchId, runConsensusOcrOnSheet, handleIngestFiles, processAndUploadQueuedSheets, loadServerReviewPage, approve, bulk approve, reject, correct and requeue, queue worker, server tick, manual submit, retry failed, recover drafts, navigate alert) and all 6 original tabs present, plus the new Communicate tab. `git diff` by the operator is the final proof |
| 6 | Link configuration | Worker takes the origin only from `VOICEUP_PUBLIC_ORIGIN`, checked against a Development allowlist, and refuses to run unless `SUPABASE_URL` is the Development project. Never from the client. A Production worker would be a separate authorised change |

## Implemented (all NOT TESTED)

| Area | Files |
|---|---|
| Permission sync (two grants only) | `migrations/20261216010000_participant_services_permission_sync.sql` |
| Notification Centre schema, resolver, RPCs | `migrations/20261216020000_participant_notification_centre.sql`, `src/fieldCollection/participantNotification*`, `ParticipantNotificationCentre.tsx`, `.css`, `ParticipantNotificationTab.tsx` |
| Portal "Communicate" tab (campaign_admin / coordinator) | `src/fieldCollection/FieldCollectionPortal.tsx` |
| Delivery worker (email only; SMS and WhatsApp blocked until an approved provider is configured), recovery, outcome | `supabase/functions/voiceup-participant-delivery-worker/index.ts`, `migrations/20261216030000_participant_delivery_outcome.sql` |
| Participant profile completion (server-owned, original data untouched, withdrawn consent suppresses immediately, no rewards) | `migrations/20261216040000_participant_profile_completion.sql`, `src/components/ParticipantProfileCompletion.tsx`, mounted in `src/pages/VoiceupAccountPage.tsx` |

## Requirement status

| ID | Requirement | Status |
|---|---|---|
| ENG-01 | Invitation eligibility and queueing | NOT TESTED |
| ENG-02 | Notification centre, preview, test, opt-out, history, retry; delivery worker | NOT TESTED |
| ENG-03 | Secure claim by one-time token: existing `paperActivationClaim.ts` + `voiceup_claim_paper_supporter_activation` (verified identifier match, ownership-conflict guards) reused unchanged | EXISTING, NOT RE-TESTED. Still to do: confirm the token is removed from the URL after reading in `PublicCampaignPage.tsx` |
| ENG-04 | Profile completion (state, district, block, village, language, channel consents) | NOT TESTED |
| ENG-05 | Certificate access: existing `MyCertificatesPanel` (issue, preview, PDF, print) reused; sharing stays participant-initiated | EXISTING, NOT RE-TESTED |
| ENG-06 | GauPoints: the published rules contain only verified-signing and verified-registration-referral awards. No profile-completion award exists and none is invented. Existing wallet read (`fetchMyGauPointsWallet`) is the participant-visible surface | NO NEW CODE (by design) |
| ENG-07 | Reconciliation (outbox vs provider, claim vs link) | NOT STARTED |
| REV-01 | Review approval: consent no longer pre-ticked; per-channel SMS/WhatsApp/no-communications consent captured and forwarded (single and batch). Manual-entry persistence is batch-correct. Collector attribution fields for manual entry are NOT done | PARTIAL (consent: static + unit tests PASS) |
| REV-02..07 | Review, duplicates, atomic approval, reconciliation | NOT STARTED (existing behaviour untouched) |
| GEO-01..11 | Canonical cascading capture picker, origin vs residence vs digitization separation, national digitization teams, national upload permission | NOT STARTED |
| CAP-01..07, FORM-01..08 | Capture, bulk ingestion, blank-form learning, partial rows, OCR | NOT STARTED |
| UX-01..03, INT-01..07 | UX polish and operational intelligence | NOT STARTED |

## Known gaps

- Notification Centre covers paper participants only; digital participants and batch/template/profile/certificate filters are not yet supported.
- Migrations 02 and 04 assume `supporter_payload` keys `name`, `state`, `district`, `block`, `panchayat`, `address`, `languagePreference`, `consentVersion`, `smsConsent`, `whatsappConsent`, `noOngoingCommunications`, `paperConsentRecorded` (the consent keys are confirmed in the FC10 enqueue function; the geography keys are not).
- Manual entry form (not the review screen) still lacks per-channel consent fields and collector attribution.
- Geography keys in `supporter_payload` (`state`, `district`, `block`, `panchayat`) are not confirmed against a writer; `languagePreference`, `address` and the consent keys are confirmed in existing migrations.
- Server-side acceptance of `smsConsent`/`whatsappConsent` in the `approve_review_row` edge action is assumed from the existing `PaperConsentAttestation` type and was not read in the edge function.
- Hindi and Odia strings need native review.

## Operator verification (Development only)

```
cd D:\VoiceUp-Integration
git status
git diff --stat src/fieldCollection/FieldCollectionPortal.tsx
npx tsc --noEmit
npm test
npm run build
# apply the four 20261216* migrations to the Development project ravweavcfrpiykfgtmbf only (010000, 020000, 030000, 040000)
# deploy voiceup-participant-delivery-worker to Development; VOICEUP_PARTICIPANT_DELIVERY_ENABLED=true,
# VOICEUP_PUBLIC_ORIGIN=https://voiceup-staging.pages.dev; send only to your own verified address.
```


## Verification results (2026-12-16, local, no database touched)

| Check | Result | Evidence |
|---|---|---|
| `git status` / diff preservation | PASS | Only `FieldCollectionPortal.tsx` and `VoiceupAccountPage.tsx` were modified among existing files; removed lines were only the replaced manual-submit logic |
| `npx tsc --noEmit` | PASS | Exit 0, no diagnostics, re-run after every change set |
| JSX shim removal | PASS | File deleted; `React.ReactNode` used |
| Regression: field collection, activation, certificates, notifications, paper signature, GauPoints (12 files) | PASS | 110 of 110 |
| Regression: every test touching claim, login, public campaign or account page | PASS | 590 of 590 after fixes below |
| Account-claim token removal from URL | PASS (unit) | `paperActivationTokenUrlHygiene.test.mjs` 5/5. Token is scrubbed from the address bar on the login and public pages and is no longer put back by the post-claim redirect. Not tested in a real browser |
| Claim expiry / replay / ownership | PASS (static read only) | `voiceup_claim_paper_supporter_activation` hashes the token, rejects revoked/expired, and rejects a re-claim by a different user. Not executed against a database |
| Structured paper consent | PASS (static + unit) | `paperConsentStructured.test.mjs` 4/4 |
| Four new migrations vs schema contracts | PARTIAL | Read against FC10/FC12 definitions. Not applied to any database, so runtime behaviour is NOT TESTED |
| Profile persistence (migration 04 + panel) | NOT TESTED | Needs a Development database |
| Certificate access | NOT TESTED | Existing `campaignParticipationCertificates` tests pass; no end-to-end run |

Test fixes made: `accountSessionLifecycle` needed a stub for the new `ParticipantProfileCompletion` import (caused by my change). `fc_independent_review_closures` asserted the old post-claim URL that carried the token, and now asserts the token-free path.


## Contract verification (2026-12-16, source read; no database touched)

- **`approve_review_row` edge action** (`supabase/functions/voiceup-field-collection/index.ts`): forwards `body.consent` unchanged as `p_consent` to `voiceup_fc_approve_row_v1`. Authorization requires `canApprove`.
- **Persistence of consent** (`20261215160000_fc_explicit_campaign_scope.sql`): approval is rejected with `consent_missing` unless `paperConsentRecorded` is true. `smsConsent`, `whatsappConsent`, `noOngoingCommunications`, `collectorUserId`, `collectorAccountId` and `approvedByUserId` are written to `voiceup_scan_supporters.supporter_payload`; the whole consent object plus `consentSource` is stored on `voiceup_scan_review_items.consent`. The FC10 enqueue function treats `noOngoingCommunications` as overriding channel consent. STATUS: PASS by source read; NOT executed.
- **Geography keys**: the paper approval payload carries only `address` (the village field), `district` and `state`. It does **not** write `block`, `panchayat` or `languagePreference`. `DocumentFields` has only name, mobile, village, district and state. So migration 04 returns `block` and `preferredLanguage` as missing for paper participants. That is correct, not fabricated, and the participant fills them in. Canonical block and village capture needs new source fields (GEO work, not started).
- **Manual entry**: rows saved through `saveReconciledSheetRows` carry only `DocumentFields`. Consent and collector are authoritative at approval, not at entry. The manual form now says so, and its unsaved collector note is labelled as local only. A persisted manual-entry consent/note would need a new column and a change to the row-upsert RPC; not done, because that RPC cannot be verified without a database.
- **Migration verification**: `node scripts/build-participant-migration-verification.mjs` writes `supabase/verification/participant_services_dev_rollback_verification.sql`. It runs a preflight on dependencies, applies the four migrations with their own BEGIN/COMMIT removed inside one outer transaction, asserts functions, grants and RLS, then ends in ROLLBACK. Run it against Development only. NOT RUN.

## PNC-01..09 results (Wed 2026-12-16)

| ID | Result | Evidence |
|----|--------|----------|
| PNC-01 service_role grants | PASS (PGlite) | permission-matrix test; verification SQL checks 7 service-only, 8 authenticated, 10 internal functions |
| PNC-02 unknown filters rejected | PASS | `voiceup:invalid_selection`; preview returns `canQueue=false` |
| PNC-03 multiple activation tokens | PASS | per-message link tokens; 3 tokens -> exactly 1 link, 1 audit row; other accounts refused |
| PNC-04 test-delivery rechecks | PASS | provider disabled / no contact / suppressed all blocked |
| PNC-05 profile concurrency | PASS | atomic insert-or-update on version; `version_conflict` |
| PNC-06 relational scope | PASS | dashboard-scope equivalence test; no unbounded ID array |
| PNC-07 bounded resumable batches | PASS | 1200-supporter batch resumes in chunks of 500 |
| PNC-08 grant verification, 5 tables + all RPCs | PASS (PGlite) | regenerated rollback SQL runs and leaves nothing |
| PNC-09 DB behaviour tests | PASS | 14 tests; 16/16 with claim + FC10 consent-scope tests |

Limits: PGlite has a single connection, so true concurrent redemption is evidenced by the row lock and unique constraints, not a parallel race. Nothing has been applied to the real Development database.

Full suite (8 chunks, 267 files): 2130 tests, 2129 pass, 1 fail, 8 skipped (skip directives already in those tests). `tsc --noEmit`: PASS.
The one failure is `foundationF03` "optional verification preserves authentication and identity requirements". It conflicts with an uncommitted edit to `src/pages/OnboardingWizard.tsx` (the old "Sign in with the matching verified email" string was replaced). I did not make that edit and did not touch it. The operator must decide whether to update the test or the wizard.

## Manual-entry consent and collector attribution (increment 1)

| Item | Status | Evidence |
|------|--------|----------|
| Migration `20261216050000_fc_row_collector_attestation.sql` (table, record + read RPCs) | PASS on PGlite stand-in | `tests/fcRowAttestationDatabase.test.mjs` 4/4: own-row only, jurisdiction, closed rows, whitelist, scoped reads, no client table grants |
| Edge actions `record_row_attestation`, `get_row_attestations`; client `recordRowAttestation`, `getRowAttestations` | Written, `tsc` PASS, not executed against a deployed function | |
| Reviewer screen prefill and collector "Attest" control | NOT DONE | Reviewer checkbox stays default false |
| Migration 05 in the rollback verification SQL | NOT DONE | Generator still covers migrations 01-04 only |
| Remaining master requirements (canonical geography, teams, allocation, templates, partial records, OCR/bulk, dashboards) | NOT STARTED in this increment | |

## Increment 2 (Wed 2026-12-16, afternoon): attestation end to end, teams, parallel review, geography, templates, bulk, pipeline

Regression (10 chunks, 276 files): 2172 tests, 2163 pass, 1 fail, 8 skipped (existing skip directives). `tsc --noEmit`: only `src/pages/app/CampaignsTab.tsx(336,25)` (another author's uncommitted edit, untouched). The single failure is still `foundationF03` (OnboardingWizard, other author). Earlier totals disagreed because the chunk file lists differed; this run uses one list and the sum is consistent.

| Requirement | Status | Evidence |
|---|---|---|
| Collector attestation: UI, structured consent, server-stamped collector, reviewer prefill (advisory, reviewer checkbox stays default off), migration 05 | PASS | DB tests on real authorization + real rows DDL (5), wiring tests (5) |
| Migrations 05-07 in generated rollback verification + prerequisite report | PASS on PGlite with real prerequisite functions/tables | `pncVerificationScript.test.mjs` (2) |
| Native PostgreSQL concurrency: claim redemption, 24 simultaneous connections | PASS | `pncNativeConcurrency.test.mjs`: owner always succeeds, 12 stranger attempts all refused, 1 link, 1 claim audit row |
| Native PostgreSQL concurrency: 8 reviewers claiming 600 rows in lock-step | PASS | `fcClaimNativeConcurrency.test.mjs`: 600 distinct rows, zero overlap, 8 reviewers used |
| Teams (scoped appoint/overview), parked incomplete records, canonical geography resolve, claim/release, pipeline dashboard | PASS (PGlite, real contracts) | `fcTeamsAllocationDatabase.test.mjs` 8/8, `fcOpsWiring.test.mjs` 7/7 |
| Blank-form recognition + versioned signature | PASS (unit) | `formTemplateRecognition.test.mjs` 9/9 incl. Hindi/Odia, ambiguity, versions, no signer data in signatures |
| Folder ingestion in physical order, skipped-file accounting, chunking | PASS (unit) | `fcBulkIngestion.test.mjs` 3/3 |

NOT TESTED: anything against the real Development database or deployed edge functions; browser rendering of the new UI (type-checked only); OCR quality on real sheets; template teaching by OCR scan.
Known limits: "regional" teams use the Organise path depth (no separate region level exists in `voiceup_coordinator_geographies`); team member entry uses the member's sign-in ID because no user directory exists; row approval does not check leases (duplicates are already prevented by its idempotency), leases only prevent two reviewers receiving the same row.
Note: migration 06 was renamed to 20261216065000 because another author's 20261216060000_campaign_admin_role_compatibility.sql already uses that version prefix.

## Increment 3 (2026-12-16, afternoon): functional gaps and Development package

Migration rename: template-signature migration is now `20261216080000_fc_template_header_signature.sql` (070000 is the already-executed campaign media migration; 060000 is another author's). All references updated; no `20261216070000` reference remains in scripts/tests/src.

| Gap | Result | Evidence |
|---|---|---|
| Teach template from blank-form image + OCR | PASS (logic, wiring). Scan -> editable header text -> preview of recognition words; save blocked for too few words, signer data (phone/e-mail) and look-alike of a different template; same name = new version | `formTemplateRecognition` (10 tests). OCR quality on real scans NOT TESTED |
| Unknown / ambiguous templates | PASS. Sheet shows "Form not recognised (unknown/ambiguous)", default parsing, rows go to review; never forced onto a template | `formTemplateRecognition`, portal wiring |
| Park and resume incomplete records | PASS. `voiceup_fc_parked_rows_v1` (scoped), edge `list_review_rows {parked:true}` (same signing path), "Incomplete records" view with reasons and Resume | `fcTeamsAllocationDatabase` #10, `fcOpsWiring`. Browser rendering NOT TESTED |
| Collector / reviewer assignment and reassignment | PASS. `voiceup_fc_reassign_work_v1`: by batch or sheet list; assignee must be active team member with matching role and an area covering the work; actor limited to own area; releases stale claims; audited. Collector assignment only sets the batch collector (row attribution is evidence, never rewritten) | `fcTeamsAllocationDatabase` #9 |
| Folder ingestion progress / failure recovery / retry | PASS. Chunk tracker with per-chunk state, progress bar, "Retry failed chunks"; fixed a stale-state overwrite between chunks; SHA duplicates checked against already staged sheets | `fcBulkIngestion` (5) |
| Reviewer lease ownership | PASS. Trigger on rows: another reviewer cannot approve/reject/correct a row leased to someone else; owner, expired lease and service path pass; campaign-wide supervisor override is audited (`review_lease_override`); closing a row releases its lease | `fcTeamsAllocationDatabase` #12; `fcClaimNativeConcurrency` updated (leases released on close) |
| Customer-scale reconciliation | PASS (database). `voiceup_fc_batch_reconciliation_v1`: reported vs actual sheets/rows/approved, sheets by OCR status, sheets without rows, expected-row-count mismatch, parked, with discrepancy codes; shown in the Pipeline tab | `fcTeamsAllocationDatabase` #11. Not run at 100k-row scale |

Development package (nothing executed against any database): `scripts/deploy-participant-services-dev.ps1`, `supabase/verification/participant_services_dev_ledger_reconciliation.sql`, `..._prerequisite_report.sql`, `..._rollback_verification.sql`, `participant_services_package_versions.json` (all regenerated by `node scripts/build-participant-migration-verification.mjs`). Tests: `fcDeploymentPackage` (3), `pncVerificationScript` (2).

Known limits: lease enforcement also blocks other legitimate non-owner writes to a leased row's status/fields (e.g. a scoped coordinator's bulk close) until the lease expires or is released; campaign-wide supervisors are exempt. "Regional" is still path depth. Team member entry uses sign-in UUID.

Environment issue: a zero-byte `.git/index.lock` (2026-12-16 06:43 UTC) is left from a timed-out `git mv`. Not removed (removal was blocked by the automatic safety check); no git commands were run afterwards.

## Increment 4 - hosted baseline correction, scale, OCR throughput (2026-12-16)

**Hosted Development baseline (already applied, never re-applied, never edited):** 20261216010000, 020000, 030000, 040000, 050000, 065000, 080000. `20261216065000` restored byte-for-byte from HEAD.

**Outstanding incremental package (only these two):**
- `20261216090000_fc_participant_certificate_status.sql` - read-only `voiceup_get_my_paper_certificate_status_v1()` (never issues certificates).
- `20261216100000_fc_scale_indexes_and_pipeline_dashboard.sql` - 4 indexes + single-pass `voiceup_fc_pipeline_dashboard_v1`.

**Verification:** `supabase/verification/participant_services_dev_incremental_verification.sql` (+ `_sql_editor.sql`) has a baseline guard, applies only the two, post-checks, ROLLBACK. Ledger reconciliation expects baseline_applied=7, pending_in_package=2. `deploy-participant-services-dev.ps1` Verify/Plan/Apply use these; push plan is refused if it contains anything outside the manifest. Not executed against hosted Development.

**service_role fix:** 10 internal helpers + lease trigger function now revoked from service_role (regression: `pncServiceRoleGrants`).

**Measured, 300,000 rows (native PostgreSQL, local VM):** deployed baseline claim 2197 ms / reconciliation 9081 ms / dashboard 9313 ms -> after incremental upgrade 6 ms / 12 ms / 1481 ms; dashboard output identical; leases and data preserved (`fcIncrementalUpgrade`, `fcCustomerScaleNative`).

**OCR:** no server-side OCR engine exists. The durable worker tick only persists `preExtractedRows` supplied in the job payload (<=5 jobs/tick, dequeue <=25, <=50 leases per campaign, after 2 attempts routes to manual, 15 s retry). OCR runs in the browser. Change: upload/registration stays sequential and ordered, OCR + row persistence runs in a bounded pool (default 2, `localStorage voiceup.fc.ocrConcurrency` 1-4). Simulated pool timing (20 ms upload, 80 ms OCR, 30 sheets): 12.3 / 24.1 / 34.6 sheets/s at concurrency 1/2/3 (`fcOcrThroughput`). Real handwriting OCR throughput NOT measured.
**Remaining OCR bottlenecks:** browser CPU/memory on low-end phones; no server OCR (needs a paid or self-hosted worker - outside zero-spend scope); worker tick cap; bulk jobs can drain to manual review quickly without a browser worker online.

## Permanent completion register FC-P01..FC-P24 (2026-12-16 18:30)
Status key: L = local test evidence, H = hosted Development acceptance pending, B = browser/Cloudflare acceptance pending. Nothing below is marked complete on code presence.

| ID | Existing implementation | Confirmed defect -> actual correction | Local evidence | Hosted / Browser |
|---|---|---|---|---|
| P01 incremental deployment | 7 baseline migrations applied (Step 308) | 065000 had been edited -> restored to HEAD; new incremental 090000 + 100000; ps1 Verify uses incremental file, plan guard | L: pncVerificationScript, fcDeploymentPackage, fcIncrementalUpgrade | H pending (nothing run on hosted) |
| P02 hosted functions/indexes/permissions | RPCs, RLS, grants | service_role could call 10 internal helpers -> revoked; 4 indexes (100000) | L: pncServiceRoleGrants, post-checks in verification SQL | H pending |
| P03 bulk folder / multipage PDF | ingest chunk tracker, folder/PDF intake | OCR ran strictly sequentially -> bounded pool (default 2, 1-4) | L: fcBulkIngestion, fcOcrThroughput (SIMULATED timing only) | B pending |
| P04 handwritten OCR accuracy | Tesseract EN/HI/OR (browser + unattended Node worker) | Hindi mobile read 30-42% (multilingual pass) -> numeric repair pass (see below) | L: printed-synthetic only. **Handwritten accuracy NOT MEASURED** (needs customer specimens) | H/B pending |
| P05 real OCR throughput/memory | unattended worker reports CPU/RAM | none measured before | L (Node, printed, 2 CPUs): 30.3 sheets/min @1 worker 202 MB; 38.7 @2 workers 322 MB. Browser throughput/memory NOT MEASURED | B pending |
| P06 blank-form teaching / template recognition | formTemplateRecognition, header signature (080000) | - | L: formTemplateRecognition tests | B pending |
| P07 geographic allocation | canonical geography, batch assignment (065000) | - | L: fcTeamsAllocationDatabase | H pending |
| P08 collectors + concurrent reviewers | leases, SKIP LOCKED claim | claim 2.2 s @300k rows -> 6-17 ms (indexes) | L: fcClaimNativeConcurrency (native PG), fcCustomerScaleNative | H pending |
| P09 parked/incomplete/resume/retry | followups, parked list, resume | - | L: fcTeamsAllocationDatabase, fcOpsWiring | B pending |
| P10 reassignment + lease recovery | reassign RPC, lease trigger | lease deleted before enforcement -> reordered | L: fcTeamsAllocationDatabase, fcIncrementalUpgrade | H pending |
| P11 duplicate prevention / batch approval | duplicate intelligence, idempotent approval | - | L: existing duplicate/approval tests | H pending |
| P12 consent + collector attribution | row attestation (050000) | - | L: fcTeamsAllocationDatabase | H pending |
| P13 sheet-to-record reconciliation | reconciliation RPC | 9.1 s @300k -> 12 ms (indexes) | L: fcCustomerScaleNative, fcIncrementalUpgrade (output identical) | H pending |
| P14 notification centre | PNC (020000-040000), delivery DISABLED | - | L: pnc* tests, pncNativeConcurrency | H: controlled test delivery NOT authorised |
| P15 secure activation / auto login | claim RPC (token hash, ownership checks, recognized-account reuse) | auto session + Google OAuth owned by VS Code Codex (shared auth) | L: existing activation tests | H/B pending |
| P16 GauPoints | wallet/ledger/queue engine (online signers) | **BLOCKER**: wallets FK -> voiceup_supporter_accounts (needs auth user + claim_grant_id NOT NULL); award RPC reads workspace `signers` JSON; paper participants have neither -> see Lifecycle blocker | none possible without shared-schema decision | pending |
| P17 paper certificate | issuance only for online supporters; read-only status RPC (090000) | same blocker as P16 | L: fcParticipantCertificateStatus | pending |
| P18 prefilled profile | profile completion (040000) | - | L: pnc profile tests | B pending (profile UI owned by Codex) |
| P19 Organise/Plan integration | path containment authorization | - | L: fcTeamsAllocationDatabase | H pending |
| P20 Command Center metrics | pipeline dashboard RPC | 9.3 s @300k -> 1.35-1.48 s (single pass) | L: fcCustomerScaleNative | B pending |
| P21 premium UI | PipelineDashboard, portal, mobile review | - | tsc clean; NOT visually verified | B pending |
| P22 EN/HI/OR | pipelineCopy, i18n, PNC copy | - | L: copy key parity tests | B pending |
| P23 customer scan acceptance on Cloudflare | - | - | NOT TESTED | needs real customer scans on https://voiceup-staging.pages.dev |
| P24 full regression | whole suite | - | last full run: only 2 failures, not mine (foundationF03, campaign media visibility) | pending final run |

### OCR correction (2026-12-16)
- Existing unattended worker is reused: `scripts/fc-unattended-ocr-worker.mjs` -> `runUnattendedOcrWorkerBatch` -> edge worker transport (`get_queue_backpressure_status`, lease/heartbeat/complete/fail with retry, evidence SHA-256 + size verification, `persistOcrConsensusWithZeroRowProtection`, SIGINT release). It runs on any operator/customer PC (Node + free tessdata; INR 0). The edge `run_durable_worker_tick` does not OCR; it expects this worker (or the browser) to supply rows.
- Regression found by measurement: adding a full English pass degraded Hindi names. Replaced by `repairMobilesFromNumericPass`: line-paired, edit distance <= 2, refuses on any count mismatch or larger disagreement, never adds a name, row or mobile; repaired text uses variant `numeric-repaired`, confidence capped 0.75. Original images and consensus conflict/needs-review flags are untouched, so uncertain mobiles still go to human review; nothing is auto-approved.
- Real-engine, real-consensus results, PRINTED SYNTHETIC sheets (40 rows/language; not handwriting): Hindi mobile 42.5% -> 77.5%, Hindi name 65% -> 87.5%; English 100/100 and Odia 100/67.5 unchanged. Cost ~ +40% wall time per sheet. Odia names 67.5% remain a gap (printed!). Tests: `tests/fcOcrNumericPass.test.mjs` (5).
- Benchmarks preserved: `scripts/fc-ocr-benchmark-render.py`, `scripts/fc-ocr-real-benchmark.mjs`, `scripts/fc-ocr-consensus-benchmark.mjs`.
- Scratch files to EXCLUDE from commits/packages: `scripts/.dbg.mjs`, `scripts/.dbg2.mjs`, `.digit-tmp.mjs`.

### Lifecycle blocker (P15-P18, shared schema decision needed)
Verified facts: `voiceup_gp_wallets` -> FK `voiceup_supporter_accounts(workspace_id,campaign_id,supporter_id)`; `voiceup_supporter_accounts.auth_user_id` and `.claim_grant_id` are NOT NULL (claim grant = online claim system); `voiceup_gp_award_verified_signing` and the certificate issuer require a matching entry in workspace `data->signers` plus `publicParticipationIdempotency`. The paper claim creates `voiceup_account_supporter_links` only.
Proposed (needs approval; not applied): incremental migration that (1) lets a verified paper claim create the `voiceup_supporter_accounts` row for the claimant (claim_grant_id made nullable ONLY for rows with a paper activation grant reference column), (2) adds `voiceup_gp_award_verified_paper_participation` that reuses the same wallet/ledger/configuration/idempotent event key, with eligibility = approved row + verified claim + collected date >= `awards_enabled_at` (no retroactive points unless the campaign config says so), (3) calls the existing certificate issuer's checks through a paper-eligibility branch, (4) is invoked from the claim path via the existing `voiceup_gp_award_queue`. Online behaviour unchanged. Google OAuth/session: VS Code Codex (shared auth); Field Collection requires only that the claim RPC is called with the authenticated session.

### Increment 5 - 20-row benchmark, Odia, paper lifecycle (2026-12-16 evening)
20-row printed-synthetic sheets (60 rows/language, real tesseract.js + real consensus, Node, 2 CPUs): English pairs 100%, silent errors 0. Hindi: rows detected 58%, names 85%, mobiles 43%, pairs 38%, ~12 of 20 rows need human fixing; numeric repair did not engage (line counts differ -> refuses by design). Odia: mobiles 100%, names 77%, pairs 77%, 14 wrong rows with NO review flag. Corrections: `flagSingleReadNonLatinNames` routes single-read non-Latin names and rows missing name/mobile to human review (values preserved). Odia investigation (tesseract CLI, same models): 2x image upscale lifts Odia names 76.7% -> 95%, 3x drops back to 76.7%, psm 3/4 equal, psm 6 no gain; Hindi unaffected (CLI 100%). NOT implemented: the Node worker has no image library; options are a free library (e.g. sharp) or PDF render scale. Needs operator decision. Browser pipeline preprocessing only down-scales (MAX_DOCUMENT_IMAGE_DIMENSION) and should be tested with a 2x upscale for Odia.

### Increment 6 - cell-level segmentation OCR (2026-12-16 night)
New: `src/fieldCollection/rowSegmentation.ts` (browser-safe pure geometry: Otsu ink map, ruling-line removal incl. rotation halo, row bands, columns, skew estimate, expected/detected/missing/extra/merged/split reconciliation) and `cellOcrPipeline.ts` (Node-only; optional `sharp` 0.34.5, pinned in optionalDependencies + lockfile incl. win32-x64 binaries; loaded dynamically, never in the browser bundle). Per row band, name / mobile / serial cells are OCR'd independently (mobile = English digit-whitelist worker), geometry decides association (not OCR line counts). Odia name cells are upscaled 2x only when the text is < 70 px high, with a second read at the other scale; non-Latin names must be >= 0.9 confidence or two agreeing reads, else flagged. Sheets with missing/extra/merged/split rows flag every row. Wired into the unattended worker (falls back to whole-page OCR when sharp is absent or the sheet is not segmentable; skipped when a recognizer override is set). Original scan bytes are never modified; cell crops are transient.
Benchmark (20 rows/sheet, 60 rows/language, PRINTED SYNTHETIC, Node, 2 CPUs; scripts/fc-ocr-cell-benchmark.mjs):
- Clean: English 100% pairs; Hindi 100% (was 38%); Odia 76.7% (was 77% page OCR but 14 unflagged wrong -> now 0 unflagged, 15/60 rows flagged = ~5 reviewer touches per 20). Missing rows 0, extra rows 0, wrong associations 0, wrong-without-flag 0.
- Scan-degraded (0.5 deg rotation, blur, noise, JPEG q70): English 100%, Hindi 96.7% (2.3 touches/20), Odia 15% pairs but 53/60 flagged, 0 unflagged wrong (effectively manual entry for degraded Odia - open defect).
- Throughput 5.5-10k correct pairs/hour on 2 shared CPUs (noisy VM), 250-300 MB peak; ~3x slower than page OCR on clean sheets by design (cell calls).
- Handwriting NOT measured; thresholds (0.9 for non-Latin names) are calibrated on printed text only.
Paper lifecycle verified: native PostgreSQL, 24 parallel connections, 6 participants -> exactly 6 accounts, 6 rewards (3000 points), 6 certificates, 0 failed events (tests/fcPaperLifecycleNative.test.mjs). Scratch files to exclude: scripts/.dbg.mjs, .dbg2.mjs, .dbg3.mjs, .digit-tmp.mjs.
