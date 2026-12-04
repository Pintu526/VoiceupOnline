# P0 final DEV closure

Target: DEV `ravweavcfrpiykfgtmbf` only  
Date: 2026-11-27 IST  
Result: PASS

## Executed sequence

1. Applied `corrections/execution/01_apply_and_contain.sql` as one transaction. The generated file was verified to contain only one outer `BEGIN` and one outer `COMMIT`.
2. Verified effective administrative containment for anon, authenticated, and service roles, including table and column grants and revocation of the atomic/recovery RPCs.
3. Deployed only `voiceup-workspace-state` and `voiceup-trial-onboarding`.
4. Ran the complete contained PostgreSQL certification with transaction-rolled-back fixtures.
5. Executed `corrections/execution/02_release.sql`, restoring only service-role execution of the atomic commit and targeted recovery RPCs.
6. Ran a service-role runtime create/edit/recover scenario with direct-write denial; the transaction rolled back.
7. Verified deployed function versions/JWT settings and compared protected GSAA/Odisha fingerprints.

## Runtime evidence

- Contained full certification: `evidence/6824cdf427894f7f/result.json` = PASS.
- Post-release service-role certification: `evidence/98870e16ee7b42f8/result.json` = PASS.
- Certified scenarios: concurrent cross-workspace claim, duplicate unpublished slug, NULL identity rejection, trigger-authoritative persistence, original pre-edit history recovery, obsolete-field removal, protected metadata retention, projection consistency, injected atomic rollback, direct service-role write denial, scoped service-role atomic save, and scoped service-role recovery.
- Deployed: `voiceup-workspace-state` version 32, JWT enabled; `voiceup-trial-onboarding` version 3, JWT enabled.
- Retained without redeployment: `voiceup-campaign-location-shadow` version 21, JWT enabled.
- Unauthenticated DEV endpoint checks returned 401 for workspace-state, trial-onboarding, location-shadow, and public-signing.
- Protected preservation: all 30 postdeployment row counts and fingerprints exactly match `evidence/20261126-p0-final-dev/protected-baseline-before.json`.

## Local evidence affected by final changes

- Changed-component regression: 33 passed, 0 failed.
- Final focused closure regression: 20 passed, 0 failed.
- TypeScript: PASS.
- Supabase server-side Edge bundling/deployment: PASS for both deployed functions.
- Diff check: PASS; line-ending notices only.
- Previously accepted full application regression/build evidence was not repeated because the final changes were limited to the reviewed Edge/P0 package and certification components.

## Safeguards

- No production access.
- No unrestricted database push.
- No supporter, account, media, storage, audit, participation, workspace, or campaign deletion.
- No campaign-location-shadow redeployment.
- No rejected legacy rollback candidate used.
- Recovery remains available through `03_recontain.sql`, the protected forward recovery snapshot, and the scoped `02_release.sql` procedure.

Remaining blockers: none.
