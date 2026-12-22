# VoiceUp Engine — Cloudflare Staging Acceptance (R0/R1/R2)

Site: `https://voiceup-staging.pages.dev`, built from the reviewed commit with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` of Development. The staging deployment mechanism is not recorded in this repository; use the existing Cloudflare Pages process. Prerequisite: `DEVELOPMENT_DEPLOYMENT.md` step 2 passed.

Accounts: **A** Engine administrator (platform owner or governance application administrator for the draft's application key) who is also workspace administrator of one workspace; **B** an ordinary signed-in account with no Engine role; **C**, **S**, **P** accounts holding only the customer, seller and provider role of the staging application, and **M** holding both customer and seller. The portal roles exist in releases published with this build. There is no member screen yet: A grants the roles by calling `voiceup_engine_grant_membership` with A's own signed-in session. Browsers: one Chromium browser and Firefox on desktop, one mobile browser.

Record for every step: result (PASS/FAIL), browser, time, and a screenshot or the network response status. Do not record tokens or passwords.

| # | Scenario | Steps | Expected | Status today |
| --- | --- | --- | --- | --- |
| 1 | Engine owner login | Open `/engine/admin`, sign in as A | Administration view opens; B is told it has no access | Ready to test |
| 2 | Application creation | `/engine/create`, enter idea, name, model, offerings; save | Draft listed under My applications | Ready to test |
| 3 | Persistent draft | Signed in as A, save a draft; reload; open `/engine/apps` in the second browser and on mobile | Same draft and name everywhere, labelled as saved to the account (form note: "Saving stores this draft in your account") | Ready to test |
| 3a | Revision conflict | Open the same draft's Edit in two browsers; save in browser 1, then save in browser 2 | Browser 2 shows the conflict message with "Open latest draft" and "Save as a new draft"; its edits stay on screen; browser 1's version is unchanged on the server | Ready to test |
| 3b | Unsaved-edit recovery | Edit a field, close the tab without saving, reopen the same Edit link in that browser | Edits restored with the resumed notice | Ready to test |
| 3c | Browser draft to account | Create a draft while signed out, then sign in as A and open My applications | Draft labelled "Saved in this browser only" with "Save to my account"; after saving it appears once, labelled as an account draft | Ready to test |
| 4 | Preview | Open the draft's Preview and Studio | Preview renders; no transactional action enabled | Ready to test |
| 5 | Publication | My applications > Live applications: choose draft, workspace, address `<slug>`, Publish preview | `Published` with link `/engine/<slug>` | Ready to test |
| 6 | Installation | Live applications list | `<slug>` listed as preview, v1, active | Ready to test |
| 7 | Public runtime | Open `/engine/<slug>` signed out | Application name, pages and offerings render; label `Preview application`; second load revalidates (network: 304 or `ETag` header present) | Ready to test |
| 8 | Authorized portals | As A open `/engine/<slug>/admin`, `/seller` (product) or `/provider` (service), `/account` | Admin shows status, members, release history; seller/provider shows roles and the notice that selling tools are not available | Ready to test |
| 9 | Unauthorized rejection | As B open `/engine/<slug>/admin` and `/seller`; signed out open `/account` | B: "no access"; signed out: sign-in prompt; no data from other installations | Ready to test |
| 10 | Cross-browser persistence | Open `/engine/<slug>` and the Live applications list in the second browser and on mobile | Same application, same version | Ready to test (published state only) |
| 11 | Application upgrade | Edit offerings, publish again to the same address | Same address shows v2; history shows `owner_publish`. Remove the catalogue and publish: a confirmation lists removed contracts; live version unchanged until confirmed | Ready to test |
| 12 | Previous release compatibility | Keep a browser tab of v1 build open; deploy a newer frontend; reload `/engine/<slug>` | Renders with the release's own contracts (projection `contracts`), identical content | Ready to test |
| 13 | Audited rollback | As A open `/engine/<slug>/admin`, choose "Roll back to v1", read the impact and safety notice, enter a reason, confirm | `/engine/<slug>` shows v1 exactly; history lists `rollback: <reason>`; B cannot see the control | Ready to test |
| 14 | HTTP caching | DevTools network on `/engine/<slug>`: reload twice | Runtime request is GET with `ETag` and `Cache-Control: private, no-cache`; second load revalidates (304 or served from browser cache after revalidation) | Ready to test |
| 15 | Portal permissions (ENG-IR-009) | Open `/seller`, `/provider` and `/admin` of a product-and-service application as C, S, P and M | C: no access to all three. S: seller only. P: provider only. M: seller only. A: all three. `/account` works for each and lists only their own roles | Ready to test |
| 16 | Direct portal call (ENG-IR-009) | As C, repeat the browser's `voiceup_engine_portal` request with `p_portal` = `seller`; then with another installation's id | Both refused with `portal_forbidden` and no installation details | Ready to test |
| 17 | Public configuration (ENG-IR-010) | Signed out, open `/engine/<slug>` and read the `voiceup_engine_runtime` response | `configuration` contains `capabilityConfiguration` and `serviceConfiguration`; no private field name or value anywhere. Values are empty until a capability declares configuration | Ready to test |
| 18 | Breaking upgrade (ENG-IR-005) | Publish a release that removes the catalogue, decline, then confirm | Live version unchanged after declining; changed after confirming | Ready to test |
| 19 | Publish an earlier configuration (ENG-IR-013) | Publish A, then B, then A again to the same address | Live version returns to A's original version number; no new version is created; history lists all moves | Ready to test |
| 20 | Older roles (ENG-IR-012), only if the compatibility report counts members | As such a member open the portal; as A confirm it; reload; as A withdraw it; reload | No access, then access to that portal only, then no access | Ready to test |

Pass criterion for R1/R2 final acceptance: every step PASS in at least two browsers, with evidence recorded. Accessibility: run axe on each screen and record the result as "automated checks" only; a WCAG conformance statement needs the separate manual audit (NF-02).
