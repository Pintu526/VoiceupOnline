# Backend Dependencies & Environment Readiness

- **Updated:** 2026-12-27 IST
- **Development Supabase Project:** `ravweavcfrpiykfgtmbf` (PG `17.6.1.147`)
- **Production Project:** **UNTOUCHED**
- **Secret Exposure:** **Names only — zero values or hashes reproduced.**

## 1. Location Service Origin Allowlist (`OPTIONS` Preflight Verified Live)

| Edge Function | Secret Name | `http://localhost:5173` | `http://localhost:5200` | `http://127.0.0.1:5200` | Status |
|---------------|-------------|-------------------------|-------------------------|-------------------------|--------|
| `voiceup-location-catalog-v1` | `LOCATION_BROWSER_CATALOG_ALLOWED_ORIGINS` *(present)* | **HTTP 204** (`ACAO` echoed) | **HTTP 403** (`ACAO` empty) | **HTTP 403** (`ACAO` empty) | **FAIL — Owner Config Needed** |
| `location-api-v1` | `LOCATION_API_ALLOWED_ORIGINS` *(missing)* | HTTP 403 | HTTP 403 | HTTP 403 | Expected (server-to-server `x-api-key` only) |
| `voiceup-campaign-location-shadow` | `CAMPAIGN_LOCATION_SHADOW_ALLOWED_ORIGINS` *(missing)* | HTTP 403 | HTTP 403 | HTTP 403 | Expected (shadow endpoint inactive) |

**Required Owner-Approved Hosted Config Change (NO wildcards `*`):**
Update Dev secret `LOCATION_BROWSER_CATALOG_ALLOWED_ORIGINS` to retain existing origins and append:
`http://localhost:5200,http://127.0.0.1:5200`
*(Optionally add `http://gaumata.cloud.localhost:5200` if testing the portal locally under `.localhost`.)*

## 2. Secret Readiness Matrix (`ravweavcfrpiykfgtmbf`, Verified via `npx supabase secrets list`)

| Secret Name | Present on Dev? | Purpose / Impact | Notes |
|-------------|-----------------|------------------|-------|
| `MSG91AUTHKEY` | **YES** | MSG91 SMS OTP authentication | Present (`2026-11-24`) |
| `MSG91WIDGETID` | **NO (MISSING)** | Required by `voiceup-otp/index.ts:60,67` & `voiceup-trial-onboarding/index.ts:283` | Blocks real SMS OTP & coordinator mobile verification |
| `VOICEUP_SMS_OTP_ENABLED` | **NO (MISSING)** | Platform SMS OTP gate (`voiceup-otp/index.ts:43`) | Must be `"true"` explicitly to enable SMS |
| `VOICEUP_SHOW_OTP` | **YES (Dev only)** | Screen OTP for synthetic QA | **MUST NOT** be enabled in Production |
| `BREVO_API_KEY` | **YES** | Transactional email provider | Present |
| `RESEND_API_KEY` | **YES** | Transactional email provider | Present |
| `VOICEUP_NOTIFICATION_DELIVERY_ENABLED` | **YES** | Notification worker flag | Present |
| `VOICEUP_PARTICIPANT_DELIVERY_ENABLED` | **YES** | Participant delivery worker flag | Present |
| `VOICEUP_FIELD_COLLECTION_ENABLED` | **YES** | Field Collection Edge Function flag | Present |
| `VOICEUP_DEPENDENT_PROVISIONING_ENABLED` | **YES** | Dependent account provisioning flag | Hold Production enablement until `C1-DEF-04` Auth Logs checked |
| `VOICEUP_ACCOUNT_ID_PASSWORD_ENABLED` | **YES** | Account-ID/password login | Present |
| `LOCATION_BROWSER_CATALOG_ALLOWED_ORIGINS` | **YES** | Strict CORS origin list for location catalog | Needs `:5200` origins appended |
| `LOCATION_API_ALLOWED_ORIGINS` | **NO** | Server-only `location-api-v1` CORS | Leave unset unless browser access explicitly approved |
| `LOCATION_API_KEY` | **YES** | Server-to-server location API auth | Present |

## 3. Edge Function Dependencies for New Features

| Feature | Edge Function | Deployment Status | Required Changes |
|---------|---------------|-------------------|------------------|
| Odisha 147-MLA Electoral Authority | `voiceup-workspace-state`, `voiceup-public-signing` | **Already compatible** | **0** new migrations, **0** Edge Function changes required. `PUBLIC_PROFILE_FIELDS` already allows `selectedAuthorityId` & `selectedAuthorityName`; `voiceup_strip_authority_research_from_public_index()` (`20261213041000`) strips `intelligence` automatically. |
| Public Multi-Campaign Portal (`gaumata.cloud`) | `voiceup-public-campaign` | **Local change ready (NOT deployed)** | Adds `list_portal_campaigns` (with optional `includeSummary`) and `read_portal_campaign`; requires pending local migration `20261227010000_public_portal_directory.sql` before deploying. |
| Engine Marketplace | `voiceup-engine`, `voiceup-engine-payments` | Deployed on Dev (`8a8c16f`, simulated payments) | No changes required for CampaignOS closure. |

## 4. External / Owner Actions Not Performable Locally
- Supabase Dashboard Auth Logs lookup for `C1-DEF-04` (`error_id: 01a29b38-21b0-7e7d-9be7-ea59a7af2a1f`).
- MSG91 widget creation/verification + setting `MSG91WIDGETID` and `VOICEUP_SMS_OTP_ENABLED`.
- Server/edge HTML Open Graph meta injection for non-JS link crawlers (WhatsApp, Facebook, X) on `gaumata.cloud` (client-side `src/utils/seo.ts` is updated and ready).
- DNS mapping for `gaumata.cloud` (deferred; local preview uses `http://gaumata.cloud.localhost:5200/`).
