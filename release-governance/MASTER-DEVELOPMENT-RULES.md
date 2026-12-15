# VoiceUp master development rules for recovery and release

Owner amendment in force from 15 December 2026. Applies to VoiceUp Business OS, CampaignOS, Engine and every current or future application. This policy controls new work and releases. Earlier execution evidence stays intact. Any condition requiring a paid backup plan, managed restore point, PITR or second hosted project is superseded. Optional provider features may strengthen recovery. Neither a subscription nor an administrator role proves recoverability.

## Common acceptance criteria

Use the same controls on Supabase Cloud, desktop/local installations, Docker, self-hosted Supabase and compatible infrastructure. Implement platform-specific exports and imports behind this evidence contract. Identify the exact environment, operator, source revision, scope, payload hashes and rollback order. Preserve prior review results when their inputs match. Repeat a test only for changed scope, new data, drift or an expired control.

1. Maintain an independently controlled encrypted logical backup, or equivalent independently recoverable copy. For incremental capture bind the immutable base, every delta and restore order. Use a consistent snapshot and reconcile nontransactional sequences and external stores. Record ciphertext SHA-256, demonstrate key access, restrict readers and document retention. Keep credentials, private object names, payloads and private evidence outside Git and review packages.
2. Recover the actual point in isolation. Disable networking, external delivery, jobs and live authorizations. Verify relations, per-table content, identity links, sequence values, ledger, routines, triggers, policies, grants, roles and extension dependencies. Map managed differences explicitly. Never grant broader access to obtain parity. Restore object bytes, metadata and references separately. Preserve previous handler source, configuration dependencies, gateway modes and hashes. Test denied access. Document any unaffected service with evidence that it is outside scope.
3. Classify and record residual risks. A destructive change without recovery, an unexplained data difference, an effective authorization regression, missing keys, or unexplained active drift blocks the affected release. Never promote test-only roles, replay outbound requests, overwrite new user activity or delete ledger history.
4. Preserve both states on failure. Keep writers and external delivery closed. Verify the immediate post-change fingerprint before recovery. Quarantine later activity and reconcile it before switching targets. Use reviewed forward repair or restore to a compatible isolated target and verify cutover. Retain the original until the decision is signed. Recover application, database, Storage and runtime in the approved dependency order. Reopen reads, writers, jobs and delivery in stages with duplicate protection.

## Development changes and testing

The owner authorizes normal Development implementation, defect correction, deployment and functional testing. Earlier G1, G2, G3 and other administrative checkpoints are historical records. Development has no separate approval, certification, recovery receipt or waiting requirement. Reuse existing evidence.

For a stateful change, verify the target and use recovery and concurrency controls appropriate to the change. Identify competing writes, pause only conflicting work, use bounded transactions and preserve legitimate concurrent activity. Verify the deployed behavior and restore any paused writers. Keep Git synchronized and protect unrelated functionality. Independently controlled logical backup and restore are supported across the listed platforms.

## Production

Require Development acceptance and separate Production authorization, an independently accessible recovery copy in a separate failure domain, tested key continuity and an authorized alternate operator. Set service-specific approved recovery time and data loss objectives and demonstrate them in a timed representative drill. Require effective access parity, identity and object continuity, a demonstrated supported cutover and failback route, and independent review. Preserve legitimate activity through the cutover. No paid facility or second hosted project is prescribed. A Development receipt cannot satisfy this gate.

## Production execution window

Rehearsal and execution are separate decisions. Before any stateful change verify explicit approval, exact target, reviewed change set, operator privileges, runtime readiness and rollback authority. Pause writers, scheduled jobs, retries and delivery. After the fence, seal a fresh verified point or revalidate and timestamp the entire unchanged point against the fenced target. Reconcile any changed data and repeat affected checks. Confirm a single intended migration where applicable. Stop on drift, evidence mismatch, expiry or incomplete approval. Keep the fence until persistence, denial paths and recovery are checked. A code-only release that cannot touch persistent state may scope its evidence to verified unchanged state and reversible artifacts with documented justification. Never skip authorization.

## Production machine checks

Use `scripts/release-guard/recovery.mjs` for the recovery decision. The version 1 JSON receipt identifies environment, target, exact commit, scope, method, operator, capturedAt, verifiedAt, residualRisks, unresolvedCriticalRisks and SHA-256 evidence references. An operator must inspect each referenced report, its digest, underlying results and scope. A report can cover several controls. The guard checks binding and completeness. It cannot authenticate the truth of an attestation. Pin the SHA-256 of the UTF-8 compact JSON serialization in the same key order independently of the receipt. A self-computed digest alone gives no approval.

The Production validator takes `--recovery-file`, `VOICEUP_RECOVERY_SHA256` and `VOICEUP_CHANGE_SCOPE`. Production workflows use a protected receipt and independently pinned digest with the approved target, commit and scope. Supply UTC or offset dates for frozenAt, reviewedAt and expiresAt and attest writersPaused, deliveryPaused and driftDetected. Pull requests and Development validation do not authorize Production deployments.
