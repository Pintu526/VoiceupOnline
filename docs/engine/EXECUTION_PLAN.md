# VoiceUp Engine — Execution Plan to Production

Owner: Claude (technical ownership), with ChatGPT as independent reviewer. Updated 18–19 Dec 2026; progress and resequencing 21 Dec 2026 (section 11).
Source: `D:\VoiceUp-Integration`, `development/voiceup-master` at `43cb2a5` (equal to GitHub); Engine work uncommitted in the working tree.

## 1. Current operational readiness

| Area | State | Evidence |
| --- | --- | --- |
| FW1–FW3 platform foundation (registry, drafts, releases, installations, runtime projection, memberships, isolation) | Native verified only | 17 native tests; not in the Development database; Edge Function not deployed |
| Guarded Development deployment for FW1–FW3 | Ready to run | `scripts/engine/deploy-engine-dev.ps1`; composed transaction applied, replay refused, prerequisites checked, smoke passed on native PostgreSQL |
| Engine on Cloudflare staging | Broken for deep links | `voiceup-staging.pages.dev/engine/goudhan` serves the main VoiceUp app; fix in `public/_redirects`, needs a staging deploy |
| Engine on Production (Vercel) | Not deployed | `vercel.json` already rewrites `/engine/*`; no Engine database objects in Production |
| Owner UI | Preview only | Drafts in browser storage; not wired to FW1 |
| Application runtime at `/engine/<slug>` | Not built | Runtime projection exists in the database; no renderer |
| Operational marketplace capabilities | Not built | No catalogue, offer, inventory, order, booking, payment or settlement tables |

## 2. Architecture changes

None fundamental. Two refinements: (a) one "offerable item" model (product variant or service definition) offered by sellers or providers, so hybrid marketplaces are composition, not a third family; (b) administration screens for every capability are generated from entity metadata (R3) instead of being hand-built per capability.

## 3. Estimating method

Measured: increment 1 produced 1,831 lines of SQL, TypeScript and tests in 0.53 agent-hours with 3 defects caught by tests, from a complete specification, without UI or live environments. That rate does not transfer directly. This plan applies: backend capabilities with new design and concurrency at one third of the measured rate; UI with visual verification at one eighth; live integration and deployment as fixed hours; owner and reviewer time separately. Extrapolation limits: one increment only; no UI or live-environment measurements yet; requirements for CateringHub and several proposed Goudhan items are missing. Every estimate is re-based on the measurement log after R0–R3.

Units: agent-hours (AI-agent working time), human hours (owner and reviewer), elapsed hours (wall-clock working hours, about 10 active hours a day).

## 4. Work packages (recommended scenario)

