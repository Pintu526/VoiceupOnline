# VoiceUp Engine — Requirements and Completion Register

Authoritative source: `D:\VoiceUp-Integration`, branch `development/voiceup-master`, base commit `43cb2a5` (equal to GitHub on 18 Dec 2026).
Register updated: 21 Dec 2026 (R0/R1/R2 functional closure, AR-03/AR-04 verification, taxonomy and continuous improvement). Development only; Production untouched.

## Status vocabulary

Same as the CampaignOS register: NOT IMPLEMENTED, PARTIALLY IMPLEMENTED, IMPLEMENTED, SOURCE VERIFIED, NATIVE VERIFIED (local PostgreSQL), DEVELOPMENT VERIFIED (hosted Development Supabase), USER JOURNEY VERIFIED, BLOCKED, COMPLETE. Historical statements in the source documents are history, never current certification. Nothing is COMPLETE without operational acceptance evidence.

## Requirement sources

All five documents are in `docs/requirements/source` and match `SHA256-MANIFEST.txt` (verified 18 Dec 2026).

| Document | SHA-256 (first 16) | Content |
| --- | --- | --- |
| VoiceUp_Engine_Master_Design_Specification_V1.0.pdf / .docx | e613147d0cf7d298 / 7035c9b2c54eb5c1 | Engine design baseline (proposed), appendices A (Goudhan) and B (TopicWise) |
| Goudhan_VoiceUp_Engine_Master_Handover.docx | 8a721676bbead375 | Same content as appendix A (98.5% word match, no missing passages) |
| TOPICWISE_COMPLETE_ENGINE_HANDOVER.docx | 807eef5286e52ce8 | Same content as appendix B (99.8% word match); TW-001 to TW-045 |
| VoiceUp_Master_Handover_20261209.md | 5dae88363fbf1805 | Operational handover; references the two handovers above |

Not found in any source document, workspace or Git history: CateringHub requirements (portfolio line only: "catering"), Business OS Foundation F04–F12 table (the CampaignOS register also records it as missing), and requirements for the seven other portfolio applications (names provisional per specification section 01). None are invented here.

Specification statements superseded by verified current state: section 23 and the handovers name `VOICEUP-CONSOLIDATION-20261122` and `57fc50b` as authoritative; the 18 Dec verification shows `D:\VoiceUp-Integration` at `43cb2a5` is a strict superset. Section 15 says an existing patch exposes `voiceup_engine_save_release`; that patch is not in the source (P1.3R2 release persistence was never integrated) and is superseded by FW1.

## Engine platform (specification sections 02–24)

| ID | Requirement (spec section) | Status | Evidence |
| --- | --- | --- | --- |
| ENG-02 | One repository, one runtime; reuse src/engine kernel | IMPLEMENTED for FW1–FW3 | Server compiles DNA with `src/engine/blueprint.ts` |
| ENG-03 | Engine routes, verified domain resolution | PARTIALLY IMPLEMENTED (NATIVE VERIFIED for /engine/<slug>) | R1 (21 Dec): `src/engine/runtime` renders `/engine/<slug>` with public, account, seller, provider and admin areas; owner routes unchanged; host resolution implemented in the shell router but a custom or `<slug>.voiceup.live` host is still served the main app until hosting rewrites that host to the Engine shell (deployment step, not done) |
| ENG-05–12 | Idea entry, model selection, blueprint, discovery, preview, Studio, applications, mobile/localization | PARTIALLY IMPLEMENTED (R2 functions NATIVE VERIFIED) | R2 closure (21 Dec): drafts saved to the account with expected revision (`engine.owner_draft`, forward migration 20261221110000), shown in every browser, conflicts refused without losing the tab's unsaved edits (session storage), browser-only drafts movable to the account, persistent My applications (account drafts with published version, live installations with readiness labels), publish with upgrade impact confirmation, runtime admin rollback with reason and impact. Not yet visually verified, hosted or browser-tested |
| ENG-13 | DNA envelope `engine.config/v1`; strict validation; server repeats validation | PARTIALLY IMPLEMENTED (NATIVE VERIFIED for identity, capabilities, pages, access) | access group added; presentation, data and workflow groups not yet |
| ENG-14 | Installations, immutable releases, deployment pointer and events, party/membership/grant | NATIVE VERIFIED | engine.installation, application_version, deployment_event, membership |
| ENG-14b | Entity/field definitions; catalogue, offers, stock, services, bookings, orders, ledger | NOT IMPLEMENTED | Later work packages |
| ENG-15 | Installations with idempotency key; drafts with expected revision; releases with preview hash; audited rollback; runtime projection with ETag; stable errors | NATIVE VERIFIED | FW1–FW2 tests; ETag returned in projection (HTTP header pending) |
| ENG-15b | POST /blueprints, offers, bookings, orders | NOT IMPLEMENTED | |
| ENG-16 | Deny-by-default RLS, no direct writes, fixed search_path, negative tests (anonymous, wrong app, wrong tenant, escalation, direct RPC) | NATIVE VERIFIED | FW3 tests; stale-token and media controls not yet |
| ENG-17–19 | Product, service, finance, distribution, growth workflows | NOT IMPLEMENTED | MLM disabled pending legal review |
| ENG-20 | AI provider adapter with structured output and fallback | NOT IMPLEMENTED | |
| ENG-21 | Non-functional gates | NOT VERIFIED | |
| ENG-24 | Readiness labels: configured preview, persistent application, functional MVP, production certified | PARTIALLY IMPLEMENTED | Runtime reports persistent_application or production_certified; production requires certified pins by database constraint |

