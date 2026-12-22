# Fund, Prove & Grow — Evidence-Based Competitive Matrix (2026-12-22)

> Research basis: verified public product documentation for benchmarked categories + direct code/DB inspection of VoiceUp CampaignOS (`development/voiceup-master`). No fabricated competitor capabilities or invented scores.

## 1. Module Capability Comparison

| Capability | CampaignOS (Current Verified) | Benchmark Reference Products | Gap / Advantage |
|---|---|---|---|
| **Fund — Server Ledger & Precision** | **LIVE (`20261223000000`):** PostgreSQL integer-paise budgets, manual contributions/expenditure, approval, reconciliation, voiding (mandatory reason), optimistic concurrency, immutable audit, tenant RLS. | QuickBooks, Salesforce Nonprofit Cloud, Givebutter | Parity on core manual ledger integrity; **gap:** recurring online donations, bank feed auto-import, receipt PDFs. |
| **Fund — Budget vs Actual** | **LIVE:** Category-level utilization bars & exact paise variance. | QuickBooks, Salesforce Nonprofit Cloud | Parity on basic variance; **gap:** multi-year/fiscal rollups & forecasting. |
| **Fund — Online Payments & Tax Receipts** | Intentionally **disabled** (`INR 0` gate; KYC & gateway restricted). | Stripe, Givebutter, Zeffy, Donorbox | External gate — requires authorized gateway + KYC + statutory tax template before enabling. |
| **Prove — Evidence Registry & Integrity** | **LIVE (`20261223010000`):** PostgreSQL evidence registry separating `verified`/`reported`/`unverified`/`unavailable`, optional SHA-256 digest, optimistic revision verify/revert. | Notion, Linear, Salesforce Nonprofit Cloud | Strong integrity discipline; **gap:** direct private-bucket binary attachment links inside registry items & public transparency report builder. |
| **Prove — Cross-Module Accountability** | **LIVE:** Unified timeline merging workspace audits, Fund ledger audit events, paper scan evidence, and participation events distinguishing `screen_otp` vs cryptographic phone ownership. | Power BI, Salesforce Nonprofit Cloud | **Differentiator:** integrated participation-to-evidence-to-fund chain in one workspace without external BI connectors. |
| **Prove — Milestones & Outcomes** | **LIVE:** Server-persisted milestone targets, statuses, due dates, outcome summaries. | Linear, Notion | Parity on basic milestone tracking; **gap:** dependency graphs & public snapshot embeds. |
| **Grow — Referrals, Rewards & CRM** | **EXISTING:** Movement CRM, Engagement Hub (WhatsApp, SMS, Facebook, X, Email, Telegram, LinkedIn user-initiated shares), QR posters, Referral engine, GauPoints ledger (`src/growth/gauPoints/*`), Merchant Dashboard. | HubSpot, ReferralCandy, Talon.One, Mailchimp, Braze, Hootsuite, Mixpanel, Amplitude | Strong unified civic referral/advocacy loop; **gap:** automated cohort/funnel retention charts, A/B experiments, and provider-backed drip automation (gated at `INR 0`). |

## 2. Reusable Business OS Contracts
- `src/businessOs/fundLedgerClient.ts` — integer-paise monetary helpers, idempotency keys, RPC-only tenant isolation.
- `src/businessOs/proveEvidenceClient.ts` — evidence verification state machine, milestone persistence, Fund cross-audit feed.
- `src/businessOs/individualAppealPdf.ts` — self-hosted OFL Noto EN/HI/OR canvas-to-PDF shaping (zero external fonts/CDN).
- `src/documentIntelligence/providers/tesseract.ts` — self-hosted air-gapped OCR with bordered-table `PSM 4` retry.

## 3. Consolidated Visual Direction Principles (Pending Single Owner Visual Sign-Off)
- Retain VoiceUp **Civic Ink** tokens (`src/businessOs/design/tokens.css`, `Primitives.tsx`).
- Keep Fund, Prove, and Grow visually unified: 4 balanced KPI cards → segmented sub-tabs → compact filter/form panel → responsive scrollable table → inline provenance/truth banner.
- Full EN/HI/OR localization parity with zero raw keys and zero fabricated metrics.
- Mobile-first `390×844` usability with minimum 44px controls and zero horizontal overflow.

## 4. Prioritized Next Flagship Iterations
1. **Fund:** Attach voucher/receipt files via `campaign-private` signed URLs; PDF financial summary export using `individualAppealPdf.ts` Indic font engine.
2. **Prove:** One-click public-safe redacted transparency snapshot PDF (EN/HI/OR) & link evidence items to `campaign-private` scan batches.
3. **Grow:** Deterministic funnel & cohort analytics derived directly from live `signers` + `referrals` + `gauPoints` (zero paid AI/analytics SaaS).
