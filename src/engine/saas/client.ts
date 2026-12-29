// Browser client for the commercial hierarchy (20261224090000) and marketplace operations (20261224093000). Every call runs
// as the signed-in person; the database decides what they may see or do.
import { toEngineError } from "../platform/commands.ts";
import type { EngineSupabase } from "../platform/client.ts";

export type Path = string[];
export interface Right { territory: Path; category: Path; exclusive?: boolean }
export interface Category { path: Path; labels: Record<string, string> }
export type Limits = Record<string, number | null>;
export interface Plan {
  planId: string; key: string; revision: number; name: string; priceMinor: number; currency: string; interval: "month" | "year" | "once";
  trialDays: number; graceDays: number; commissionBps: number; limits: Limits; features: string[]; exclusiveAllowed: boolean; status: "active" | "retired";
  /** Free without an end, or a fixed number of days (20261228143500). Neither is true of plans made before. */
  permanent?: boolean; validDays?: number | null;
}
export type LicenceState = "pending" | "trial" | "active" | "grace" | "expired" | "suspended" | "cancelled";
export interface Licence {
  subscriptionId: string; state: LicenceState; periodEnd: string | null; agreedPriceMinor: number; addOns: Record<string, number>; version: number; plan: Plan;
}
export interface MarketplaceRow {
  installationId: string; name: string; slug: string; branding: { color?: string; tagline?: string }; live: boolean; release: number; licence: Licence; rights: Right[];
  usage: { admins: number; sellers: number; providers: number; listings: number }; ownerInvitation: { invitationId: string; email: string; status: string } | null;
}
export interface Console {
  business: { businessId: string; slug: string; name: string; branding: { color?: string; tagline?: string }; release: number; releases: number[]; live: boolean; role: string };
  licence: (Licence & { marketplaceLimit: number | null }) | null; categories: Category[]; plans: Plan[]; marketplaces: MarketplaceRow[];
  contracted: { currency: string; monthlyMinor: number; agreements: number }[];
  /** Only the owner receives the team. */
  team: TeamMember[] | null;
  events: { at: string; action: string; installationId: string | null; detail: Record<string, unknown> }[];
}
export interface TeamMember { role: string; status: "active" | "invited"; email: string | null; accountId?: string; invitationId?: string }
export interface Participant { membershipId: string; role: string; name: string; verified: boolean; mine: boolean; licence: Licence | null; rights: Right[];
  /** Published goods, how many of them buyers cannot see, why, and whether this seller trades on the terms from before the first plan. */
  goods?: number; unseen?: number; why?: "plan" | "licence" | "paused" | "area" | "marketplace" | null; earlier?: boolean; offer?: Offer | null }
/** New terms for a seller. They count only after the seller has accepted them (20261228142500). */
export interface Offer {
  offerId: string; membershipId: string; kind: "start" | "change" | "renew"; planId: string; revision: number; rights: Right[] | null; note: string; offeredAt: string; expiresAt: string; bySeller: boolean;
  state: "open" | "accepted" | "declined" | "withdrawn" | "expired" | "outdated"; answeredAt: string | null; reason: string;
  terms: Plan & { planPriceMinor: number; addOns: Record<string, number>; start: "active" | "trial" | "pending"; periods: number; taxBps?: number | null };
  before: { licence: Licence | null; withoutPlan: boolean }; now?: { licence: Licence | null; withoutPlan: boolean }; name?: string; mine?: boolean; marketplace?: string;
}
export interface Blueprint { blueprint: string; name: string; industry: string; categories: Category[]; version: number }
export interface Territory { id: string; name: string; level: string }
export interface PlanInput {
  key: string; name: string; priceMinor: number; currency: string; interval: "month" | "year" | "once"; trialDays?: number; graceDays?: number; commissionBps?: number;
  limits: Limits; features?: string[]; exclusiveAllowed?: boolean; permanent?: boolean; validDays?: number;
}
export interface PublicListing {
  listingId: string; kind: "product" | "service"; title: string; description: string; category: Path; territory: Path; priceMinor: number; currency: string; available: boolean; seller: string; verified: boolean;
  rating?: number | null; reviews?: number; options?: number; bookable?: boolean; productId?: string | null; brand?: string | null; condition?: string | null; offers?: number | null;
}
export interface ManagedListing extends PublicListing { membershipId: string; stock: number | null; status: "pending" | "published" | "rejected" | "withdrawn"; mine?: boolean; reviewNote: string | null; revision: number }
export interface Browse { off?: string[]; corrected?: string[][] | null; total: number; listings: PublicListing[]; installationId: string; reverse: boolean; categories: Category[] }
export interface Order {
  orderId: string; title: string; seller: string; quantity: number; amountMinor: number; currency: string; status: "placed" | "accepted" | "fulfilled" | "completed" | "cancelled";
  revision: number; my: "buyer" | "seller" | "admin"; fromQuotation: boolean; commissionMinor?: number;
}
export interface Requirement {
  requirementId: string; title: string; details: string; category: Path; territory: Path; quantity: number; currency: string; neededBy: string | null; expiresAt: string; status: string;
  budgetMinor?: number | null; quotationCount?: number;
  quotations?: { quotationId: string; supplier: string; verified: boolean; priceMinor: number; leadDays: number; note: string; status: string; revision: number }[];
  myQuotation?: { quotationId: string; priceMinor: number; leadDays: number; note: string; status: string; revision: number } | null;
}
export interface Application { applicationId: string; kind: "product" | "service"; name: string; about: string; status: "pending" | "approved" | "rejected"; note: string | null; mine: boolean }
export interface MarketplaceLicence {
  name: string; provider: string; live: boolean; licence: Licence; rights: Right[]; features: string[]; plans: Plan[]; usage: MarketplaceRow["usage"];
}