### Tester matrix (specification section 22)

| ID | Scenario | Status |
| --- | --- | --- |
| QA-01 | Manufacture, install, reload: same ID and configuration, correct readiness | PARTIALLY VERIFIED (native: owner draft → release → preview installation → anonymous runtime, then edit → upgrade at the same address with audited history; preview never labelled production. Hosted Development and browser journey pending) |
| QA-02 | Shared runtime; directory without catalogue | PARTIALLY VERIFIED (directory DNA installs without catalogue; UI comparison pending) |
| QA-03 | Isolation across tenants and app roles | NATIVE VERIFIED (FW3) |
| QA-04 | Concurrent draft revision conflict | NATIVE VERIFIED (FW1) |
| QA-05 | Two sellers, same variant | NOT IMPLEMENTED |
| QA-06 | Concurrent last-unit checkout | NOT IMPLEMENTED |
| QA-07 | Booking capacity one | NOT IMPLEMENTED |
| QA-08 | Publish old hash rejected; rollback audited | NATIVE VERIFIED (FW1, FW2) |
| QA-09 | AI invalid or unavailable provider | NOT IMPLEMENTED |
| QA-10 | CampaignOS, signing, auth, TopicWise static routes unchanged | SOURCE VERIFIED (no existing file in those areas changed; regression run 18 Dec, see measurement log) |

## Goudhan (appendix A; C = confirmed by the owner, P = proposed)

| ID | Requirement | Tag | Capability family | Status |
| --- | --- | --- | --- | --- |
| GD-01 | Runtime-configured marketplace under Engine; no fork | C | Engine platform | PARTIALLY IMPLEMENTED (FW1–FW3) |
| GD-02 | Multi-seller e-commerce; seller product and price upload | C | Product commerce | PARTIALLY IMPLEMENTED (several sellers, listings, prices, stock, orders and approval, native verified 24 Dec 2026; no cart or online payment) |
| GD-03 | Easy image upload; categories and subcategories | C | Product commerce, media | PARTIALLY IMPLEMENTED (categories and subcategories; no image upload) |
| GD-04 | Payment gateway | C | Finance | NOT IMPLEMENTED (provider and merchant model undecided) |
| GD-05 | Dropshipping | C | Distribution | NOT IMPLEMENTED |
| GD-06 | Referral marketing; achievement gifts (wording to confirm) | C | Referral and rewards | NOT IMPLEMENTED |
| GD-07 | MLM | C | Referral and rewards | BLOCKED (legal review; payouts disabled) |
| GD-08 | Geography administrators set local pricing and taxation | C | Party and access, finance | PARTIALLY IMPLEMENTED (geographic scope grants, FW3); pricing and tax not built |
| GD-09 | Runtime-configurable SaaS for different geographies | C | Engine platform | PARTIALLY IMPLEMENTED (territory and category licences from one release, native verified 24 Dec 2026; below state level only where canonical geography is loaded) |
| GD-10 | World-class UI/UX, phase-wise go-live, AI wherever useful | C | Experience, AI | NOT IMPLEMENTED |
| GD-11 | Portals, hierarchy, taxonomy, search, inventory, settlements, logistics, B2B, AI catalogue (appendix A sections 6–13) | P | Various | Proposed; not approved requirements |

## TopicWise (appendix B; handover status letters: P planned, PP partial, D demo, IV/IN historical, U unknown, B blocked)

