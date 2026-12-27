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


## Scenario 6 follow-up, 24 December 2026

Scenario 6 remains open. FC03 worker cc2198b verified on both Development hosts. Vercel returned 8 rows, serials 1–8, no gap flag. Cloudflare returned 10 rows, serials 1–2 and 4–10 plus one null, no gap flag. Zero approved. Require manual reconciliation, safe repeated manual entry, independent collectors, revocation, concurrent approvals and hosted recovery before release. See [permanent evidence](PERMANENT_REQUIREMENTS_AND_COMPLETION_REGISTER.md#scenario-6-follow-up-24-december-2026--open).


## Scenario 6 integrity candidate, 24 December 2026

HOLD. See [permanent register](PERMANENT_REQUIREMENTS_AND_COMPLETION_REGISTER.md#scenario-6-integrity-candidate-24-december-2026). Local Chrome restart and nine review layout checks passed. Development rollback tests passed for manual allocation, source checks, scope denial and approval retries. Final run 382 passed, 0 failed, 0 skipped, 1 timeout. Dashboard passed separately. No remote schema change or release. Cross-collector writes are denied by design. Shared-sheet delegation, concurrent browser acceptance, bulk accuracy and hosted recovery remain open.


## Scenario 6 release evidence, 25 December 2026

Development and staging release 7cce55d389e2267bca97de51b4d72139b836fae9 supersedes the candidate-only decision. See the [permanent register](PERMANENT_REQUIREMENTS_AND_COMPLETION_REGISTER.md#scenario-6-release-evidence-25-december-2026) for the environment matrix and recovery steps. The release protects source records, fixes partial upload reporting and refreshes the workspace and public totals on approval. Same-sheet access denial accepted. Explicit co-collector assignment deferred. Serial suite 383/383, subsequent targeted suites 61/61 and 138/138. Both hosted sites show 41 QA supporters including 40 paper and 1 online. Review and retry checks passed. Automatic OCR mismatches remained unapproved.

The final local build also showed 40 paper out of 41, 1 verified and 1 online, the Fund amount, Evidence Registry, Grow cohorts, Command Center overview, Plan fixture and Reports controls with zero page overflow at 768 and 390 across seven screens. Both coordinator names appeared on all three environments after loading. Cloudflare showed 2/2 coverage. Fixed-delay probes had sampled too early.

Local Command Center geography failed on http://127.0.0.1:4356. Development voiceup-location-catalog-v1 returned HTTP 403 to preflight for that origin and http://localhost:4347. Both loopback hostnames on port 5173 returned 204 and the matching origin. No access rule was changed. On http://127.0.0.1:5173 the authenticated Command Center displayed Odisha and no alert on repeated sampling. Full map drill-down was not tested.

Across the nine synthetic approval and interruption receipts, 36 approved records correspond to 36 persisted supporters, 36 audit entries, 36 ledger entries and 15 private source objects. Mixed OCR fixtures are separate. Vercel 10 expected / 8 extracted and Cloudflare 10 / 5. The drawn-digit cases were 8 / 9 on each. Each had zero completed source checks, zero approvals and zero persisted supporters. The extracted draft rows remain. Do not approve these invalid fixtures. Manual-only corrected records were verified separately. End-to-end correction of a full valid mixed handwritten batch remains open, including unnumbered source acceptance where not separately evidenced.

Customer go-live remains on HOLD. Preserve prior C1–C4, public signing, Fund and Prove evidence. C1-DEF-04 remains blocked pending the redacted database error behind Development Auth request 01a29b38-21b0-7e7d-9be7-ea59a7af2a16. Temporary QA provisioning does not establish dependent-account creation. Live messaging and Auth hook delivery were excluded. Outstanding scenarios, including exports, appeal archival, admin operations and full integrated recovery, require applicable evidence before launch. No Production activity.

Physical device checklist on https://voiceup-staging.pages.dev using synthetic QA data only

1. Capture a test sheet with the camera. Deny GPS, confirm manual fallback, then grant GPS and compare actual location and accuracy.
2. Upload an image and a multi-page PDF. Preview every page, turn OCR off, enter two rows, correct one and compare totals with the source.
3. Go offline, save a batch, close and reopen the app, reconnect and sign in again. Confirm one replay and no duplicate after retry.
4. Switch English, Hindi and Odia. Confirm labels, preview, controls and draft retention at each change.


## Petition release execution, 25 December 2026

See the [permanent register](PERMANENT_REQUIREMENTS_AND_COMPLETION_REGISTER.md#petition-release-execution-25-december-2026) for evidence by release. Verified commit 71b368a3317a4436dc9adb5777db1672c810afb0 on Vercel Development and Cloudflare staging. Development workspace function version 52 retains JWT verification. QA petition qa-petition-access-2512 was created, published and signed. Duplicate rejection, scoped Education routing, guest archive denial and a linked account were verified. No external messages were sent. Customer launch remains on HOLD. Separate synthetic tests from real delivery and retain the prior open items.

### Linked supporter recipient restoration

6eaec08acb721878b6ac0659d426866119af1d71 fixes the missing letter after account sign-in. Development migration 20261225030000 returns selectedAuthorityId from the owned signature. A rolled-back rehearsal preceded the guarded change. The linked fixture returned the expected recipient. Anonymous execution was denied. The public component checks the matching campaign, supporter and configured recipient. No contact or submission occurs on restoration.

Clean selection verified with 235 passing tests, zero skips or failures, TypeScript and Vite build exit code 0. Six files committed. Branch and remote matched. Both hosted release manifests matched the exact commit, targeting ravweavcfrpiykfgtmbf. Cloudflare matched four checked local entries and Vercel two. Manual fixture /c/qa-petition-access-2512 on https://voiceup-staging.pages.dev and https://voiceup-development.vercel.app. Localhost uses IPv6 port 5173, separate from the protected IPv4 fallback. The expected petition and office were present in Chrome on all three environments and after reload on both hosted sites. Local reload stalled and the retry encountered a CDP startup timeout. An initial Cloudflare timing failure was followed by a successful retry. Explicit synthetic consent persisted. No submission or outbound delivery.

### Private PDF storage

Cloudflare returned a row-level security error on upload. Development had four campaign-member storage policies and no appeal-owner policy. Migration 20261225040000 adds owner insert and registered-file select only for the private bucket. Active consent and account, matching permanent link, authenticated owner, object naming and registered download are checked. Rolled-back rehearsal and real Development application checked anonymous denial, wrong identity, wrong appeal, unregistered read and malformed paths. On Cloudflare with 6eaec08 and these policies, consent history loaded and PDF v1 archived. A signed request returned HTTP 200, 96,391 bytes and PDF magic. No signed URL retained. Signed URL expiry, independent byte hash comparison, withdrawal and full cross-account browser acceptance remain open. The SQL-only follow-up ce8d2464866636d1c081f183664bdfe4d7f08084 changed the migration and two generated ledgers. All 12 consent, packaging and verification cases passed without skips. Remote and both release manifests matched this commit. The checked bundles target Development. Vercel matched two local entries and Cloudflare four. Vercel Chrome on ce8d246 read the existing consent and archived UTF-8 v2. Signed retrieval returned HTTP 200, 191 bytes and the expected office. The UI reports SHA-256 verified but the client computes a hash before upload. Independent downloaded hash verification remains open. No live recipient contacted. Hold launch until concurrent publishing, account creation C1-DEF-04, remaining scenario, device, authorization, document and delivery evidence is resolved.

### Release Closure Addendum — 2026-12-25 (`0bc53f4` → `IR-01` / `IR-04` / `IR-12`)

**Reconciliation:** `FUND-SERVER-PERSISTENCE` (PostgreSQL paise ledger `₹250.75` `reconciled r3`, 3 audit events, formula-safe CSV) and `APPEAL-PDF-02` (Indic canvas shaping + multi-page footer) are **RESOLVED** on Dev. `F-03`, `F-23`, `F-24`, `F-25`, FC `12s` auth timeout, `?tab=` deep-link, Portal EN/HI/OR alert validation, and Coordinator OTP alert clarity are **LIVE-VERIFIED** (`0bc53f4`).

**IR Fixes Applied:**
- **`IR-01`:** `20261225050000_ir01_campaign_studio_bounded_conflict.sql` applied on Dev (`pg_try_advisory_xact_lock`, `FOR UPDATE NOWAIT`, `lock_timeout = '3s'`, `statement_timeout = '10s'`, deterministic `40001 campaign_studio_stale`). Client maps contention/timeouts to stale conflict UI.
- **`IR-04`:** `IndividualAppealConsent` `readOnly` mode mounted in `PublicCampaignPage.tsx` when live authority is absent/changed so returning supporters keep read/withdraw/self-report access to their immutable consent & recipient snapshots.
- **`IR-12`:** Added per-retrieval revocation-checked streaming `download_authorized_document` (`no-store, private`, `nosniff`), wired `DocumentArchivePanel.tsx` / `portalClient.ts`, and tightened preview signed URL TTLs from `300s`/`120s` to `60s`. Remaining exposure: inline `<img>` thumbnail signed URLs remain valid up to `60s`.

**Open Blockers:** `C1-DEF-04` (`SUPABASE_ACCESS_TOKEN` absent — needs Dashboard Auth Logs for `01a29b38-21b0-7e7d-9be7-ea59a7af2a16`), MSG91 (`MSG91WIDGETID` / `VOICEUP_SMS_OTP_ENABLED` — owner-managed), `ACT-OCR-CORPUS-HANDWRITTEN`, `C1-AUTH-HOOK`, `COMMS-MULTICHANNEL`, `ODISHA-DRAFT-AUDIT`, physical device (`NOT TESTED`), Engine `F-06`/`F-17`, Homepage `F-16`.
