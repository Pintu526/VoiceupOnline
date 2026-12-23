# VoiceUp Global — Integrated Development Readiness & Owner Manual Acceptance Package

**Updated:** 2026-12-23 IST · **Status:** **PARTIALLY READY — SPECIFIC SCENARIOS EXTERNALLY BLOCKED**

> CampaignOS & Engine R0–R2 are deployed and synchronized on Development. All database migrations (43/43), `voiceup-engine` Edge Function (`99 kB`), and live API/security smoke checks (`13/13 PASS`) are green. Production (`voiceup.live`, `seseeabxmnsrhghthemd`, `voiceup-online`) is **untouched**. **Additional expenditure: INR 0.**

---

## A. Environment Readiness
| Item | Exact Value |
|---|---|
| Authoritative Workspace | `D:\VoiceUp-Integration` |
| Git Branch | `development/voiceup-master` (local/remote deviation `0/0` after commit sync) |
| Development Supabase | `ravweavcfrpiykfgtmbf` (PostgreSQL 17.6, **`43`** migrations applied) |
| Engine Migrations Applied | `20261219010000`, `20261219010100`, **`20261221090000`–`20261222130000`** (7/7 forward, strict predecessor guard verified live) + **`18` `engine.*` tables**, **`32` `engine.*` functions**, `engine_foundation_dev_smoke.sql` PASS (`exit 0`) |
| FC Migration Applied | **`20261222150000_fc_dashboard_single_scan`** (live `voiceup_fc_pipeline_dashboard_v1` `200` PA / `403` Supporter) |
| CampaignOS Migrations Applied | `20261213051000`, `20261222090000`, `20261222091500`, `20261222104500`, `20261223000000` (`Fund`), `20261223010000` (`Prove`), `20261223020000` (`Appeal Archive`), `20261223030000` (`Citizen Reminders`) |
| Edge Functions Deployed | `voiceup-engine` (**ACTIVE**, `99 kB`, `OPTIONS 200`, unauth `401`, invalid action `400 unknown_action`); `voiceup-authority-discovery` (**ACTIVE**, `91 kB`); `voiceup-dependent-account` & `voiceup-account-password` (**ACTIVE**) |
| Vercel Development | `https://voiceup-development.vercel.app` (`Non-sensitive VITE_VOICEUP_DEVELOPMENT_OPERATIONS=true` enabled exclusively on Dev) |
| Cloudflare Staging | `https://voiceup-staging.pages.dev` (serves `/engine/goudhan` `HTTP 200` `engineShell=true`, `/ocr/worker.min.js` `HTTP 200` `cspWasm=true`) |
| Localhost URL | `http://localhost:5173` (start with `npm run dev` when testing locally) |
| Uncommitted Homepage Work (Preserved) | Claude's 7 uncommitted homepage files (`src/pages/{BusinessOsLandingSections,MarketingGateways,MarketingHomePage,civicInkCopy,marketingApplications,voiceUpProducts}.*`, `civic-ink.css`) left untouched per Section 9 awaiting owner approval. |

## B. Synthetic Development Test Access (No Secrets Included)
- **Isolated QA Workspace:** `ws-qa-e2e-20261222` / Campaign `cmp-qa-e2e-20261222` (`qa-e2e-voiceup-20261222`, `Enterprise`, `Active`, `Published`, LGD-verified `Khordha`)
- **Customer Data (DO NOT MODIFY):** GSAA (`workspace-dev-gau-samman-1787233579545` / `gau-samman-ahvaan-abhiyan`, `18` signers); Odisha draft (`workspace-1795578093247-25f9da76d520` / `odisha-cow-slaughter-prevention-act-2024`, `Paused`)
- **Synthetic Roles Available:** `platform_admin`, `campaign_admin`, `coordinator_campaign`, `coordinator_regional`, `collector_reviewer`, `supporter` (credentials stored securely outside repo in local artifact scratch `dev-qa-accounts.json`, mode `0o600`).

## C. Executable Owner Manual Browser Testing Checklist (18 Scenarios)