| ID | Requirement | Handover status | Reusable component | Engine family | Current Engine status |
| --- | --- | --- | --- | --- | --- |
| TW-001 | Student/parent registration | D | Identity | Business OS | NOT IMPLEMENTED |
| TW-002 | Teacher/tutor registration | D | Identity/profile | Service marketplace | NOT IMPLEMENTED |
| TW-003 | Boards CBSE/ICSE/Odisha/others | P | Taxonomy | Education configuration | NOT IMPLEMENTED |
| TW-004 | Class/subject/chapter/topic hierarchy | PP | Taxonomy | Education configuration | NOT IMPLEMENTED |
| TW-005 | Topic-level competency | P | Skills registry | Service marketplace | NOT IMPLEMENTED |
| TW-006 | Self-assessment/self-rating | P | Profile/skills | Service marketplace | NOT IMPLEMENTED |
| TW-007 | AI topic questionnaires | P | AI gateway | Business OS | NOT IMPLEMENTED |
| TW-008 | Simple/moderate/critical levels | P | Assessment rubric | Education configuration | NOT IMPLEMENTED |
| TW-009 | AI-assisted evaluation | P | Assessment engine | Service marketplace | NOT IMPLEMENTED |
| TW-010 | Eminent teacher final review | D | Review workflow | Engine platform | NOT IMPLEMENTED |
| TW-011 | Qualification and verification | D | Verification | Business OS | NOT IMPLEMENTED |
| TW-012 | Micro-training and publishing | P | Workflow/catalog | Education adapter | NOT IMPLEMENTED |
| TW-013 | Search subject/topic | D | Search | Service marketplace | NOT IMPLEMENTED |
| TW-014 | Search fees | D | Pricing/search | Service marketplace | NOT IMPLEMENTED |
| TW-015 | Search distance | P | Location API | Business OS | NOT IMPLEMENTED |
| TW-016 | Search availability | P | Scheduling | Service marketplace | NOT IMPLEMENTED |
| TW-017 | Search language | P | Locale/profile | Service marketplace | NOT IMPLEMENTED |
| TW-018 | Customer ratings/reviews | P | Review service | Service marketplace | NOT IMPLEMENTED |
| TW-019 | Home tuition | P | Service catalog | Service marketplace | NOT IMPLEMENTED |
| TW-020 | Online tuition | P | Service catalog | Service marketplace | NOT IMPLEMENTED |
| TW-021 | Public enquiry | PP | CRM | Service marketplace | NOT IMPLEMENTED |
| TW-022 | Booking | D | Booking | Service marketplace | NOT IMPLEMENTED |
| TW-023 | Scheduling | P | Calendar | Service marketplace | NOT IMPLEMENTED |
| TW-024 | Cancellation | P | Workflow | Service marketplace | NOT IMPLEMENTED |
| TW-025 | Payments | D | Gateway | Business OS | NOT IMPLEMENTED |
| TW-026 | Commissions | P | Ledger/pricing | Service marketplace | NOT IMPLEMENTED |
| TW-027 | Subscriptions | P | Entitlements | Business OS | PARTIALLY IMPLEMENTED (agreements, renewal, grace, expiry and limits at three levels, native verified; no online collection) |
| TW-028 | Geographical administration | P | Location/roles | Business OS | PARTIALLY IMPLEMENTED (geographic scope grants, FW3) |
| TW-029 | Multilingual EN/HI/OD | P | Locale engine | Business OS | NOT IMPLEMENTED |
| TW-030 | Referral marketing | P | Referral | Business OS | NOT IMPLEMENTED |
| TW-031 | Rewards | P | Rewards ledger | Business OS | NOT IMPLEMENTED |
| TW-032 | AI student assistance | P | AI gateway | Education adapter | NOT IMPLEMENTED |
| TW-033 | AI teacher assistance | P | AI gateway | Education adapter | NOT IMPLEMENTED |
| TW-034 | Responsive premium UI | D | Design system | Business OS | NOT IMPLEMENTED |
| TW-035 | SaaS licensing | D | Tenant registry | Engine platform | NATIVE VERIFIED (SaaS owners license independent marketplaces, 24 Dec 2026) |
| TW-036 | Pricing/availability comparison | P | Marketplace search | Service marketplace | NOT IMPLEMENTED |
| TW-037 | SEO and sharing metadata | D | UI shell | Engine platform | NOT IMPLEMENTED |
| TW-038 | Password recovery | IV | Auth | Business OS | NOT IMPLEMENTED |
| TW-039 | Admin CRUD | IN | Admin framework | Engine platform | NOT IMPLEMENTED |
| TW-040 | Engine /engine runtime configuration | P | Registry | Engine platform | PARTIALLY IMPLEMENTED (installation, release and runtime foundation, FW1–FW2) |
| TW-041 | Preserve static TopicWise assets | IV | Compatibility routes | Engine platform | UNCHANGED (public/topicwise assets untouched) |
| TW-042 | Single repo/workspace | P | Release governance | Engine platform | IMPLEMENTED (single authoritative source verified 18 Dec) |
| TW-043 | Security and tenant isolation | U | RLS/auth | Business OS | PARTIALLY IMPLEMENTED (Engine platform isolation native-verified; marketplace tables not built) |
| TW-044 | Production go-live | B | Release pipeline | Engine platform | NOT IMPLEMENTED |
| TW-045 | Zero/minimum cost | P | Shared infra | Business OS | NOT IMPLEMENTED |

## Strategic directive reconciliation (21 Dec 2026)

Source: "Global Competitive Superiority and Requirement Intelligence Directive" (owner, 21 Dec 2026). It supplements and does not reduce any requirement above. New IDs are added only where no existing ID covers the requirement; mappings to existing IDs are listed instead. Origin column: C confirmed by the owner (the directive itself), K competitive evidence (needs owner confirmation before it binds scope; see `COMPETITIVE_EVIDENCE.md`). Nothing below is claimed as an advantage over any competitor.

### Requirement Intelligence (RI)

