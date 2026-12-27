# Addresses

Checked on 27 December 2026. Base on this computer: `http://localhost:5200`. The same paths work on Vercel and Cloudflare.

| Address | Page | Who |
|---|---|---|
| `/` | VoiceUp Business OS | Everyone |
| `/campaignOS` | CampaignOS homepage | Everyone |
| `/campaignOS/campaigns` | All campaigns | Everyone |
| `/campaignOS/create` | Start a campaign: account, workspace, campaign | Everyone |
| `/campaignOS/admin` | Administration of CampaignOS | Administrators |
| `/campaignOS/{name}` | A campaign: read, sign, appeal, share | Everyone |
| `/engine` | VoiceUp Engine | Everyone |
| `/engine/create` | Describe an application and create it | Signed in |
| `/engine/apps` | The owner's applications | Signed in |
| `/engine/apps/business` | The owner's marketplace businesses | Signed in |
| `/engine/admin` | What VoiceUp offers: trades and plans | VoiceUp's owner |
| `/engine/{name}` | A published application or shop | Everyone |

`/campaignOS/campaigns` asks the server for the list. Until Antigravity's portal backend is on Development, it shows the one campaign
that the CampaignOS homepage shows (GSAA) and says that the full list cannot be read at the moment.

**A new application needs no address of its own.** Publishing gives it `/engine/{name}`; publishing a campaign gives it `/campaignOS/{name}`.

## Earlier addresses that keep working
| Earlier | Same page as |
|---|---|
| `/c/{name}` | `/campaignOS/{name}`, without a redirect. Printed codes, stored links and the return from a Google sign-in use it |
| `/start` | `/campaignOS/create` |
| `/engine/apps/saas` | `/engine/apps/business` |
| `gaumata.cloud/?ref=CODE` | GSAA with the personal code |
| `/admin`, `/admin/{name}`, `/app`, `/login`, `/account`, `/r/{code}`, `/field-collection`, `/applications`, `/privacy`, `/terms`, `/refund`, `/data-deletion` | As before |

No public address contains `/saas/`.

## Names a campaign cannot have under /campaignOS/
admin, create, dashboard, settings, studio, login, start, campaigns, reports, fund, prove, grow, organise, plan, act, field-collection.
A campaign with such a name stays reachable at `/c/{name}`.

## A customer's own address (optional)
On an address such as `gaumata.cloud`: `/` is the homepage of the customer's campaigns, `/campaigns` the list, `/c/{name}` a campaign.

## Where it is in the source
`src/utils/routing.ts`, `src/utils/links.ts`, `src/movement/portalHost.ts`, `src/engine/owner/routes.ts`, `vercel.json`, `public/_redirects`.
Tests: `publicAddresses`, `publicRoutingConvention`, `movementPortal`, `everyLinkLeadsSomewhere`.
