# CP3 + CP4 accelerated safe-parallel checkpoint

Date: 10 December 2026 (Asia/Calcutta)

## Requirement authority and scope mapping

The repository contains no authoritative artifact that literally labels these requirements `CP3` or `CP4`. Scope was therefore not inferred from those labels. The exact approved Foundation, ORGANISE, PLAN and ACT requirements below were recovered from:

- `docs/campaignos/MASTER_COMPLETION_TRACKER.md`, especially the binding remaining sequence.
- `docs/campaignos/CONSOLIDATED_RELEASE_PLAN.md`, approved requirements 4, 5 and 8.
- `CAMPAIGN_SHOWCASE_RELEASE.md` and the protected 47-capability catalogue in `src/campaignShowcaseCatalog.ts`.
- Existing executable contracts in `tests/businessOsLanding.test.mjs`, `tests/campaignShowcaseCatalog.test.mjs`, `tests/campaignStudioPolicy.test.mjs`, `tests/campaignStudioRuntime.test.mjs` and `tests/organizeAdvancement.test.mjs`.

Recovered requirements:

1. Foundation: one Business OS foundation, protected application routes and entitlements, EN/HI/Odia parity, responsive behavior, shared identity/platform services, and a lifecycle that exposes ORGANISE, PLAN and ACT without representing unavailable capabilities as operational.
2. ORGANISE: organization/workspace administration; volunteers/coordinators; role-aware access; governed resources and canonical locations; invitations within authorized geography; three distinct qualified direct referrals permit only a Volunteer request; manual approval is mandatory; three distinct approved Volunteers permit only a Coordinator application; Coordinator approval requires higher authority.
3. PLAN: quick and advanced creation share campaign configuration, publishing and revisions; create/edit/publish/pause/complete/archive; settings/branding; objectives/activities/milestones; task/locality-resource allocation; per-campaign multilingual Studio content with preview, publish and rollback; preserve paper-signature and authentication contracts; use canonical geography and enforce assignment/jurisdiction/approval.
4. ACT: public campaign journey; six-step signing; configured verification; server-side validation, consent, idempotency and duplicate prevention; authorized field collection/evidence; offline/paper review; account claim and owner-scoped dashboard through the protected CP1/CP2 identity contracts. Participation receipts remain explicitly outside the current release. Action recommendations must use real campaign evidence and must not invent operational conditions.

## Existing implementation

- Foundation: Business OS landing, lifecycle, portfolio, shared services, protected routes, entitlements and localization already exist.
- ORGANISE: `src/organize/advancement.ts`, SaaS administration, Coordinator Network, Activity and canonical geography/location modules already exist.
- PLAN: Campaign Studio policy/runtime and Campaigns/Coordinator modules already exist.
- ACT: protected public signing, identity/account, Scans/Field Collection and owner dashboard implementations already exist; the Growth Action Center is an independent UI-only command surface.

Existing functionality was reused. No alternate implementation, shared schema, database migration, deployment or production path was created.

## Safe functionality completed

1. ORGANISE authority hardening:
   - Empty jurisdiction paths no longer imply global authority.
   - Reviewer and application jurisdiction level/path shapes must agree.
   - Invalid zero, negative, fractional or non-finite qualification thresholds fail closed.
2. PLAN Studio isolation hardening:
   - Revision state cannot mix campaigns.
   - Active revision references must resolve to a published revision.
   - Cross-campaign publish/draft history reuse fails closed.
3. ACT action integrity:
   - Empty campaigns no longer receive invented urgent conditions or evidence-based recommendations.
   - Certificate urgency appears only when certificates are enabled, a template exists, and unissued campaign achievement evidence exists.
   - Local command execution and undo reject cross-campaign scope, mismatched dedupe scope and blank actors.

## Dependency classification

| Category | Requirements |
| --- | --- |
| A — already implemented and locally certified | Foundation landing/lifecycle/routes/responsive contracts; EN/HI/Odia key parity; protected capability catalogue; ORGANISE referral/manual-review baseline; PLAN preview/publish/rollback and protected-field preservation. |
| B — safe independent implementation completed | The three hardening increments listed above. |
| C — CP1/CP2 integration dependent | Account claim, dependent participation, owner dashboard, protected signing/authentication, live verification, shared landing/locales, and UI wiring that would touch current CP1/CP2 files. |
| D — business decision dependent | Normalized role-application approval/assignment workflow and authority matrix identified in `docs/ROLE_APPLICATION_APPROVAL_COMMAND_CENTER_READ_ONLY_AUDIT.md`; no unapproved workflow was created. |
| E — environment certification dependent | Live SMS/email/OAuth, authenticated browser acceptance, full tenant RLS/database/concurrency, configured location integration tests, provider/staging acceptance and production certification. |

## File ownership boundary

Owned by this increment:

- `src/organize/advancement.ts`
- `tests/organizeAdvancement.test.mjs`
- `src/campaignStudio/runtime.ts`
- `tests/campaignStudioRuntime.test.mjs`
- `src/growth/commands/commandService.ts`
- `tests/growthActionIntegrity.test.mjs`
- `release-packages/cp3-cp4-safe-parallel-20261210/`

Reserved and untouched: every file already modified or untracked at start, especially CP1/auth/account/public signing, shared locales/landing/styles, Business OS location UI, all Engine files, migrations, Supabase configuration/functions, and the master tracker. No commit, push, deployment or database operation occurred.

## Tests

- Focused Foundation/ORGANISE/PLAN/ACT/security/localization/responsive contracts: 44 passed, 0 failed.
- Expanded ORGANISE/PLAN/ACT, entitlement, campaign-admin and onboarding security suite: 89 passed, 0 failed.
- TypeScript: `npm.cmd run typecheck` passed.
- Patch whitespace checks: passed.
- All three patches: `git apply --check --reverse` passed.
- The first `npm run typecheck` launcher attempt was blocked by the local PowerShell script policy; the same repository script passed through `npm.cmd`.
- Full regression, Vite build, browser automation, database, provider and environment-gated tests were deliberately not run concurrently with Desktop Codex.

## Reversible patches

- `01-organise-authority-hardening.patch`
- `02-plan-studio-scope-hardening.patch`
- `03-act-action-integrity.patch`

Each patch contains only its named source/test increment and is reverse-applicable against the current worktree. Reverse one increment with `git apply --reverse <patch>` only after confirming no later overlapping edits.

## Remaining blockers and integration readiness

- Source increments are independently reviewable and ready for integration.
- Do not edit reserved CP1/CP2/Engine/shared UI files until their owners hand off a stable boundary.
- After handoff, run the complete serial regression and production build, then authenticated responsive browser acceptance at mobile/tablet/desktop widths.
- Live provider, database/RLS, staging and production gates remain open; none is represented as passed.