| ID | Requirement | Origin | Status | Evidence |
| --- | --- | --- | --- | --- |
| RI-01 | Every requirement has stable ID, source, origin, priority, status, mapped capabilities, acceptance criteria and evidence | C | SOURCE VERIFIED | `src/engine/requirements/model.ts` (`validateRequirements`); tests in `engineRuntimeOwnerJourney.test.mjs` |
| RI-02 | Coverage against the capability registry and certification: certified, available, gap, blocked, excluded; every requirement reported exactly once (no silent omission); dependencies hold certification back | C | SOURCE VERIFIED | `assessCoverage`; test "coverage report keeps every requirement exactly once" |
| RI-03 | Status claims need matching evidence (native, development, journey, review); COMPLETE only for confirmed scope; exclusions and blocks need a recorded decision | C | SOURCE VERIFIED | `validateRequirements` rules; tests |
| RI-04 | Production eligibility only when every confirmed must-have is certified and the register is valid | C | SOURCE VERIFIED (contract only) | `productionEligible`; not yet enforced by the database (see AR-01) |
| RI-05 | Deterministic acceptance case IDs from criteria (seed for generated tests) | C | PARTIALLY IMPLEMENTED | `acceptanceCases` (`<ID>/AC<n>`); test generators belong to R21 |
| RI-06 | Requirement discovery from a customer brief: explicit, implicit, missing, ambiguous and conflicting requirements | C | NOT IMPLEMENTED | Depends on R17 (AI gateway) and RI-07 |
| RI-07 | Industry requirement knowledge: implicit requirements per industry profile | C | NOT IMPLEMENTED | Reuse `src/engine/manufacturingProfiles.ts` industry profiles |
| RI-08 | Customer-confirmed scope: confirmation recorded with actor, time and requirement-set hash | C | NOT IMPLEMENTED | Needs AR-01 storage |
| RI-09 | Cost and external-dependency analysis per requirement (providers, merchant onboarding, legal) | C | NOT IMPLEMENTED | Business blockers already listed in EXECUTION_PLAN section 10 |
| RI-10 | Customer-facing coverage report in the owner console | C | NOT IMPLEMENTED | Uses RI-02 output |
| RI-11 | Manufacturing timing evidence: elapsed time per application with external prerequisites separated | C | PARTIALLY IMPLEMENTED | Clock implemented (RI-14); brief-to-smoke measurement belongs to R21 |
| RI-12 | Register IDs unique and machine-checked | C | SOURCE VERIFIED | Test "every requirement ID in the Engine register is unique" |

Existing IDs that already cover parts of the directive: ten-minute manufacturing and certification (EXECUTION_PLAN section 9, R21, ENG-24); readiness labels and no false production certification (ENG-24, FW2 database constraint); AI assistance (ENG-20, R17); tenant isolation (ENG-16, QA-03); one workspace and runtime (ENG-02, TW-042); minimum cost (TW-045).

### Confirmed architectural gaps (AR) — owner decisions of 21 Dec 2026

| ID | Gap | Owner decision | Status |
| --- | --- | --- | --- |
| AR-01 | Requirement sets not stored with releases; database cannot enforce RI-04 | Persistent requirement sets in R3; traceability contract now | Contract SOURCE VERIFIED (`src/engine/requirements/traceability.ts`: `traceRelease`, canonical set, schema `engine.requirements-trace/v1`, database design in the file header). Tables NOT IMPLEMENTED (R3) |
| AR-02 | Capability families not versioned registry entries | Versioned families before marketplace families are built | Contract SOURCE VERIFIED (`family:<name>@x.y.z`, member sets, certification only when every member is certified; unversioned references refused). Registry storage NOT IMPLEMENTED (R3, before R6) |
| AR-03 | Runtime rendered with frontend-bundled contracts | P0; correct before R1 final acceptance | NATIVE VERIFIED: forward migration `20261221090000` serves the release's pinned contracts; runtime renders with them (`registryFor`); a frontend lacking the pinned versions still renders the release; upgrade impact analysis with breaking-upgrade confirmation; audited rollback restores the earlier release exactly. Browser verification pending (staging steps 11–13) |
| AR-04 | No HTTP ETag on the runtime projection | During runtime stabilization | NATIVE VERIFIED: `ETag` (hash of the projection) and `Cache-Control: no-cache` via PostgREST response headers; matching `If-None-Match` returns 304 without body; client uses GET. Hosted verification pending |
| AR-05 | Custom and subdomain hosts not routed to the Engine shell | Preserve support; path URLs first | Router supports hosts (unit verified); hosting rewrite NOT IMPLEMENTED |

### Competitive and non-functional requirements (atomic register)

The atomic register is `docs/engine/requirements/COMPETITIVE_REQUIREMENTS.json` (59 records on 21 Dec 2026, not a fixed number), classified into twelve domains by `docs/engine/requirements/TAXONOMY.json` (platform foundation, product, service and hybrid commerce, financial management, business transactions, identity and governance, application manufacturing, no-code customization, growth and engagement, integration and portability, enterprise quality). Every register ID and every record family maps to exactly one domain, and titles are unique (tests). Every record carries: stable ID, capability family and subfamily, functional or non-functional kind, origin, priority, status, competitor evidence with class (D documented, C vendor claim, T third party, H hands-on, U unknown) and source URL, existing Business OS functionality, existing Engine functionality, reuse opportunity, confirmed gap, proposed improvement, mapped versioned capability families, dependencies, acceptance criteria, verification evidence and work package. `tests/engineRuntimeOwnerJourney.test.mjs` validates every record with the Requirement Intelligence model (stable IDs, no dependency cycles, evidence-backed statuses), checks that CX-01–CX-09 and NF-01–NF-05 are retained, and that no hands-on evidence is claimed. No hands-on competitor evidence exists yet.

