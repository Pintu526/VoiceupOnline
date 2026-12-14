# Legacy reconciliation report

Implemented a read-only reconciliation function that:

- preserves an already-mapped Coordinator assignment;
- generates an explicit `legacy`-origin assignment only from complete account, tenant, workspace, campaign, canonical jurisdiction and timestamp evidence;
- records `legacy-origin-no-historical-approval` rather than fabricating an approver;
- quarantines missing, ambiguous or unmapped records with reason codes;
- returns inspected/generated/preserved/quarantined totals.

Focused fixture result: 3 inspected, 1 generated, 1 preserved, 1 quarantined.

No live database reconciliation was run. Live counts and record-level mapping are **ENVIRONMENT DEPENDENT** and require read-only database access plus approved mapping evidence.
