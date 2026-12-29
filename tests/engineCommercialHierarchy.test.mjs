// Commercial hierarchy on NATIVE PostgreSQL (opt-in via NATIVE_PG_DIR): the Home Decor scenario of the 24 Dec 2026
// mandate (sections 6 and 22). Every call is made as a signed-in person through the public functions the browser uses.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeSkip } from "./support/nativePg.mjs";
import { HOME_DECOR_CATEGORIES, homeDecorDraft, rejects, startSaas } from "./support/engineSaas.mjs";
import { answerOffer } from "./support/engineOffers.mjs";

const all = { territory: [], category: [] };
const right = (territory, category = [], exclusive = false) => ({ territory, category, ...(exclusive ? { exclusive } : {}) });
const enginePlan = { key: "growth", name: "Growth", priceMinor: 2500000, currency: "INR", interval: "month", trialDays: 14, limits: { marketplaces: 8 },
  features: ["listings", "reverse-marketplace", "participant-plans"], selfServe: true };
const regional = { key: "regional", name: "Regional", priceMinor: 499900, currency: "INR", interval: "month", graceDays: 7,
  limits: { admins: 2, sellers: 2, providers: 1, listings: 50 }, features: ["listings", "participant-plans"], exclusiveAllowed: true };

test("Home Decor SaaS: one release, many independently owned marketplaces", { skip: nativeSkip, timeout: 170000 }, async (t) => {
  const db = await startSaas();
  try {
    const voiceup = await db.person("voiceup", { platformAdmin: true });
    const decor = await db.person("decor", { workspace: true });
    const rival = await db.person("rival", { workspace: true });
    const owners = {};
    for (const k of ["a", "b", "c", "d", "e", "f"]) owners[k] = await db.person(`owner-${k}`);
    await db.publish(voiceup, "home-decor", homeDecorDraft(), null);
    let plan, business, planRow;
    const create = (who, extra = {}, key = "create-business-1") => who.rpc("voiceup_engine_saas_create_business", { p_input: { blueprint: "home-decor", name: "Home Decor SaaS",
      slug: `${who.email.split("@")[0]}-saas`, workspaceId: `ws-${who.email.split("@")[0]}`, planId: plan.planId, ...extra }, p_idempotency_key: key });
    const provision = (who, b, name, rights, extra = {}) => who.rpc("voiceup_engine_saas_provision_marketplace", { p_business_id: b, p_input: { name: `Marketplace ${name}`,
      slug: `decor-${name}`, ownerEmail: `owner-${name}@example.test`, planId: planRow.planId, rights, ...extra }, p_idempotency_key: `market-${name}-0001` });
    const consoleOf = (who, b) => who.rpc("voiceup_engine_saas_console", { p_business_id: b });
    const licence = async (inst) => (await consoleOf(decor, business.businessId)).marketplaces.find((m) => m.installationId === inst);
    const change = (who, sub, action, input = {}) => who.rpc("voiceup_engine_commercial_change", { p_subscription_id: sub.subscriptionId, p_action: action, p_input: input, p_expected_version: sub.version });

    await t.test("only VoiceUp offers blueprints and Engine plans; a customer starts its own business without VoiceUp staff", async () => {
      await rejects(decor.rpc("voiceup_engine_saas_offer_blueprint", { p_application_key: "home-decor", p_industry: "Home decor", p_categories: HOME_DECOR_CATEGORIES, p_enabled: true }), 403, "application_admin_required");
      await voiceup.rpc("voiceup_engine_saas_offer_blueprint", { p_application_key: "home-decor", p_industry: "Home decor", p_categories: HOME_DECOR_CATEGORIES, p_enabled: true });
      await rejects(decor.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: enginePlan }), 404, "issuer_not_found");
      await rejects(voiceup.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: { ...enginePlan, features: ["teleportation"] } }), 400, "invalid_features");
      plan = await voiceup.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: enginePlan });
      const catalogue = await decor.rpc("voiceup_engine_saas_catalogue");
      assert.equal(catalogue.blueprints[0].blueprint, "home-decor");
      assert.equal(catalogue.plans.length, 1);
      await rejects(create(decor, { workspaceId: "ws-rival" }), 403, "workspace_admin_required");
      business = await create(decor);
      assert.equal(business.state, "trial");
      assert.deepEqual(await create(decor), { businessId: business.businessId, slug: "decor-saas", replayed: true });
      await rejects(create(decor, { name: "Other" }), 409, "idempotency_key_reused");
      const second = await create(decor, { slug: "decor-two" }, "create-business-2");
      assert.equal(second.state, "pending", "one free trial per workspace; the next waits for VoiceUp");
      planRow = { planId: plan.planId };
      await rejects(provision(decor, second.businessId, "x", [all]), 403, "engine_licence_inactive");
    });

    const inst = {};
    await t.test("six marketplaces A to F from the same release, with territory and category rights", async () => {
      planRow = await decor.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "saas_business", p_issuer_id: business.businessId, p_input: regional });
      const rights = { a: [right(["in", "in-state-odisha"])], b: [right(["in", "in-state-maharashtra"])], c: [right(["in"], ["furniture"])], d: [right(["in"], ["lighting"]), right(["in"], ["furnishings"])],
        e: ["in-state-odisha", "in-state-west-bengal", "in-state-bihar", "in-state-jharkhand"].flatMap((s) => [right(["in", s], ["furniture"]), right(["in", s], ["handicrafts"])]), f: [all] };
      for (const [k, r] of Object.entries(rights)) {
        const made = await provision(decor, business.businessId, k, r, { branding: { color: k === "a" ? "#a63d2f" : "#224466" } });
        assert.equal(made.status, "active");
        inst[k] = made.installationId;
        const [invitation] = await owners[k].rpc("voiceup_engine_saas_my_invitations");
        assert.equal(invitation.marketplace, `Marketplace ${k}`);
        assert.equal((await owners[k].rpc("voiceup_engine_saas_accept_invitation", { p_invitation_id: invitation.invitationId })).installationId, made.installationId);
      }
      const view = await consoleOf(decor, business.businessId);
      assert.equal(view.marketplaces.length, 6);
      assert.deepEqual([...new Set(view.marketplaces.map((m) => m.release))], [1], "one shared release");
      assert.deepEqual(view.contracted, [{ currency: "INR", monthlyMinor: 6 * 499900, agreements: 6 }]);
      const versions = await db.admin.query("SELECT count(*)::int n FROM engine.application_version");
      assert.equal(versions.rows[0].n, 1, "nothing was developed or copied per marketplace");
      assert.equal((await provision(decor, business.businessId, "a", rights.a, { branding: { color: "#a63d2f" } })).replayed, true);
      await rejects(provision(decor, business.businessId, "a", rights.b), 409, "idempotency_key_reused");
    });

    await t.test("independent branding at the public address", async () => {
      const a = await owners.a.rpc("voiceup_engine_runtime", { p_slug: "decor-a" });
      const b = await owners.b.rpc("voiceup_engine_runtime", { p_slug: "decor-b" });
      assert.deepEqual(a.marketplace, { name: "Marketplace a", branding: { color: "#a63d2f" } });
      assert.equal(b.marketplace.name, "Marketplace b");
      assert.notEqual(a.etag, b.etag);
    });

    await t.test("the SaaS owner sells access but cannot enter or take over an owned marketplace; no cross-tenant reads or writes", async () => {
      assert.equal(await decor.rpc("voiceup_engine_can", { p_installation_id: inst.a, p_action: "engine.members.read" }), false);
      await rejects(decor.rpc("voiceup_engine_list_members", { p_installation_id: inst.a }), 404, "installation_not_found");
      await rejects(decor.rpc("voiceup_engine_saas_invite_owner", { p_installation_id: inst.a, p_email: "decor@example.test" }), 409, "marketplace_already_owned");
      await rejects(owners.b.rpc("voiceup_engine_marketplace_licence", { p_installation_id: inst.a }), 404, "marketplace_not_found");
      await rejects(owners.b.rpc("voiceup_engine_list_members", { p_installation_id: inst.a }), 404, "installation_not_found");
      await rejects(owners.b.rpc("voiceup_engine_grant_membership", { p_installation_id: inst.a, p_account_id: owners.b.accountId, p_role_key: "installation-admin" }), 404, "installation_not_found");
      for (const who of [rival, owners.a, voiceup]) await rejects(consoleOf(who, business.businessId), 404, "business_not_found");
      await rejects(provision(rival, business.businessId, "z", [all]), 404, "business_not_found");
      await rejects(provision(owners.a, business.businessId, "z", [all]), 404, "business_not_found");
      const mine = await licence(inst.a);
      await rejects(change(owners.a, mine.licence, "renew"), 404, "agreement_not_found");
      await rejects(owners.a.rpc("voiceup_engine_saas_set_rights", { p_installation_id: inst.a, p_rights: [all], p_expected_version: 1, p_reason: "more" }), 404, "marketplace_not_found");
      assert.equal((await owners.a.rpc("voiceup_engine_marketplace_licence", { p_installation_id: inst.a })).rights.length, 1);
      for (const table of ["saas_business", "commercial_plan", "commercial_subscription", "licence_grant", "commercial_invitation"]) {
        await assert.rejects(decor.client.query(`SELECT * FROM engine.${table}`), /permission denied/);
      }
    });

    await t.test("invitations belong to the invited, verified address only", async () => {
      await rejects(owners.b.rpc("voiceup_engine_saas_accept_invitation", { p_invitation_id: "00000000-0000-4000-8000-00000000abcd" }), 404, "invitation_not_found");
      await decor.rpc("voiceup_engine_saas_invite_staff", { p_business_id: business.businessId, p_email: "Rival@Example.test", p_role: "support" });
      await db.admin.query("UPDATE auth.users SET email_confirmed_at = null WHERE id = $1", [rival.id]);
      assert.deepEqual(await rival.rpc("voiceup_engine_saas_my_invitations"), [], "an unverified address proves nothing");
      await db.admin.query("UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1", [rival.id]);
      const [i] = await rival.rpc("voiceup_engine_saas_my_invitations");
      await rejects(owners.a.rpc("voiceup_engine_saas_accept_invitation", { p_invitation_id: i.invitationId }), 404, "invitation_not_found");
      await rival.rpc("voiceup_engine_saas_accept_invitation", { p_invitation_id: i.invitationId });
      assert.equal((await consoleOf(rival, business.businessId)).business.role, "support");
      await rejects(provision(rival, business.businessId, "z", [all]), 404, "business_not_found");
      await rejects(change(rival, (await licence(inst.a)).licence, "cancel", { reason: "x" }), 404, "agreement_not_found");
      await decor.rpc("voiceup_engine_saas_remove_staff", { p_business_id: business.businessId, p_account_id: rival.accountId });
      await rejects(consoleOf(rival, business.businessId), 404, "business_not_found");
    });

    await t.test("only the owner sees the team, and an invitation can be withdrawn before it is used", async () => {
      const invite = (email, role) => decor.rpc("voiceup_engine_saas_invite_staff", { p_business_id: business.businessId, p_email: email, p_role: role });
      const { invitationId } = await invite("rival@example.test", "admin");
      const team = (await consoleOf(decor, business.businessId)).team;
      assert.deepEqual(team.map((m) => [m.role, m.status, m.email]), [["owner", "active", "decor@example.test"], ["admin", "invited", "rival@example.test"]]);
      const withdraw = (who) => who.rpc("voiceup_engine_saas_withdraw_invitation", { p_invitation_id: invitationId });
      await rejects(withdraw(rival), 404, "invitation_not_found");
      await withdraw(decor);
      await rejects(withdraw(decor), 422, "invitation_not_pending");
      assert.deepEqual(await rival.rpc("voiceup_engine_saas_my_invitations"), []);
      await rejects(rival.rpc("voiceup_engine_saas_accept_invitation", { p_invitation_id: invitationId }), 404, "invitation_not_found");
      // An administrator manages marketplaces but neither sees nor changes the team.
      await invite("rival@example.test", "admin");
      const [again] = await rival.rpc("voiceup_engine_saas_my_invitations");
      await rival.rpc("voiceup_engine_saas_accept_invitation", { p_invitation_id: again.invitationId });
      assert.equal((await consoleOf(rival, business.businessId)).team, null);
      await rejects(rival.rpc("voiceup_engine_saas_invite_staff", { p_business_id: business.businessId, p_email: "x@example.test", p_role: "admin" }), 404, "business_not_found");
      await decor.rpc("voiceup_engine_saas_remove_staff", { p_business_id: business.businessId, p_account_id: rival.accountId });
    });

    await t.test("territory choices come from the shared geography: canonical nodes, and the same state ids where no dataset is loaded", async () => {
      const list = (parent) => decor.rpc("voiceup_engine_territories", { p_parent: parent });
      assert.deepEqual((await list(null)).map((x) => x.id), ["in"]);
      const { createIndiaAdministrativeDataset } = await import("../src/businessOs/geography/IndiaAdministrativeHierarchy.ts");
      const states = createIndiaAdministrativeDataset({ datasetVersion: "t", generatedAt: "2026-12-24" }).nodes.filter((n) => n.level === "state").map((n) => [n.id, n.name]);
      assert.deepEqual((await list("in")).map((x) => [x.id, x.name]).sort(), states.sort());
      assert.deepEqual((await list("in-state-odisha")).map((x) => x.name), ["Khordha"]);
      assert.deepEqual(await list("in-state-maharashtra"), []);
    });

    await t.test("rights: real territories and offered categories only; exclusive rights never collide", async () => {
      const set = async (k, rights, version) => decor.rpc("voiceup_engine_saas_set_rights", { p_installation_id: inst[k], p_rights: rights, p_expected_version: version ?? (await licence(inst[k])).licence.version, p_reason: "test" });
      await rejects(set("a", [right(["in", "in-atlantis"])]), 422, "territory_not_recognised");
      await rejects(set("a", [right(["in", "in-state-odisha-district-362", "in-state-odisha"])]), 422, "territory_not_recognised");
      await rejects(set("a", [right(["in"], ["weapons"])]), 422, "category_not_offered");
      const conflict = await rejects(set("a", [right(["in", "in-state-odisha"], [], true)]), 409, "exclusive_rights_conflict");
      assert.match(conflict.detail, /Marketplace [cdef]/);
      // Free Odisha furniture everywhere else, then sell it exclusively.
      for (const [k, r] of [["c", [right(["in", "in-state-maharashtra"], ["furniture"])]], ["e", [right(["in", "in-state-west-bengal"], ["handicrafts"])]], ["f", [right(["us"])]]]) await set(k, r);
      await set("a", [right(["in", "in-state-odisha"], ["furniture"], true), right(["in", "in-state-odisha"], ["lighting"])]);
      await rejects(set("b", [right(["in", "in-state-odisha", "in-state-odisha-district-362"], ["furniture", "sofas"])]), 409, "exclusive_rights_conflict");
      await rejects(set("b", [all]), 409, "exclusive_rights_conflict");
      await set("b", [right(["in", "in-state-odisha"], ["handicrafts"]), right(["in", "in-state-maharashtra"])]);
      await rejects(set("b", [all], 1), 409, "licence_version_conflict");
      const history = await db.admin.query("SELECT count(*)::int n FROM engine.licence_grant WHERE status = 'revoked'");
      assert.ok(history.rows[0].n > 0, "earlier rights stay on record");
    });

    await t.test("an expired exclusive right can be sold on, and then cannot be renewed over the new holder", async () => {
      const a = (await licence(inst.a)).licence;
      await db.admin.query("UPDATE engine.commercial_subscription SET period_end = now() - interval '30 days' WHERE subscription_id = $1", [a.subscriptionId]);
      assert.equal((await licence(inst.a)).licence.state, "expired");
      const c = (await licence(inst.c)).licence;
      await decor.rpc("voiceup_engine_saas_set_rights", { p_installation_id: inst.c, p_rights: [right(["in", "in-state-odisha"], ["furniture"], true)], p_expected_version: c.version, p_reason: "resold" });
      await rejects(change(decor, a, "renew"), 409, "exclusive_rights_conflict");
      const c2 = (await licence(inst.c)).licence;
      await decor.rpc("voiceup_engine_saas_set_rights", { p_installation_id: inst.c, p_rights: [right(["in", "in-state-maharashtra"], ["furniture"])], p_expected_version: c2.version, p_reason: "returned" });
      assert.equal((await change(decor, a, "renew", { periods: 2, reference: "UTR-1" })).state, "active");
    });

    await t.test("quantity limit holds under concurrent provisioning, with idempotent retries", async () => {
      const second = await db.as("authenticated", decor.id);
      const input = (k) => [business.businessId, JSON.stringify({ name: k, slug: `decor-${k}`, ownerEmail: `${k}@example.test`, planId: planRow.planId, rights: [right(["fr"])] }), `market-${k}-0001`];
      const sql = "SELECT public.voiceup_engine_saas_provision_marketplace($1, $2, $3) r";
      const same = await Promise.all([decor.client.query(sql, input("g")), second.query(sql, input("g"))]);
      assert.equal(same[0].rows[0].r.installationId, same[1].rows[0].r.installationId, "a double click makes one marketplace");
      const race = await Promise.allSettled([decor.client.query(sql, input("h")), second.query(sql, input("i"))]);
      assert.deepEqual(race.map((r) => r.status).sort(), ["fulfilled", "rejected"], "8 of 8: only one of two fits");
      assert.equal(race.find((r) => r.status === "rejected").reason.message, "plan_limit_reached");
      const view = await consoleOf(decor, business.businessId);
      assert.equal(view.marketplaces.length, 8);
      await change(voiceup, view.licence, "add_ons", { addOns: { marketplaces: 1 } });
      const extra = await decor.client.query(sql, input("j"));
      assert.equal(extra.rows[0].r.status, "active", "an additional marketplace was purchased");
    });

    const people = [];
    await t.test("seller seats follow the plan; upgrades raise them; downgrades keep existing records", async () => {
      for (let i = 0; i < 4; i += 1) people.push(await db.person(`seller-${i}`));
      const grant = (p, client = owners.a) => client.rpc("voiceup_engine_grant_membership", { p_installation_id: inst.a, p_account_id: p.accountId, p_role_key: "seller" });
      await grant(people[0]);
      const second = await db.as("authenticated", owners.a.id);
      const race = await Promise.allSettled([grant(people[1]), second.query("SELECT public.voiceup_engine_grant_membership($1, $2, 'seller') r", [inst.a, people[2].accountId])]);
      assert.deepEqual(race.map((r) => r.status).sort(), ["fulfilled", "rejected"], "the last seat is given once");
      const big = await decor.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "saas_business", p_issuer_id: business.businessId, p_input: { ...regional, key: "national", name: "National", priceMinor: 1499900, limits: { admins: null, sellers: null, providers: 5, listings: null }, features: ["listings", "reverse-marketplace", "participant-plans"] } });
      let l = await change(decor, (await licence(inst.a)).licence, "change_plan", { planId: big.planId });
      await grant(people[3]);
      l = await change(decor, l, "change_plan", { planId: planRow.planId });
      assert.equal((await licence(inst.a)).usage.sellers, 3, "a downgrade removes nobody");
      await rejects(grant(await db.person("seller-late")), 403, "plan_limit_reached");
      await change(decor, l, "change_plan", { planId: big.planId });
    });

    await t.test("marketplace owners sell participant plans inside their own rights only", async () => {
      const members = await owners.a.rpc("voiceup_engine_list_members", { p_installation_id: inst.a });
      const seller = members.find((m) => m.role === "seller");
      const sellerPlan = await owners.a.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "marketplace", p_issuer_id: inst.a, p_input: { key: "starter", name: "Starter seller", priceMinor: 9900, currency: "INR", interval: "month", limits: { listings: 1 } } });
      const subscribe = (who, rights) => who.rpc("voiceup_engine_commercial_subscribe_participant", { p_installation_id: inst.a, p_membership_id: seller.membershipId, p_plan_id: sellerPlan.planId, p_rights: rights, p_start: "active" });
      await rejects(subscribe(owners.b, [right(["in", "in-state-odisha"], ["lighting"])]), 404, "marketplace_not_found");
      await rejects(subscribe(decor, [right(["in", "in-state-odisha"], ["lighting"])]), 404, "marketplace_not_found");
      await rejects(subscribe(owners.a, [right(["in", "in-state-maharashtra"], ["lighting"])]), 403, "outside_marketplace_rights");
      await rejects(subscribe(owners.a, [right(["in", "in-state-odisha"])]), 403, "outside_marketplace_rights");
      await subscribe(owners.a, [right(["in", "in-state-odisha", "in-state-odisha-district-362"], ["lighting"])]);
      await answerOffer(people[(await Promise.all(people.map(async (p) => (await p.rpc("voiceup_engine_seller_offers", { p_installation_id: inst.a })).length))).indexOf(1)], inst.a);
      await rejects(subscribe(owners.a, [right(["in", "in-state-odisha"], ["lighting"])]), 409, "participant_already_subscribed");
      const covers = async (territory, category) => (await db.admin.query("SELECT engine.participant_covers($1, $2, $3, $4) r", [inst.a, seller.membershipId, territory, category])).rows[0].r;
      assert.equal(await covers(["in", "in-state-odisha", "in-state-odisha-district-362"], ["lighting"]), true);
      assert.equal(await covers(["in", "in-state-odisha"], ["lighting"]), false);
      assert.equal(await covers(["in", "in-state-odisha", "in-state-odisha-district-362"], ["furniture"]), false);
    });

    await t.test("suspension, expiry and reactivation act at once at every level and lose nothing", async () => {
      const runtime = () => owners.a.rpc("voiceup_engine_runtime", { p_slug: "decor-a" });
      let l = await change(decor, (await licence(inst.a)).licence, "suspend", { reason: "unpaid" });
      await rejects(runtime(), 503, "installation_unavailable");
      await owners.b.rpc("voiceup_engine_runtime", { p_slug: "decor-b" }); // others are unaffected
      await rejects(owners.a.rpc("voiceup_engine_set_installation_status", { p_installation_id: inst.a, p_status: "active", p_expected_status: "suspended", p_reason: "self" }), 409, "installation_status_conflict");
      assert.equal((await owners.a.rpc("voiceup_engine_marketplace_licence", { p_installation_id: inst.a })).live, false, "the owner can still see why");
      l = await change(decor, l, "reactivate", { reason: "paid" });
      assert.equal((await runtime()).slug, "decor-a");
      await db.admin.query("UPDATE engine.commercial_subscription SET period_end = now() - interval '3 days' WHERE subscription_id = $1", [l.subscriptionId]);
      assert.equal((await licence(inst.a)).licence.state, "grace");
      await runtime();
      // The Engine licence of the SaaS business lapses: nothing below trades, nothing new is sold, nothing is deleted.
      const engine = (await consoleOf(decor, business.businessId)).licence;
      await db.admin.query("UPDATE engine.commercial_subscription SET period_end = now() - interval '1 day' WHERE subscription_id = $1", [engine.subscriptionId]);
      for (const k of ["a", "b"]) await rejects(owners[k].rpc("voiceup_engine_runtime", { p_slug: `decor-${k}` }), 503, "installation_unavailable");
      await rejects(change(decor, l, "renew"), 403, "issuer_licence_inactive");
      await rejects(change(decor, engine, "activate"), 404, "agreement_not_found");
      const engineNow = (await consoleOf(decor, business.businessId)).licence;
      assert.equal((await change(voiceup, engineNow, "activate", { reference: "INV-1" })).state, "active");
      assert.equal((await runtime()).slug, "decor-a");
      assert.equal((await licence(inst.a)).usage.sellers, 3);
      const cancelled = await change(decor, (await licence(inst.f)).licence, "cancel", { reason: "closed" });
      assert.equal(cancelled.state, "cancelled");
      await rejects(change(decor, cancelled, "renew"), 422, "licence_cancelled");
      const relicense = (k) => decor.rpc("voiceup_engine_saas_relicense_marketplace", { p_installation_id: inst[k], p_plan_id: planRow.planId, p_rights: [right(["us"])] });
      await rejects(relicense("a"), 409, "marketplace_already_licensed");
      await relicense("f");
      assert.equal((await owners.f.rpc("voiceup_engine_runtime", { p_slug: "decor-f" })).marketplace.name, "Marketplace f", "same owner, same marketplace");
    });

    await t.test("one shared upgrade and rollback for every marketplace; roles and data stay", async () => {
      await db.publish(voiceup, "home-decor", homeDecorDraft(["Teak sofa", "Brass lamp", "Cane chair"]), 1);
      const move = (who, version, expected) => who.rpc("voiceup_engine_saas_set_release", { p_business_id: business.businessId, p_version: version, p_expected_version: expected, p_reason: "new catalogue" });
      await rejects(move(owners.a, 2, 1), 404, "business_not_found");
      const up = await move(decor, 2, 1);
      assert.deepEqual({ release: up.release, skipped: up.skipped }, { release: 2, skipped: 0 });
      assert.equal(up.moved, 9);
      assert.equal((await owners.b.rpc("voiceup_engine_runtime", { p_slug: "decor-b" })).version, 2);
      await rejects(move(decor, 1, 1), 409, "active_version_conflict");
      await move(decor, 1, 2);
      assert.equal((await owners.b.rpc("voiceup_engine_runtime", { p_slug: "decor-b" })).version, 1);
      assert.equal((await owners.a.rpc("voiceup_engine_list_members", { p_installation_id: inst.a })).length, 4);
    });

    await t.test("a second Engine customer is a separate world, and plan terms and history cannot be rewritten", async () => {
      const other = await create(rival);
      assert.equal(other.state, "trial");
      assert.deepEqual((await consoleOf(rival, other.businessId)).marketplaces, []);
      await rejects(provision(rival, other.businessId, "q", [all]), 404, "plan_not_found"); // decor's plan
      await assert.rejects(db.admin.query("UPDATE engine.commercial_plan SET price_minor = 1"), /immutable/);
      await assert.rejects(db.admin.query("DELETE FROM engine.commercial_event"), /append|immutable/i);
      const events = await db.admin.query("SELECT count(*)::int n, count(actor)::int a FROM engine.commercial_event");
      assert.ok(events.rows[0].n > 25 && events.rows[0].n === events.rows[0].a, "every commercial change names who made it");
      const anon = await db.as("anon");
      await assert.rejects(anon.query("SELECT public.voiceup_engine_saas_catalogue()"), /permission denied/);
    });
  } finally { await db.stop(); }
});

