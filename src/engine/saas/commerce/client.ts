// Browser client for baskets, bookings, after-sales and money (proposed migrations 20261224150000 and 20261224151000).
// Every call runs as the signed-in person; the database decides what they may see or do.
import { toEngineError } from "../../platform/commands.ts";
import type { EngineSupabase } from "../../platform/client.ts";
import type { Path } from "../client.ts";

export interface Tier { quantity: number; offBps: number }
export interface Attribute { name: string; value: string }
export interface VariantInput { sku: string; label: string; priceMinor: number; stock: number }
export interface OfferInput { variants?: VariantInput[]; minQuantity?: number; tiers?: Tier[]; taxBps?: number; returnDays?: number; attributes?: Attribute[] }
export type Method = "delivery" | "pickup" | "arrange" | "booking";
export interface DeliveryRule { method: "delivery" | "pickup"; territory: Path; feeMinor: number; freeFromMinor?: number | null; etaDays: number; note?: string }
export interface ReviewRow { rating: number; body: string; reply: string | null; at: string }
export interface ListingDetail {
  listingId: string; kind: "product" | "service"; title: string; description: string; category: Path; territory: Path; priceMinor: number; currency: string; stock: number | null; minQuantity: number; tiers: Tier[]; returnDays: number; taxBps: number;
  attributes: Attribute[]; variants: (VariantInput & { variantId: string })[]; bookable: boolean; delivery: DeliveryRule[]; rating: number | null; reviews: ReviewRow[];
  seller: { name: string; about: string; verified: boolean; rating: number | null; reviews: number; completed: number }; together: { listingId: string; title: string; priceMinor: number; currency: string }[];
}
export type LineProblem = "unavailable" | "not_delivered_here" | "min_quantity" | "insufficient_stock";
export interface BasketLine {
  listingId: string; variantId: string | null; title: string; option: string | null; membershipId: string; seller: string; quantity: number; minQuantity: number; stock: number | null; unitMinor: number; grossMinor: number; discountMinor: number; netMinor: number; currency: string; problem: LineProblem | null;
}
export interface BasketShare { membershipId: string; seller: string; goodsMinor: number; method: Method; feeMinor: number; etaDays: number | null; note: string; problem: "no_delivery" | null; choices: { method: "delivery" | "pickup"; feeMinor: number; etaDays: number; note: string }[] }
export interface Basket { lines: BasketLine[]; shares: BasketShare[]; currency: string | null; goodsMinor: number; discountMinor: number; deliveryMinor: number; totalMinor: number; couponProblem: string | null; ready: boolean }
export interface BasketChoice { territory?: Path; coupon?: string; methods?: Record<string, string> }
export interface Contact { name: string; phone: string; line1?: string; line2?: string; city?: string; postcode?: string; note?: string }
export interface Slots { bookable: boolean; timezone: string; durationMin: number; capacity: number; cancelHours: number; slots: { startsAt: string; endsAt: string; places: number }[] }
export interface Schedule { timezone: string; durationMin: number; bufferMin?: number; capacity?: number; noticeHours?: number; horizonDays?: number; cancelHours?: number; weekly: { day: number; from: string; to: string }[] }
export interface Calendar { schedules: Record<string, Schedule>; timeOff: { closureId: string; startsAt: string; endsAt: string; reason: string }[]; bookings: { orderId: string; title: string; startsAt: string; endsAt: string; timezone: string | null; partySize: number; status: string; contact: Contact | null }[] }
export type OrderStatus = "placed" | "accepted" | "fulfilled" | "completed" | "cancelled";
export interface ReturnRow { returnId: string; quantity: number; reason: string; note: string; wants: "refund" | "replacement"; status: "requested" | "approved" | "rejected" | "closed" | "withdrawn"; decisionNote: string | null; refundMinor: number; revision: number }
export interface DisputeRow { disputeId: string; openedBy: "buyer" | "seller"; reason: string; status: "open" | "resolved" | "withdrawn"; dueAt: string; resolution: string | null; refundMinor: number }
export interface InvoiceDocument {
  seller: { name: string; address: string; taxId: string }; buyer: Partial<Contact>; invoiceLabel: string | null; line: { title: string; option: string | null; quantity: number; unitMinor: number | null; discountMinor: number; amountMinor: number };
  deliveryMinor: number; taxBps: number; taxableMinor: number; taxMinor: number; totalMinor: number; currency: string;
}
export interface OrderDetail {
  orderId: string; my: "buyer" | "seller" | "operator"; title: string; option: string | null; quantity: number; unitMinor: number | null; discountMinor: number; amountMinor: number; deliveryMinor: number; currency: string; status: OrderStatus; revision: number; at: string; method: Method;
  etaDays: number | null; deliveryNote: string; seller: string; contact: Contact | null; listingId: string | null; booking: { startsAt: string; endsAt: string; timezone: string | null; partySize: number; cancelHours: number } | null; returnUntil: string | null; receivedMinor: number; refundAgreedMinor: number;
  payments: { kind: "received" | "refunded"; amountMinor: number; method: string; reference: string; at: string }[]; messages: { side: "buyer" | "seller" | "operator"; body: string; at: string }[]; returns: ReturnRow[]; disputes: DisputeRow[];
  review: { rating: number; body: string; reply: string | null; status: "published" | "hidden"; reported: boolean } | null; invoices: { invoiceId: string; kind: "invoice" | "credit_note"; label: string; issuedAt: string; document: InvoiceDocument }[]; history: { action: string; at: string }[];
}
export interface Coupon { couponId: string; code: string; kind: "percent" | "amount"; value: number; currency: string | null; minMinor: number; endsAt: string | null; maxUses: number | null; status: "active" | "ended"; fundedByMarketplace: boolean; uses: number; givenMinor: number }
export interface Business { legalName: string; address: string; taxId: string; prefix: string; yearStarts: number }
export interface Accounts {
  sellers: { membershipId: string; seller: string; currency: string; commissionMinor: number; couponsMinor: number; settledMinor: number; owedMinor: number; mine: boolean }[]; saas: { currency: string; owedMinor: number; settledMinor: number }[] | null;
  entries: { at: string; account: "seller" | "saas"; seller: string | null; kind: string; title: string | null; amountMinor: number; currency: string; reference: string }[]; business: Business | null;
}
export interface Money { currency: string; orderedMinor: number; completedMinor: number; averageMinor: number; refundedMinor: number }
export interface Report {
  orders: number; byStatus: Partial<Record<OrderStatus, number>>; money: Money[]; buyers: number; repeatBuyerRate: number | null; cancelledRate: number | null; returnRate: number | null; averageRating: number | null;
  top: { title: string; orders: number; valueMinor: number; currency: string }[]; categories: { category: Path; orders: number; valueMinor: number; currency: string }[]; days: { day: string; orders: number }[]; requests: { posted: number; withQuotation: number; awarded: number } | null;
}
export interface MarketTotals { installationId: string; name: string; orders: number; money: Money[]; cancelledRate: number | null; averageRating: number | null; openDisputes: number; commission: { currency: string; owedMinor: number; settledMinor: number }[] }
export interface Notice { id: number; kind: string; subjectId: string; title: string; at: string; read: boolean }

