# VoiceUp Engine capability register

24 December 2026. One row for each of the 357 capabilities listed in section 11 of the owner's mandate, in the same order. A script compared this list with the mandate: none is missing. IDs `EC-*` are permanent. `CX`, `NF`, `COM`, `LIC`, `FAC`, `BOS` and `R1–R26` refer to the earlier registers and are not repeated here.

**Status** · A working and tested · B built, acceptance incomplete · C exists in Business OS, not connected to Engine · D partly working · E designed, not built · F nothing found.
**Seen** on the Engine home page · V1 shown and demonstrated · V2 named · V3 not visible.
**Evidence** · H `engineCommercialHierarchy` · O `engineMarketplaceOperations` · P `enginePlatformNative` and `engineRuntimeOwnerJourney` (all real PostgreSQL) · K kernel and owner tests · S `engineSaasInterface` · B browser journey with separate people.

"A" means tested on a throwaway local database and browser. **Nothing here has run on hosted Development or Production.** Acceptance for every row not at A: the behaviour works for two different marketplaces, is refused across tenants by the server, and appears in the browser journey in all three languages.

| A | B | C | D | E | F | Total |
|---|---|---|---|---|---|---|
| 118 | 0 | 33 | 65 | 72 | 69 | 357 |

Counts are not a completion percentage: rows differ widely in size.

## Additional capabilities found in research (group O)

| ID | Capability | Found at | Status | Seen | Disposition |
|---|---|---|---|---|---|
| EC-O01 | Exclusive territory and category rights that cannot be sold twice | Not found in the sources read | A | V1 | H. Position as a tested behaviour, not as unique |
| EC-O02 | Usage charges re-billed with a margin | HighLevel | F | V3 | After payments; needs metering |
| EC-O03 | Up to 20 resale plans, Stripe-billed, with automatic account creation at checkout | HighLevel | D | V1 | Plans and provisioning work without a limit on plan count; self-service purchase by marketplace owners needs payments |
| EC-O04 | Branded mobile app as an add-on | HighLevel | F | V3 | Responsive web only. Store accounts cost money |
| EC-O05 | Embed the builder under a partner's brand | Base44 white label | F | V3 | Different product. Engine partners license marketplaces, not a code builder |
| EC-O06 | Security scan before publishing | Base44, Lovable | D | V3 | Engine runs readiness checks and only certified parts; no scan report (CX-25) |
| EC-O07 | Separate test and live environments | Lovable (beta) | D | V3 | Version preview and rollback; no second data environment |
| EC-O08 | One main application pushed to many sub-applications | Bubble | A | V1 | Shared upgrade in one transaction; H, O |
| EC-O09 | Hide prices until sign-in | Yo!Kart | F | V3 | Small; with company accounts |
| EC-O10 | Part payment on an order | Yo!Kart | F | V3 | After payments |
| EC-O11 | Merchant-of-record or hosted payout and identity checks | Mirakl, Sharetribe with Stripe | F | V3 | Needs provider, contract and cost approval |
| EC-O12 | Retail media | Mirakl Ads | F | V3 | CX-29 |
| EC-O13 | Withdraw an invitation | Own review | A | V3 | H, B |

## A. AI-assisted SaaS manufacturing

