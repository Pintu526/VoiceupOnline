# CP1-B security checkpoint — 8 December 2026

Status: INCOMPLETE / BLOCKED. Prepared local source only. Do not deploy, enable
Account ID password access, or provision internal principals from this package.

## Preserved baseline and completed changes

The existing isolated workspace is continued without Git initialization, reset,
restore, clean, commit or push. All 48 inherited CP1 source hashes and the prior
closure ZIP checksum were verified before changes. An external pre-change
snapshot contains 999 source files. Engine and CP2 are outside this change.

The public Account ID is the existing `voiceup_accounts.account_id` UUID. There
is no second account allocation, chosen-ID reinterpretation, password database
or token format. The new prepared migration prevents reassignment of both the
permanent account UUID and its Auth principal. Existing UUIDs, ownership links,
campaign phone keys, historic signer IDs, benefits and referrals are unchanged.

The Account ID password adapter resolves only on the server using service-only
RPCs, delegates the unchanged password to GoTrue's password grant, checks the
returned principal and tokens, and rechecks current account eligibility. The
browser installs those native tokens with `setSession` and independently calls
`getUser` before returning the identity. Unknown accounts exercise a native
password request but never disclose the private resolver result. Per-Account-ID
attempt admission is transactionally limited; concurrent boundary admission is
certified in synthetic PostgreSQL. Global/IP abuse controls and timing behavior
still require certification. `VOICEUP_ACCOUNT_ID_PASSWORD_ENABLED` defaults off.

Authentication mail now requires all three explicit controls:

- `VOICEUP_AUTH_EMAIL_DELIVERY_ENABLED=true`;
- `VOICEUP_AUTH_EMAIL_ENVIRONMENT=local` or `development` (production rejected);
- `VOICEUP_AUTH_SECURE_EMAIL_CHANGE_ENABLED=true`.

No values were set in any project. Missing controls return a failure before
creating an administrative client or provider delivery. Signed webhook, lease,
idempotency, recipient and token-privacy protections remain. Brand and language
are server configuration (`VOICEUP_AUTH_EMAIL_BRAND`, `VOICEUP_AUTH_EMAIL_LANGUAGE`;
English/Hindi/Odia). HTML branding is escaped; header injection is rejected.
Native secure email change requires both token/hash pairs; a dual payload cannot
be downgraded to single-recipient delivery. Hash mapping agrees with the
[official Send Email Hook contract](https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook).
Actual native execution remains unverified; documentation is not certification.

The future-OTP HTTP-401 regression was caused by an unpinned test clock: its
`now + 1` value could cease being future while TypeScript transpiled the handler.
Only the adversarial fixture clock is frozen. The real handler's strict future
rejection is unchanged. Tests now check both recovery and replacement, with no
provider write allowed. This is not a claim of live-provider replay certification.

## Contact evidence audit and security stop

`email_confirmed_at` for a provider-internal email is not personal email
ownership. Server app metadata is not interchangeable with editable user
metadata; a display name is never authorization evidence. A generated email is
not a referrer-owned credential and must never become a personal identifier.

The accompanying machine-readable inventory records source file, line, enclosing
function (where available), and every native confirmation/metadata reference in
runtime source and migrations. Historical definitions are evidence, not authority
to change historical migrations. Dynamic forward SQL means the inventory alone
is NOT certification of the effective installed schema.

Critical consumers still needing forward adaptation before internal provisioning:

