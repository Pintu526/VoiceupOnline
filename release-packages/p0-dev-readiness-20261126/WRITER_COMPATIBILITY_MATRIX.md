# Protected-writer compatibility matrix

Static source review is complete. Database ownership, inherited grants, deployed definitions, and execution context remain runtime certification items; `certification/01_writer_inventory_and_privileges.sql` emits and asserts that evidence after authorization.

| Workflow | Protected write path | Caller | P04 compatibility |
| --- | --- | --- | --- |
| Workspace save and campaign publishing | `voiceup-workspace-state` → `voiceup_commit_workspace_state_v2` | `service_role` Edge | Compatible. RPC is `SECURITY DEFINER`; direct table mutation is absent. Edge deployment required. |
| Trial campaign creation | `voiceup-trial-onboarding` → `voiceup_commit_workspace_state_v2` | `service_role` Edge | Compatible after P05. Global registry claim is concurrency-safe and its workspace FK is deferred until the same transaction inserts the workspace. Edge deployment required. |
| Campaign-location-shadow | Read-only `voiceup_workspaces` lookup | `service_role` Edge | Compatible. The deployed DEV version 21 does not mutate either protected table or invoke the atomic writer. Retain it; no P0 redeployment is required. |
| Public signing / screen OTP | `mutate_voiceup_public_participation_screen_safe` → location-aware/base participation RPCs | `service_role` Edge | Compatible. All active functions are `SECURITY DEFINER` with pinned search paths. No Edge change required for P04. |
| Public participation / coordinator requests | `mutate_voiceup_public_participation_with_location` → `mutate_voiceup_public_participation` | `service_role` Edge | Compatible. Workspace updates trigger authoritative sanitized projection synchronization; the base RPC's later index write changes metrics only. |
| Field Collection / OCR approval | Browser → `approve_voiceup_scan_review_item`; audit → `record_voiceup_scan_batch_audit`; existing authoritative merge trigger updates workspace JSON | `authenticated` RPC | Compatible. Functions are `SECURITY DEFINER`; the P05 post-workspace trigger rebuilds projection metrics from merged authoritative state. No Edge deployment required. |
| Supporter profile completion | Browser → `voiceup_update_owned_supporter_profile` | `authenticated` RPC | Compatible. Owner/campaign scope is checked inside a `SECURITY DEFINER` function; projection trigger prevents stale public state. |
| Campaign Admin changes | Authorized campaign-scoped save → `voiceup-workspace-state` → atomic RPC | Edge transport | Compatible. P03 prevents unassigned campaign/resource changes. Membership provisioning itself does not write either protected table. |
| Identity registry | P05 backfill and `voiceup_commit_workspace_state_v2` only | Migration owner / RPC owner | Compatible. Browser/service table mutation is denied; unique campaign ID and normalized slug serialize claims across all statuses. |
| Configuration history | P05 backfill and atomic commit; read by targeted recovery | Migration owner / RPC owner | Compatible. Version 1 is retained before modification; table mutation is not granted to browser or service roles. |
| Public projection | `voiceup_sync_public_campaign_index_v1` after every workspace data insert/update; atomic RPC also validates/rebuilds | Database trigger owner | Compatible. Projection is derived from post-BEFORE-trigger `NEW.data`, sanitized, and rolled back with its originating writer. |

## Static findings

- No TypeScript under `src/` or active `supabase/functions/` directly inserts, updates, upserts, or deletes `voiceup_workspaces` or `voiceup_public_campaign_index`.
- The active public-signing Edge function invokes `mutate_voiceup_public_participation_screen_safe`.
- The browser Field Collection and supporter-profile clients invoke reviewed RPCs rather than protected-table writes.
- P04 grants `service_role` only `SELECT` on the two protected tables and denies effective browser privileges.
- P05 function execution is narrower than table mutation: commit/recovery are service-role only; authenticated participation/profile/Field Collection functions retain their existing purpose-scoped grants.

Any additional runtime writer returned by the inventory SQL that is not represented above is a release blocker until reviewed.
