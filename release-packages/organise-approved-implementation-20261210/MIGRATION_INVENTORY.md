# Migration inventory and dependency order

## New migrations

None prepared or executed in this increment. Pure domain contracts were deliberately isolated while migration-history reconciliation and CP2 ownership remain active.

## Existing dependencies inspected

1. `20260720020000_coordinator_network_v1.sql` — authoritative Coordinator geography, coordinator, campaign-link, referral and audit tables; RLS and RPC-only writes. Must not be duplicated.
2. `20260720025000_coordinator_pgcrypto_search_path.sql` through `20260720035000_coordinator_plpgsql_ambiguity_cleanup.sql` — Coordinator hardening.
3. `20260824080000_preserve_signer_owner_referral_code.sql` and `20261114010000_secure_public_referral_attribution.sql` — referral evidence foundations.
4. `20260914000000_location_platform_canonical_schema_v1.sql` through `20261202010000_location_reference_fail_closed.sql` — canonical geography/location dependencies.
5. `20261028020000_coordinator_account_binding_foundation.sql` — Coordinator/account identity binding.
6. `20261206010000_universal_identity_package_a.sql` through `20261209030000_cp1_fix_07b_dependent_canonical_geography.sql` — active CP1 identity/account/geography sequence.
7. `20261130020000_campaign_notification_scope.sql` and `20261130030000_notification_campaign_ownership.sql` — notification scope/ownership foundation.

## Required future forward migration order

1. Confirm CP1/CP2 migration ledger and reserve a collision-free identifier.
2. Add versioned role-policy records.
3. Add scoped invitations/applications/evidence/assignments and versioned reporting relationships with unique active constraints.
4. Add append-only decision/audit/outbox records.
5. Add RLS and grants; expose only server-authorized RPCs.
6. Add atomic decision and reporting-assignment RPCs with row locking, expected versions, assignment/relationship uniqueness, cycle rejection and decision-time revalidation.
7. Run read-only legacy reconciliation; quarantine ambiguous mappings.
8. Enable behind a feature-disable switch only after database certification.

Recovery: disable the feature and preserve records; use a separately reviewed forward recovery migration. Historical migrations must not be edited and no destructive down migration is proposed.
