# VoiceUp Engine — Measurement Log

Purpose: replace estimated factors with measured throughput (ChatGPT round 2 review, section 4). One entry per increment.

## Increment 1 — FW1–FW3 platform foundation (18 Dec 2026)

| Measure | Value |
| --- | --- |
| Elapsed time | 14:47:59Z → 15:20:03Z for implementation and testing (32 minutes), plus about 10 minutes for the register and this log |
| AI-agent execution | One agent (Claude), sequential; the elapsed time above |
| Human supervision during the increment | One folder-access approval by the owner (under 1 minute). Document transfer and manifest preparation happened before the clock started and are not counted |
| Independent review | Not yet performed (ChatGPT review pending) |
| Reused functionality | src/engine kernel (contracts, registry, validators, blueprint compiler); businessRegistry contracts as the registry seed; voiceup_is_platform_admin() and voiceup_governance_is_application_admin() admission functions; voiceup_accounts identity; voiceup_workspaces and voiceup_workspace_members tenancy; voiceup_engine_applications rows; Edge Function helpers in _shared/voiceup.ts; native PostgreSQL test convention (tests/support/nativePg.mjs) |
| New functionality | engine schema (11 tables, triggers, helpers); 22 public voiceup_engine_* functions; DNA access group in the kernel; command layer and browser client; voiceup-engine Edge Function; registry seed generator; rollback |
| Size | 1,831 new lines (migration 916, seed 40, rollback 13, commands 155, client 73, Edge Function 48, generator 38, tests 446, test support 102); 57 changed lines in src/engine; 12 in the FC ledger reconciliation list |
| Testing | 17 native PostgreSQL acceptance tests (PostgreSQL 16, embedded) and 8 database-free tests, all passing; TypeScript 0 errors; full regression 2,265 tests: 2,180 passed, 75 skipped, 10 failed (see below) |
| Corrections during the increment | 3 defects found by tests and fixed: an array-slice syntax error in SQL; a readonly-array TypeScript cast; a regression guard (administrativePortalIntegration) that showed the first draft read voiceup_application_admin_assignments directly, fixed by reusing the existing admission functions instead |
| Regression failures not caused by this increment | 10 tests in fcOcrThroughput, fieldCollectionSharedRouting and fcDeploymentPackage. Nine read Field Collection files that another workstream modified at 14:58Z during this increment. The tenth (ledger list) failed first on Field Collection's own untracked migration 20261218010000; the list now includes it and the two Engine migrations, and that test passes |
| Accepted operational deliverables | Persistent registry, drafts, immutable releases, installations, provisioning, activation and rollback, runtime projection, memberships and scoped authorization — accepted on native PostgreSQL only |
| Remaining gaps | Development Supabase migration and Edge Function deployment; owner UI wiring to the platform client; Cloudflare staging journey; independent review; ETag as an HTTP header; DNA presentation, data and workflow groups |

### Reading the result

Writing the code and native tests took 32 minutes of agent time, against a planning estimate of 1,080 AI-assisted hours (observed scenario 810) for all of FW1–FW3. The two are not comparable yet: deployment, UI wiring, staging verification and independent review are still open, and the Field Collection evidence already shows that verification, not code, sets the pace. The remaining work breakdown is re-estimated after FW1–FW3 are accepted on Development and staging, using this log's entries.

## Increment 2 — R0 preparation and execution plan (18 Dec 2026)

| Measure | Value |
| --- | --- |
| Elapsed time | 17:50Z → 18:04Z (14 minutes), one agent, sequential |
| Human supervision during the increment | None |
| Reused functionality | Guard pattern of scripts/deploy-participant-services-dev.ps1 (project lock, session-only secrets, psql in a throwaway container); existing native test harness |
| New functionality | scripts/engine/compose-engine-dev-apply.mjs (one-transaction apply with ledger rows and guards); scripts/engine/deploy-engine-dev.ps1 (Check, Apply, Functions, Smoke); supabase/verification/engine_foundation_dev_smoke.sql; public/_redirects for Cloudflare Pages; reserved-slug correction (topicwise allowed, Engine owner routes reserved); docs/engine/EXECUTION_PLAN.md |
| Testing | Engine suites 27/27 on native PostgreSQL including apply, replay refusal, missing-prerequisite refusal and smoke; full regression 2,269 tests: 2,193 passed, 76 skipped, 0 failed; TypeScript 0 errors |
| Corrections | 2 test-harness defects (assertion matching a comment; aborted transaction after an expected refusal) |
| Finding | Staging serves the main application for /engine/<slug> (checked 18 Dec); the Pages rewrite target /engine-shell serves the Engine shell |
| Remaining for R0 | Owner runs the four deployment steps; staging deploy; Development smoke; Git synchronization of Engine paths |

