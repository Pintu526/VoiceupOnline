# CampaignOS master completion tracker

Checkpoint: 8 December 2026 (Asia/Calcutta). A187.107R consolidates A187.105R and A187.106R on `release/campaignos-launch-preparation-20261116`, based on `e9e8f07a05f0a34b91ae3e675aad24551a964f8d`.

The development sequence below is binding. A187.107R validated the consolidated phone identity and ownership implementation. Statuses for other packages reflect historical evidence. No package is release-eligible at this checkpoint.

## 1. A187.105R–A187.107R — Phone identity and ownership

**Local implementation checkpoint passed. Live-provider certification is a mandatory release gate.** A187.106R browser acceptance used the real application with loopback-only simulated services and synthetic accounts. Real SMS delivery and email authentication require an authorized zero-cost development provider facility. The local Supabase stack has phone authentication disabled and has no configured SMS provider or test OTP.

| Requirement | Verified behavior | Implementation and dependencies | Evidence or remaining gate |
| --- | --- | --- | --- |
| A187.105R-01 | All four Indian mobile spellings map to one +91 identity. Explicit international numbers retain their country code. | Public signing normalization and Indian login input now share the canonical form. Provider identity comparison remains exact. | Chrome sent all four signing inputs to the same canonical precheck and each spelling logged in to the same owned dashboard. Prior JavaScript and PostgreSQL country-code checks passed. |
| A187.105R-02 | Direct, screen and SMS-backed signing use the same canonical phone. Duplicate detection and exact direct retries are preserved. | Existing signing RPC and OTP challenge table, with matching browser, Edge and SQL normalization. | Chrome completed direct signing, rejected a duplicate submitted in another format, and advanced to Profile with both screen and simulated SMS codes. Screen verification conferred no phone ownership. Prior PostgreSQL fixtures passed all three modes. Live SMS delivery remains open. |
| A187.105R-03 | Mobile-only, email-only and dual-ID claims bind the existing permanent account to the exact workspace, campaign and supporter. | The forward migration adds a nullable hash to protected signing provenance. Existing claim grants, account links, owner ACLs and email checks remain in place. | Chrome activated a synthetic mobile account, reopened the same owned dashboard after each login, and confirmed a separate existing email account retained its dashboard. Prior PostgreSQL checks covered ownership and two concurrent claims produced one mapping and one link. |
| A187.105R-04 | Historical ambiguous numbers confer no new phone ownership. Existing account links and benefits remain permanent. | Existing protected ownership and provenance tables remain authoritative. | Chrome rejected a simulated legacy challenge and accepted a fresh code. A wrong code showed a verification error, which cleared on resend. Prior PostgreSQL tests confirmed fail-closed phone-only claims for ambiguous native Auth values. |

The prior PostgreSQL 17.6 certification passed 48 isolated assertions and rolled back the fixture work. A separate schema-only database with synthetic data passed the two-connection ownership claim test. The later login input and OTP error-state corrections left the migration, server proof and RPC ownership contracts unchanged, so the database evidence still applies. Full multi-tenant RLS and staging acceptance remain separate release gates.

The A187.107R full regression passed 1,399 tests with eight skips and zero failures. Application TypeScript, the Vite production build, and cached Deno type checks for `voiceup-otp` and `voiceup-public-signing` passed. Vite reported its existing chunk-size warning.

All eight skips have development integration prerequisites. They cover the active Location API client, campaign location adapter, browser catalog gateway, campaign location shadow endpoint and four canonical PostgreSQL location repository checks. The gates require development credentials, endpoint or scope configuration, explicit opt-in, or a linked development project. Those cases remain unexecuted and none exercises phone identity.

The local Git checkpoint covers the 18 files below. The existing A187.105R recovery archive was preserved and its SHA-256 reverified.

Changed-file inventory:

