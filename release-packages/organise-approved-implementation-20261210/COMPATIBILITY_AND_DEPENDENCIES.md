# Compatibility findings and remaining dependencies

## Preserved boundaries

- CP1 identity/authentication: consumed as authoritative facts; no identity system or auth contract changed.
- CP2: no shared shell, locale, style, backend, migration or UI file changed.
- Coordinator Network: reused conceptually; no duplicate Coordinator store or mutation engine created.
- Geography: canonical identifier/path inputs only; no new geography catalogue.
- Entitlements: capability evaluation accepts enabled feature keys; canonical entitlement source remains external.
- Plan/Act: no source changed.
- Engine: no source changed.

## Integration dependencies

- Server adapter ports now require actor/profile/scope/entitlement derivation from authoritative identity; concrete CP1/CP2 binding remains controlled integration work.
- Persistence and atomic mutation contracts now declare active uniqueness, row locking, RLS, optimistic versions, audit and outbox boundaries; database implementation/certification remains controlled integration work.
- Existing referral/Coordinator/geography/account schemas require evidence-backed adapters.
- Existing notification outbox must persist idempotent planned events.
- Isolated applicant/reviewer components and English/Hindi/Odia copy are prepared; shared navigation/style wiring must wait for CP2 ownership handoff.
- Non-admin reporting-manager selection remains an exact business decision. The safe contract permits only independently authorized Campaign Admin creation and never infers manager identity from inviter, referrer, approver or geography.
- Exact retention durations remain unapproved; automated deletion stays disabled.

No unresolved decision blocks the completed pure domain increment. Non-admin manager selection, reassignment, cascading revocation and post-acceptance invitation expiry policy were expressly not invented.