1. **Homepage & Navigation:** Open `/` on Vercel Dev & CF staging at `1440×900`, `768×1024`, `390×844`; switch EN/HI/OR; confirm zero overflow and preserved approved brand identity.
2. **Foundation C1–C4:** Open `/login` → test invalid password error, valid `supporter` login, `/account` reload persistence, `/admin` denial for supporter, logout. *(Dependent account creation remains externally blocked by `C1-DEF-04`.)*
3. **Campaign Creation & Publishing (`platform_admin` / `campaign_admin`):** Open `/admin/qa-e2e-voiceup-20261222` → Campaigns / Studio → edit description, save draft revision, reload, confirm persistence.
4. **Organise:** Open Organize → confirm 2 coordinators (`QA Campaign Coordinator`, `QA Regional Coordinator`), `2/2` coverage, jurisdiction isolation.
5. **Plan:** Open Plan → confirm `QA Khordha Field Drive 2026` (`target: 250`, progress `40`, `revision: 2`), test update & reload.
6. **Act & Field Collection (TOP PRIORITY):** Open `/c/qa-e2e-voiceup-20261222` → verify phone-only `screen_otp` signing & duplicate blocking. Then as `campaign_admin` / `platform_admin` open **Field Collection** on Vercel Dev → confirm NO `.startsWith` crash (`FC-CRASH-01`), upload a printed PNG/PDF, test **Save without OCR** AND **Upload & Extract Signatures** (self-hosted `/ocr/` + `PSM 4`), manual correction, independent approval, reload count accuracy. *(Test printed sheets; handwritten accuracy remains `NOT MEASURED`.)*
7. **Fund:** Open **Fund** → confirm 4-column KPI grid, exact `₹1,250.50` display (no rounding), `Budget vs Actual` bar, record a synthetic manual entry, reload, Approve → Reconcile → Audit Trail, CSV export, mobile `390×844` (`0px` overflow).
8. **Prove:** Open **Prove** → confirm linked Fund `₹1,250.50` & `1` reconciled, Evidence Registry (`reported`→`verified`), Milestones, Unified Timeline, Audit CSV export, mobile `390×844` (`0px` overflow).
9. **Grow:** Open **Grow** on Vercel Dev → confirm `Deterministic Acquisition & Verification Funnel` + `Weekly Signup Cohorts` (real counts), mobile `390×844` (`0px` overflow), **Engagement** (all 6 share channels, no `.split` crash), honest disabled-provider disclosures.
10. **Command Center:** Open Command Center → verify Executive overview, Foundation/Organise/Plan/Act/Fund/Prove/Grow tabs, Geographic intelligence drill-down, honest `Restricted` indicators.
11. **Reports & Exports:** Open Reports → verify Location Governance, Analytics, CSV/PDF exports, Signer register.
12. **AI Capabilities & Individual Appeal PDFs:** From verified participation → expand Individual Appeal Letter → download UTF-8 `.txt` AND **Download Appeal PDF** in EN/HI/OR (verify Devanagari & Odia conjuncts shape cleanly; note canvas-PDF searchability limit), test **Archive PDF privately** & **Signed download**, test **Opt-in Reminder Preferences** (`daily|weekly|monthly|off` → reload → opt-out).
13. **Engine R0–R2:** Open `/engine` and `/engine/goudhan` on both Vercel Dev and CF staging (confirm deep-link refresh returns Engine shell, HTTP `200`, zero 404). Test owner sign-in, draft save/reload, concurrent editing guard, My Applications, portals, and release/upgrade acknowledgement flows.
14. **Cross-Module Integration:** Verify paper approval increments Act public count, Prove counts, and Grow funnel; Fund reconciliation feeds Prove Overview & Audit Trail.
15. **Desktop, Tablet & Mobile:** Spot-check `1440×900`, `768×1024`, `390×844` across key screens (`0px` unintended page horizontal overflow).
16. **English, Hindi & Odia:** Switch language across landing, public campaign, appeal PDF, Field Collection, and admin tabs; verify zero raw keys or `????`.
17. **Security & Unauthorized Access:** Confirm supporter gets denied on `/admin`, `/admin?tab=saas`, Fund/Prove/FC dashboard RPCs; foreign tenant denied across workspaces.
18. **Reload, Persistence & Recovery:** Hard-refresh after mutations in Fund, Prove, Plan, Studio, and Reminders; confirm PostgreSQL persistence; confirm `Activity` tab loads cleanly without `.includes` crash.

