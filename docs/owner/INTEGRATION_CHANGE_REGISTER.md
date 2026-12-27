# What was brought together, and how to go back

## Versions
| | |
|---|---|
| Base | `8a8c16fb038810e0d64726ce4004f5a86cb0082a`, `development/voiceup-master` |
| Milestone | `255e8c28d87766fb49896a27100f12ec930b50d5`, 52 commits on the base |
| After the milestone | Final addresses, Antigravity's corrected portal backend, the owner's scripts and these documents |
| Recovery folder | `D:\VoiceUp-Recovery\CONSOLIDATION-20261227-0840`: every changed and new file of the shared folder as it was at 08:41, the Git history, the milestone. Checked with SHA-256 |

## Areas
| Area | Main places in the source | Made by |
|---|---|---|
| New design, 44 screens, three languages | `src/pages`, `src/design`, `src/i18n`, `src/engine` | Claude |
| Odisha: 147 MLAs, 314 blocks | `src/businessOs/electoral`, `src/utils/authority.ts`, `src/pages/PublicCampaignPage.tsx`, `src/pages/app/CampaignsTab.tsx` | Antigravity; connected to the new design by Claude |
| Customer's homepage and list of campaigns | `src/movement` | Claude |
| Its backend | `supabase/functions/_shared/publicPortal.ts`, `supabase/functions/voiceup-public-campaign`, `20261227010000_public_portal_directory.sql` | Antigravity, unchanged |
| Addresses | `src/utils/routing.ts`, `src/utils/links.ts`, `src/engine/owner/routes.ts` | Both |
| The day in India | `src/utils/indiaDay.ts`, `20261226001000_engine_india_day.sql` | Claude |
| Owner's scripts | `scripts/owner`, `.vscode/tasks.json` | Claude |
| CampaignOS records | `docs/campaignos`, six files in `docs/owner` | Antigravity, unchanged |

## Where Antigravity's files were changed on purpose
| Place | Now | Why |
|---|---|---|
| Records of the 147 MLAs | Loaded only where they are used | Every other page starts lighter |
| Constituency 139 | "Bissam Cuttack (ST)" | The source said "Bissam", GEN |
| Block names | Count only inside their district | Two blocks each are called Rayagada and Nuagaon |
| Towns | 101 towns from the official ward lists; the signer always chooses | Bhubaneswar Central could not be reached |
| `tests/publicRoutingConvention.test.mjs` | One line: new links on VoiceUp's addresses use `/campaignOS/` | Otherwise all buttons and codes would go on using `/c/` |
| `tests/publicSigningConsentEnforcement.test.mjs` | The original, stricter test | It passes |

Antigravity's own versions of these files are in the recovery folder, readable under `source-changes\`.

## Not in the product, on purpose
The practice service with invented records (`design-preview`), its practice sign-in, and sample customers. They stay in the design package.

## Left uncommitted in the folder
Old packages, evidence and tools that are not part of the application: `release-packages/`, `docs/requirements/`, `dist-acceptance/`,
`.campaignos-validation-9f0a1c4/`, `data/fc-storage-04-recovery-20261218/`, `*.traineddata`, `scripts/.dbg*.mjs`, `.digit-tmp.mjs`,
`ENGINE_GLOBAL_COMPETITIVE_PRODUCT_PROFILE.md`. Nothing of it was deleted or changed.

## Go back
**One change:** `git revert <commit>`.
**The whole consolidation, keeping the history:** `git revert --no-edit 8a8c16f..HEAD`. The application is then as before; nothing hosted changes.
**The folder exactly as on 27 December, 08:41:** follow `README.md` in the recovery folder. It restores into a new folder, so nothing is lost.
No database or hosted system was changed, so there is nothing to go back to there.

## Bring it into another copy of the repository
`git fetch "D:\VoiceUp-Recovery\CONSOLIDATION-20261227-0840\consolidated.bundle" integration/unified-design-20261226`
`git merge --ff-only FETCH_HEAD`

## All changed files against the base
A = new, M = changed, D = removed.

