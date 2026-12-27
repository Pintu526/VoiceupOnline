# VoiceUp: state of the application

27 December 2026. One application in one folder: Business OS, CampaignOS and Engine.

| | |
|---|---|
| Folder | `D:\VoiceUp-Integration` |
| Branch | `development/voiceup-master` |
| Released version it builds on | `8a8c16fb038810e0d64726ce4004f5a86cb0082a` (hosted on Vercel Development and Cloudflare staging) |
| Milestone kept | `255e8c28d87766fb49896a27100f12ec930b50d5`, also as a Git bundle in the recovery folder |
| This version | `git log -1` in the folder, or `/release.json` of the running application |
| Address | http://localhost:5173 |
| Pushed, deployed, migrated | **Nothing** |

## What is proven, and how
| Journey | Proof | On Development, signed in |
|---|---|---|
| CampaignOS: create, choose the MLAs, publish, edit, sign, two organisations, list of campaigns | Local copy with all 169 database steps: 27 of 27 checks | **Not yet** |
| Signing in the browser, from the address to the thank-you page | Browser, practice server | **Not yet** |
| GSAA page, its figures and links | Real data of Development, read only | Seen with version `255e8c2` |
| Engine: empty start, plan, business, shop, sellers, goods, orders, practice payment, delivery, returns | Browser with the real database functions on a local copy: all 25 journeys | **Not yet** |
| Odisha: 147 MLAs, 314 blocks, towns ask, secondary and copy recipients are kept | Tests and the local copy | **Not yet** |
| Three languages, sign-in rules, separation of customers | Tests and the local database | Partly, by Antigravity, with version `8a8c16f` |

Practice payments are practice. The Engine's form filling uses fixed rules, not artificial intelligence.

## Checks of this version
| Check | Result |
|---|---|
| Types | No error |
| Production build | Works |
| Tests | 2,576: 2,433 pass, 6 fail, 137 skipped |
| Tests with databases | Of the 137, 128 were run with local databases at 04:30 on 27 December, 127 pass. The portal step came later; it is covered by the 27 checks above |

The failures and skipped tests are explained in `KNOWN_DEFECTS.md`.

## What waits for you on the hosted Development system
| Step | Why | How to go back |
|---|---|---|
| Database step `20261226001000_engine_india_day.sql` | The Engine counts its day in India | `supabase/rollbacks/20261226001000_engine_india_day.rollback.sql` |
| Database step `20261227010000_public_portal_directory.sql` (Antigravity) | List of campaigns for an address | Additive; it has **no** written way back yet |
| Edge Function `voiceup-public-campaign` | Answers the question for that list. Deploy it after the database step | Deploy the version of `8a8c16f` again |
| Settings `MSG91WIDGETID`, `VOICEUP_SMS_OTP_ENABLED` | Codes by SMS | Remove them |

Antigravity's `DATABASE_MIGRATION_REGISTER.md` and `BACKEND_DEPENDENCIES.md` have the details. The code works without these steps; what
is then missing is in `KNOWN_DEFECTS.md`.

## Names of settings (never values)
- **In `.env.local`:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. There is also `VERCEL_OIDC_TOKEN`, which Vercel's tool made; the application does not use it.
- **Set by the start script:** `VITE_VOICEUP_DEVELOPMENT_OPERATIONS`. Hosts need it as well.
- **Later:** `VITE_VOICEUP_SUPPORT_EMAIL`, `VITE_VOICEUP_SUPPORT_PHONE`, `VITE_VOICEUP_SUPPORT_WHATSAPP`, `VITE_VOICEUP_SUPPORT_HOURS`
- **On the server (Supabase):** the table in `BACKEND_DEPENDENCIES.md`

## The owner's documents
`LOCAL_START_AND_STOP.md`, `ROUTE_REGISTER.md`, `ENGINE_OWNER_JOURNEY.md`, `KNOWN_DEFECTS.md`, `INTEGRATION_CHANGE_REGISTER.md`.
From Antigravity: `BACKEND_DEPENDENCIES.md`, `CAMPAIGNOS_CUSTOMER_JOURNEY.md`, `CAMPAIGNOS_DEFECT_REGISTER.md`,
`DATABASE_MIGRATION_REGISTER.md`, `ODISHA_CAMPAIGN_READINESS.md`, `THIRTY_MINUTE_CUSTOMER_DEMO.md`. They describe the state of 27 December, 08:41.
