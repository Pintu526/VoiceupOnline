# Rollback, recovery and integration readiness

## Reversible source rollback

From repository root, review first, then apply:

```text
git apply --reverse release-packages/organise-approved-implementation-20261210/01-role-management-domain.patch
```

The reverse check passed against the current authoritative workspace. The patch removes only this increment's isolated new source/test files. It does not touch the six prior patches or concurrent work.

## Integration recommendation

The pure reusable role-policy, eligibility, permission, authoritative reporting relationship, invitation binding, workflow, notification-planning, analytics, persistence/adapter contracts, isolated UI/localization and legacy-reconciliation domain is **IMPLEMENTED and TESTED** and is ready for isolated review.

Do not enable ORGANISE for customers yet. Concrete persistence/RLS/RPC concurrency, CP1/CP2 adapter binding, shared UI wiring, browser/accessibility validation, live reconciliation and environment certification remain required. Recommended next controlled step: decide non-admin manager selection, complete controlled ownership handoff, add server persistence behind a disabled feature flag using a new collision-free forward migration, and run database security certification before UI enablement.