## Correction — Development deployment connection (18 Dec 2026)

| Measure | Value |
| --- | --- |
| Defect | `deploy-engine-dev.ps1` passed the raw Session pooler URI to psql; a password containing "@" moved libpq's user/host split, giving host "@aws-0-ap-northeast-1.pooler.supabase.com" (an abstract socket): "connection refused". Reproduced exactly with psql 16 |
| Fix | `scripts/engine/dev-connection.mjs` parses the URI at the last "@", verifies the Development identity offline, and psql receives discrete PG* variables forwarded to Docker by name; read-only preflight before any change; SQL written by Node as UTF-8 without BOM and mounted read-only; `-Step Deploy` resumes idempotently |
| Tests | 7 new tests in `tests/engineDevConnection.test.mjs`, including a real-server reproduction (old path fails with the same socket error; new path connects; wrong password refused); Engine suites on the full tree 57 passed, 4 native skips; TypeScript 0 errors |
| Database state | Nothing was applied by the failed run (no connection was made) |
| Elapsed | about 20 minutes, one agent |

## Increment 3 — R0/R1/R2 and strategic directive reconciliation (21 Dec 2026)

| Measure | Value |
| --- | --- |
| Elapsed time | 09:10Z → 09:37Z (27 minutes) for code, tests, competitor documentation research and register/plan updates; regression chunks included. One agent, sequential |
| Human supervision during the increment | None |
| Reused functionality | Platform client and commands (FW1–FW3); kernel compiler and preview composition (`composeBlueprintPreview`); owner draft model (`prepareBlueprint`); Business OS design tokens and Button; Supabase client registry; native test harness |
| New functionality | Requirement Intelligence contract (`src/engine/requirements/model.ts`); owner publish journey and My applications panel (`ownerJourney.ts`, `LiveApplications.tsx`); runtime router, projection validation and renderer (`src/engine/runtime/`); `docs/engine/COMPETITIVE_EVIDENCE.md`; register section for RI, AR, CX, NF |
| Size | 1,137 lines (source 768 including CSS and copy, tests 319, evidence document 50) plus register and plan updates |
| Testing | 11 new tests (10 database-free, 1 native journey); full regression in six chunks: 2,305 tests, 2,233 passed, 72 skipped (opt-in PGlite, Development, psql binary, OCR fixtures), 0 failed; TypeScript 0 errors |
| Not verified | Vite production build (the Linux verification shell cannot load the Windows native bundler binding in node_modules; run `npm run build` on Windows); browser and accessibility check of the new screens; any hosted Development run |
| Corrections during the increment | 1 defect found by the compiler: the platform client's `functions.invoke` signature was incompatible with supabase-js, so the client could never have been wired to the real Supabase client; fixed in `src/engine/platform/client.ts` |
| Measured timing | Native publish-and-install (server draft, release, preview installation) 94 ms; first edit-and-upgrade cycle completed in the same test |
| Remaining gaps | See register sections "Strategic directive reconciliation" and "R0/R1/R2 increment" |

## Increment 4 — R0/R1/R2 stabilization after the owner strategic review (21 Dec 2026)