| Range | Content | Origin |
| --- | --- | --- |
| CX-01–CX-09 | The nine competitive items, retained with exact descriptions, evidence, reuse and acceptance criteria (summary below) | Competitive, need owner confirmation of scope |
| CX-10–CX-42 | Atomic marketplace, booking, hybrid, finance, transactions, identity, AI, templates, no-code, growth, agent access, lifecycle, domain and access requirements cross-referenced to confirmed IDs (GD, TW, ENG, QA) | Confirmed scope unless marked competitive or proposed |
| NF-01–NF-05 | Performance, accessibility, AI tokens, spending controls, backward compatibility with measurable acceptance criteria | Owner directive |
| NF-06–NF-17 | Tenant isolation, noisy neighbour, quotas, portability and recovery, API versioning, extensibility without forks, observability, financial integrity, upgrade safety, multi-language, white label and reseller, reliability | Owner directive |

| ID | Exact requirement | Evidence (class) | Work package | Status |
| --- | --- | --- | --- | --- |
| CX-01 | Operator approval of new or changed listings before they become visible to buyers | Sharetribe (D) | R6 | NATIVE VERIFIED |
| CX-02 | Price negotiation and request-for-quote transactions between buyer and seller | Sharetribe (D) | R7 | PARTIALLY IMPLEMENTED |
| CX-03 | Bookings with more than one seat per time slot | Sharetribe (D), Arcadier (C) | R10 | NOT IMPLEMENTED |
| CX-04 | Audited operator impersonation for support, with the user's consent and a visible banner | Sharetribe (D) | R3 | NOT IMPLEMENTED |
| CX-05 | Seller KYC/KYB through the payment provider's hosted onboarding | Mirakl via Adyen and Mollie connectors (T) | R8 | NOT IMPLEMENTED |
| CX-06 | Bulk catalogue import with data-quality validation and a downloadable error report | Mirakl (T), Marketplacer (C) | R6 | NOT IMPLEMENTED |
| CX-07 | Buyer-seller messaging per order or booking | Medusa (C), Sharetribe (D) | R13 | NOT IMPLEMENTED |
| CX-08 | Export of an application's configuration and data in documented open formats | Lovable (D), Medusa (C) | R20 | NOT IMPLEMENTED |
| CX-09 | Connector that adds Engine marketplace capabilities to an existing commerce front end | Marketplacer (C), Salesforce (D) | R21 | NOT IMPLEMENTED |

Acceptance criteria and reuse for each are in the JSON register.

Recommendation (for owner confirmation): include CX-01 to CX-09 in the reusable capability roadmap at the work packages shown, each gated by its safeguards: CX-04 privacy review and consent design; CX-05 payment provider choice and merchant onboarding (external cost, NF-04); CX-07 retention and abuse policy; CX-08 personal-data export rules; CX-02 and CX-06 none beyond normal certification; CX-09 only after the public API (NF-10, NF-11). None is implemented in this increment and none is marked complete.

### Non-functional requirements (NF), refining ENG-21

Measurable acceptance criteria for every NF ID are in the JSON register. Summary:

| ID | Requirement | Key measure | Status |
| --- | --- | --- | --- |
| NF-01 | Performance | Runtime p75 LCP <= 2.5 s, INP <= 200 ms (mid-range mobile, 4G); projection p95 <= 150 ms with ETag revalidation | PARTIALLY IMPLEMENTED (ETag) |
| NF-02 | Accessibility | Automated: zero axe-core violations in CI (finds only part of WCAG failures). Conformance to WCAG 2.2 AA is claimed only after a full manual audit | PARTIALLY IMPLEMENTED (landmarks, live regions); no automated run, no audit |
| NF-03 | AI token budget | Median <= 20,000 and p95 <= 40,000 tokens per application on reference briefs; monthly cap per installation; works without AI | NOT IMPLEMENTED |
| NF-04 | Spending controls | No paid provider without approval record and monthly cap; suspend at 100% | NOT IMPLEMENTED |
| NF-05 | Backward compatibility | Pinned releases render unchanged after upgrades; breaking upgrades confirmed; exact rollback | NATIVE VERIFIED (AR-03) |
| NF-06 | Tenant isolation | 132-case direct-access matrix; generated cross-installation probes | NATIVE VERIFIED (FW3) |
| NF-07 | Noisy-neighbour protection | Per-installation rate limits; load test keeps others within budget | NOT IMPLEMENTED |
| NF-08 | Tenant quotas | Plan limits refused with stable errors | PARTIALLY IMPLEMENTED |
| NF-09 | Portability and recovery | Restore drill within RPO/RTO; export re-import | NOT IMPLEMENTED |
| NF-10 | API versioning | Versioned endpoints, 12-month support | NOT IMPLEMENTED |
| NF-11 | Extensibility without forks | No application-specific branches (test); signed webhooks | NOT IMPLEMENTED |
| NF-12 | Observability | Correlation ID, duration, outcome per call; per-installation dashboards | NOT IMPLEMENTED |
| NF-13 | Financial integrity | Balanced double entry; zero unexplained reconciliation differences | NOT IMPLEMENTED |
| NF-14 | Upgrade safety | Historical migrations hash-pinned; forward migrations with rollback; staging rehearsal | SOURCE VERIFIED |
| NF-15 | Multi-language | Runtime and owner chrome en/hi/or; DNA locales with fallback | PARTIALLY IMPLEMENTED |
| NF-16 | White label and reseller | Reseller isolation; plan-controlled branding | PARTIALLY IMPLEMENTED |
| NF-17 | Reliability | Runtime availability >= 99.5% monthly on staging before Production; RPO <= 24 h, RTO <= 4 h by drill; idempotent owner commands | PARTIALLY IMPLEMENTED (idempotency native verified) |

