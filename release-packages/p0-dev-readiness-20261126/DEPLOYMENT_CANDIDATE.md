# P0 controlled DEV deployment candidate

Approval target: DEV `ravweavcfrpiykfgtmbf` only.

Status: executed and certified on authorized DEV on 2026-11-27 IST. Production was not accessed.

For this reconciliation, this file is the authoritative deployment list and supersedes the earlier three-function statement in `EDGE_DEPLOYMENTS.md`; retaining the shadow source in the package does not authorize or require its redeployment.

## Resolved surgical defects

1. The stale `20261125030000` restriction filename is rejected. The reviewed canonical and packaged migration is `20261125042000_workspace_access_deny_by_default.sql`.
2. The certification runner now supports the authenticated, exact-project `supabase db query --linked` transport when `psql` and `VOICEUP_DEV_DATABASE_URL` are unavailable. Its concurrency proof still uses two genuine PostgreSQL sessions; all synthetic writes roll back.
3. Protected GSAA/Odisha baseline discovery and fingerprint SQL are included. The pre-mutation evidence is stored under `evidence/20261126-p0-final-dev/` and contains counts and hashes, not private row contents.
4. `voiceup-campaign-location-shadow` is retained at deployed DEV version 21. Its active handler reads `voiceup_workspaces` and does not invoke `commitWorkspaceStateAtomic`; its source is unchanged, so no mandatory P0 dependency requires redeployment.
5. Configuration-changing workspace writes use the atomic commit/recovery path that records history. Reviewed alternate writers change signers, audit, participation, or projection state rather than campaign configuration; they are covered by authoritative projection synchronization and do not create a configuration-history gap.
6. Onboarding now derives one authenticated-user workspace identity, discovers an interrupted creation on retry, makes membership/identity binding idempotent, and allocates slugs against the all-status identity registry rather than the published index.
7. The byte-identical reviewed guard/containment/release sources are retained under `corrections/reviewed/`. Executable files under `corrections/execution/` remove only outer `BEGIN/COMMIT` wrappers from the three canonical forward migrations and deliberate outer `BEGIN/ROLLBACK` wrappers from the reviewed correction files, then compose the same inner bodies inside one explicit `BEGIN/COMMIT`; equivalence is recorded in `corrections/CORRECTION_EQUIVALENCE.json`.

## Exact controlled execution order after approval

1. Revalidate the exact DEV link, protected baseline, forward-recovery snapshot, correction hashes, and package manifest.
2. Execute `corrections/execution/01_apply_and_contain.sql` once through the exact-project linked transport. Its single transaction applies forward history, independent corrections, universal identity guard, deny-by-default restrictions, column-privilege guard, then revokes atomic/recovery RPC execution before commit. This is the effective administrative containment boundary; unsafe intermediate definitions are never committed or exposed.
3. Verify containment: direct protected-table writes remain denied, atomic/recovery RPC execution is unavailable to application roles, required guards/triggers remain enabled, and public signing/Field Collection controlled functions remain intact.
4. Deploy exactly these default-JWT functions to project `ravweavcfrpiykfgtmbf`:
   - `voiceup-workspace-state` (pre-deployment DEV version 31)
   - `voiceup-trial-onboarding` (pre-deployment DEV version 2)
5. Retain deployed `voiceup-campaign-location-shadow` version 21; verify its read-only runtime continuity without redeploying it.
6. While containment remains active, run `certification/run-dev-certification.ps1 -Contained` to verify schema objects, original history, registry ownership, universal identity/phone protections, trigger-authoritative projection, and transaction-rolled-back recovery/concurrency scenarios through the controlled database execution role.
7. Execute `corrections/execution/02_release.sql`. This restores only service-role execution of the reviewed atomic commit and recovery RPCs; it does not restore any table or column write privilege.
8. Run the full runtime certification, deployed Edge smoke tests, public signing, Field Collection, supporter profile, location-shadow, onboarding restoration/concurrency, and alternate-writer continuity checks. On any failure, immediately execute `corrections/execution/03_recontain.sql`.
9. Capture the post-execution protected fingerprint and require equality except for reviewed registry/history additions and documented legitimate subsequent activity.
10. Run only tests affected by the onboarding/package changes plus mandatory closure checks whose deployed dependency changed.
11. Release the operational maintenance boundary only after every gate passes and the closure record is written.

## Recovery containment and release

1. Keep protected administrative writes contained and preserve evidence; do not delete or downgrade history, registry, participation, account, media, audit, identity guards, projection synchronization, RPC entry points, or restricted privileges.
2. If a failure occurs after release, execute `corrections/execution/03_recontain.sql` immediately. Do not restore direct service-role table writes and do not use the rejected legacy compatibility candidates.
3. Reapply the verified forward recovery state from `VoiceUp-P0-Protected-Recovery-20261127-000244` and the reviewed apply-and-contain transaction as required; redeploy only the verified workspace/onboarding bundle. Retain campaign-location-shadow version 21.
4. Re-run containment and legitimate-writer continuity checks.
5. Execute `corrections/execution/02_release.sql` only after recovery certification passes; otherwise leave containment active and report P0 incomplete.

No production endpoint, unrestricted database push, destructive operation, rejected rollback, or additional Edge deployment is part of this candidate.

## Closure result

No remaining P0 blocker. The database correction, containment, two required Edge deployments, contained PostgreSQL certification, scoped release, service-role runtime save/recovery certification, endpoint JWT checks, and protected fingerprint comparison all passed on DEV. See `FINAL_DEV_CLOSURE.md` for the consolidated evidence.
