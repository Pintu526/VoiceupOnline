# Known defects and open points

27 December 2026. Antigravity keeps the detailed list for CampaignOS in `CAMPAIGNOS_DEFECT_REGISTER.md`; this page is the short one.

## Stops a journey on Development
| No. | What happens | Whose step |
|---|---|---|
| 1 | At localhost:5200 the live location search is refused. A state campaign needs an official place before it can be published | You: allow `http://localhost:5200` in the Development setting `LOCATION_BROWSER_CATALOG_ALLOWED_ORIGINS`, or start with `-AlsoLocationPort` and use port 5173 |
| 2 | No code by SMS. `MSG91WIDGETID` and `VOICEUP_SMS_OTP_ENABLED` are missing. A coordinator whose mobile number must be confirmed cannot finish | You, with MSG91. E-mail works without it |
| 3 | The list of campaigns shows GSAA only, on VoiceUp and on gaumata.cloud | Database step `20261227010000`, the function `voiceup-public-campaign`, then your release of each campaign |
| 4 | The Odisha campaign is paused: its trial ended on 26 November and its end date is 25 December | You, see `ODISHA_CAMPAIGN_READINESS.md`. Do not make a second campaign |
| 5 | Nobody can start a marketplace until VoiceUp's owner has pressed "Offer all" and "Publish plan" | You, see `ENGINE_OWNER_JOURNEY.md` |

## Works, with a limit
| No. | Limit |
|---|---|
| 6 | Between midnight and 5:30 the hosted Engine database still counts yesterday, until step `20261226001000` is installed. CampaignOS is not affected |
| 7 | An Engine customer without a workspace has to start a free campaign to get one |
| 8 | No screen yet for the platform owner to connect a customer's address with a list of campaigns. Three server functions exist for it |
| 9 | Link previews in WhatsApp and others show the general VoiceUp picture. `hosting/sharePreview.js` is prepared and not switched on |
| 10 | Reading of handwritten sheets has not been measured with real sheets. A person checks every sheet |
| 11 | A report for each of the 147 constituencies does not exist. The signature list contains the constituency's MLA |
| 12 | Payments are simulated |
| 13 | An error in creating dependent accounts (`C1-DEF-04`) needs a look into the sign-in log of Supabase before Production |

## Missing from you
- Legal texts: privacy, terms, refund, data deletion. The pages say that they are not approved
- Support contact: `VITE_VOICEUP_SUPPORT_EMAIL`, `_PHONE`, `_WHATSAPP`, `_HOURS`

## Never set in Production
`VOICEUP_SHOW_OTP`, `VITE_VOICEUP_APP_ADMIN_PASSCODE`. The second would be readable in the browser.

## Tests that fail: 6 of @TESTS@
All six failed already at `8a8c16f`. None is a fault that a customer meets, and none is a regression. No test was changed to hide them.

| Test | Why | Proposal |
|---|---|---|
| administrativePortalIntegration: routes unchanged | Expects an older spelling of the rule for `/engine` | Correct the test |
| engineOwner: hosting rules | The same | Correct the test |
| businessOsLanding: six applications | Looks for a filter that was removed on purpose | Correct the test |
| campaignCompletion: 47 capabilities | Compares a fingerprint with other line endings. Passes on Windows | Nothing |
| fcGuestLocalPreparation: download link | Expects 120 seconds; the product is stricter, 60 | Correct the test |
| fcOcrThroughput: order of an upload | Expects the text from before a better message | Correct the test |

## Tests that are skipped: 137
| Subject | Tests | State |
|---|---|---|
| Marketplaces | 48 | Pass with a local database |
| Paper sheets in the field | 31 | Pass with a local database |
| Signers, members, messages, certificates | 28 | Pass with a local database |
| Installing and undoing database steps | 21 | 20 pass. One compares line endings of `20261225070000` |
| Official locations on hosted Development | 8 | **Not run**: need its access data |
| Reading photographed sheets | 1 | **Not run**: needs real samples |

## Not verified by anybody
Signed in on Development with this version; a physical phone; Hindi and Odia by native readers.