### R2 closure and AR verification (21 Dec 2026, final functional closure)

| Item | Status | Evidence |
| --- | --- | --- |
| Server-backed persistent drafts, cross-browser retrieval | NATIVE VERIFIED | two connections of one owner see one draft; outsider sees none; anon refused; table unreachable directly |
| Expected-revision conflicts | NATIVE VERIFIED | stale save gets EN409 with the current revision; server unchanged; unit test of the client path (DraftConflict) |
| Safe recovery of unsaved edits | SOURCE VERIFIED | guide keeps edits in session storage until a save succeeds; conflict view offers latest draft or save as copy |
| Persistent My applications | SOURCE VERIFIED (data paths NATIVE VERIFIED) | account drafts with latest published version; live installations with readiness labels |
| Runtime admin rollback button with audited reason and impact | SOURCE VERIFIED (function NATIVE VERIFIED) | `RollbackPanel`; rollback moves only the active-release pointer |
| Rollback preserves data | NATIVE VERIFIED | row counts of applications, versions, drafts, owner drafts, memberships, installations, domains and registry identical before and after; owner drafts byte-identical. No Engine order, payment, ledger or booking tables exist yet, so no financial transaction can be reversed; re-verify when R5–R10 add them |
| AR-03 renderer compatibility | SOURCE VERIFIED | every shipped component contract version resolves to its renderer by name and major version; unknown majors use the generic renderer |
| AR-04 HTTP semantics | NATIVE VERIFIED | `Cache-Control: private, no-cache`; If-None-Match lists, weak tags and `*` (RFC 9110 weak comparison); another installation's tag never matches; 304 has no body |
| Readiness and certification labels | SOURCE VERIFIED | runtime: preview application or certified application from the database label; owner list: "Preview, not certified" or "Production, certified capabilities" |

### Independent review corrections (21 Dec 2026, review of snapshot 86b12e7)