export function createSaasClient(supabase: Pick<EngineSupabase, "rpc">) {
  async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await supabase.rpc(`voiceup_engine_${name}`, args);
    if (error) throw toEngineError(error);
    return data as T;
  }
  return {
    catalogue: () => rpc<{ blueprints: Blueprint[]; plans: Plan[] }>("saas_catalogue"),
    /** A workspace of one's own, without a campaign. The same person always gets the same one. */
    startWorkspace: (name: string) => rpc<{ workspaceId: string; created: boolean }>("start_workspace", { p_name: name }),
    businesses: () => rpc<{ businessId: string; slug: string; name: string; role: string; live: boolean }[]>("saas_my_businesses"),
    createBusiness: (input: { blueprint: string; name: string; slug: string; workspaceId: string; planId: string; branding?: { color?: string }; categories?: Category[] }, key: string) =>
      rpc<{ businessId: string; state: string }>("saas_create_business", { p_input: input, p_idempotency_key: key }),
    console: (businessId: string) => rpc<Console>("saas_console", { p_business_id: businessId }),
    territories: (parent: string | null) => rpc<Territory[]>("territories", { p_parent: parent }),
    createPlan: (issuer: { type: "saas_business" | "marketplace"; id: string }, input: PlanInput) =>
      rpc<Plan>("commercial_create_plan", { p_issuer_type: issuer.type, p_issuer_id: issuer.id, p_input: input }),
    retirePlan: (planId: string) => rpc("commercial_retire_plan", { p_plan_id: planId }),
    provision: (businessId: string, input: { name: string; slug: string; ownerEmail: string; planId: string; start: "active" | "trial" | "pending"; rights: Right[]; branding?: { color?: string } }, key: string) =>
      rpc<{ installationId: string; slug: string }>("saas_provision_marketplace", { p_business_id: businessId, p_input: input, p_idempotency_key: key }),
    setRights: (installationId: string, rights: Right[], version: number, reason: string) =>
      rpc<{ version: number }>("saas_set_rights", { p_installation_id: installationId, p_rights: rights, p_expected_version: version, p_reason: reason }),
    relicense: (installationId: string, planId: string, rights: Right[]) =>
      rpc("saas_relicense_marketplace", { p_installation_id: installationId, p_plan_id: planId, p_rights: rights }),
    inviteOwner: (installationId: string, email: string) => rpc("saas_invite_owner", { p_installation_id: installationId, p_email: email }),
    change: (licence: Pick<Licence, "subscriptionId" | "version">, action: "activate" | "renew" | "change_plan" | "add_ons" | "suspend" | "reactivate" | "cancel", input: Record<string, unknown> = {}) =>
      rpc<Licence & { offer?: Offer }>("commercial_change", { p_subscription_id: licence.subscriptionId, p_action: action, p_input: input, p_expected_version: licence.version }),
    setRelease: (businessId: string, version: number, expected: number, reason: string, acknowledgement?: string) =>
      rpc<{ moved: number; skipped: number }>("saas_set_release", { p_business_id: businessId, p_version: version, p_expected_version: expected, p_reason: reason, p_acknowledgement: acknowledgement ?? null }),
    inviteStaff: (businessId: string, email: string, role: string) => rpc("saas_invite_staff", { p_business_id: businessId, p_email: email, p_role: role }),
    removeStaff: (businessId: string, accountId: string) => rpc("saas_remove_staff", { p_business_id: businessId, p_account_id: accountId }),
    withdrawInvitation: (invitationId: string) => rpc("saas_withdraw_invitation", { p_invitation_id: invitationId }),
    invitations: () => rpc<{ invitationId: string; role: string; business: string; marketplace: string | null }[]>("saas_my_invitations"),
    acceptInvitation: (id: string) => rpc<{ role: string; slug: string | null }>("saas_accept_invitation", { p_invitation_id: id }),
    // Marketplace
    licence: (installationId: string) => rpc<MarketplaceLicence>("marketplace_licence", { p_installation_id: installationId }),
    browse: (slug: string, filter: Record<string, unknown>) => rpc<Browse>("market_browse", { p_slug: slug, p_filter: filter }),
    apply: (installationId: string, kind: "product" | "service", name: string, about: string) =>
      rpc("market_apply", { p_installation_id: installationId, p_kind: kind, p_display_name: name, p_about: about }),
    applications: (installationId: string) => rpc<Application[]>("market_applications", { p_installation_id: installationId }),
    reviewApplication: (applicationId: string, approve: boolean, note: string) => rpc("market_review_application", { p_application_id: applicationId, p_approve: approve, p_note: note || null }),
    saveProfile: (installationId: string, kind: "product" | "service", name: string, about: string) =>
      rpc<{ verified: boolean }>("market_save_profile", { p_installation_id: installationId, p_kind: kind, p_display_name: name, p_about: about }),
    verifyParticipant: (installationId: string, membershipId: string, verified: boolean, reason: string) =>
      rpc("market_verify_participant", { p_installation_id: installationId, p_membership_id: membershipId, p_verified: verified, p_reason: reason }),
    participants: (installationId: string) => rpc<Participant[]>("market_participants", { p_installation_id: installationId }),
    /** The owner offers; nothing counts until the seller answers. */
    offerPlan: (installationId: string, membershipId: string, input: { planId: string; rights: Right[]; start?: "active" | "trial"; note?: string; days?: number }) =>
      rpc<Offer>("seller_offer", { p_installation_id: installationId, p_membership_id: membershipId, p_input: input }),
    offers: (installationId: string) => rpc<Offer[]>("seller_offers", { p_installation_id: installationId }),
    answerOffer: (offerId: string, accept: boolean, reason: string) => rpc<Offer>("seller_answer", { p_offer_id: offerId, p_accept: accept, p_reason: reason || null }),
    withdrawOffer: (offerId: string) => rpc<Offer>("seller_withdraw_offer", { p_offer_id: offerId }),
    listings: (installationId: string) => rpc<ManagedListing[]>("market_listings", { p_installation_id: installationId }),
    saveListing: (installationId: string, listing: { listingId: string; revision: number } | null, input: Record<string, unknown>) =>
      rpc<{ listingId: string }>("market_save_listing", { p_installation_id: installationId, p_listing_id: listing?.listingId ?? null, p_input: input, p_expected_revision: listing?.revision ?? null }),
    withdrawListing: (listingId: string, revision: number) => rpc("market_withdraw_listing", { p_listing_id: listingId, p_expected_revision: revision }),
    reviewListing: (listingId: string, revision: number, publish: boolean, note: string) =>
      rpc("market_review_listing", { p_listing_id: listingId, p_expected_revision: revision, p_publish: publish, p_note: note || null }),
    placeOrder: (listing: PublicListing, quantity: number, territory: Path, key: string) =>
      rpc<{ orderId: string }>("market_place_order", { p_listing_id: listing.listingId, p_quantity: quantity, p_seen_price_minor: listing.priceMinor, p_territory: territory, p_scheduled_for: null, p_idempotency_key: key }),
    orders: (installationId: string) => rpc<Order[]>("market_orders", { p_installation_id: installationId }),
    updateOrder: (order: Order, status: Order["status"]) => rpc("market_update_order", { p_order_id: order.orderId, p_status: status, p_expected_revision: order.revision }),
    postRequirement: (installationId: string, input: Record<string, unknown>, key: string) =>
      rpc<{ requirementId: string }>("market_post_requirement", { p_installation_id: installationId, p_input: input, p_idempotency_key: key }),
    requirements: (installationId: string, view: "mine" | "supplier" | "admin") => rpc<Requirement[]>("market_requirements", { p_installation_id: installationId, p_view: view }),
    quote: (requirementId: string, priceMinor: number, leadDays: number, note: string, revision: number | null) =>
      rpc("market_quote", { p_requirement_id: requirementId, p_price_minor: priceMinor, p_lead_days: leadDays, p_note: note, p_expected_revision: revision }),
    award: (requirementId: string, quotation: { quotationId: string; revision: number }) =>
      rpc<{ orderId: string }>("market_award", { p_requirement_id: requirementId, p_quotation_id: quotation.quotationId, p_quotation_revision: quotation.revision }),
    cancelRequirement: (requirementId: string) => rpc("market_cancel_requirement", { p_requirement_id: requirementId })
  };
}
export type SaasClient = ReturnType<typeof createSaasClient>;