test("rollback restores the earlier runtime and refuses while businesses exist", { skip: nativeSkip, timeout: 120000 }, async () => {
  const rollback = (name) => readFileSync(new URL(`../supabase/rollbacks/${name}.rollback.sql`, import.meta.url), "utf8");
  const sql = rollback("20261224090000_engine_commercial_hierarchy");
  const db = await startSaas();
  try {
    const def = async () => (await db.admin.query("SELECT pg_get_functiondef('public.voiceup_engine_runtime(text,text)'::regprocedure) d")).rows[0].d;
    assert.match(await def(), /marketplace_live/);
    for (const later of ["20261228143500_engine_plan_length", "20261228142500_engine_seller_consent", "20261224187000_engine_leads_times_and_cases", "20261224186000_engine_rules_and_reminders", "20261224185000_engine_partners_and_rollout", "20261224184000_engine_team_counter_and_support", "20261224183000_engine_helper_and_messages", "20261224182000_engine_customers_and_advice", "20261224181000_engine_insight_and_look", "20261224180000_engine_services_and_exchanges", "20261224179000_engine_sellers_and_trust", "20261224178000_engine_dropshipping", "20261224177000_engine_growth", "20261224176000_engine_places_and_people", "20261224175000_engine_listing_media", "20261224174000_engine_help_desk", "20261224173000_engine_marketplace_import", "20261224172000_engine_licence_billing", "20261224171000_engine_parcels", "20261224170000_engine_pages_and_collections", "20261224169000_engine_ways_of_selling", "20261224168000_engine_products_search", "20261224167000_engine_connections", "20261224166000_engine_policies", "20261224165000_engine_stock", "20261224164000_engine_buying_teams", "20261224163000_engine_forms", "20261224162000_engine_payments", "20261224161000_engine_data_ownership", "20261224160000_engine_automation", "20261224151000_engine_after_sales_finance", "20261224150000_engine_checkout_bookings", "20261224093000_engine_marketplace_operations"]) await db.admin.query(rollback(later));
    await db.admin.query(sql);
    assert.doesNotMatch(await def(), /marketplace_live/);
    const left = await db.admin.query(`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.proname LIKE 'voiceup\\_engine\\_saas\\_%' OR p.proname LIKE 'voiceup\\_engine\\_market\\_%'
      OR (n.nspname = 'engine' AND p.proname IN ('covers', 'marketplace_live', 'enforce_seats', 'subscription_json', 'start_subscription', 'plan_json'))`);
    assert.equal(left.rows[0].n, 0);
    await db.admin.query(db.migration("20261224090000_engine_commercial_hierarchy"));
    const v = await db.person("voiceup", { platformAdmin: true });
    const c = await db.person("c", { workspace: true });
    await db.publish(v, "home-decor", homeDecorDraft(), null);
    await v.rpc("voiceup_engine_saas_offer_blueprint", { p_application_key: "home-decor", p_industry: "Home decor", p_categories: HOME_DECOR_CATEGORIES, p_enabled: true });
    const plan = await v.rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: enginePlan });
    await c.rpc("voiceup_engine_saas_create_business", { p_input: { blueprint: "home-decor", name: "C", slug: "c-saas", workspaceId: "ws-c", planId: plan.planId }, p_idempotency_key: "create-c-001" });
    await assert.rejects(db.admin.query(sql), /rollback refused/);
  } finally { await db.stop(); }
});