| ID | Finding | Validated against current source | Correction | Status |
| --- | --- | --- | --- | --- |
| ENG-IR-001 | P0: concurrent first owner-draft saves could both compute revision 1; the second silently overwrote the first | Confirmed (20261221110000 locked only an existing draft row); reproduced natively: second save succeeded and replaced the first | Forward migration 20261221130000: saves and deletes lock the parent application row, re-check authorization and expected revision under the lock; revision floor prevents reuse after deletion | NATIVE VERIFIED: concurrent creation gives exactly one success and EN409 for the other with the first draft unchanged; save/delete race; stale revision after delete; outsider EN403 |
| ENG-IR-003 | P1: Edge dispatch through a plain object (inherited names), arrays accepted as input, unsupported registry kinds treated as components | Confirmed (`index.ts` lines 13–19, 36–41; `commands.ts` registerRelease) | `parseCommandRequest`/`dispatchCommand` in `commands.ts`: Map allowlist, plain-object body with only action and input, per-command field rules (types, revisions, hashes, keys, kinds), unknown fields refused, HTTP 400 with stable codes before any database call; `registerRelease` re-checks the kind; the Edge Function authenticates first, then dispatches only through validation | SOURCE VERIFIED (adversarial tests; no database call for invalid requests) |
| ENG-IR-004 | P0: deployment defaulted to `supabase/cli:latest`, which failed in the real Development deployment | Confirmed (`Invoke-Supabase`) | Pinned Supabase CLI 2.109.1 Linux AMD64 archive (SHA-256 `36d87b7f…6976`, equal to the GitHub asset digest and the release checksums file), re-extracted from the verified archive on every run, run in Debian `postgres:17` with repository and CLI mounted read-only and the token forwarded by name; version and project visibility checked before any database change; `--use-api`; overrides kept; Edge failure after migrations resumes without re-applying them; `-Step Cli` for a read-only check | SOURCE VERIFIED (helper tests for missing, tampered, version and project; script order tests). PowerShell not executed here; run `-Step Cli` on Windows |
| ENG-IR-005 | P1: breaking-change confirmation enforced only in the browser | Confirmed (activation function, 20261219010000 lines 669–697) | Forward migration 20261222010000: `engine.set_active_version` refuses breaking moves without an acknowledgement equal to `v<from>:<sha>>v<to>:<sha>` of the current and target releases, checked under the installation row lock; `voiceup_engine_upgrade_impact` issues it to installation managers; the existing four-argument function keeps its grants and applies the same rule; the journey and the rollback control pass it back | NATIVE VERIFIED (direct RPC refused, forged and stale acknowledgements refused, normal upgrade and non-breaking rollback without acknowledgement, concurrent activation one winner, audit records the acknowledgement, data unchanged) |
| ENG-IR-002 | P0: caller-controlled approval fields spread after approvedBy/approvedAt | Confirmed (commands.ts) | Command layer allowlists `note` and `requirementsSha256` and refuses other keys; database trigger on new releases sets approvedBy to the bound publishing actor and approvedAt to database time and refuses unknown keys, even for service-role callers | NATIVE VERIFIED |
| ENG-IR-006 | Baseline references in the evidence were inconsistent | Confirmed (documents mixed 1164bf0, 86b12e7 and ae71868) | Baseline table below and in REVIEW_CHANGE_INVENTORY.md | DOCUMENTED |
| ENG-IR-007 | P0: certification accepted any 64-character hash as evidence | Confirmed (20261219010000) | Forward migration 20261222030000: immutable evidence bound to release and contract hash, mandatory acceptance cases, freshness, and a human reviewer other than the submitter | NATIVE VERIFIED |
| ENG-IR-008 | P1: an idempotency key replayed for a different request | Confirmed (20261219010000) | Forward migration 20261222030000: `engine.provisioning_request` binds a key to its original request; any difference is EN409; earlier installations backfilled | NATIVE VERIFIED |
| ENG-IR-009 | P1: seller and provider portals admitted by engine.installation.read | Confirmed (`src/engine/runtime/projection.ts`, areaAction) | Forward migration 20261222110000: separate customer, seller and provider permissions; administration keeps engine.installation.manage; `voiceup_engine_portal` admits on the server; nothing is granted by the migration; older releases follow ENG-IR-012 | NATIVE VERIFIED. Browser: staging steps 8, 9, 15, 16 |
| ENG-IR-010 | P1: runtime rebuilt capabilities with empty configuration | Confirmed (`composeRuntime`) | Same migration: versioned contracts list `publicConfiguration`; the runtime serves exactly those values and trims the served schema to those fields; the kernel validates them; the public digest no longer equals the release DNA hash | NATIVE VERIFIED with two applications through publication, reload, upgrade and rollback. No production capability declares configuration yet |
| ENG-IR-011 | P1: a legacy idempotency key with an unknown version replayed for any version | Confirmed (20261222030000, lines 186-194); reproduced | Forward migration 20261222130000: version recovered from agreeing append-only evidence, otherwise 409 `idempotency_version_unknown`; stored records untouched | NATIVE VERIFIED |
| ENG-IR-012 | P1: portal compatibility inferred from role names and lost on partial adoption | Confirmed (20261222110000, lines 23-36) | Same migration: administrator confirmation per membership and portal, audited, scoped, role by role; nothing inferred or confirmed automatically | NATIVE VERIFIED. Hosted impact unknown: run `supabase/verification/engine_compatibility_report.sql` |
| ENG-IR-013 | P1: publishing an earlier configuration again was refused | Confirmed at the command layer; present since 20261219010000 and copied by 20261222110000, hidden by the browser helper | Same migration: the database returns the existing immutable release after all checks and audits the reuse | NATIVE VERIFIED |

| Baseline | Commit | Meaning |
| --- | --- | --- |
| Earlier implementation baseline | `1164bf0` | Base used by the first Engine implementation reports |
| Independent review snapshot | `86b12e71b45d7dd8f96820cf04acf584110f15dc` | Commit the independent review was made against |
| Subsequent commits | `3ec0b00`, `ae71868`, `b2e3ea3` | Other workstreams; no Engine files. `b2e3ea3` also commits the two `fix_dependent_*` migrations |
| HEAD reviewed for ENG-IR-011 to 013 | `ae71868d54acfbd67ee8e6a46c978b9cd317a5c6` | |
| Current HEAD | `b2e3ea32e8a5d63d8f5b0b4bb342c8614b0f186d` | Branch `development/voiceup-master` |
| Engine corrections | uncommitted | ENG-IR-001 to ENG-IR-013 exist only in the working tree |

### Requirement Intelligence additions (21 Dec, owner review)

| ID | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| RI-13 | Seven intelligence stages (business discovery, industry, competitive, requirement, solution, gap, certification) with typed contracts and the no-silent-omission check across stage boundaries | Contract SOURCE VERIFIED; stages 4, 6 and 7 implemented; 1, 2 and 5 need R17 | `src/engine/requirements/intelligence.ts` |
| RI-14 | Manufacturing clock: blueprint, preview, persistent installation, verified application and commercial readiness measured separately; external waits excluded from engine time; per-stage timings | SOURCE VERIFIED; wired into publish (native: 99 ms engine time, stages 37/35/17 ms) | `createManufacturingClock`; native journey |
| RI-15 | Identical benchmark briefs for competitor comparison; no superiority claim before comparable evidence | NOT IMPLEMENTED (R21) | Owner directive section 6 |
| RI-16 | Continuous capability improvement: gaps grouped by capability family and scored by frequency, demand, competitive value, reuse, effort, dependencies, risk and upgrade impact; human approvals by risk (owner; security, legal, finance as applicable); automated actors cannot approve; certification stays evidence-based | SOURCE VERIFIED | `src/engine/requirements/improvement.ts`; tests |

## Foundation work packages FW1–FW3

Implementation contract and result of the first increment (18 Dec 2026).