export function createCommerceClient(supabase: Pick<EngineSupabase, "rpc">) {
  async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await supabase.rpc(`voiceup_engine_${name}`, args);
    if (error) throw toEngineError(error);
    return data as T;
  }
  const at = (installationId: string) => ({ p_installation_id: installationId });
  return {
    listing: (id: string) => rpc<ListingDetail>("market_listing", { p_listing_id: id }),
    setBasket: (listingId: string, variantId: string | null, quantity: number) => rpc<{ lines: number }>("market_set_cart", { p_listing_id: listingId, p_variant_id: variantId, p_quantity: quantity }),
    basket: (inst: string, choice: BasketChoice = {}) => rpc<Basket>("market_cart", { ...at(inst), p_input: choice }),
    checkout: (inst: string, input: BasketChoice & { contact: Contact }, seenTotal: number, key: string) => rpc<{ checkoutId: string; orders: string[]; totalMinor: number }>("market_checkout", { ...at(inst), p_input: input, p_seen_total_minor: seenTotal, p_idempotency_key: key }),
    saveItem: (listingId: string, saved: boolean) => rpc("market_save_item", { p_listing_id: listingId, p_saved: saved }),
    saved: (inst: string) => rpc<{ listingId: string; title: string; priceMinor: number; currency: string; available: boolean }[]>("market_saved", at(inst)),
    slots: (listingId: string, from: string, days: number) => rpc<Slots>("market_slots", { p_listing_id: listingId, p_from: from, p_days: days }),
    book: (listing: ListingDetail, starts: string[], partySize: number, territory: Path, contact: Contact, key: string) =>
      rpc<{ orders: string[] }>("market_book", { p_listing_id: listing.listingId, p_starts: starts, p_party_size: partySize, p_territory: territory, p_contact: contact, p_seen_price_minor: listing.priceMinor, p_idempotency_key: key }),
    reschedule: (orderId: string, startsAt: string, revision: number) => rpc("market_reschedule", { p_order_id: orderId, p_starts_at: startsAt, p_expected_revision: revision }),
    order: (orderId: string) => rpc<OrderDetail>("market_order", { p_order_id: orderId }),
    step: (o: Pick<OrderDetail, "orderId" | "revision">, status: OrderStatus) => rpc("market_update_order", { p_order_id: o.orderId, p_status: status, p_expected_revision: o.revision }),
    message: (orderId: string, body: string) => rpc("market_send_message", { p_order_id: orderId, p_body: body }),
    payment: (orderId: string, kind: "received" | "refunded", amountMinor: number, method: string, reference: string, key: string) =>
      rpc("market_record_payment", { p_order_id: orderId, p_kind: kind, p_amount_minor: amountMinor, p_method: method, p_reference: reference, p_idempotency_key: key }),
    requestReturn: (orderId: string, quantity: number, reason: string, note: string, wants: string) => rpc("market_request_return", { p_order_id: orderId, p_quantity: quantity, p_reason: reason, p_note: note, p_wants: wants }),
    updateReturn: (r: ReturnRow, action: "approve" | "reject" | "close" | "withdraw", note: string, refundMinor: number | null, restock: boolean) =>
      rpc("market_update_return", { p_return_id: r.returnId, p_action: action, p_note: note || null, p_refund_minor: refundMinor, p_restock: restock, p_expected_revision: r.revision }),
    openDispute: (orderId: string, reason: string) => rpc("market_open_dispute", { p_order_id: orderId, p_reason: reason }),
    closeDispute: (disputeId: string, resolution: string, refundMinor: number) => rpc("market_close_dispute", { p_dispute_id: disputeId, p_resolution: resolution, p_refund_minor: refundMinor }),
    disputes: (inst: string) => rpc<{ disputeId: string; orderId: string; title: string; openedBy: string; reason: string; dueAt: string; late: boolean }[]>("market_open_disputes", at(inst)),
    review: (orderId: string, rating: number, body: string) => rpc("market_review", { p_order_id: orderId, p_rating: rating, p_body: body }),
    moderate: (orderId: string, action: "reply" | "report" | "hide" | "show", text: string) => rpc("market_moderate_review", { p_order_id: orderId, p_action: action, p_text: text }),
    reviews: (inst: string) => rpc<{ orderId: string; title: string; seller: string; rating: number; body: string; reply: string | null; reported: string | null; status: "published" | "hidden"; at: string; mine: boolean }[]>("market_reviews", at(inst)),
    saveOffer: (listingId: string, revision: number, input: OfferInput) => rpc<{ status: string; revision: number }>("market_save_offer", { p_listing_id: listingId, p_expected_revision: revision, p_input: input }),
    delivery: (inst: string) => rpc<DeliveryRule[]>("market_my_delivery", at(inst)),
    saveDelivery: (inst: string, rules: DeliveryRule[]) => rpc("market_save_delivery", { ...at(inst), p_rules: rules }),
    calendar: (inst: string) => rpc<Calendar>("market_calendar", at(inst)),
    saveSchedule: (listingId: string, input: Schedule | null) => rpc("market_save_schedule", { p_listing_id: listingId, p_input: input }),
    timeOff: (inst: string, startsAt: string, endsAt: string, reason: string) => rpc<{ bookingsInside: number }>("market_time_off", { ...at(inst), p_starts_at: startsAt, p_ends_at: endsAt, p_reason: reason }),
    removeTimeOff: (inst: string, id: string) => rpc("market_time_off", { ...at(inst), p_starts_at: null, p_ends_at: null, p_reason: null, p_remove: id }),
    coupons: (inst: string) => rpc<Coupon[]>("market_coupons", at(inst)),
    createCoupon: (inst: string, input: Record<string, unknown>) => rpc("market_create_coupon", { ...at(inst), p_input: input }),
    endCoupon: (id: string) => rpc("market_end_coupon", { p_coupon_id: id }),
    accounts: (inst: string) => rpc<Accounts>("market_accounts", at(inst)),
    saveBusiness: (inst: string, input: Business) => rpc("market_save_business", { ...at(inst), p_input: input }),
    invoice: (orderId: string) => rpc("market_issue_invoice", { p_order_id: orderId }),
    settle: (inst: string, membershipId: string | null, amountMinor: number, currency: string, reference: string, key: string) =>
      rpc<{ recorded: boolean }>("market_record_settlement", { ...at(inst), p_membership_id: membershipId, p_amount_minor: amountMinor, p_currency: currency, p_reference: reference, p_idempotency_key: key }),
    counters: (inst: string) => rpc<{ quotationId: string; requirementId: string; priceMinor: number; note: string; currency: string }[]>("market_counters", at(inst)),
    counter: (quotationId: string, priceMinor: number, note: string, revision: number) => rpc("market_counter", { p_quotation_id: quotationId, p_price_minor: priceMinor, p_note: note, p_expected_revision: revision }),
    acceptCounter: (quotationId: string, revision: number) => rpc("market_accept_counter", { p_quotation_id: quotationId, p_expected_revision: revision }),
    notices: (inst: string, readUpTo: number | null = null) => rpc<{ unread: number; notices: Notice[] }>("market_notices", { ...at(inst), p_read_up_to: readUpTo }),
    report: (inst: string, from: string, to: string, own: boolean) => rpc<Report>("market_report", { ...at(inst), p_from: from, p_to: to, p_own: own }),
    totals: (businessId: string, from: string, to: string) => rpc<MarketTotals[]>("saas_report", { p_business_id: businessId, p_from: from, p_to: to })
  };
}
export type CommerceClient = ReturnType<typeof createCommerceClient>;