**Purpose** Turn an industry idea into a sellable platform without a development project. **Models** All. **Documented at** Base44, Lovable, Bolt, Replit, Bubble. **Where** `src/engine/saas`, `src/engine/owner`, `src/engine/blueprint.ts`; `voiceup_engine_saas_create_business`, `saas_offer_blueprint`. **Server protection** Only offered releases; one idempotent transaction; no generated code.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-A01 | Natural-language business description | E | V2 | Shown as Planned. Needs a model provider and budget approval (NF-03, NF-04), then a proposal the owner approves as a configuration diff |
| EC-A02 | Guided business configuration | A | V1 | Create-business form; B |
| EC-A03 | Industry blueprint selection | A | V1 | Six blueprints offered as releases of one application each; H, S |
| EC-A04 | AI-assisted blueprint recommendation | F | V3 | Rule-based suggestion possible at no cost; not built |
| EC-A05 | Capability recommendations | D | V3 | Kernel lists compatible capabilities per model (FAC04); no recommendation |
| EC-A06 | Business-model configuration | D | V1 | Product, service, hybrid and reverse by configuration; the other models in group B are not separate behaviours |
| EC-A07 | Data-model configuration | E | V3 | Fields of listings, requests and profiles are fixed; needs R3 entity definitions |
| EC-A08 | Role configuration | D | V3 | Fixed roles with server-enforced portals; custom role names not editable |
| EC-A09 | Portal configuration | D | V3 | Seller portal for products, provider portal for services; layout from the release |
| EC-A10 | Workflow configuration | E | V3 | Order and request steps are fixed in the database; needs R4 state machines |
| EC-A11 | Commercial policy configuration | A | V1 | Plans: price, period, trial, grace, limits, commission, exclusivity; H, B |
| EC-A12 | Branding configuration | A | V1 | Name and colour per SaaS and per marketplace; H, B. No logo upload (R11) |
| EC-A13 | Multilingual configuration | A | V1 | Console, storefront and home in English, Hindi, Odia; S, B. Native-speaker review outstanding |
| EC-A14 | Live preview | A | V2 | Owner Studio preview; K |
| EC-A15 | Visual editing | A | V2 | Property inspector in Studio; K. Not available for SaaS businesses after creation |
| EC-A16 | Configuration validation | A | V3 | Strict server validation; P, K |
| EC-A17 | Dependency validation | A | V3 | Readiness and pins; P, K |
| EC-A18 | Installation | A | V1 | Idempotent provisioning; H, P |
| EC-A19 | Publishing | A | V1 | Marketplace is reachable the moment it is licensed; B |
| EC-A20 | Versioning | A | V2 | Immutable releases; P |
| EC-A21 | Upgrade | A | V1 | One upgrade for every marketplace; H |
| EC-A22 | Rollback | A | V1 | One rollback for every marketplace; H, O |
| EC-A23 | Draft persistence | A | V3 | Account and browser drafts; P |
| EC-A24 | Conflict handling | A | V3 | Expected revision everywhere; P, H |
| EC-A25 | Configuration reuse | A | V1 | One release serves many marketplaces; H |
| EC-A26 | Template cloning | D | V3 | A blueprint can be reused; a running marketplace cannot be cloned |
| EC-A27 | Safe extensibility | A | V3 | Only certified capabilities run; no generated code; K |
| EC-A28 | Import and export | E | V3 | Configuration is stored as portable JSON; export screen missing (CX-08) |
| EC-A29 | AI-assisted content generation | E | V3 | C in Business OS: campaign drafting assistant (BOS22). Needs provider budget |
| EC-A30 | AI-assisted catalogue creation | E | V3 | Needs provider budget and R6 import |
| EC-A31 | AI-assisted business setup | E | V2 | As the first row of this group |
| EC-A32 | Collaboration | D | V3 | SaaS team with four roles; H, B. No simultaneous editing |
| EC-A33 | Integration configuration | E | V3 | Provider interfaces not built; no credentials held |
| EC-A34 | Readiness validation | A | V3 | Checks before activation; P |

## B. Marketplace commercial models

**Purpose** Let one kernel serve many ways of trading. **Models** As named. **Documented at** Sharetribe, CS-Cart, Yo!Kart, Arcadier, Mirakl. **Where** `supabase/migrations/20261224093000`; blueprint model and plan features. **Server protection** Feature and category checks on every write.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-B01 | B2B | D | V3 | Orders and quotations work between any two people; no company accounts, terms or approvals |
| EC-B02 | B2C | A | V1 | Listing to order; O, B |
| EC-B03 | C2C | D | V3 | Any approved person can sell; no lighter consumer-seller path |
| EC-B04 | D2C | D | V3 | A single-seller marketplace works by configuration; not separately tested |
| EC-B05 | Multi-vendor retail | A | V1 | Several sellers, approval, own stock and orders; O, B |
| EC-B06 | Wholesale | D | V3 | Orders in quantity; no price tiers |
| EC-B07 | Product marketplaces | A | V1 | O, B |
| EC-B08 | Service marketplaces | A | V1 | Service listings by approved providers; O. No calendar |
| EC-B09 | Hybrid marketplaces | A | V1 | Products and services in one marketplace; O |
| EC-B10 | Digital products | F | V3 | No file delivery or access control |
| EC-B11 | Rental marketplaces | F | V3 | Needs deposits, return dates and availability (R7) |
| EC-B12 | Booking marketplaces | F | V3 | Needs availability and slots (R7, CX-12) |
| EC-B13 | Appointment marketplaces | F | V3 | As above |
| EC-B14 | Subscription marketplaces | F | V3 | Buyers cannot subscribe; sellers and owners can |
| EC-B15 | Membership marketplaces | F | V3 | As above |
| EC-B16 | Reverse marketplaces | A | V1 | Request, private quotations, choice, order; O, B |
| EC-B17 | Request-for-quotation marketplaces | A | V1 | As above |
| EC-B18 | Competitive bidding | D | V2 | Suppliers may revise a sealed quotation until the buyer chooses; O. No open bidding |
| EC-B19 | Auctions | F | V3 | Legal and timing rules needed before design |
| EC-B20 | Procurement | D | V3 | A request with sealed quotations; no approval chain or purchase order |
| EC-B21 | Classifieds | D | V3 | Listings exist; contact without an order does not |
| EC-B22 | Lead-generation marketplaces | F | V3 | Lead sale and consent rules needed |
| EC-B23 | On-demand services | D | V3 | Requests can ask for a date; no dispatch |
| EC-B24 | Franchise marketplaces | A | V1 | The SaaS licenses independent owners by territory; H |
| EC-B25 | Distributor marketplaces | D | V3 | Territory and category licences fit distributors; no distributor stock or pricing |
| EC-B26 | Regional marketplaces | A | V1 | Rights down to state across India, lower where canonical data exists; H |
| EC-B27 | Cross-border marketplaces | D | V3 | Country rights for every country; no customs, conversion or foreign tax |
| EC-B28 | Configurable combinations | A | V1 | Same kernel with products, services and requests switched by plan; H, O |