| Measure | Value |
| --- | --- |
| Elapsed time | 09:45Z → 10:25Z (about 40 minutes), one agent, sequential, including documentation research of four secondary competitors |
| Human supervision | None |
| New functionality | Forward migration `20261221090000` (release contracts in the runtime projection, ETag, 304) with exact rollback; runtime rendering with release contracts; upgrade impact analysis with breaking-upgrade confirmation and release reuse; forward-migration support in the Development deployment (preflight, compose, smoke); versioned capability families and release trace contract; seven-stage intelligence contracts and manufacturing clock; atomic competitive and non-functional register (46 records); deployment and staging acceptance documents |
| Corrections | Release contracts needed all registered application types to form a closed registry (found by the native test); a dependency cycle CX-08 ↔ NF-09 in the new register (found by the Requirement Intelligence validator); the Field Collection ledger reconciliation list did not include the new forward migration (found by `fcDeploymentPackage`), entry added |
| Testing | Engine suites all pass on native PostgreSQL, including ETag/304, rollback to v1 with exact ETag, rendering with a frontend that lacks the pinned contracts, forward-migration ordering and replay refusal. Full regression in six chunks: 2,310 tests, 2,237 passed, 72 skipped (opt-in), 1 failed: `fcCustomerScaleNative` dashboard budget (2,010–2,170 ms against 2,000 ms) on this shell; no Field Collection file changed since it passed this morning; treat as environment-sensitive and re-run on Windows. TypeScript 0 errors |
| Measured timing | Native publish-and-install engine time 99 ms (server draft 37 ms, release 35 ms, provisioning 17 ms) |
| Not verified | Windows `npm run build`; browser and accessibility checks; hosted Development; staging |

## Increment 5 — R0/R1/R2 functional closure (21 Dec 2026)

| Measure | Value |
| --- | --- |
| Elapsed time | 11:11Z → 11:55Z (about 45 minutes), one agent, sequential; the connected folder was slow during this increment (TypeScript check up to 171 s) |
| New functionality | Forward migration `20261221110000` (owner drafts with expected revision; private runtime caching; RFC 9110 If-None-Match); account drafts in the owner console (save, list, conflict, move from browser, delete); persistent My applications with readiness labels; runtime admin rollback with reason, impact and data-safety notice; renderer compatibility by contract major version; twelve-domain taxonomy; 13 further atomic requirements (CX-31–CX-42, NF-17) and refined NF criteria; continuous capability improvement contract |
| Corrections | FW3 direct-access matrix expected 11 Engine tables; now 12 (owner drafts) and still fully denied; forward-migration test rule refined (new tables allowed, earlier tables untouchable); reviewed forward migration hashes pinned |
| Field Collection performance investigation | `fcCustomerScaleNative` dashboard: 2,010; 2,042; 2,170 ms (PostgreSQL 19 beta), 3,773 and 5,126 ms (PostgreSQL 16), 8,050 ms (JIT off), then 1,814 ms in the combined run (passed). Identical code and data; the verification shell has 2 vCPUs shared with other work. Conclusion: measurement noise from the environment, not a regression; no Field Collection file changed; threshold unchanged. Authoritative measurement belongs on the Windows workstation |
| Testing | Engine suites: 100 tests, 98 passed, 2 skipped (psql binary absent), 0 failed. Full regression in six chunks: 2,315 tests, 2,243 passed, 72 skipped, 0 failed. TypeScript 0 errors |
| Measured manufacturing timing (native, this shell) | blueprint 0 ms, preview 1 ms, persistent installation 183 ms after start (stages: server draft 75 ms, release 45 ms, provisioning 35 ms). Verified application and commercial readiness are not measured yet (need R21 and staging) |
| Not verified | Windows production build; browser, accessibility and hosted runs |

## Increment 6 — Independent review corrections ENG-IR-001 and ENG-IR-002 (21 Dec 2026)

| Measure | Value |
| --- | --- |
| Elapsed time | 12:51Z → 13:25Z (about 35 minutes), one agent |
| Findings validated | Both confirmed against the current source; ENG-IR-001 reproduced on native PostgreSQL before correction |
| Changes | Forward migration `20261221130000` with rollback; `commands.ts` approval allowlist; deployment lists, preflight, smoke and ledger reconciliation list extended; FW3 direct-access matrix now 13 tables |
| Testing | New `tests/engineReviewCorrections.test.mjs` (reproduction, concurrent create, save/delete race, revision reuse, outsider, approval spoofing through command and service-role paths). Engine and package suites: 111 tests, 104 passed, 7 skipped, 0 failed. Full regression in eight chunks: 2,318 tests, 2,245 passed, 72 skipped, 1 failed: `fcCustomerScaleNative` dashboard 2,121 ms and 2,503 ms on re-run (environment-sensitive, see increment 5; no Field Collection file changed). TypeScript 0 errors |