| ID | Coverage | Reuse | Remaining work | Depends | Impl | Test and correction | Integration and deploy | Human | Agent total | Elapsed | Lane |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R0 | FW1–FW3 live | FW1–FW3 | Development deploy, staging routes, live smoke, Git sync | none | 1 | 1 | 2 | 1.5 | 4 | 8 | P |
| R1 | Runtime and portals | runtime projection, existing login, design tokens | Renderer at `/engine/<slug>` with public, account, seller/provider and admin areas; host resolution | R0 | 8 | 4 | 2 | 2 | 14 | 16 | P |
| R2 | Owner journeys | P1.3R2 owner UI, platform client | Server drafts, publish, install, members, My applications | R0 | 4 | 2 | 1 | 1 | 7 | 8 | P |
| R3 | Dynamic entities, fields, forms; generated admin | engine validators, governance contracts | Attribute and entity definitions; generated forms, tables, dashboards | R0 | 8 | 4 | 1 | 1 | 13 | 14 | P |
| R4 | Workflows, approvals, rules | role approval workflow, SLA rules | Shared state machines and allowlisted rules | R0 | 6 | 3 | 1 | 0.5 | 10 | 10 | P |
| R5 | Value ledger, wallets | GauPoints ledger and award queue | Money and points ledger, idempotent postings | R0 | 4 | 3 | 1 | 0.5 | 8 | 8 | C |
| R6 | Catalogue, categories, attributes, manufacturers, multi-seller offers, regional pricing and tax, inventory, search | location schema, bulk import | Offerable items, offers, price rules, stock reservation, search | R3, R5 | 12 | 6 | 2 | 2 | 20 | 22 | C |
| R7 | Cart, checkout, orders, cancellations, returns, refunds | — | Multi-seller split orders with transactional reservation | R6, R4 | 10 | 6 | 2 | 1 | 18 | 20 | C |
| R8 | Payments, commissions, settlements, reconciliation | ledger (R5) | Provider-independent gateway adapter, webhooks, payouts | R7 | 10 | 6 | 3 | 2 | 19 | 24 | C |
| R9 | Fulfilment, logistics, dropshipping | geography | Shipments, manual fulfilment, aggregator adapter, dropship routing | R7 | 5 | 3 | 1 | 1 | 9 | 10 | C |
| R10 | Services, qualifications, AI assessment with human verification, scheduling, bookings | role applications and approvals, document intelligence | Provider profiles, competency, slots, capacity holds, bookings | R3, R4 | 12 | 6 | 2 | 2 | 20 | 22 | S |
| R11 | SaaS subscriptions, entitlements | src/entitlements, trial expiry | Tenant plans billed through R8 | R8 | 5 | 2 | 1 | 0.5 | 8 | 8 | S |
| R12 | Referral, rewards, wallet; MLM configuration (disabled until legal approval) | voiceup_gp_* referral and redemption | Installation-scoped referral graph and rules | R5 | 5 | 3 | 1 | 1 | 9 | 10 | S |
| R13 | Email, SMS, WhatsApp automation; CRM engagement | notification outbox, leases, scheduler | Event registry and templates per installation | R0 | 4 | 2 | 2 | 1 | 8 | 10 | S |
| R14 | Media, AI promotional imagery, content, blogs, ratings, reviews, advertising | supporter media moderation, studio revisions | Generic media assets, CMS, reviews, sponsored listings | R3 | 10 | 4 | 1 | 1.5 | 15 | 16 | S |
| R15 | Design system, industry profiles, homepage, discovery, detail, dashboards | Business OS tokens and primitives | Theme packs, layout archetypes, portal quality to professional standard | R1 | 18 | 8 | 2 | 8 | 28 | 36 | P |
| R16 | Visual Studio (drag and drop), Data Studio | engine/ui Studio, Canvas, inspector | Composition editor and data editor on R3 | R3, R15 | 12 | 6 | 1 | 3 | 19 | 22 | P |
| R17 | AI-assisted manufacturing | documentIntelligence providers, mock provider | Brief to validated DNA, provider gateway, fallback, coverage report | R3 | 7 | 4 | 1 | 2 | 12 | 14 | S |
| R18 | Analytics and dashboards | growth analytics, executive metrics | Per-installation metrics from ledger and events | R7 | 5 | 2 | 1 | 1 | 8 | 9 | C |
| R19 | Multilingual and accessibility | i18n en/hi/or | Content translation, accessibility audit and fixes | R15 | 4 | 3 | 0.5 | 2 | 7.5 | 10 | P |
| R20 | Monitoring, backup, restore, release waves | release guard, recovery receipts | Health views, restore drill, upgrade waves | R0 | 4 | 2 | 2 | 2 | 8 | 12 | S |
| R21 | Ten-minute pipeline and certification harness | registry certification (FW1) | Composition tests, generated journeys, browser end-to-end, timing | R17, R6, R10 | 8 | 5 | 2 | 1 | 15 | 16 | S |
| R22 | Goudhan, TopicWise, CateringHub, unseen application | — | Manufacture and accept; measure ten minutes | R21 | 4 | 4 | 2 | 6 | 10 | 16 | all |
| R23 | Security review, load and concurrency tests, independent review | test conventions | Checkout and booking concurrency, isolation matrix on staging | R22 | 3 | 4 | 1 | 4 | 8 | 12 | all |
| R24 | Production rollout | Production runbook, master rules | Production migrations, functions, routes, recovery receipt, drill | R23 | 2 | 2 | 3 | 4 | 7 | 12 | all |
| Total |  |  |  |  | 171 | 95 | 38.5 | 51.5 | 304.5 |  |  |

Lanes: P platform, runtime and experience; C commerce and finance; S services, growth and operations. Each lane owns separate directories and schemas; one integration owner merges.

Acceptance for every package: automated tests including negative authorization and isolation probes; native database tests for every migration; staging journey for every user-facing package; requirement IDs updated in the register.

## 5. Scenarios

