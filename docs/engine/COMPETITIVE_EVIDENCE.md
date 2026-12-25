# VoiceUp Engine — Competitor Evidence Matrix

Prepared 21 Dec 2026 for the Global Competitive Superiority and Requirement Intelligence Directive; secondary competitors added the same day (owner strategic review).
Method: public official documentation and vendor product pages, read on 21 Dec 2026. **No hands-on trial of any competitor was performed**; nothing here is reproducible comparative evidence of speed, quality or cost. No scores are given. VoiceUp is not claimed to be better or faster than any product listed.

## Evidence classes

| Class | Meaning |
| --- | --- |
| D | Documented in the vendor's own technical or help documentation |
| C | Vendor claim on a marketing or product page (not independently verified) |
| T | Third-party source (partner documentation, review site); weaker |
| U | Unknown: not found in the sources read; not assumed absent |

## Primary competitors

| Competitor | Model | Products | Services / bookings | Hybrid | Multi-vendor | Extensibility | Time to launch | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Sharetribe | Hosted marketplace SaaS with no-code console and headless developer platform | Purchase listings with stock and delivery options (D) | Calendar bookings by hour, day or night; seats per slot (D) | Several listing types in one marketplace (D) | Peer and provider listings; payouts via Stripe (D) | Configurable transaction processes as state machines; Marketplace and Integration APIs (D) | U | sharetribe.com/docs (transaction process, features); help centre |
| Mirakl | Enterprise marketplace and dropship SaaS | Catalogue and offer onboarding (C) | Sellers of products, services or both, per Adyen's connector (T) | U | Seller onboarding with KYC through payment connectors (T) | APIs and connectors (T) | U; pricing on request (T) | mirakl.com product pages; Adyen, Stripe and Mollie Mirakl connector docs |
| Arcadier | Marketplace SaaS with templates; enterprise APIs | Retail and goods template (C) | Service booking and rental templates with calendar scheduling (C/T) | U | Yes (C) | APIs "for advanced customisations" (C) | "Within minutes" (C, unverified) | arcadier.com pages; TrustRadius and Appvizer listings (T) |
| Marketplacer | Marketplace and dropship infrastructure connected to an existing commerce front end | Third-party catalogue, order routing, returns (C) | U | U | Seller portal, seller community, payouts and reconciliation (C) | Connectors for Adobe Commerce, SFCC, Shopify, commercetools (C/T) | "Fast Start Program … in 90 days" (C) | marketplacer.com pages; Adobe Commerce marketplace listing (T) |
| Shopify | Single-merchant commerce SaaS; Collective channel connects suppliers and retailers | Yes (D) | U (third-party apps, not assessed) | U | Not a native multi-vendor marketplace; Collective lets retailers sell suppliers' products, supplier fulfils (D) | App ecosystem (D, not assessed in depth) | U | help.shopify.com (Shopify Collective) |
| Medusa | Open-source commerce framework (self-hosted or cloud) | Yes (D) | U | U | Marketplace recipe: vendors with vendor admins managing products and orders, built as custom modules (D); MercurJS starter adds vendor dashboards, commissions, split payouts (C) | Modules, workflows, data models (D) | "Marketplaces in minutes" for the starter (C) | docs.medusajs.com (marketplace recipe); medusajs.com |
| Vendure | Open-source headless commerce (GraphQL) | Yes (D) | U | U | Channels with one Seller each; order splitting into seller orders (D). Official multi-vendor plugin is an educational example, not production-ready (D) | Plugins (D) | "within a few weeks" (C) | docs.vendure.io (channels, multi-vendor guide) |
| Bubble | General no-code application builder | Build-your-own | Build-your-own | Build-your-own | Build-your-own; tenant isolation is the builder's responsibility through privacy rules (D); admin API tokens bypass privacy rules (D) | Plugins, API connector (D) | U | manual.bubble.io (privacy rules, Data API) |
| Odoo | Open-source ERP suite with Website and eCommerce apps | Yes (C/D) | Appointments app exists; website booking modules depend on it (T: apps.odoo.com listings) | U | Multi-vendor marketplace via third-party modules, e.g. Webkul (T) | Odoo Studio, module store (C) | U | odoo.com app pages; apps.odoo.com |
| Lovable | AI prompt-to-application generator producing code | Generated per prompt | Generated per prompt | Generated per prompt | Generated per prompt | Generated code; Supabase as backend: tables, auth, storage, edge functions generated from prompts (D); GitHub sync (C) | Minutes for a first version (C) | docs.lovable.dev (Supabase integration) |

## Secondary competitors (researched 21 Dec 2026, documentation only)

