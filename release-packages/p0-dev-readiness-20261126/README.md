# P0 DEV release-readiness execution package

Authorized target: **DEV `ravweavcfrpiykfgtmbf` only**.

This package was executed successfully against authorized DEV on 2026-11-27 IST. Do not use an unrestricted `supabase db push`. The reviewed corrections were composed into one apply-and-contain transaction so no unsafe intermediate database state was committed.

## Authorization gate

The final closure directive authorizes the following only as one controlled DEV change window:

1. execute the hash-verified apply-and-contain SQL and its separately gated release SQL in the order below;
2. deploy only the Edge functions listed by `EDGE_DEPLOYMENTS.md` after its import audit passes;
3. execute `certification/run-dev-certification.ps1` against DEV;
4. allow the harness to run synthetic fixtures inside transactions that always roll back.

Production access is prohibited. The scripts do not delete supporters, accounts, media, storage, audit records, or participation records.

## Exact forward order

1. Execute `corrections/execution/01_apply_and_contain.sql`. In one transaction it applies the three canonical forward migrations, reviewed `01_universal_identity_guard_v2.sql`, reviewed `03_column_privilege_guard.sql`, and reviewed administrative containment, then commits with application RPC execution closed.
2. Verify containment and required database objects.
3. Deploy only `voiceup-workspace-state` and `voiceup-trial-onboarding`; retain deployed DEV `voiceup-campaign-location-shadow` version 21.
4. Run the contained database checks with `./certification/run-dev-certification.ps1 -Contained`.
5. Execute `corrections/execution/02_release.sql`, which restores only scoped `service_role` execution of the atomic commit and recovery RPCs. It does not restore direct protected-table writes.
6. Run `certification/run-dev-certification.ps1` and affected runtime smoke checks. On any post-release failure, immediately execute `corrections/execution/03_recontain.sql`.
7. Do not declare P0 complete unless actual DEV runtime certification passes.

The reviewed restriction migration is `20261125042000`, not the superseded `20261125030000` name. The latter does not exist in the canonical workspace or this package and must not be introduced or executed.

The correction migration makes the registry-to-workspace foreign key `DEFERRABLE INITIALLY DEFERRED`. This is required because an authorized new-workspace transaction claims its canonical campaign identities before it inserts the workspace row; uniqueness remains immediate and concurrency-safe.

## Exact rollback order

Keep writes closed throughout rollback:

1. `rollback/01_restore_legacy_service_writer.sql` restores only the legacy service-role mutation path and published public-index reads. It does not restore browser access to private workspaces.
2. Deploy the verified previous Edge bundle while traffic remains closed.
3. `rollback/02_remove_atomic_execution_entrypoints.sql` revokes and removes the P05 entry points while deliberately retaining campaign history, the canonical identity registry, slug indexes, workspace data, public participation, and operational evidence.
4. Run containment/read/signing smoke checks, then reopen traffic only after approval.

Neither rollback contains `DELETE`, `TRUNCATE`, nor a history/registry table drop. Rollback is an execution-path rollback, not a data rollback.

## Runtime certification

Run the certification from the canonical linked workspace:

```powershell
./certification/run-dev-certification.ps1
```

The runner prefers `psql` when `VOICEUP_DEV_DATABASE_URL` is available and exactly matches `ravweavcfrpiykfgtmbf`. Otherwise it uses the authenticated `supabase db query --linked` Management API path only after proving that the linked project ref is the authorized DEV project. Both transports execute actual PostgreSQL transactions and two concurrent database sessions. The synthetic sessions roll back; no synthetic campaign record persists or is deleted. Evidence is written beneath `evidence/<run-id>/`.

## Current gate status

- Local source preparation: complete. Previously accepted full regression, TypeScript, production build, and rehearsal evidence remain valid; changed-component regression passed 33/33 and final focused closure regression passed 20/20.
- DEV SQL application: complete through the single-transaction apply-and-contain file, followed by the scoped administrative release.
- Edge deployment: complete for `voiceup-workspace-state` version 32 and `voiceup-trial-onboarding` version 3. `voiceup-campaign-location-shadow` remains untouched at version 21.
- Actual DEV runtime certification: PASS. Contained full-run evidence is under `evidence/6824cdf427894f7f/`; post-release service-role evidence is under `evidence/98870e16ee7b42f8/`.
- Protected preservation: PASS. All 30 GSAA/Odisha protected row counts and fingerprints match the predeployment baseline exactly.
- P0 DEV closure: **complete**. Production was not accessed.