| | A. Maximum acceleration | B. Recommended | C. Conservative |
| --- | --- | --- | --- |
| Agent-hours | 230 | 305 | 430 |
| Human hours | 35 | 52 | 75 |
| Parallel lanes | 3 | 3 | 2 |
| Elapsed working hours | about 100 | about 150 | about 260 |
| Development readiness (FW1–FW3 live) | day 1 | day 1 | day 2 |
| Staging: manufacture, install, open `/engine/<slug>` | day 3 | day 4 | day 6 |
| Certified product marketplace on staging | day 8 | day 11 | day 18 |
| Production Engine available (controlled) | day 10 | day 13 | day 21 |
| Ten-minute manufacturing for product, service and hybrid | day 11 | day 16 | day 26 |
| Complete agreed scope | day 13 | day 21 | day 33 |

Days are working days from the start of R0. Production dates assume owner authorization and, for live payments, completed merchant onboarding; both are outside engineering control.

Critical path (B): R0 → R3 → R6 → R7 → R8 → R21 → R22 → R23 → R24, about 114 agent-hours plus review and deployment waits.

## 6. Acceleration decisions taken

| Proposal | Hours saved | Feasibility and cost | Risk | Functionality preserved |
| --- | --- | --- | --- | --- |
| Generated administration from entity metadata (R3) | 35–45 | High; built once in R3 | Lower: one audited renderer | Yes |
| One shared state-machine and ledger for orders, bookings, subscriptions, rewards | 20–25 | High | Lower: one integrity model | Yes |
| One offerable-item model for products and services | 10–15; makes hybrid composition | High | Neutral | Yes |
| Three parallel lanes with file ownership | none in hours; about 40% elapsed | Needs one integration owner | Merge risk controlled by ownership | Yes |
| Tests generated from capability contracts | about 15; required for ten-minute certification | Medium | Lower | Yes |
| Path-based application URLs first | removes DNS and certificate waits | Already supported | None | Yes; subdomains follow |
| Studio drag and drop after first production go-live | off the critical path, not removed | High | None | Yes, form and AI configuration meanwhile |
| External commerce engine | rejected | Second runtime and cost; tenant isolation re-certification | Higher | Uncertain |

## 7. Production rollout

Controlled activation: Engine Production first serves the owner console and installations whose every pinned capability is certified (already enforced by the database). Capability families are released through the registry's certification state, not code flags. Tenants are onboarded in waves. Public statements distinguish product, service and hybrid certification and do not claim full Engine completion until R22–R23 pass.

## 8. Application URLs and domains

- Now: path-based `https://voiceup.live/engine/<slug>` with `/account`, `/seller`, `/provider`, `/admin` areas. Vercel already rewrites `/engine/*`; staging needs `public/_redirects`. Publishing an application is a database release and installation activation; no frontend build or deployment per application.
- Subdomains (`<slug>.voiceup.live`): one wildcard DNS record pointing to the same frontend, resolved by host through `engine.installation_domain`. Requires confirming where `voiceup.live` DNS is hosted (Cloudflare or Vercel) and that host's wildcard support.
- Custom domains: per-installation verified hostnames (already modelled); TLS issuance through the hosting provider's custom-hostname feature. Cost and limits to be confirmed at activation; needs expenditure approval.

## 9. Ten-minute manufacturing and certification

Capabilities are certified once (registry certification with evidence hash). Supported combinations are certified by generated composition tests. Each application is validated automatically (DNA, dependencies, authorization, coverage), journey-tested in a sandbox installation, published, provisioned and smoke-tested. Manual review only for unsupported combinations, new capabilities, or declared high-risk settings (minors, health data, holding funds, MLM). Unsupported requirements produce a coverage gap and block the production label. The clock runs from an approved brief with prerequisites complete to passing smoke tests on the application URL.

## 10. Business decisions and external blockers

| Item | Needed for | Status |
| --- | --- | --- |
| Payment collection model and gateway merchant onboarding | Live payments (R8 runs in provider test mode meanwhile) | Open |
| Whether a pilot may go live with offline or cash-on-delivery payment | Earliest commercial go-live | Open |
| CateringHub requirements | Hybrid benchmark certification | Missing |
| Goudhan proposed items to include in agreed scope; "achievement gifts" wording | Complete Goudhan scope | Open |
| Legal review: marketplace terms, privacy, MLM | Production tenants; MLM activation | Open |
| Expenditure for SMS, WhatsApp, AI providers, domains | Activation of those providers | On activation |
| DNS hosting of voiceup.live | Subdomains | Unknown |
| Production authorization and Production database access with recovery copy | R24 | On readiness |

## 11. Progress and resequencing (21 Dec 2026)

### R0/R1/R2 state