## Increment 7 — Independent review corrections, part A: ENG-IR-003, ENG-IR-004, ENG-IR-005 (22 Dec 2026)

| Measure | Value |
| --- | --- |
| Findings validated | All three confirmed against the current source before correction |
| Changes | `commands.ts` request validation and kind check; `voiceup-engine/index.ts` dispatch through validation; `scripts/engine/supabase-cli.mjs` (new, pinned CLI) and `deploy-engine-dev.ps1` (pinned CLI, `-Step Cli`, CLI before migrations, resumable Edge failure); forward migration `20261222010000` with rollback; client, journey and rollback control pass the server acknowledgement; journey reuses any earlier release with the same hash (found by the new native test); FW3 negative-probe list now keyed by overload |
| Testing | New `tests/engineReviewCorrectionsPartA.test.mjs` (5 tests). Engine and package suites all pass. Full regression in eight chunks: 2,323 tests, 2,250 passed, 72 skipped, 1 failed: `fcCustomerScaleNative` dashboard 2,021 ms against 2,000 ms (environment-sensitive, increment 5). TypeScript 0 errors |
| Not executed here | PowerShell (`-Step Cli`, missing-CLI download, invalid project, repeat and recovery runs) and Docker; the helper and the script's ordering are tested, the live run belongs on Windows |

## Increment 8 — Independent review corrections, part B: ENG-IR-006, ENG-IR-007, ENG-IR-008 (22 Dec 2026)

| Measure | Value |
| --- | --- |
| Changes | Forward migration `20261222030000` with rollback; certification evidence command; provisioning idempotency records |
| Testing | `tests/engineReviewCorrectionsPartB.test.mjs` 3 of 3 passed. The full regression of this increment was interrupted: two of eight sections did not finish, and one test failed (shared ledger list). It is superseded by increment 9 and is not reported as passed |

## Increment 9 — Part C: ENG-IR-009, ENG-IR-010, shared ledger, final verification (22 Dec 2026)

| Measure | Value |
| --- | --- |
| Changes | Forward migration `20261222110000` with rollback; kernel permission and configuration contracts; runtime projection, portal admission, owner role definitions; two authorized ledger entries |
| Full regression | Every one of the 300 test files on the final source: 2,331 tests, 2,320 passed, 11 skipped, 0 failed. Run in sections because one shell call is limited to 180 seconds |
| Skipped (11) | 8 opt-in Development tests needing credentials; 2 need a psql program; 1 needs OCR fixtures. The 61 tests skipped earlier for PGlite ran this time (PGlite installed in scratch, not in the repository) and passed |
| One interrupted attempt | `fcPaperParticipantLifecycle` was killed (SIGKILL) when two in-memory databases ran together on this 2-CPU shell; the section was then run in smaller parts, where it passed 6 of 6 |
| Field Collection performance | Dashboard 1,783 ms in the regression (1,975 ms in the interrupted attempt); 1,840, 1,827 and 1,752 ms alone. Threshold unchanged at 2,000 ms. Earlier runs on this shell exceeded it, so the margin is thin; confirm on Windows |
| Rollback verification | All six forward migrations: each rollback restores exactly the previous functions, grants, columns, constraints and triggers; applying again gives the same schema |
| Second PostgreSQL version | Review correction suites also pass on PostgreSQL 16.16 (16 of 16) |
| TypeScript | 0 errors |
| Not verified | `npm run build` (this shell lacks the Linux binding of the bundler; the installed one is for Windows); PowerShell, Docker, hosted Development, browser |

## Increment 10 — Final corrections: ENG-IR-011, ENG-IR-012, ENG-IR-013 (22 Dec 2026)

