# Approved requirements and permission matrix

The 10 December 2026 authorization approves these policies: canonical operational role taxonomy; mandatory profile; CP1 identity assurance; qualified referrals; qualified Volunteers; numeric-only invitation bypass; separation of duties; scoped Business OS capabilities; canonical jurisdiction; manual approval with 7-day review SLA and 30-day expiry; withdrawal/reapplication with 7-day rejection cooldown; authoritative in-app notifications with paid channels disabled by default; evidence-preserving legacy migration; authoritative Command Center metrics; and privacy minimization with no automated deletion until a retention schedule is approved.

CampaignOS operational roles are `volunteer` and `coordinator`. Operational assignments never mint platform, workspace, campaign-administrative, commercial, publication, or configuration authority.

| Capability | Volunteer | Coordinator | Campaign Admin |
|---|---|---|---|
| Own profile/dashboard/referrals/assigned activity/performance | Allow in scope | Allow in scope | Existing authority |
| Manage assigned Volunteers / jurisdiction performance | Deny | Allow in assigned scope | Existing authority |
| Invite Volunteers | Deny | Allow in assigned scope | Existing authority |
| Approve Volunteer applications | Deny | Allow when authorized | Existing authority |
| Approve Coordinator applications | Deny | Only strictly higher authority | Existing authority plus separation rules |
| Manage Coordinator assignments | Deny | Deny by operational role | Existing independent authority only |
| Campaign configuration/publication/commercial administration | Deny | Deny | Existing authority/entitlement only |
| Platform administration | Deny | Deny | Deny solely from Campaign Admin status |

Every capability remains tenant, workspace, campaign, jurisdiction, assignment-status, feature-entitlement and server-authorization scoped. Undefined roles and capabilities default deny.