## C. Reverse marketplace

**Purpose** Buyers state a need and suppliers compete in confidence. **Models** Product, service, hybrid. **Documented at** Yo!Kart and Mirakl document quotation modules. **Where** `voiceup_engine_market_post_requirement`, `_requirements`, `_quote`, `_award`; `MarketplaceAreas.tsx`. **Server protection** Eligibility and confidentiality decided in the database.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-C01 | Buyer posts requirements | A | V1 | O, B |
| EC-C02 | Configurable requirement forms | E | V3 | Fields are fixed; needs R3 |
| EC-C03 | Product and service classification | A | V1 | Licensed categories only; O |
| EC-C04 | Geography | A | V1 | O |
| EC-C05 | Quantity | A | V1 | O |
| EC-C06 | Budget | A | V1 | Private unless the buyer shares it; O |
| EC-C07 | Delivery requirements | D | V3 | Free text and place; no structured delivery terms |
| EC-C08 | Required dates | D | V3 | Date accepted and shown; not separately tested |
| EC-C09 | Supplier eligibility | A | V1 | Approved, live licence, area and category must match; O |
| EC-C10 | Seller discovery | D | V3 | Eligible suppliers see the request; the buyer cannot search suppliers |
| EC-C11 | Requirement distribution | A | V1 | Shown to every eligible supplier; O. No message is sent |
| EC-C12 | Supplier quotations | A | V1 | O, B |
| EC-C13 | Competitive bids | D | V2 | Sealed quotations, revisable; O |
| EC-C14 | Negotiation | D | V3 | Revision only; no counter-offer |
| EC-C15 | Quote comparison | A | V1 | Side by side for the buyer, cheapest first; O, B |
| EC-C16 | Buyer selection | A | V1 | Once, even when pressed twice; O |
| EC-C17 | Order or contract conversion | A | V1 | O, B |
| EC-C18 | Payment and fulfilment integration | E | V3 | Order created; payment and delivery providers missing |
| EC-C19 | Requirement expiry | A | V3 | O |
| EC-C20 | Cancellation | A | V3 | O |
| EC-C21 | Audit trail | D | V3 | Every order step is recorded; requests keep state and revision but no event list |
| EC-C22 | Appropriate confidentiality and permissions | A | V1 | Rivals never see each other's price; the owner sees counts only; O |

## D. Seller and provider management

**Purpose** Give each marketplace owner control of who trades. **Models** All. **Documented at** CS-Cart, Yo!Kart, Mirakl, Arcadier. **Where** `voiceup_engine_market_apply`, `_review_application`, `_participants`, `_verify_participant`, `commercial_subscribe_participant`. **Server protection** Only the marketplace's own administrator; seats enforced by trigger.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-D01 | Seller registration | A | V1 | Apply and approve; O, B |
| EC-D02 | Manufacturer registration | D | V3 | Registers as a seller; no manufacturer record |
| EC-D03 | Supplier registration | D | V3 | Registers as a seller |
| EC-D04 | Distributor registration | D | V3 | Registers as a seller; territory rights per plan |
| EC-D05 | Service-provider registration | A | V1 | Apply and approve; O |
| EC-D06 | Configurable verification | D | V3 | Owner marks a seller verified with a reason; O. No configurable checklist |
| EC-D07 | Business documentation | C | V3 | Document workflow exists in Field Collection and consent (BOS13); not connected |
| EC-D08 | Approval workflows | A | V1 | People and listings; O, B |
| EC-D09 | Seller subscriptions | A | V2 | Owner publishes and assigns plans; seller sees their plan; O, B. Not collected online |
| EC-D10 | Seller entitlements | A | V2 | Listings, area and categories per plan; H, O |
| EC-D11 | Seller dashboard | A | V1 | Listings, orders, requests; B |
| EC-D12 | Product management | A | V1 | O, B |
| EC-D13 | Service management | A | V1 | O |
| EC-D14 | Pricing | A | V1 | One price per listing, checked at order; O |
| EC-D15 | Inventory | A | V1 | Stock per listing; O |
| EC-D16 | Order management | A | V1 | O, B |
| EC-D17 | Customer communication | E | V3 | Outbox exists in Business OS; no conversation (CX-07) |
| EC-D18 | Performance analytics | C | V3 | Campaign analytics (BOS02); no seller metrics |
| EC-D19 | Settlement visibility | D | V3 | Commission recorded per order; no statement or payout |
| EC-D20 | Promotions | C | V3 | Promotion distribution (BOS07); no coupon or price rule |
| EC-D21 | Reviews | F | V2 | Shown as Planned (CX-18) |
| EC-D22 | Dispute handling | F | V3 | COM13 |
| EC-D23 | Suspension | D | V3 | A plan or marketplace can be paused; one seller cannot be suspended from a screen |
| EC-D24 | Reactivation | D | V3 | As above |
| EC-D25 | Cross-marketplace participation when authorised | D | V3 | The same person can join several marketplaces separately; no shared shop |