| Measure | Value |
| --- | --- |
| Changes | Forward migration `20261222130000` with rollback; read-only compatibility report; two client methods |
| Full regression | All 301 test files: 2,335 tests, 2,320 passed, 11 skipped, 4 failed. Four sections exceeded the shell's 180-second limit and were run again in smaller parts on the same files |
| Failures 1 to 3 | `publicCampaignBranding` (1) and `publicSigningConsentEnforcement` (2) expect exact source text in `PublicCampaignPage.tsx` that commit `b2e3ea3` changed. Reproduced on a clean export of `b2e3ea3` without any Engine change; the export of `ae71868` passes. Not corrected here (other workstream) |
| Failure 4 | Field Collection dashboard 4,681 ms against 2,000 ms while other tests ran beside it; alone 1,690 and 1,820 ms. Threshold unchanged; confirm on Windows |
| Skipped (11) | 8 opt-in Development tests; 2 need a psql program; 1 needs OCR fixtures |
| Engine suites | 123 tests with the package checks: 121 passed, 2 skipped, 0 failed. The new suite also passes on PostgreSQL 16 (4 of 4) |
| Rollback verification | All seven forward migrations restore exactly the previous schema and apply again |
| TypeScript | 0 errors |
| Not verified | `npm run build` (no Linux bundler binding in this shell), PowerShell, Docker, hosted Development, browser |

## Increment 11 — Project-scoped token compatibility (22 Dec 2026)

| Measure | Value |
| --- | --- |
| Cause | Diagnosed on Windows: `GET /v1/projects` answers 403 for a project-scoped token, `GET /v1/projects/ravweavcfrpiykfgtmbf` answers 200; the script required the list |
| Changes | `supabase-cli.mjs` `verify-project` replaces `check-project`; `deploy-engine-dev.ps1` uses it. Pinned CLI version and digest checks unchanged |
| Testing | Engine suites: 123 tests, 121 passed, 2 skipped (psql absent), 0 failed, including three new tests for scoped tokens, 401, 403, wrong identity and network failures |
| Not verified | The script on Windows with the real token |

## Increment 12 — Native test infrastructure and Windows regression closure (22 Dec 2026)

| Measure | Value |
| --- | --- |
| Windows result before this increment (reported by the owner, PostgreSQL 16.16) | 49 tests, 47 passed, 2 failed: dashboard 2,188 ms; Hindi text refused in a WIN1252 cluster |
| Ports | The operating system assigns them; at most five attempts, only for port collisions; cleanup of test-owned processes only |
| Encoding | Every test cluster is initialised with UTF8 and the C locale and checked at start; Hindi and Odia round trips tested |
| Dashboard | Forward migration `20261222150000_fc_dashboard_single_scan` (SHA-256 `c1c96199ffaaf449b8fce311fa10de900d3159f7f3e988cc840413d28c3cb0c4`): no copy or sort on disk. PostgreSQL 16, same data and locale: administrator about 1,800 to 860 ms, reviewer about 3,470 to 1,500 ms. Output equal to the previous version for ten kinds of user |
| Public page tests | Three source checks updated to the null-safe form of commit `b2e3ea3`; no application change |
| Full regression on PostgreSQL 16.16 | All 303 test files: 2,345 tests, 2,334 passed, 11 skipped, 0 failed |
| Not verified | Windows after this increment; hosted Development |

## Increment 13 — SaaS manufacturing (24 Dec 2026)

| Measure | Value |
| --- | --- |
| Server, one release to three trading marketplaces | 544, 515 and 539 ms (three runs) |
| Automated browser, start of the business to an independently administered marketplace | 8,083, 8,219, 7,491 and 9,120 ms; 42 button presses for the whole five-person journey |
| Human time | Not measured |
| Engine suites | 162 tests, 160 passed, 0 failed, 2 skipped |
| Other suites | 2,254 tests, 2,183 passed, 1 failed (`businessOsLanding`, failing before this increment), 70 skipped; 61 of the skipped run with PGlite, all passed |
| TypeScript, production build | 0 errors; passed |
| Not verified | Hosted Development, Windows, Safari, Firefox, real phones |
