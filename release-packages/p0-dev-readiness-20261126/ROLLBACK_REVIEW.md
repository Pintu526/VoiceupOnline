# Independent rollback review

## P04 rollback

The rollback restores legacy `service_role` table mutation solely to permit a controlled Edge rollback. It does not grant `anon` or `authenticated` access to private workspace rows. Published public-index read access may be restored for the legacy public page, but the index remains the only browser-readable surface. Its effective-grant assertion must pass before traffic reopens.

Security containment is therefore reduced only to the prior trusted server-writer model, not to tenant-visible workspace access.

## P05 rollback

The rollback revokes and drops the atomic commit/recovery entry points and supporting sanitizer functions. It intentionally retains:

- `voiceup_campaign_configuration_history`, including the recoverable original version and later versions;
- `voiceup_campaign_identity_registry` and normalized-slug uniqueness;
- workspace and public-index rows;
- legitimate signatures/participation data and audit evidence;
- indexes needed for later recovery or re-forward migration.

This makes the rollback operationally recoverable: the prior Edge bundle can write after P04 rollback, while P05 evidence and canonical ownership remain available for diagnosis and reapplication. The executable guard is `tests/p0RollbackContainment.test.mjs`.

## Required sequence

Close writes, restore the P04 legacy server-writer privilege, deploy the prior Edge bundle, then remove P05 execution entry points. Reversing that order would leave the active Edge writer without a valid persistence path.