## E. Product information

**Purpose** Describe what is sold consistently. **Models** Product, hybrid. **Documented at** Mirakl, CS-Cart, Shopify. **Where** `engine.listing`, `engine.saas_category`. **Server protection** Seller edits only own listings; changes return to approval.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-E01 | Universal product master | E | V3 | Each listing stands alone (R6, COM01) |
| EC-E02 | Manufacturer product records | E | V3 | As above |
| EC-E03 | Independent seller offers | A | V1 | Sellers own their listings and price; O |
| EC-E04 | Categories | A | V1 | Set by the SaaS owner; H, B |
| EC-E05 | Subcategories | A | V1 | H, B |
| EC-E06 | Configurable category depth | A | V3 | Up to eight levels enforced; the create form adds top-level categories only |
| EC-E07 | Attributes | E | V3 | Needs R3 (CX-35) |
| EC-E08 | Variants | E | V3 | R6 |
| EC-E09 | SKU management | E | V3 | R6 |
| EC-E10 | Brand management | E | V3 | R6 |
| EC-E11 | Product specifications | E | V3 | Description only |
| EC-E12 | Product certifications | C | V3 | Certificates exist in Business OS (BOS17); not connected |
| EC-E13 | Product traceability | F | V3 | R6 |
| EC-E14 | Images | C | V3 | Private file storage exists for campaigns; needs a per-marketplace bucket policy and moderation |
| EC-E15 | Video | F | V3 | After images |
| EC-E16 | Documents | C | V3 | As images |
| EC-E17 | Bulk import | C | V3 | Bulk classification and import exist for participants (BOS10); not for listings (CX-06) |
| EC-E18 | CSV and supported spreadsheet workflows | C | V3 | As above |
| EC-E19 | Bulk editing | F | V3 | R6 |
| EC-E20 | Catalogue moderation | A | V1 | O, B |
| EC-E21 | Duplicate detection | C | V3 | BOS10 |
| EC-E22 | Approval workflows | A | V1 | O, B |
| EC-E23 | AI-assisted catalogue enrichment | E | V3 | Needs provider budget |
| EC-E24 | Multilingual product information | E | V3 | One text per listing; categories are translated |

## F. Search and discovery

**Purpose** Help buyers find something they can actually receive. **Models** All. **Documented at** Sharetribe, Yo!Kart, Shopify. **Where** `voiceup_engine_market_browse`; Storefront. **Server protection** Public answer carries public fields only.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-F01 | Keyword search | A | V1 | O, B |
| EC-F02 | Category navigation | A | V1 | O, B |
| EC-F03 | Subcategory navigation | A | V1 | O |
| EC-F04 | Search suggestions | F | V3 | R12 |
| EC-F05 | Configurable filters | D | V3 | Fixed filter set |
| EC-F06 | Price filters | A | V1 | Minimum and maximum; O |
| EC-F07 | Geography filters | A | V1 | Delivers to the chosen place; O |
| EC-F08 | Availability filters | D | V3 | Sold-out items are marked, not filterable |
| EC-F09 | Seller filters | E | V3 | No seller page or filter (CX-11) |
| EC-F10 | Rating filters | F | V3 | Needs reviews |
| EC-F11 | Certification filters | D | V3 | Verified mark shown; O. Not filterable |
| EC-F12 | Sorting | A | V1 | Newest and price; O |
| EC-F13 | Product comparison | F | V3 | R12 |
| EC-F14 | Service comparison | F | V3 | R12 |
| EC-F15 | Personalised discovery | F | V3 | Needs consent design |
| EC-F16 | Recommendation capabilities | C | V3 | Rule-based recommendation (BOS09); not connected |
| EC-F17 | Natural-language search | F | V3 | Needs provider budget |
| EC-F18 | Multilingual search | D | V3 | Matches the text as typed, in any script; no translation or transliteration |
| EC-F19 | Voice search where supported | F | V3 | Browser support varies; optional |
| EC-F20 | Image search where supported | F | V3 | Needs provider budget |
| EC-F21 | Saved searches | F | V3 | R12 |
| EC-F22 | Recently viewed items | F | V3 | R12 |
| EC-F23 | Wishlist | F | V3 | COM12 |
| EC-F24 | Featured listings | F | V3 | Needs disclosure rules (CX-29) |