| Package | Done in source (tests) | Still open |
| --- | --- | --- |
| R0 | Guarded deployment script with connection fix and pre-connection identity guard; read-only preflight; idempotent resume | Owner runs `-Step Deploy` against Development (credentials are the owner's); Cloudflare staging deploy of `public/_redirects`; live smoke; Git commit of Engine paths |
| R1 | Runtime router and renderer at `/engine/<slug>` with public, account, seller, provider and admin areas; projection validated and composed by the kernel; admin area shows status, members and release history from authorization-scoped functions | Visual and accessibility verification in a browser; hosted Development run (needs R0); host rewrite for custom and subdomain hosts (AR-05); seller and provider tools arrive with R6 and R10 |
| R2 | Owner publish journey (server draft, release, preview installation, upgrade) and My applications panel | Visual verification; run against hosted Development; member management screen (functions exist: grant and revoke) |

### Directive impact on the plan

The directive adds Requirement Intelligence as a cross-cutting capability. Its contract (RI-01–RI-05, RI-12) was built now so later interfaces do not need redesign. The remaining items attach to existing packages rather than creating a parallel track:

| Item | Attached to | Added effort (agent-hours, estimate) | Reason |
| --- | --- | --- | --- |
| AR-01 requirement set stored per release; production check reads it | R3 (new tables beside entity definitions) | 3 | Same migration wave; database enforcement of RI-04 |
| AR-02 capability families in the registry | R3 | 1 | Registry change before many new capabilities arrive |
| AR-03 contract metadata with the runtime projection | R1 follow-up, before R6 | 2 | Must precede the first registry upgrade |
| RI-06, RI-07 discovery and industry knowledge | R17 | 4 | Same AI gateway and profiles |
| RI-08, RI-10 confirmed scope and coverage report | R2 follow-up and R15 | 3 | Owner console |
| RI-09 cost and external dependencies | R17 | 1 | Data already in section 10 |
| CX-01–CX-08 (once confirmed by the owner) | R4, R6, R7, R8, R10, R13, R20 | 14 | Attach to the package that owns the entity |
| Competitive hands-on trials (zero cost, free tiers only) | R21 | 3 agent + 3 human | Needed before any comparative claim |

Revised critical path (B): R0 (owner run) → R3 (+AR-01, AR-02) → R6 → R7 → R8 → R21 (+timed comparison) → R22 → R23 → R24. R1 follow-up (AR-03) moves ahead of R6. Total recommended-scenario effort rises by about 31 agent-hours and 5 human hours if all CX items are confirmed; unconfirmed CX items add nothing.

Estimates remain estimates; the measurement log (increment 3) records actual time for this increment.

## 12. Owner strategic review decisions (21 Dec 2026)

| Decision | Done now | Remaining |
| --- | --- | --- |
| AR-03 is P0 before R1 final acceptance | Forward migration serves pinned contracts; runtime renders with them; upgrade impact analysis and breaking-upgrade confirmation; rollback verified natively | Staging steps 11–13 |
| AR-04 ETag in runtime stabilization | ETag, no-cache, 304 on match; GET client | Hosted check |
| AR-01 traceability contract now, storage in R3 | `traceRelease` contract and database design | R3 tables and production check (3 agent-hours, unchanged) |
| AR-02 versioned families before marketplace families | Versioned family contract and certification rule | Registry storage in R3, before R6 (1 agent-hour) |
| AR-05 keep custom domains and subdomains | Router support kept | Hosting rewrite at activation |
| Seven intelligence stages | Contracts; stages 4, 6, 7 implemented | Stages 1, 2, 5 in R17 |
| Instrument manufacturing | Clock wired into publish | Preview, verified and commercial milestones in R21 |
| Atomic competitive register | 46 records, validated by tests | Grows with each package; hands-on trials in R21 |

New known gap found by the staging acceptance design: owner drafts are browser-local until published, so "persistent draft" and cross-browser draft editing fail before publication. Server-backed draft editing (save through `syncDraft` on every owner save when signed in) is added to R2 follow-up, about 3 agent-hours, together with a rollback control in the runtime admin area (about 1 agent-hour). Both precede R1/R2 final acceptance.

## 13. R0/R1/R2 functional closure (21 Dec 2026)

The R2 follow-ups of section 12 (server-backed draft editing and the rollback control) are implemented, not deferred, together with persistent My applications, readiness labels, renderer compatibility, private ETag caching and the continuous-improvement and taxonomy contracts. R1/R2 now wait only on external verification: Windows build, hosted Development run, Cloudflare staging browser acceptance (STAGING_ACCEPTANCE.md, 17 steps) and independent review. Next engineering package after acceptance: R3 with AR-01 and AR-02 storage.
