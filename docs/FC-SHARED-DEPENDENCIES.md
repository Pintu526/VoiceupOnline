# Field Collection - shared dependencies (not changed by Field Collection)

1. **Certificate issuance for paper participants (shared certificate module).**
   `voiceup_issue_owned_participation_certificate` resolves the participant from `voiceup_supporter_accounts` and from
   `voiceup_workspaces.data -> signers`, and `voiceup_participation_certificates.supporter_account_id` references
   `voiceup_supporter_accounts`. Approved paper participants live in `voiceup_scan_supporters` and are linked through
   `voiceup_account_supporter_links` after activation, so the existing function cannot issue to them.
   Needed from the certificate owner: accept a verified paper supporter reached through `voiceup_account_supporter_links`
   (payload status `verified`, `signedAt` present), without relaxing the existing online rules, and decide how
   `supporter_account_id` is represented for them (nullable column or a bridge row).
   Field Collection provides the read-only `voiceup_get_my_paper_certificate_status_v1()` so the participant sees truthful state;
   it never issues and never marks anyone eligible.
2. **Participant account page** (`VoiceupAccountPage.tsx`, shared): can call `voiceup_get_my_paper_certificate_status_v1`
   to show the state and link to `MyCertificatesPanel` once issuance is supported.
3. **Rewards (GauPoints).** Field Collection writes no reward, point or prize record. Existing awards run only through the
   GauPoints module's own rules; paper approval creates no award and no reward claim is made to participants.
4. **Migration order.** The Field Collection package is 20261216010000..050000, 065000, 080000, 090000. Others' 060000 / 070000
   are independent. Apply with the package script (guarded plan), never a blanket push.

## Migration order (corrected)
Already applied to hosted Development: 20261216010000, 020000, 030000, 040000, 050000, 065000, 080000. Outstanding, in order: 20261216090000, 20261216100000. Do not apply anything else from this package.

## Exact incremental deployment sequence (hosted Development ravweavcfrpiykfgtmbf) - prepared, NOT executed
Baseline already applied and unchanged (verified: no diff against HEAD): 20261216010000, 020000, 030000, 040000, 050000, 065000, 080000.
1. `deploy-participant-services-dev.ps1 -Step Check` then `-Step Ledger` (expect baseline_applied=7, baseline_missing=0, name_drift=0, pending_in_package=3).
2. `-Step Verify` (core): `supabase/verification/participant_services_dev_incremental_verification.sql` (transaction, ROLLBACK).
3. Apply 20261216090000 and 20261216100000 only (`-Step Plan` must list exactly those with 110000; refuse anything else; no blanket `db push`).
4. `-Step Ledger` again: both core versions applied.
5. Run `supabase/verification/paper_rewards_dev_verification.sql` (or `_sql_editor`): preflight confirms 090000/100000 in ledger and shared tables present; applies 110000 in a transaction and ROLLS BACK.
6. Apply 20261216110000 (separate approval: it alters shared account/guard/issuer).
7. Ledger: pending_in_package=0. Participant delivery stays DISABLED.
Codex integration (not edited here): after a successful claim, the profile calls `voiceup_fc_paper_ensure_my_rewards_v1()` once (idempotent, authenticated) and then refreshes the existing wallet and certificate endpoints.
Existing reward configuration: `voiceup_gp_campaign_configuration` offers verified_signing_points and verified_registration_referral_points only. No signup/activation/profile-completion reward rule exists, so none is applied or invented; if one is added to the shared engine, the paper path must call it through the same configuration.
