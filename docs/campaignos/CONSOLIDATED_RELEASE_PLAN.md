# CampaignOS consolidated release — source-grounded review (2026-11-20)

## Status
FOUNDATION PATCH ONLY. NOT a completed CampaignOS implementation or production-ready release. No SQL migration is authorized or applied. The attached ZIP preserves existing source except for the three explicitly listed files.

This November record is historical. See the [master completion tracker](MASTER_COMPLETION_TRACKER.md) for the current sequence and evidence. The historical automatic supersession and revocation proposal below was superseded: verification of the same number by another account must never transfer established ownership, links, or earned benefits.

## Approved requirements
1. Public signing: name, phone, on-screen challenge, explicit consent; label as self-declared, not mobile verified; one active signature per campaign/phone.
2. Email OTP activates account; password login thereafter; certificate requires email verification and must describe evidence accurately.
3. Claim My Number: real provider SMS/WhatsApp/voice OTP; supersede earlier phone association, revoke affected benefits, retain restricted audit and support disputes.
4. Profile: location collected by authenticated account holder after activation; canonical location data reused; ORGANIZE jurisdiction granted only by authorized reviewer.
5. ORGANIZE: six-level verification moved out of signing; invitations across geography; supporter with three qualified direct referrals may request Volunteer status; mandatory manual approval; three qualified approved Volunteers permit Coordinator application with higher-authority manual approval.
6. GROW: configurable multi-level referrals, provisional GauPoints and promotion, with no points awarded from untrusted client state.
7. REDEEM: appropriate legally authorized KYC (Aadhaar alternatives as applicable), referral/event qualification, partial redemption of eligible points, auditable atomic ledger, gift inventory and approvals.
8. Reusable Campaign Studio per-campaign configuration, multilingual content, preview/publish/rollback, preserve paper-signature flow and existing auth; never modify production directly.

## Source observations
- `src/types.ts` already has Campaign, localizedContent, smsOtpEnabled, requiredFields, and growthConfiguration. This patch adds optional `studioPolicy` only; existing campaigns continue to use legacy behavior.
- `src/growth/configuration/{types,defaults}.ts` already contains substantial Growth configuration; do not replace it wholesale.
- `src/pages/PublicCampaignPage.tsx` still has referral form and review controls. Do not remove them before backend and UI are migrated together.
- `supabase/migrations/20261114010000_secure_public_referral_attribution.sql` contains existing referral checks; preserve security semantics.
- `supabase/migrations/20261116008000_gaupoints_foundation.sql` and follow-on migrations already establish GauPoints foundations; inspect them before writing additive ledger migrations.
- `supabase/migrations/20261119040000_campaign_phone_integrity.sql` protects phone uniqueness/provenance. Claim resolution must account for this rather than bypass it.

## Patch contents
- `src/campaignStudio/policy.ts`: typed v1 default contract and fail-closed consistency checks.
- `src/types.ts`: additive optional Campaign.studioPolicy field.
- `tests/campaignStudioPolicy.test.mjs`: five policy contract tests.

## Verified
- `node --experimental-strip-types --test tests/campaignStudioPolicy.test.mjs`: PASS 5/5.
- `npm run typecheck`: NOT VERIFIED (dependencies absent, missing React/types packages).
- `npm run build`: NOT VERIFIED (Vite absent; dependencies excluded from uploaded archive).
- Full regression suite, browser QA, DB migration tests, provider OTP, KYC and release: NOT RUN.

## Why no deployable SQL is included yet
Current application stores workspace campaign data in existing JSON structures while additional security invariants are implemented by specific SECURITY DEFINER functions. Introducing independent role, claim and redemption tables without mapping existing RPCs, permissions, and migration order could create competing sources of truth. SQL must be delivered with transactional service wiring, RLS/grants, idempotent tests and rollback; a standalone schema would not meet the requested quality gate.

## Release gate
Do not apply this partial patch as the final release. Next work: map the entire sign/account/role/growth/ledger RPC paths; implement and test backend-first migration, then UI, then end-to-end and controlled preview. Keep existing working paths untouched until replacement passes tests.
