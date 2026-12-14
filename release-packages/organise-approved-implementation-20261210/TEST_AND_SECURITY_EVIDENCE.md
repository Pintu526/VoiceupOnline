# Targeted functional, security and regression evidence

Commands executed sequentially:

```text
node --test --experimental-strip-types tests/businessOsRoleManagement.test.mjs tests/businessOsRoleOperations.test.mjs tests/businessOsRoleReviewCorrections.test.mjs tests/businessOsRoleIntegrationContracts.test.mjs
npm.cmd run typecheck
git apply --reverse --check release-packages/organise-approved-implementation-20261210/01-role-management-domain.patch
```

Results:

- Role-management tests: 26 passed, 0 failed (the original 15 remain green).
- TypeScript `tsc --noEmit`: ORGANISE files produced no errors; repository check is currently blocked by the independently owned CP2 file `src/coordinators/network.ts:54` (`TS7022`). That file was not modified.
- Reverse patch applicability: passed.

Covered security assertions: containment without assignment is denied; authoritative reporting relationships grant only assigned-Volunteer authority; Campaign Admin authority remains independent; self-reference and hierarchy cycles are rejected; the applicant's own assignment is excluded; invitation recipient/role/scope/policy/application binding is revalidated at submission, resubmission and approval; post-acceptance expiry policy is not invented; complete Volunteer-to-Coordinator advancement uses authoritative relationship facts; multi-approval remains fail-closed; prior unknown/admin/cross-scope/inactive/stale/duplicate/referral/outbox/privacy controls remain covered.

Not newly certified: database RLS/RPC/concurrency, native browser UI, providers, production build, full repository regression, deployment or production. Existing CP3/CP4 patches were preserved and not reapplied.