- Browser: `src/App.tsx`, `src/backend.ts`, `src/publicSigningJourney.ts`, `src/pages/PublicCampaignPage.tsx`, `src/universalIdentity.ts`.
- Edge: `supabase/functions/_shared/otpProvider.ts`, `supabase/functions/voiceup-otp/index.ts`, `supabase/functions/voiceup-public-signing/index.ts`, `supabase/functions/voiceup-public-signing/phone.ts`.
- Forward migration: `supabase/migrations/20261208010000_supporter_claim_phone_identity.sql`.
- Regressions: `tests/p0SigningPhoneNormalization.test.mjs`, `tests/publicSigningConsentEnforcement.test.mjs`, `tests/supporterClaimPhoneIdentityMigration.test.mjs`, `tests/supporterClaimPhoneIdentityCertification.sql`, `tests/supporterClaimPhoneIdentityConcurrency.sql`.
- Browser acceptance fixture: [`tests/manual/a187106r-browser-fixture.mjs`](../../tests/manual/a187106r-browser-fixture.mjs).
- Documentation: this tracker and `docs/campaignos/CONSOLIDATED_RELEASE_PLAN.md`.

## Remaining sequence

| Step and requirement | Approved behavior and existing implementation | Current status and pending evidence |
| --- | --- | --- |
| 2. Package A — Permanent account access | One durable account with independently usable verified mobile or email login, password, OTP and Google OAuth. Existing account access, enrollment Edge Function, dashboard and account-link migrations. | PARTIALLY IMPLEMENTED. Live SMS/email activation, OAuth, dual login, provider password recovery and tenant RLS require current acceptance. |
| 3. Package A — Dependent registration | Chosen ID, permanent referrer association and manual approval before benefit eligibility. Existing universal account and referrer contracts. | PARTIALLY IMPLEMENTED. Complete and certify registration, approval, privacy and eligibility journeys. |
| 4. Package B — Public signing | Six steps, four campaign verification configurations, consent, retries, sharing and configured referrals, QR and certificates. Existing public page, participation RPCs and signing Edge Functions. | PARTIALLY IMPLEMENTED. Reconcile GSAA001–GSAA012 and record mobile browser, provider, statistics, translation and accessibility acceptance. |
| 5. Package C — Campaign creation and governance | Quick and advanced creation share configuration, publishing and revisions. Use canonical Business OS geography and enforce assignments, jurisdiction and approval. Existing Campaign Studio, governance migration and location services. | PARTIALLY IMPLEMENTED. Certify DB persistence, authorization, rollback, geography and publication, and deliver the approved manual. |
| 6. Package D — Campaign administration | One campaign selector, correct role scope, reports and audit history. Existing admin surfaces and workspace/campaign assignment controls. | PARTIALLY IMPLEMENTED. Reconcile ADM001–ADM010 and certify tenant isolation, navigation and persistence. |
| Cross-cutting UX — Package E mapping unconfirmed | Preserve multilingual storytelling, responsive navigation, accessibility, original media and publication guidance. Existing story carousel and public/admin integrations. | PARTIALLY IMPLEMENTED. Confirm historical package mapping and verify actual media and playback behavior before closing. |
| 7. Package F — Growth and communications | Existing Growth, Action Center, Engagement, CRM, Reports, Rewards, referral and content features. Use real metrics, and require consent and authorization for communications and fundraising. | PARTIALLY IMPLEMENTED. Wire and certify real data, roles, referral evidence, communications limits and English/Hindi/Odia parity. Paid operations require separate approval. |
| 8. Package G — Paper signatures | Existing upload/OCR, transcription, review and approval. Preserve private storage, batch reconciliation, consent, collector provenance and scoped persistence. | PARTIALLY IMPLEMENTED. Verify shared application integration, concurrent approvals, idempotency, duplicates and failure recovery before live use. |
| 9. Package H — GauPoints and rewards | Existing approved wallet, leaderboard and eligible rewards foundation. Maintain disabled-by-default behavior and approval gates. | PARTIALLY IMPLEMENTED. Verify policy, RLS, accounting, redemption and owner eligibility before enabling. |
| 10. Consolidated release | Consolidate validated changes and test rollback, database migration order, integrations and staging acceptance. | BLOCKED pending earlier completion gates and explicit release authorization. Production acceptance and credential rotation are separate. |

Historical context: [Package A continuation checkpoint](../PACKAGE_A_CONTINUATION_CHECKPOINT.md) and [consolidated release plan](CONSOLIDATED_RELEASE_PLAN.md). Historical implementation and release claims are not current certification.