## D. Genuine Outstanding Issues / External Blockers
| ID | Impact | Blocks Manual Test? | Blocks Go-Live? | Required Resolution | Owner |
|---|---|---|---|---|---|
| `CF-DEV-OPS-FLAG` | Cloudflare staging lacks `VITE_VOICEUP_DEVELOPMENT_OPERATIONS=true` (`CLOUDFLARE_API_TOKEN` absent locally). | Yes (CF staging `Field Collection`/`Grow` sidebar entries) | Yes (for CF staging FC acceptance) | Add `VITE_VOICEUP_DEVELOPMENT_OPERATIONS=true` in CF Pages `voiceup-staging` settings (NEVER Production). | Owner |
| `BROWSER-HUB-UNATTACHED` | Post-restart built-in `webview_browser` lost Hub window; Playwright absent locally. | Automated retest of `802dd7a` (`FC-CRASH-01`, hosted browser OCR, `GROW-MOBILE-01`) | No (ready for owner browser test!) | Owner tests in real browser (or re-opens conversation in Hub window). | Owner |
| `C1-DEF-04` | GoTrue v2 dependent internal-alias `POST /auth/v1/admin/users` returns HTTP 500 (`error_id: 01a29b38-21b0-7e7d-9be7-ea59a7af2a16`). | Dependent provisioning only | If dependent accounts required at launch | Provide Postgres error line from Supabase Dashboard Auth Logs (`ravweavcfrpiykfgtmbf`). | Owner |
| `C1-AUTH-HOOK` | `voiceup-auth-email` Auth Hook secret & delivery disabled. | Hook email delivery only | Optional if email OTP uses existing provider | Configure Dashboard Auth Hook secret when ready. | Owner |
| `ODISHA-DRAFT-AUDIT` | Customer Odisha draft (`odisha-cow-slaughter-prevention-act-2024`) has `category: "Environment"`, `scope: "national"`, `locationReference: null`, `Paused`. | Odisha live publish only | For Odisha launch | Provide approved Odisha copy, Animal Welfare category, `state_province`, and canonical Odisha ref. *(Live positive discovery already verified: `Shri Gokulananda Mallik`, `fardsec.od@nic.in`, `0674-2536985`.)* | Owner |
| `ACT-OCR-CORPUS-HANDWRITTEN` | Only printed-synthetic OCR measured (EN/OR 100%, HI 100% names / 67% exact phone). | No | Before claiming handwritten OCR accuracy | Supply privacy-safe real handwritten customer sheets. | Owner / Customer |
| `HOMEPAGE-PROTOTYPE-UNCOMMITTED` | Claude's 7 uncommitted homepage files preserved per Section 9. | No (hosted builds use committed homepage) | No | Confirm keep/discard/apply surgical navigation fixes only. | Owner |
| `LIVE-PROVIDERS` | Paid SMS/WhatsApp/email/IVR/payment/KYC disabled (`INR 0`). | No (manual/sandbox workflows active) | Only if paid automation needed | Provide authorized provider credentials when ready. | Owner |

## E. Final Readiness Declaration
**`PARTIALLY READY — SPECIFIC SCENARIOS BLOCKED`** — Vercel Development (`https://voiceup-development.vercel.app`) and Development Supabase (`ravweavcfrpiykfgtmbf`, **43 migrations**, **`voiceup-engine` active**) are **READY FOR IMMEDIATE OWNER END-TO-END MANUAL BROWSER TESTING** across Foundation, C2–C4, Organise, Plan, Act, Field Collection, Fund, Prove, Grow, Appeal PDFs, Reminders, and Engine R0–R2. Cloudflare staging requires the single `VITE_VOICEUP_DEVELOPMENT_OPERATIONS=true` dashboard env toggle to match Vercel Development for Field Collection & Grow.
