// Fixture for the proposed commerce migrations: a licensed marketplace with sellers, a provider and buyers, ready to trade.
import { existsSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { ENGINE_FORWARD_MIGRATIONS } from "./engineDb.mjs";
import { HOME_DECOR_CATEGORIES, homeDecorDraft, startSaas } from "./engineSaas.mjs";

export const OD = ["in", "in-state-odisha"], KH = [...OD, "in-state-odisha-district-362"], MH = ["in", "in-state-maharashtra"];
export const COMMERCE_MIGRATIONS = ["20261224150000_engine_checkout_bookings", "20261224151000_engine_after_sales_finance", "20261224160000_engine_automation", "20261224161000_engine_data_ownership", "20261224162000_engine_payments", "20261224163000_engine_forms", "20261224164000_engine_buying_teams", "20261224165000_engine_stock", "20261224166000_engine_policies", "20261224167000_engine_connections", "20261224168000_engine_products_search", "20261224169000_engine_ways_of_selling", "20261224170000_engine_pages_and_collections", "20261224171000_engine_parcels", "20261224172000_engine_licence_billing", "20261224173000_engine_marketplace_import", "20261224174000_engine_help_desk", "20261224175000_engine_listing_media", "20261224176000_engine_places_and_people", "20261224177000_engine_growth", "20261224178000_engine_dropshipping", "20261224179000_engine_sellers_and_trust", "20261224180000_engine_services_and_exchanges", "20261224181000_engine_insight_and_look", "20261224182000_engine_customers_and_advice", "20261224183000_engine_helper_and_messages", "20261224184000_engine_team_counter_and_support", "20261224185000_engine_partners_and_rollout", "20261224186000_engine_rules_and_reminders", "20261224187000_engine_leads_times_and_cases", "20261226001000_engine_india_day", "20261228131500_engine_seller_terms", "20261228142500_engine_seller_consent", "20261228143500_engine_plan_length"];
const sql = (kind, name) => new URL(`../../supabase/${kind}/${name}`, import.meta.url);
/** Does nothing when the shared fixture already applied them. */
export const applyCommerce = async (admin) => { if ((await admin.query("SELECT to_regclass('engine.checkout') r")).rows[0].r) return; for (const m of COMMERCE_MIGRATIONS) if (existsSync(sql("migrations", `${m}.sql`))) await admin.query(readFileSync(sql("migrations", `${m}.sql`), "utf8")); };
export const rollbackSql = (m) => readFileSync(sql("rollbacks", `${m}.rollback.sql`), "utf8");

const features = ["listings", "reverse-marketplace", "participant-plans"];
export async function startCommerce({ apply = true } = {}) {
  const db = await startSaas(apply ? {} : { applyForward: ENGINE_FORWARD_MIGRATIONS.filter((m) => !COMMERCE_MIGRATIONS.includes(m)) });
  if (apply) await applyCommerce(db.admin);
  const voiceup = await db.person("voiceup", { platformAdmin: true }), decor = await db.person("decor", { workspace: true });
  await db.publish(voiceup, "home-decor", homeDecorDraft(), null);
  await voiceup.rpc("voiceup_engine_saas_offer_blueprint", { p_application_key: "home-decor", p_industry: "Home decor", p_categories: HOME_DECOR_CATEGORIES, p_enabled: true });
  const engine = await voiceup.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: { key: "growth", name: "Growth", priceMinor: 100, currency: "INR", interval: "month", trialDays: 14, limits: { marketplaces: null }, features, selfServe: true } });
  const { businessId } = await decor.rpc("voiceup_engine_saas_create_business", { p_input: { blueprint: "home-decor", name: "Home Decor SaaS", slug: "decor-saas", workspaceId: "ws-decor", planId: engine.planId }, p_idempotency_key: "create-business-1" });
  const plan = await decor.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "saas_business", p_issuer_id: businessId, p_input: { key: "full", name: "Full", priceMinor: 499900, currency: "INR", interval: "month", commissionBps: 200, limits: { admins: 2, sellers: 9, providers: 9, listings: 99 }, features } });
  const market = async (name, territory) => {
    const owner = await db.person(`owner-${name}`);
    const m = await decor.rpc("voiceup_engine_saas_provision_marketplace", { p_business_id: businessId, p_input: { name, slug: `decor-${name}`, ownerEmail: owner.email, planId: plan.planId, rights: [{ territory, category: [] }] }, p_idempotency_key: `market-${name}-0001` });
    const [i] = await owner.rpc("voiceup_engine_saas_my_invitations");
    await owner.rpc("voiceup_engine_saas_accept_invitation", { p_invitation_id: i.invitationId });
    const join = async (person, kind, title) => {
      const { membershipId } = (await owner.client.query("SELECT public.voiceup_engine_grant_membership($1, $2, $3, $4) r", [m.installationId, person.accountId, kind === "product" ? "seller" : "provider", []])).rows[0].r;
      await person.rpc("voiceup_engine_market_save_profile", { p_installation_id: m.installationId, p_kind: kind, p_display_name: title });
      return membershipId;
    };
    return { ...m, owner, join, inst: { p_installation_id: m.installationId } };
  };
  const a = await market("a", OD), b = await market("b", MH);
  const names = ["asha", "bina", "nurse", "buyer", "other"];
  const people = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await db.person(n)])));
  const members = { asha: await a.join(people.asha, "product", "Asha Crafts"), bina: await a.join(people.bina, "product", "Bina Lights"), nurse: await a.join(people.nurse, "service", "Nila Fitting") };
  /** Lists and publishes one offering in marketplace a. */
  async function offer(who, over = {}, terms) {
    const save = { kind: "product", title: "Teak chair", description: "", category: ["furniture"], territory: OD, priceMinor: 100000, currency: "INR", stock: 10, ...over };
    if (save.kind === "service") delete save.stock;
    let l = await who.rpc("voiceup_engine_market_save_listing", { ...a.inst, p_listing_id: null, p_input: save, p_expected_revision: null });
    if (terms) l = await who.rpc("voiceup_engine_market_save_offer", { p_listing_id: l.listingId, p_expected_revision: l.revision, p_input: terms });
    l = await a.owner.rpc("voiceup_engine_market_review_listing", { p_listing_id: l.listingId, p_expected_revision: l.revision, p_publish: true, p_note: null });
    assert.equal(l.status, "published");
    return { ...l, id: l.listingId };
  }
  const orderOf = async (who, orderId) => (await who.rpc("voiceup_engine_market_orders", a.inst)).find((o) => o.orderId === orderId);
  const step = async (who, orderId, status) => who.rpc("voiceup_engine_market_update_order", { p_order_id: orderId, p_status: status, p_expected_revision: (await orderOf(who, orderId)).revision });
  const stock = async (id) => (await db.admin.query("SELECT stock FROM engine.listing WHERE listing_id = $1", [id])).rows[0].stock;
  return { ...db, voiceup, decor, businessId, a, b, ...people, members, offer, orderOf, step, stock };
}
export const CONTACT = { name: "Meera Das", phone: "+91 98765 43210", line1: "12 Temple Road", city: "Bhubaneswar", postcode: "751001" };
