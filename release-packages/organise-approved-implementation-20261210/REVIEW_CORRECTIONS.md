# Independent review corrections

- **ORG-01 corrected:** geographical containment is insufficient for operational Volunteer management. An active relationship bound to the exact manager and Volunteer assignment is required. Independently granted Campaign Admin authority is preserved.
- **ORG-02 corrected:** relationship creation atomically writes `reportsToAccountId` and a versioned relationship record; validates authoritative authority, active assignments, scope, versions, self-reference and cycles. Inviter/referrer/approver identity is never used as manager evidence.
- **ORG-03 corrected:** applicant-owned assignments and self-referencing relationships cannot qualify the applicant. The advancement journey uses relationship records created by the authoritative workflow.
- **ORG-04 corrected:** accepted invitations are revalidated for accepted-at validity, recipient, role, exact scope, policy version and application consumption binding at submission and continuation. No current-time expiry is imposed after valid acceptance because that policy is unresolved.
- **ORG-05 corrected:** qualification, invitation, approval and assignment-management rules are role-definition driven. CampaignOS keeps Volunteer/Coordinator defaults while reusable contracts no longer restrict all operational roles to those two identifiers.
- **ORG-06 constrained:** one manual approval remains the only valid configuration. `requiredApprovals > 1` fails with `multi_approval_not_implemented`; there is no unapproved quorum or staged decision workflow.
- **ORG-07 prepared:** authoritative identity/facts, persistence transaction, notification outbox and Command Center ports; RLS/uniqueness/atomicity design; isolated applicant/reviewer UI and English/Hindi/Odia copy.

## Exact unresolved decisions

1. Which non-admin roles may select or change a Volunteer's reporting manager, and under which scope/separation rules? Secure current default: only an independently authorized Campaign Admin may create the relationship.
2. Does a validly accepted invitation cease to qualify after its original expiry time if approval happens later? Current implementation validates acceptance occurred before expiry and does not invent a post-acceptance timeout.
3. Future multi-approval needs ordered/parallel stage semantics, quorum, approver separation, versioning and a decision ledger before it can be enabled.
