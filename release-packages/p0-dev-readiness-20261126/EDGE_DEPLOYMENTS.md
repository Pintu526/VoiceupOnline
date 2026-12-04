# Edge compatibility and deployment set

P04 removes direct `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `TRIGGER`, and `REFERENCES` privileges on `voiceup_workspaces` and `voiceup_public_campaign_index` from `service_role`, while retaining read access. All writes must therefore execute through the pinned `SECURITY DEFINER` database functions installed by P05.

The repository audit must pass `tests/p0WriterCompatibility.test.mjs` before packaging. It rejects any direct protected-table mutation in browser or Edge TypeScript.

## Required deployment rule

Deploy only the two changed protected-table writers identified in `source/edge-functions.txt`: `voiceup-workspace-state` and `voiceup-trial-onboarding`. Package assembly verifies that each still routes through the reviewed atomic shared path; it fails if that contract changes.

Retain deployed DEV `voiceup-campaign-location-shadow` version 21. Its active handler reads `voiceup_workspaces` and does not invoke the atomic commit path, and no mandatory P0 dependency changed it. The packaged source snapshot is retained only as compatibility evidence; it is not a deployment instruction.

Field Collection is a browser-to-database RPC path, and public signing already invokes its controlled `SECURITY DEFINER` participation RPC. Neither requires an Edge deployment for P04. Their authoritative workspace updates are covered by the P05 public-projection synchronization trigger. Campaign publishing uses `voiceup-workspace-state`; Campaign Admin provisioning does not directly mutate either protected table. A public signing function must never be switched to a direct service-role table write.

## Compatibility proof required before P04

1. No direct Edge or browser mutation of either protected table.
2. Workspace saves, onboarding, Field Collection approval, and public signing reach a reviewed database RPC/trigger path; campaign-location-shadow remains a read-only consumer of authoritative workspace state.
3. All database writers are `SECURITY DEFINER`, pin `search_path`, validate ownership/identity, and expose `EXECUTE` only to intended roles.
4. Public projections are rebuilt or validated from the post-trigger authoritative workspace row.
5. The public response contains no `locationReference`, admin provisioning fields, private workspace state, or foreign campaign data.

The runtime inventory emitted by `certification/01_writer_inventory_and_privileges.sql` is the final database-side proof. Any unreviewed writer is a release blocker.
