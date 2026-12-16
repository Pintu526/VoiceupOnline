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