## G. Pricing and inventory

**Purpose** Never sell what is not there, or at the wrong price. **Models** Product, hybrid. **Documented at** CS-Cart, Yo!Kart, Shopify. **Where** `engine.listing`, `voiceup_engine_market_place_order`. **Server protection** Row lock; price seen must equal price now.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-G01 | Retail pricing | A | V1 | O |
| EC-G02 | Wholesale pricing | F | V3 | R6 |
| EC-G03 | Quantity pricing | F | V3 | R6 |
| EC-G04 | Seller-specific pricing | A | V1 | O |
| EC-G05 | Geography-specific pricing | F | V3 | One price per listing; sellers can list per area |
| EC-G06 | Customer-group pricing | F | V3 | R6 |
| EC-G07 | Membership pricing | F | V3 | R6 |
| EC-G08 | Promotional pricing | F | V3 | R13 |
| EC-G09 | Negotiated pricing | A | V1 | A quotation fixes the order price; O |
| EC-G10 | Multi-currency support | D | V3 | Price in one of six currencies per listing and plan; no conversion |
| EC-G11 | Product variants | E | V3 | R6 |
| EC-G12 | Stock availability | A | V1 | O |
| EC-G13 | Multi-warehouse inventory | F | V3 | R6 |
| EC-G14 | Reservations | D | V3 | Stock is taken when the order is placed; no timed hold |
| EC-G15 | Concurrent stock protection | A | V1 | The last unit is sold once; O |
| EC-G16 | Low-stock alerts | F | V3 | Needs messages |
| EC-G17 | Batch management | F | V3 | R6 |
| EC-G18 | Expiry management | F | V3 | R6 |
| EC-G19 | Inventory adjustments | A | V3 | Seller edits stock under a revision; O |
| EC-G20 | Stock movement | D | V3 | Order and cancellation move stock and are recorded; no ledger view |
| EC-G21 | Availability calendars | E | V2 | Shown as Planned (CX-12) |
| EC-G22 | Service capacity | F | V3 | R7 (CX-03) |

## H. Checkout and orders

**Purpose** Carry an agreement to completion. **Models** All. **Documented at** Sharetribe, CS-Cart, Shopify. **Where** `engine.trade_order`, `engine.trade_event`, `_place_order`, `_update_order`. **Server protection** Only the two parties act; allowed steps only.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-H01 | Multi-seller cart | E | V3 | One listing per order (CX-17) |
| EC-H02 | Buy now | A | V1 | O, B |
| EC-H03 | Saved cart | F | V3 | R6 |
| EC-H04 | Address management | D | V3 | Delivery place only; no street address |
| EC-H05 | Shipping calculation | F | V3 | Needs carrier rates |
| EC-H06 | Tax calculation | F | V3 | Needs a tax adviser's rules |
| EC-H07 | Coupons | F | V3 | COM09 |
| EC-H08 | Discounts | F | V3 | COM09 |
| EC-H09 | Server-side price validation | A | V1 | Refused if the price changed since it was seen; O |
| EC-H10 | Stock reservation | A | V1 | O |
| EC-H11 | Payment initiation | E | V2 | Shown as needs a provider (R8) |
| EC-H12 | Payment confirmation | E | V2 | As above |
| EC-H13 | Order creation | A | V1 | O, B |
| EC-H14 | Split orders | E | V3 | After a multi-seller cart |
| EC-H15 | Partial fulfilment | F | V3 | CX-14 |
| EC-H16 | Order tracking | D | V1 | Placed, accepted, fulfilled, completed; no parcel tracking |
| EC-H17 | Cancellation | A | V1 | Returns the stock; O |
| EC-H18 | Returns | F | V2 | Shown as Planned (CX-40) |
| EC-H19 | Exchanges | F | V3 | CX-40 |
| EC-H20 | Refunds | F | V2 | Needs payments |
| EC-H21 | Partial refunds | F | V3 | Needs payments |
| EC-H22 | Disputes | F | V3 | COM13 |
| EC-H23 | Customer communication | E | V3 | CX-07 |
| EC-H24 | Invoices | E | V2 | Shown as Planned (CX-41) |
| EC-H25 | Receipts | C | V3 | Receipts exist in Business OS (BOS17) |
| EC-H26 | Idempotency | A | V3 | O, H |
| EC-H27 | Transaction audit | A | V3 | Append-only order events; O |