| Competitor | Model | Relevant documented behaviour | Evidence | Source |
| --- | --- | --- | --- | --- |
| Replit | AI agent generates and deploys code per prompt | Agent builds from a prompt; preview versus published app; checkpoints and rollbacks; custom domains; login and database added as later steps | D | docs.replit.com (your first app, publishing features) |
| Base44 | AI app builder with managed backend | AI builds design, database, user management and hosting; per-data-type visibility rules; pre-publish security scan; the builder is responsible for its app's security settings | D | docs.base44.com (backend features, security overview) |
| Salesforce | Enterprise commerce with a Commerce Marketplace extension | Operator Lightning app, seller portal on Experience Cloud, storefront components for buy box and cart split per seller, rate-limited seller REST API | D | developer.salesforce.com/docs/commerce/marketplace |
| Microsoft Power Apps / Power Pages | Low-code apps on Dataverse | Table permissions take effect only through web roles; granting the anonymous role exposes the table to every visitor; column permissions for the Web API | D | learn.microsoft.com/power-pages/security |

Atomic requirement-level comparison: `docs/engine/requirements/COMPETITIVE_REQUIREMENTS.json` (59 records), classified into twelve domains by `docs/engine/requirements/TAXONOMY.json`. Hands-on evidence (class H) is still absent for every competitor, and no record claims it (enforced by a test).

## What the evidence shows (and does not)

- Two families: **marketplace platforms** (Sharetribe, Mirakl, Arcadier, Marketplacer) that are configured rather than coded, and **frameworks or builders** (Medusa, Vendure, Bubble, Odoo, Lovable) where a marketplace is assembled or generated per customer. VoiceUp Engine's design (certified capabilities composed by configuration, one runtime, no per-customer codebase) is in the first family, with an AI brief step (R17) planned on top.
- Sharetribe's documented transaction-process engine (configurable state machines across booking, purchase and negotiation) is the closest documented analogue to Engine R4 (shared state machines). It is the strongest documented reference for hybrid product + service marketplaces among those read.
- Vendure documents order splitting into seller orders and channel-per-seller tenancy; Medusa documents vendor admins scoped to their products and orders. These are concrete reference behaviours for Engine R6/R7 acceptance tests (QA-05).
- Generated-code builders (Lovable, Bubble) put tenant isolation and correctness on each generated application; Bubble's own documentation warns that privacy rules must be configured to be secure. Engine's database-enforced isolation (FW3, native verified) is a documented architectural difference, **not** a measured quality advantage.
- Time-to-launch figures are vendor claims only (Arcadier "minutes", Marketplacer "90 days", Medusa starter "minutes", Vendure "few weeks"). None were measured. Engine's ten-minute goal must be measured by R21 on the same task definition before any comparison is published.

## Evidence still needed before any comparative claim

1. Hands-on trials on a common task (product + service + hybrid marketplace with two sellers, one booking capacity, regional price), timed from brief to working checkout, using free tiers or trials only (zero-expenditure target). Owner approval needed for any trial sign-up.
2. Pricing for Mirakl, Marketplacer, Arcadier enterprise (on request).
3. Hands-on trials of the secondary competitors on the same benchmark briefs.

## Sources

Sharetribe: sharetribe.com/docs/concepts/transaction-process; sharetribe.com/docs/operator-guides/features; sharetribe.com/features/transaction-engine. Mirakl: mirakl.com/products/marketplace-platform; docs.adyen.com/plugins/mirakl/onboard-sellers; docs.stripe.com/connectors/mirakl/onboarding-sellers. Arcadier: arcadier.com/create-your-own-marketplace; trustradius.com/products/arcadier. Marketplacer: marketplacer.com/marketplace-software; marketplacer.com/price; commercemarketplace.adobe.com (Marketplacer extension). Shopify: help.shopify.com/en/manual/online-sales-channels/shopify-collective/suppliers. Medusa: docs.medusajs.com/resources/recipes/marketplace/examples/vendors; medusajs.com/marketplace. Vendure: docs.vendure.io/guides/how-to/multi-vendor-marketplaces; docs.vendure.io/current/core/core-concepts/channels. Bubble: manual.bubble.io/help-guides/data/the-database/protecting-data-with-privacy-rules; manual.bubble.io/help-guides/integrations/api/the-bubble-api/the-data-api/data-api-privacy-rules. Odoo: odoo.com/app/ecommerce-features; apps.odoo.com (appointment modules, multi-vendor marketplace listing). Lovable: docs.lovable.dev/integrations/supabase.

## Refresh, 24 Dec 2026: who else lets a customer run a SaaS business

Sources, dates and conclusions are in section C of `release-packages/engine-saas-20261224/README.md`. Three corrections to earlier assumptions: Base44 now documents a white-label programme (the partner must build customer separation itself); HighLevel's SaaS mode is the nearest match for the SaaS-owner level; Bubble documents one main application pushed to many sub-applications. No hands-on trial was performed.
