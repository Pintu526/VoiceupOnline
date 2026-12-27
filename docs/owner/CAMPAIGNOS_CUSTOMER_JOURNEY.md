# CampaignOS Connected Customer Journeys (`CJ-01` – `CJ-08`)

- **Updated:** 2026-12-27 IST
- **Integrated Preview Verified:** `http://127.0.0.1:5200/` (`HTTP 200`, `release.json` commit `255e8c28d87766fb4989b6e4`, Claude-owned)
- **CampaignOS Patch Baseline:** `D:\VoiceUp-Integration` (base `8a8c16f`, serving updated electoral build on `:5195`)
- **Database Verified (Read-Only):** Development Supabase `ravweavcfrpiykfgtmbf` (PG `17.6.1.147`)
- **Statuses Used:** `PASS` | `FAIL` | `BLOCKED` | `NOT TESTED` | `SIMULATED`

> **Strict Honesty Rule:** No unexecuted live browser transaction on `:5200` is marked `PASS`. Unit/DB/automated proofs and prior authenticated Vercel Dev / Staging checkpoints are cited separately from pending manual owner browser acceptance.

## Journey Summary Matrix

| ID | Journey | Unit / Contract | Prior Hosted Dev/Staging | Live `:5200` Authenticated Browser | Exact Broken Transition / Remaining Blocker |
|----|---------|-----------------|--------------------------|--------------------------------------|---------------------------------------------|
| **CJ-01** | Campaign creation, save, reload, preview, publication & public URL | **PASS** (`63/63`) | **PASS** (non-electoral QA campaign `qa-petition-access-2512`) | **BLOCKED** (built-in browser pane unauthenticated on `:5200`/`:5195`) | Location catalog CORS returns `HTTP 403` for `http://localhost:5200` and `http://127.0.0.1:5200` (`LOCATION_BROWSER_CATALOG_ALLOWED_ORIGINS` secret update required). Also `20261227010000_public_portal_directory.sql` not yet applied on Dev DB. |
| **CJ-02** | Signing, constituency resolution, receipt, personal appeal & dashboard update | **PASS** (auto-single, split-block guard, urban explicit, stale clear, `AC-71` letter) | **PASS** (`F-03` Khordha collector TXT/PDF on Vercel Dev) | **BLOCKED** (manual login + live 147-MLA Odisha QA campaign publish) | Needs live signed transaction on published 147-MLA Odisha campaign to confirm persisted `selectedAuthorityId` + live EN/HI/OR PDF downloads and dashboard increment. |
| **CJ-03** | Referral sharing, new supporter & attribution | **PASS** (unit + root `/?ref=` compat helper) | **PASS** (prior signing batch) | **NOT TESTED** (on `:5200` with 147-MLA campaign) | Confirm live `?ref=CODE` attribution under both `/campaignOS/{slug}` and `/c/{slug}` and legacy `gaumata.cloud/?ref=CODE`. |
| **CJ-04** | Volunteer registration, coordinator verification, team assignment, targets & completion | **PASS** (contract) | **PARTIAL** | **BLOCKED** (`MSG91WIDGETID` + `VOICEUP_SMS_OTP_ENABLED` missing on Dev) | Mandatory coordinator mobile OTP cannot send live SMS until owner configures MSG91 widget & flag. See `CAMPAIGNOS_DEFECT_REGISTER.md` (`DEF-MSG91-01`). |
| **CJ-05** | Paper collection, upload, review, approval, duplicate prevention & reporting reconciliation | **PASS** (`fc*` suites; 9 prior receipts = 36/36 reconciled) | **PASS** (`qa-e2e-voiceup-20261222`: `40` scanned / `8` online / `48` total) | **NOT TESTED** (on `:5200`) | Handwritten OCR remains unbenchmarked against real handwritten corpus (`ACT-OCR-CORPUS-HANDWRITTEN`). Manual transcription + review works end-to-end. |
| **CJ-06** | Contribution recording, expenditure, approval, evidence & reports | **PASS** (`FundModuleTab.tsx:209`, `ProveModuleTab.tsx:224`) | **PASS** (Dev DB verified `₹250.75` `reconciled r3`, 3 audit rows, `QA Closure Milestone` `r1`) | **NOT TESTED** (on `:5200`) | Live visual download check of Fund/Prove CSV files on `:5200` pending owner session. |
| **CJ-07** | Authority communication readiness, consent, provider config, delivery tracking & acknowledgement | **PASS** (zero auto-bulk send; consent enforced; `BREVO_API_KEY` + `RESEND_API_KEY` present) | **SIMULATED** (no real authority messages sent) | **BLOCKED** (SMS unavailable; real authority delivery prohibited in QA) | Preparation (`TXT`/`PDF`/`mailto:`) works. **Automated delivery to real authorities is intentionally disabled and NOT claimed as delivered.** |
| **CJ-08** | Geographic monitoring, reports, constituency-wise dossier & outcome tracking | **PARTIAL** (`locationTotals`, `ReportsTab.tsx` CSV export, `odishaAssemblyDataset.ts`) | **PARTIAL** (district/block grouping live) | **NOT TESTED** (on `:5200`) | Constituency-level rollup/dossier PDF export for 147 ACs is **not yet implemented** as a dedicated report view (currently district/block/panchayat grouping + per-signer `selectedAuthorityId`). |

## Verified Route & Portal Checks
- **Canonical public URL convention (implemented locally, patch delivered):**
  - `{baseURL}/campaignOS/{campaignSlug}` (reserved segments protected: `admin`, `dashboard`, `settings`, `studio`, `login`, `start`, `campaigns`, `reports`, `fund`, `prove`, `grow`, `organise`, `plan`, `act`, `field-collection`)
  - `{baseURL}/engine/{applicationSlug}` (already live; internal owner console retained at `/engine/apps/saas` and `/engine/apps/business`)
  - Backward-compatible alias: `/c/{campaignSlug}` continues resolving identically without redirect.
- **Public Portal Contract (v2, fixes Claude `PORTAL CONTRACT.md` v3 #1 & #2):**
  - Unit & SQL contract tests: **`9/9 PASS`** in `tests/publicPortalDirectory.test.mjs` (plus `63/63 PASS` combined suite).
  - Requires **explicit opt-in**: active portal + authorised workspace (`voiceup_public_portal_workspaces`) or campaign (`voiceup_public_portal_campaigns`) + `Published` + strict boolean `campaign.publicDirectoryVisible = true`.
  - Organiser-controlled `campaign.featured` and `campaign.displayOrder` now drive directory ordering directly (with optional multi-org override columns).
  - Newly published eligible campaigns from an authorised workspace appear automatically without per-campaign DB inserts; explicit campaign row can exclude a single campaign.

## Evidence References
- Combined automated test run (`2026-12-27`): `63/63 PASS` (`3.05s`) across `odishaElectoralAuthority`, `publicPortalDirectory`, `publicRoutingConvention`, `publicSigningConsentEnforcement`, `individualAppeal`, `p0SigningContract`.
- Read-only Dev DB snapshot (`ws-qa-e2e-20261222`): `qa-petition-access-2512` (`9` verified online), `qa-e2e-voiceup-20261222` (`8` online + `40` scanned = `48` total), `qa-independent-ir-17a-421` (`1` online + `2` scanned = `3` total), Fund entry `₹250.75` (`reconciled r3`), Prove milestone `QA Closure Milestone` (`r1`).
- GSAA (`cmp-goudhan-gau-samman`, `gau-samman-ahvaan-abhiyan`): **`18` online / `18` verified / `18` total** — untouched.