| Work package | Acceptance criterion | Test | Result |
| --- | --- | --- | --- |
| FW1 | Migrations apply on fresh PostgreSQL; no existing public table or column changes | enginePlatformNative: migration preserves existing objects | PASS (native) |
| FW1 | Registry persisted from kernel contracts; nothing certified by seeding; readiness not writable | registry persisted | PASS (native) |
| FW1 | Server validation equals kernel validation; invalid drafts kept with issues | server validation repeats the kernel | PASS (native) |
| FW1 | Expected-revision drafts; concurrent saves → one conflict | QA-04 | PASS (native) |
| FW1 | Publish only the previewed hash; immutable releases; tampered summary refused | QA-08 | PASS (native) |
| FW1 | Effective readiness computed server-side, equal to kernel | effective readiness | PASS (native) |
| FW1 | Legacy voiceup_engine_applications rows copied (count equality) | migration test | PASS (native) |
| FW2 | Idempotent provisioning under concurrency; < 30 s per installation | provisioning idempotent | PASS (native; 12–17 ms) |
| FW2 | Provisioning only by application admin who is workspace admin | provisioning authority | PASS (native) |
| FW2 | Production refuses uncertified pins; failed run leaves no membership; slug released | production refuses | PASS (native) |
| FW2 | Activation impossible without a passed run (database constraint) | production refuses | PASS (native) |
| FW2 | Audited upgrade and rollback with optimistic version | upgrade and rollback | PASS (native) |
| FW2 | Public-safe runtime by slug or verified host; suspension enforced | runtime | PASS (native) |
| FW3 | Direct table access denied for anon, authenticated and platform admin on all 11 tables | 132 cases | PASS (native) |
| FW3 | Grants: anon only runtime; p_actor commands only service_role; actor binding cannot be spoofed | function grants | PASS (native) |
| FW3 | Every installation-scoped function denies another installation's member | negative probes, list generated from the catalogue | PASS (native) |
| FW3 | One account across installations sees only its own memberships | memberships | PASS (native) |
| FW3 | Geographic scope prefixes; no role escalation; last administrator protected | scope and non-escalation | PASS (native) |

Development deployment is prepared and native-verified (`scripts/engine/deploy-engine-dev.ps1`, applies only the two Engine migrations in one transaction with ledger rows). Not yet done for FW1–FW3: run that deployment and deploy `voiceup-engine` to the Development Supabase project; wire the owner UI (drafts, publish, My applications, install) to the platform client; Cloudflare staging journey; independent review.

## R0/R1/R2 increment (21 Dec 2026)

| Package | Acceptance criterion | Test | Result |
| --- | --- | --- | --- |
| R0 | Development deployment connects through the Session pooler with any password; identity checked before every connection | engineDevConnection (9 tests) | PASS (offline and native); **hosted run not yet performed by the owner** |
| R1 | `/engine/<slug>` resolves to the application; owner routes and reserved words never shadowed; area grammar | R1 shell routing | PASS (unit) |
| R1 | Runtime projection validated as untrusted input and composed by the shared kernel; unknown capabilities refused; no transactional action enabled | R1 runtime projection | PASS (unit) |
| R1 | Areas offered by application type (seller for products, provider for services); admin area admitted by `voiceup_engine_can`; outsiders and anonymous refused | native journey | PASS (native) |
| R2 | Publish creates the application once, saves with expected revision, publishes the saved hash, provisions with a deterministic idempotency key | R2 publish journey (unit) and native journey | PASS |
| R2 | Publishing again upgrades the same installation with an audited reason; an address owned by another application stops before anything is published | R2 publish journey; native journey | PASS |
| R2 | Failures report stage and stable code; internal errors never reach the UI | R2 failing stage | PASS (unit) |
| R2 | My applications lists only the caller's valid installations with their address | native journey | PASS (native) |

## SaaS manufacturing increment (24 Dec 2026)

The full list of 357 mandated capabilities, each with its status and gap, is `docs/engine/ENGINE_CAPABILITY_REGISTER.md`. This table adds only what changed.

| Package | Acceptance criterion | Test | Result |
| --- | --- | --- | --- |
| L2 | A customer starts a SaaS business from a blueprint without VoiceUp staff; repeats and races create it once | engineCommercialHierarchy | PASS (native) |
| L2 | Six marketplaces, A to F, from one release with different owners, areas and categories | engineCommercialHierarchy | PASS (native) |
| L2 | Exclusive rights never overlap, including after expiry and renewal | engineCommercialHierarchy | PASS (native) |
| L2 | Suspension or expiry at VoiceUp, SaaS or marketplace level acts at once and deletes nothing | engineCommercialHierarchy | PASS (native) |
| L2 | One upgrade and one rollback for every marketplace; trading records unchanged | both suites | PASS (native) |
| L3–L4 | Application, approval, listing, order, quotation, verification and participant plans inside licensed rights | engineMarketplaceOperations | PASS (native) |
| UI | VoiceUp, SaaS owner, marketplace owner, seller and buyer complete the journey in separate browsers; EN, HI and OR at 390, 820 and 1440 px | tests/manual/engine-saas-browser.mjs | PASS (local) |
| Hosted | Development deployment of 20261224090000 and 20261224093000 | – | NOT EXECUTED: waits for independent review |