| Consumer | Existing behavior and unresolved boundary |
| --- | --- |
| `src/supporterAuth.ts` login, OTP, recovery, linking and current identity | Raw native confirmation flags can expose/accept an internal email as personal contact. Must distinguish native password authority from personal contact evidence. |
| `voiceup_sync_auth_user_account` in `20261206010000` | Registers native email in personal identifier table, including a generated internal email. Must skip internal contact without changing historical UUIDs/identifiers. |
| `voiceup_has_confirmed_login_identifier` in `20261207030000` | Raw confirmed native email/phone currently establishes ordinary access. Needs a separate active-approved-dependent access contract, not fabricated contact confirmation. |
| `voiceup_claim_supporter_account`, current phone forward migration `20261208010000` | Email grant branch relies on native email confirmation. Must reject internal personal-email claims while preserving certified canonical phone provenance, original grant hash, locking, lifecycle and existing ownership. |
| Account access manifest, owner dashboard, routing and coordinator binding SQL | Current definitions combine native contact evidence and access authorization; effective forward definitions and tenant RLS must be certified for pending/approved dependents. |
| `voiceup-otp/index.ts` | Authenticated email code/ownership actions use native email confirmation. Must not let an internal provider email supply ownership evidence. Shared OTP hashes and campaign keys must remain unchanged. |
| `voiceup-universal-identity/index.ts` | Enrollment, recovery and linking use confirmed native identifiers. Must explicitly prevent internal activation/recovery/link conversion; preserve fresh AMR and principal pinning. |
| `voiceup-supporter-routing`, `voiceup-supporter-media`, `voiceup-certificates`, `voiceup-trial-onboarding` | Raw contact confirmation guards need purpose-specific evidence and approved-dependent eligibility, without weakening ordinary users' ownership or tenant checks. |
| `voiceup-notification-worker` and notification-generation SQL | Direct provider delivery bypasses the Auth email hook. Internal addresses must be excluded there too before enablement. |
| Platform campaign catalog and historical-claim SQL | Native confirmation appears in eligibility/backfill predicates. Review the effective installed definitions; never create/transfer ownership by matching identifiers. |
| Native GoTrue signup, email change, identities/linking, OTP, recovery and token grants | A Send Email Hook alone does not close these paths. Provider/version-specific end-to-end restrictions remain uncertified. |

Consequently, the new migration refuses installation if existing reserved or
server-marked internal principals need review. It does not delete, deactivate,
reassign or convert them. With that precondition met, a fixed-path Auth trigger
blocks internal creation, ordinary-to-internal email changes, and metadata-based
conversion. No client/service metadata or environment flag can enable this guard.
This is a disabled-state fence, NOT an implemented dependent provider adapter.

Contact-free provisioning, Account ID login for approved dependents, native
identity-link protection, all-consumer evidence separation, and end-to-end
referrer activation/rejection remain unfinished. Existing inherited private
referrer approval/rejection RPCs, UI and participation decisions are preserved;
they are not newly certified by this checkpoint. A referrer never receives a
dependent's password, reset authority, session or benefits.

## Actual evidence and remaining gates

- Initial serial email/identity tests: 43 pass, zero failures.
- New Account ID behavioral tests: 5 pass, zero failures.
- Final lightweight email, Account ID and multilingual tests: 30 pass, zero
  failures. Earlier locale nesting failure is retained and corrected in source;
  no assertion was removed or weakened.
- Actual PostgreSQL 17 forward migration and security assertions passed, with
  two real connections admitting exactly one request at the limit boundary.
  Only a disposable loopback synthetic cluster was used and stopped.
- Application TypeScript first found a session-interface mistake; the code now
  checks `accepted.session.user`. A final typecheck/build/full regression is
  still required and must not be reported PASS based on inherited evidence.
- Native GoTrue email fixture fails BEFORE container creation on the memory
  prerequisite. Windows reported approximately 91 MiB free of 7.56 GiB.
  Existing Docker/PostgreSQL workstreams were not stopped/restarted. No native
  delivery, HTTP504 execution-order, browser, OAuth or full-stack claim is made.

The prepared native fixture uses bounded synthetic containers, no published
ports, cached images and an internal network. A loopback HTTP hook shares the
Auth network namespace; no provider TLS restrictions are bypassed. Its two
execution orders and secure-change assertions remain unexecuted. HTTP504 root
cause remains unresolved; low memory is a confounder, not a proven cause.

Next exact task: coordinate an exclusive low-memory certification window with
Desktop Codex (no available direct coordination channel was established here),
obtain at least 1.5 GiB free RAM without unauthorized service restarts, run the
native email fixture, and resolve both execution orders/504. Then implement the
trusted dependent provisioning reservation and native endpoint/evidence boundary
against the existing account/referrer contracts, keep provisioning off until all
native, concurrency, tenant, browser and regression gates pass. Do not restart
the inherited 48-file implementation or enable the prepared adapters prematurely.