## I. Payments and finance

**Purpose** Collect, share and account for money. **Models** All. **Documented at** Sharetribe, Mirakl, Base44 (one provider per app). **Where** `engine.commercial_subscription`, order commission columns. **Server protection** No payment is simulated or claimed.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-I01 | Configurable payment gateways | E | V2 | Provider interface designed (R8). Needs the owner's choice of provider and merchant account |
| EC-I02 | UPI | E | V3 | As above |
| EC-I03 | Cards | E | V3 | As above |
| EC-I04 | Net banking | E | V3 | As above |
| EC-I05 | Wallet integration where appropriate | E | V3 | As above |
| EC-I06 | Cash on delivery where enabled | D | V3 | Works as an order without online payment; not labelled or reconciled |
| EC-I07 | International payment capability | E | V3 | As above |
| EC-I08 | Payment webhooks | E | V3 | As above |
| EC-I09 | Webhook verification | E | V3 | As above |
| EC-I10 | Idempotency | A | V3 | Orders, provisioning and requests; O, H |
| EC-I11 | Subscription billing | D | V2 | Agreements, renewals, grace and expiry work; collection is manual with a reference; H |
| EC-I12 | Recurring payments | E | V3 | Needs a provider mandate |
| EC-I13 | Seller commissions | A | V1 | Accrued per order; O |
| EC-I14 | Platform commissions | A | V1 | Accrued per order to the SaaS owner; O |
| EC-I15 | Revenue sharing | D | V1 | Both commissions calculated; not settled |
| EC-I16 | Seller settlements | E | V2 | Shown as Planned (CX-16) |
| EC-I17 | Payouts | E | V2 | As above |
| EC-I18 | Refunds | E | V3 | Needs payments |
| EC-I19 | Reconciliation | E | V3 | COM06 |
| EC-I20 | Tax invoices | E | V2 | CX-41 |
| EC-I21 | Financial reporting | D | V1 | Contracted licence value per month; no accounts |
| EC-I22 | Configurable currencies | A | V3 | Six currencies in plans and listings; S, O |
| EC-I23 | Statutory taxation | E | V3 | Needs a tax adviser's rules |
| EC-I24 | Financial audit trail | A | V3 | Agreement and order events cannot be changed; H, O |

## J. Dropshipping and fulfilment

**Purpose** Let someone sell what another ships. **Models** Product. **Documented at** Mirakl, Shopify Collective. **Where** None beyond area checks. **Server protection** None beyond area checks.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-J01 | Supplier onboarding | D | V3 | Joins as a seller; no supplier role |
| EC-J02 | Supplier catalogue | E | V3 | R9 (CX-21) |
| EC-J03 | Reseller catalogue | E | V3 | R9 |
| EC-J04 | Reseller pricing | E | V3 | R9 |
| EC-J05 | Supplier inventory | E | V3 | R9 |
| EC-J06 | Order routing | E | V3 | R9 |
| EC-J07 | Supplier fulfilment | E | V3 | R9 |
| EC-J08 | Multi-supplier orders | E | V3 | Needs a multi-seller cart |
| EC-J09 | Shipment tracking | E | V2 | Needs a carrier account; shown as needs a provider |
| EC-J10 | Logistics integration | E | V2 | As above |
| EC-J11 | Delivery geography | A | V1 | A listing is offered only in its licensed area; O |
| EC-J12 | Delivery charges | E | V3 | CX-14 |
| EC-J13 | Pickup | E | V3 | CX-14 |
| EC-J14 | Returns | F | V3 | CX-40 |
| EC-J15 | Supplier settlements | E | V3 | Needs payouts |
| EC-J16 | Dropshipping commissions | E | V3 | R9 |
| EC-J17 | Delivery exceptions | F | V3 | R9 |
| EC-J18 | Customer notifications | C | V2 | Business OS outbox; needs provider accounts |

## K. Services and bookings

