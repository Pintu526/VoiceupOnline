# Requirement-to-implementation traceability

| Policy | Implementation evidence | Test evidence | Status |
|---:|---|---|---|
| 01 Role taxonomy | `types.ts`, `policy.ts` reusable definition-driven operational roles, CampaignOS Volunteer/Coordinator defaults and administrative-capability rejection | policy fail-closed and multi-approval tests | IMPLEMENTED, TESTED |
| 02 Mandatory profile | `eligibility.ts` calculates authoritative completion and missing requirements | incomplete/100% profile tests | IMPLEMENTED, TESTED |
| 03 Identity assurance | activated account and verified mobile are non-removable core policy requirements | invitation identity-bypass denial test | IMPLEMENTED, TESTED; CP1 adapter INTEGRATION DEPENDENT |
| 04 Qualified referrals | distinct identity filtering across scope, direct/accepted/active/authorized/non-fraudulent/non-stale/non-revoked evidence | duplicate/self/revoked/cross-campaign tests | IMPLEMENTED, TESTED |
| 05 Qualified Volunteers | distinct active Volunteers bound by authoritative relationship records; self assignment/evidence excluded; broader active-Volunteer prerequisite | complete authoritative Volunteer-to-Coordinator journey | IMPLEMENTED, TESTED |
| 06 Invitation bypass | intended recipient/role/scope/policy/accepted-at/application binding; threshold-only bypass; single-use consumption | submission/resubmission/approval binding tests | IMPLEMENTED, TESTED; post-acceptance expiry BUSINESS DECISION DEPENDENT |
| 07 Separation of duties | self/inviter/prohibited-role/equal-or-lower checks; assigned-Volunteer relationship gate; independent Campaign Admin authority | approval, containment-denial, relationship-positive and revocation tests | IMPLEMENTED, TESTED |
| 08 Permissions | default-deny capability evaluator with scope, jurisdiction, assignment and feature gates | cross-scope/inactive/unknown capability tests | IMPLEMENTED, TESTED; existing auth adapter INTEGRATION DEPENDENT |
| 09 Jurisdiction | canonical identifier paths, exact campaign scope, containment and strict-broader checks | cross-scope and hierarchy tests | IMPLEMENTED, TESTED; geography adapter INTEGRATION DEPENDENT |
| 10 Approval/SLA | one mandatory manual decision, 7/30 defaults, atomic mutation contract, fresh revalidation, version checks, auditable expiry; multi-approval fail-closed | stale/expiry/fresh-evidence/atomicity tests | IMPLEMENTED, TESTED; database atomicity ENVIRONMENT DEPENDENT |
| 11 Withdrawal/reapplication | active uniqueness, withdrawal, terminal reapplication, 7-day cooldown, more-information resubmission | duplicate/cooldown/withdraw/resubmit tests | IMPLEMENTED, TESTED |
| 12 Notifications | mandatory idempotent in-app events; consent-aware channel planner; paid channels off | notification planning tests | IMPLEMENTED, TESTED; outbox/provider integration INTEGRATION DEPENDENT |
| 13 Legacy migration | non-mutating reconciliation, existing preservation, explicit legacy origin, ambiguity quarantine | reconciliation test | IMPLEMENTED, TESTED; live reconciliation ENVIRONMENT DEPENDENT |
| 14 Command Center | scoped evidence-derived funnel, assignment, coverage, conversion and SLA metrics; caller-configured cohort suppression; read-port boundary | analytics isolation/suppression and contract tests | IMPLEMENTED, TESTED; UI/server aggregate integration INTEGRATION DEPENDENT |
| 15 Privacy/retention | minimized evidence references, scoped records, private-data-free analytics, deletion disabled | policy validation and scoped tests | IMPLEMENTED, TESTED; exact retention schedule BUSINESS DECISION DEPENDENT |

## Journey coverage

- Volunteer self-application: domain complete; UI/persistence integration pending.
- Volunteer invitation: domain complete; secure server persistence/UI integration pending.
- Coordinator self/invitation: authoritative hierarchy eligibility and authority domain complete; persistence/UI integration pending.
- Administration: queue state, review, more-information, decision, assignment, audit/outbox contracts and isolated localized reviewer component implemented; shared wiring pending.
- Lifecycle: withdrawal, rejection, expiry, reapplication and revocation implemented. Non-admin manager selection, reassignment/cascading behavior and post-acceptance invitation expiry remain intentionally undefined and were not invented.