**Purpose** Sell time and skill. **Models** Service, hybrid. **Documented at** Sharetribe, Arcadier. **Where** Service listings and orders as groups F and H. **Server protection** As groups D and H.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-K01 | Service catalogue | A | V1 | O |
| EC-K02 | Service-provider profiles | D | V3 | Name, description and verified mark; no public page |
| EC-K03 | Qualification and verification | D | V3 | Owner's verification with a reason; O. No document check |
| EC-K04 | Availability | E | V2 | CX-12, shown as Planned |
| EC-K05 | Appointment slots | E | V2 | CX-12 |
| EC-K06 | Calendar management | E | V2 | CX-12 |
| EC-K07 | Location-based service discovery | A | V1 | O |
| EC-K08 | Online and offline services | D | V3 | Free text only |
| EC-K09 | Home visits | D | V3 | Free text only |
| EC-K10 | Service packages | F | V3 | CX-32 |
| EC-K11 | Service subscriptions | F | V3 | R7 |
| EC-K12 | Booking | D | V3 | A service is ordered, not booked for a time |
| EC-K13 | Rescheduling | F | V3 | R7 |
| EC-K14 | Cancellation | A | V3 | O |
| EC-K15 | Quotations | A | V1 | O, B |
| EC-K16 | Service fulfilment | A | V1 | Accepted, fulfilled, completed; O |
| EC-K17 | Completion verification | A | V3 | The buyer confirms completion; O |
| EC-K18 | Reviews | F | V2 | CX-18, shown as Planned |
| EC-K19 | Provider payments | E | V2 | Needs payouts |
| EC-K20 | Disputes | F | V3 | COM13 |

## L. Growth and engagement

**Purpose** Bring people back. **Models** All. **Documented at** HighLevel, Yo!Kart, Mirakl Ads. **Where** Business OS modules named per row. **Server protection** Consent and lawful-scheme review before use; no recruitment pay.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-L01 | Referral programmes | C | V2 | Referral and movement engines in Business OS; shown as Planned (CX-37) |
| EC-L02 | Affiliate programmes | F | V3 | Needs payout and disclosure rules |
| EC-L03 | Configurable commissions | A | V1 | SaaS and marketplace commission rates; O |
| EC-L04 | Rewards | C | V2 | Points and rewards (BOS03, BOS04) |
| EC-L05 | Loyalty | C | V3 | BOS04 |
| EC-L06 | Achievement programmes | C | V3 | BOS06 |
| EC-L07 | Coupons | F | V2 | COM09 |
| EC-L08 | Campaigns | C | V3 | CampaignOS; not connected to a marketplace |
| EC-L09 | Promotional packages | F | V3 | R13 |
| EC-L10 | Sponsored listings | F | V3 | CX-29 |
| EC-L11 | Advertising | F | V3 | CX-29 |
| EC-L12 | Seller promotions | F | V3 | COM09 |
| EC-L13 | Customer segmentation | C | V3 | BOS01 |
| EC-L14 | CRM | C | V3 | BOS01 |
| EC-L15 | Lead management | C | V3 | BOS01 |
| EC-L16 | Customer retention | F | V3 | After CRM |
| EC-L17 | Email notifications | C | V2 | Outbox; needs a provider account |
| EC-L18 | SMS integration | C | V2 | As above; India also needs template registration |
| EC-L19 | WhatsApp integration | C | V2 | As above; needs Meta approval |
| EC-L20 | Push notifications | F | V3 | R13 |
| EC-L21 | Referral tracking | C | V3 | As referrals |
| EC-L22 | Fraud prevention | D | V3 | Role, seat and rate limits; no referral fraud checks |
| EC-L23 | Commercial analytics | C | V3 | BOS02 |

## M. Administration and insight

**Purpose** Run the business at every level. **Models** All. **Documented at** HighLevel, Shopify organisations. **Where** `SaasConsole.tsx`, `PlatformPanel.tsx`, MarketplaceAdmin. **Server protection** Each level reads only its own data; the SaaS owner sees counts, not trade.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-M01 | Engine Super Admin | A | V2 | Offers blueprints and plans, sees every SaaS; H, B |
| EC-M02 | Customer SaaS Super Admin | A | V1 | H, B |
| EC-M03 | Marketplace Admin | A | V1 | H, O, B |
| EC-M04 | Regional administration | D | V3 | Rights by area for marketplaces and sellers; no regional administrator screen |
| EC-M05 | Seller administration | A | V1 | O, B |
| EC-M06 | Service-provider administration | A | V1 | O |
| EC-M07 | Finance administration | D | V2 | SaaS finance role; H. None inside a marketplace |
| EC-M08 | Support administration | D | V3 | SaaS support role is read-only; H. None inside a marketplace |
| EC-M09 | Configurable custom roles | E | V3 | R5 |
| EC-M10 | Dashboards | D | V1 | Counts, contracted value and usage; no charts |
| EC-M11 | Geographic intelligence | C | V3 | Command Center maps show campaigns, not marketplaces |
| EC-M12 | Revenue analytics | D | V1 | Contracted value only |
| EC-M13 | Subscription analytics | D | V1 | State, renewal date and usage per marketplace; H |
| EC-M14 | Seller analytics | F | V3 | COM and BOS02 |
| EC-M15 | Buyer analytics | F | V3 | As above |
| EC-M16 | Conversion analytics | F | V3 | As above |
| EC-M17 | Inventory analytics | F | V3 | As above |
| EC-M18 | Order analytics | F | V3 | As above |
| EC-M19 | Growth analytics | F | V3 | As above |
| EC-M20 | Operational alerts | C | V3 | Outbox and scheduler |
| EC-M21 | Audit reporting | A | V1 | Licence history with reasons; H, B |
| EC-M22 | CSV and PDF exports | C | V3 | Campaign exports; not for marketplaces |
| EC-M23 | Configurable reporting | E | V3 | R14 |
| EC-M24 | AI-assisted insights | E | V3 | Needs provider budget |
| EC-M25 | Business recommendations | E | V3 | Needs provider budget |

## N. Enterprise and platform

**Purpose** Be safe to build a company on. **Models** All. **Documented at** Base44, Bubble, Shopify Plus. **Where** `supabase/migrations/202612*_engine_*`; `src/engine/platform`. **Server protection** Tables closed to browsers; every function checks the caller.

| ID | Capability | Status | Seen | Evidence, or gap and what is needed |
|---|---|---|---|---|
| EC-N01 | Multi-level tenancy | A | V1 | VoiceUp, SaaS, marketplace, seller; H |
| EC-N02 | Tenant isolation | A | V1 | Probed on every function; H, O, P |
| EC-N03 | Identity management | A | V3 | One account across marketplaces; P |
| EC-N04 | Authentication | A | V3 | Existing VoiceUp sign-in |
| EC-N05 | Google OAuth where supported | C | V3 | Exists in VoiceUp sign-in; needs provider set-up per domain |
| EC-N06 | Email authentication | A | V3 | Existing VoiceUp sign-in |
| EC-N07 | OTP | C | V3 | Exists; SMS is off by default as you instructed |
| EC-N08 | Role-based permissions | A | V1 | H, O, P |
| EC-N09 | Attribute-based entitlements where required | A | V1 | Area, category, quantity, period and feature, checked by the server; H, O |
| EC-N10 | Delegated administration | A | V2 | SaaS team; H, B |
| EC-N11 | Auditability | A | V1 | H, O, P |
| EC-N12 | Secure storage | C | V3 | Private campaign storage; no marketplace files yet |
| EC-N13 | Data privacy | D | V3 | Budgets, quotations and other tenants' data stay private; no export or deletion request screen |
| EC-N14 | Data retention | E | V3 | Policy decision needed |
| EC-N15 | Accessibility | D | V2 | Names, focus, keyboard tabs and reduced motion checked; no screen-reader or outside audit |
| EC-N16 | Responsive design | A | V1 | Phone, tablet, desktop; B |
| EC-N17 | Internationalisation | A | V1 | S |
| EC-N18 | Multilingual UI | A | V1 | S |
| EC-N19 | Multilingual content | D | V3 | Categories; listings have one text |
| EC-N20 | Time zones | D | V3 | Stored in UTC, shown in the visitor's zone; no marketplace zone |
| EC-N21 | Currencies | D | V3 | Six; no conversion |
| EC-N22 | Custom branding | A | V1 | Name and colour |
| EC-N23 | White labelling | A | V1 | Provider and Engine names appear only where stated; H |
| EC-N24 | Custom domains | D | V2 | Host lookup exists in the database (P); routing and certificates not connected |
| EC-N25 | API integrations | E | V3 | NF-11 |
| EC-N26 | Webhooks | E | V3 | NF-11 |
| EC-N27 | Workflow automation | C | V3 | Scheduler and outbox; no builder |
| EC-N28 | Notifications | C | V2 | Outbox; needs provider accounts |
| EC-N29 | Error handling | A | V3 | Every refusal is a sentence in three languages; S |
| EC-N30 | Monitoring | E | V3 | NF-12 |
| EC-N31 | Rate limiting | D | V3 | Caps on open requests and pages; no general rate limit |
| EC-N32 | Usage limits | A | V1 | Marketplaces, administrators, sellers, providers, listings; H |
| EC-N33 | Scalability | D | V3 | Indexes and bounded pages; no load test |
| EC-N34 | Backup and recoverability | D | V3 | Supabase backups; recovery not rehearsed for Engine (NF-17) |
| EC-N35 | Release management | A | V1 | H, P |
| EC-N36 | Version compatibility | A | V3 | Breaking moves need an exact acknowledgement; H, P |
| EC-N37 | Rollback | A | V1 | Leaves trading records unchanged; O |
| EC-N38 | Import and export | E | V3 | CX-08 |
| EC-N39 | Account portability | E | V3 | NF-09 |
| EC-N40 | Data ownership | E | V3 | Contract terms are the owner's decision; no export |
| EC-N41 | Secure configuration | A | V3 | Definer functions with fixed search path; tables closed; P |
