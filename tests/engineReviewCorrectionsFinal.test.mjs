// Final review corrections (22 Dec 2026): ENG-IR-011 legacy idempotency, ENG-IR-012 portal compatibility, ENG-IR-013
// publication of an earlier configuration, and the effective database functions after all migrations.
// Native PostgreSQL (NATIVE_PG_DIR).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dispatchCommand, toEngineError } from "../src/engine/platform/commands.ts";
import { nativeSkip } from "./support/nativePg.mjs";
import { ENGINE_FORWARD_MIGRATIONS, startEngineDb } from "./support/engineDb.mjs";

const FINAL = "20261222130000_engine_final_corrections";
const ARRAY_PARAMS = new Set(["p_scope_path", "p_offerings"]);
const rpcVia = (client) => async (name, args) => {
  const keys = Object.keys(args);
  const values = keys.map((k) => (args[k] !== null && typeof args[k] === "object" && !ARRAY_PARAMS.has(k)) ? JSON.stringify(args[k]) : args[k]);
  return (await client.query(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) AS r`, values)).rows[0].r;
};
const fails = (status, code) => (e) => {
  const x = toEngineError(e);
  assert.equal(`${x.status} ${x.code}`, `${status} ${code}`, `${e.code} ${e.message} ${e.detail ?? ""}`);
  return true;
};
const KEY = "bazaar";
const dna = ({ title = "Item", roles, extra = [] } = {}) => ({
  schemaVersion: "engine.config/v1", key: KEY, applicationType: "hybrid", defaultLocale: "en",
  locales: { en: { "catalog.title": "Catalogue", role: "Role" } },
  capabilities: ["catalog.preview@1.0.0", ...extra].map((key) => ({ key, configuration: {} })), services: [],
  pages: [{ slug: "home", titleKey: "catalog.title", components: [{ key: "catalog.cards@1.0.0", labelKey: "catalog.title", props: { columns: 2, sampleTitles: [title] } }] }],
  ...(roles ? { access: { roles: Object.entries(roles).map(([key, permissions]) => ({ key, labelKey: "role", permissions })) } } : {})
});

async function world(applyForward, names = []) {
  const db = await startEngineDb({ applyForward });
  const people = {}, as = {};
  for (const name of ["owner", "ownerB", ...names]) {
    people[name] = await db.user(`${name}@final.test`);
    as[name] = rpcVia(await db.as("authenticated", people[name].id));
  }
  await db.workspace("ws-a", [people.owner]);
  await db.workspace("ws-b", [people.ownerB]);
  for (const who of ["owner", "ownerB"]) await db.applicationAdmin(people[who], KEY);
  const svc = rpcVia(await db.as("service_role"));
  // The same entry point as the Edge Function: dispatchCommand with a service client and the caller's own client.
  const ctx = (who) => ({ actor: people[who].id, serviceRpc: svc, userRpc: as[who] });
  const command = (who, action, input) => dispatchCommand(ctx(who), { action, input });
  await command("owner", "create_application", { applicationKey: KEY, name: "Bazaar" });
  let revision = null;
  const save = async (config) => {
    const d = await command("owner", "save_draft", { applicationKey: KEY, expectedRevision: revision, dna: config });
    assert.deepEqual(d.issues, []);
    revision = d.revision;
    return { applicationKey: KEY, expectedDraftRevision: d.revision, previewSha256: d.sha256 };
  };
  const publish = async (config) => command("owner", "publish_version", await save(config));
  const provision = (who, { version = 1, workspace = "ws-a", slug = "bazaar-a", key = "key-bazaar-0001" } = {}) =>
    as[who]("voiceup_engine_provision_installation", { p_application_key: KEY, p_version: version, p_workspace_id: workspace, p_slug: slug,
      p_release_class: "preview", p_idempotency_key: key });
  const activate = async (id, version, expected, reason) => {
    const impact = await as.owner("voiceup_engine_upgrade_impact", { p_installation_id: id, p_version: version });
    const args = { p_installation_id: id, p_version: version, p_expected_version: expected, p_reason: reason };
    if (impact.breaking) {
      await assert.rejects(as.owner("voiceup_engine_set_active_version", args), (e) => toEngineError(e).status === 409, "breaking move needs the acknowledgement");
      args.p_acknowledgement = impact.acknowledgement;
    }
    return { ...(await as.owner("voiceup_engine_set_active_version", args)), breaking: impact.breaking };
  };
  const one = async (sql, args = []) => (await db.admin.query(sql, args)).rows[0]?.x;
  return { db, people, as, command, save, publish, provision, activate, one, migrateFrom: async (from) => {
    for (const m of ENGINE_FORWARD_MIGRATIONS.filter((x) => x >= from)) await db.admin.query(db.migration(m)); } };
}

// ---------------------------------------------------------------- ENG-IR-011

test("ENG-IR-011: legacy keys replay only their recorded original version; unknown or contradictory history fails closed", { skip: nativeSkip, timeout: 150000 }, async () => {
  const w = await world(ENGINE_FORWARD_MIGRATIONS.filter((m) => m < "20261222030000"));
  const { db, people, provision, one } = w;
  try {
    await w.publish(dna({ title: "One" })); await w.publish(dna({ title: "Two" }));
    const known = await provision("owner");
    await w.activate(known.installationId, 2, 1, "upgrade");
    // Historical installations without a provisioning run. Evidence differs per case.
    const legacy = async (slug, { event, audit } = {}) => {
      const id = await one(`INSERT INTO engine.installation (application_id, workspace_id, slug, release_class, creation_idempotency_key, created_by)
        SELECT application_id, 'ws-a', $1, 'preview', 'key-' || $1, $2 FROM engine.application RETURNING installation_id x`, [slug, people.owner.id]);
      if (event) {
        await db.admin.query("INSERT INTO engine.membership (installation_id, account_id, role_key, granted_by) VALUES ($1, $2, 'installation-admin', $3)", [id, people.owner.accountId, people.owner.id]);
        // The schema refuses activation without a passed run; only the original provisioning run is missing here.
        await db.admin.query("INSERT INTO engine.provisioning_run (installation_id, purpose, version, release_class, status, requested_by, finished_at) VALUES ($1, 'activate', $2, 'preview', 'passed', $3, now())", [id, event, people.owner.id]);
        await db.admin.query("UPDATE engine.installation SET status = 'active', active_version = $2 WHERE installation_id = $1", [id, event]);
        await db.admin.query("INSERT INTO engine.deployment_event (installation_id, from_status, to_status, from_version, to_version, reason, actor) VALUES ($1, 'provisioning', 'active', null, $2, 'provisioned', $3)", [id, event, people.owner.id]);
      }
      if (audit) await db.admin.query("INSERT INTO engine.audit_event (installation_id, actor, action, subject, detail) VALUES ($1, $2, 'installation.provisioned', $3, $4)", [id, people.owner.id, slug, { version: audit }]);
      return { id, call: (version, over = {}) => provision("owner", { version, slug, key: `key-${slug}`, ...over }) };
    };
    const unknown = await legacy("old-unknown");
    const byEvent = await legacy("old-event", { event: 1 });
    const byAudit = await legacy("old-audit", { audit: 2 });
    const conflicting = await legacy("old-conflict", { event: 1, audit: 2 });

    // Reproduced on the reviewed migrations: any requested version is replayed.
    for (const m of ENGINE_FORWARD_MIGRATIONS.filter((x) => x >= "20261222030000" && x < FINAL)) await db.admin.query(db.migration(m));
    assert.deepEqual([(await unknown.call(1)).replayed, (await unknown.call(2)).replayed], [true, true], "defect reproduced");
    const state = () => one("SELECT jsonb_build_array((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.installation_id) FROM engine.installation i), (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.idempotency_key) FROM engine.provisioning_request q)) x");
    const before = await state();
    await db.admin.query(db.migration(FINAL));
    assert.deepEqual(await state(), before, "installations and stored requests untouched");

    // Ambiguous: refused for every version, with the installation named for the authorized caller.
    for (const v of [1, 2, 99]) await assert.rejects(unknown.call(v), (e) => fails(409, "idempotency_version_unknown")(e) && e.detail.includes(unknown.id));
    for (const v of [1, 2]) await assert.rejects(conflicting.call(v), fails(409, "idempotency_version_unknown"), "contradictory evidence is not a version");
    await assert.rejects(unknown.call(1, { slug: "other-slug" }), fails(409, "idempotency_key_reused"));
    // Recovered from the activation event, or from the audit trail.
    const replay = await byEvent.call(1);
    assert.deepEqual([replay.installationId, replay.status, replay.activeVersion, replay.replayed], [byEvent.id, "active", 1, true]);
    await assert.rejects(byEvent.call(2), fails(409, "idempotency_key_reused"));
    assert.equal((await byAudit.call(2)).installationId, byAudit.id);
    await assert.rejects(byAudit.call(1), fails(409, "idempotency_key_reused"));
    // An upgrade never becomes the original version.
    await w.activate(byEvent.id, 2, 1, "provisioned");
    const later = await byEvent.call(1);
    assert.deepEqual([later.activeVersion, later.currentVersion], [1, 2]);
    await assert.rejects(byEvent.call(2), fails(409, "idempotency_key_reused"));
    // Known history and ordinary replay are unchanged.
    const again = await provision("owner");
    assert.deepEqual([again.installationId, again.activeVersion, again.currentVersion, again.replayed], [known.installationId, 1, 2, true]);
    await assert.rejects(provision("owner", { version: 2 }), fails(409, "idempotency_key_reused"));
    const fresh = await provision("owner", { slug: "fresh", key: "key-fresh-0001" });
    assert.deepEqual([(await provision("owner", { slug: "fresh", key: "key-fresh-0001" })).installationId, fresh.replayed], [fresh.installationId, false]);
    // Another tenant learns nothing about a legacy key.
    await assert.rejects(provision("ownerB", { slug: "old-unknown", key: "key-old-unknown" }), fails(403, "provisioning_forbidden"));
    assert.deepEqual(await state().then((s) => s[0].length), before[0].length + 1, "only the new request created an installation");
  } finally { await db.stop(); }
});

// ---------------------------------------------------------------- ENG-IR-012

test("ENG-IR-012: portal access of older roles is confirmed per membership, audited, scoped, and never inferred", { skip: nativeSkip, timeout: 170000 }, async () => {
  const w = await world(ENGINE_FORWARD_MIGRATIONS.filter((m) => m < "20261222110000"), ["vendor", "named", "multi", "regional", "reader", "manager", "stranger"]);
  const { db, people, as, one } = w;
  try {
    const READ = ["engine.installation.read"];
    const legacyRoles = { "regional-vendor": READ, seller: READ, buyer: READ, technician: READ, auditor: ["engine.members.read"], manager: [...READ, "engine.members.manage"] };
    await w.publish(dna({ roles: legacyRoles }));
    const A = (await w.provision("owner")).installationId;
    const B = (await w.provision("ownerB", { workspace: "ws-b", slug: "bazaar-b", key: "key-bazaar-b001" })).installationId;
    const grant = (by, who, role, scope = []) => as[by]("voiceup_engine_grant_membership", { p_installation_id: A, p_account_id: people[who].accountId, p_role_key: role, p_scope_path: scope }).then((r) => r.membershipId);
    const id = {
      vendor: await grant("owner", "vendor", "regional-vendor"), named: await grant("owner", "named", "seller"),
      multiBuyer: await grant("owner", "multi", "buyer"), multiTech: await grant("owner", "multi", "technician"),
      regional: await grant("owner", "regional", "regional-vendor", ["odisha", "khordha"]), auditor: await grant("owner", "reader", "auditor"),
      manager: await grant("owner", "manager", "manager")
    };
    await w.migrateFrom("20261222110000");
    assert.equal(await one("SELECT count(*)::int x FROM engine.portal_confirmation"), 0, "the migration confirms nothing");

    const portal = (who, p, inst = A) => as[who]("voiceup_engine_portal", { p_installation_id: inst, p_portal: p });
    const matrix = async (expected, inst = A) => {
      for (const [who, allowed] of Object.entries(expected)) for (const p of ["customer", "seller", "provider", "admin"]) {
        if (allowed.includes(p)) assert.equal((await portal(who, p, inst)).portal, p, `${who} ${p}`);
        else await assert.rejects(portal(who, p, inst), fails(403, "portal_forbidden"), `${who} must not enter ${p}`);
      }
    };
    const confirm = (by, membership, p, confirmed = true, inst = A, reason = "Checked with the business owner") => as[by]("voiceup_engine_confirm_portal_access", {
      p_installation_id: inst, p_membership_id: membership, p_portal: p, p_confirmed: confirmed, p_reason: reason });
    const nobody = { vendor: [], named: [], multi: [], regional: [], reader: [], manager: [], stranger: [] };
    await matrix(nobody);

    // The administrator sees exactly the affected memberships; the read-only report counts the same ones.
    const review = await as.owner("voiceup_engine_portal_review", { p_installation_id: A });
    assert.deepEqual(new Set(review.map((r) => r.membershipId)), new Set([id.vendor, id.named, id.multiBuyer, id.multiTech, id.regional, id.manager]));
    const report = readFileSync(new URL("../supabase/verification/engine_compatibility_report.sql", import.meta.url), "utf8");
    const counts = Object.fromEntries((await db.admin.query(report)).rows.map((r) => [r.item, Number(r.total)]));
    assert.deepEqual(Object.values(counts), [2, 7, 6, 0]);

    // Only an installation administrator of this installation can confirm.
    for (const who of ["vendor", "manager", "stranger", "ownerB"]) await assert.rejects(confirm(who, id.vendor, "seller"), fails(404, "installation_not_found"), who);
    await assert.rejects(as.vendor("voiceup_engine_portal_review", { p_installation_id: A }), fails(404, "installation_not_found"));
    await assert.rejects(confirm("ownerB", id.vendor, "seller", true, B), fails(404, "membership_not_found"), "another installation's membership");
    await assert.rejects(confirm("owner", id.vendor, "admin"), fails(400, "invalid_portal"));
    await assert.rejects(confirm("owner", id.vendor, "seller", true, A, "  "), fails(400, "reason_required"));
    await assert.rejects(confirm("owner", id.vendor, "seller", null), fails(400, "invalid_confirmation"));
    await assert.rejects(confirm("owner", id.auditor, "seller"), fails(422, "portal_governed_by_release"), "a role that never opened a portal cannot be confirmed");
    const own = (await as.owner("voiceup_engine_list_members", { p_installation_id: A })).find((m) => m.role === "installation-admin").membershipId;
    await assert.rejects(confirm("owner", own, "seller"), fails(422, "portal_governed_by_release"));
    const anon = await db.as("anon");
    for (const f of ["voiceup_engine_portal_review($1)", "voiceup_engine_confirm_portal_access($1, $1, 'seller', true, 'x')"]) {
      await assert.rejects(anon.query(`SELECT public.${f}`, [A]), (e) => e.code === "42501");
    }
    const direct = await db.as("authenticated", people.vendor.id);
    await assert.rejects(direct.query("INSERT INTO engine.portal_confirmation VALUES ($1, $2, 'seller', 'x', $3)", [A, id.vendor, people.vendor.id]), (e) => e.code === "42501");

    // Custom roles, several roles and scoped members.
    assert.equal((await confirm("owner", id.vendor, "seller")).changed, true);
    assert.equal((await confirm("owner", id.vendor, "seller")).changed, false, "repeating changes nothing");
    await confirm("owner", id.multiBuyer, "customer"); await confirm("owner", id.multiTech, "provider"); await confirm("owner", id.regional, "seller");
    const confirmed = { ...nobody, vendor: ["seller"], multi: ["customer", "provider"], regional: ["seller"] };
    await matrix(confirmed);
    assert.deepEqual((await portal("regional", "seller")).access, [{ role: "regional-vendor", scope: ["odisha", "khordha"] }], "geographic scope kept");
    await matrix({ vendor: [], multi: [], regional: [], owner: [] }, B);
    // A member manager who is not an administrator cannot pass portal access on by granting the same role.
    await grant("manager", "stranger", "regional-vendor");
    await matrix({ stranger: [] });

    // Role-by-role adoption: technician and buyer get explicit permissions, other roles stay as they are.
    const partial = { ...legacyRoles, technician: ["engine.portal.provider.access"], buyer: [...READ, "engine.portal.seller.access"] };
    const v2 = await w.publish(dna({ roles: partial, title: "Two" }));
    await w.activate(A, v2.version, 1, "partial adoption");
    await matrix({ ...confirmed, multi: ["provider", "seller"] });
    await assert.rejects(confirm("owner", id.multiBuyer, "customer"), fails(422, "portal_governed_by_release"));
    // A later release that removes the permission really removes the access; the old confirmation does not come back.
    const v3 = await w.publish(dna({ roles: legacyRoles, title: "Three" }));
    await w.activate(A, v3.version, v2.version, "remove");
    await matrix({ ...confirmed, multi: [] });
    // Rolling back to the original release restores exactly what was confirmed for it.
    await w.activate(A, 1, v3.version, "rollback");
    await matrix(confirmed);

    // Withdrawal, and revocation followed by a new grant of the same role.
    await confirm("owner", id.vendor, "seller", false);
    await matrix({ vendor: [] });
    await as.owner("voiceup_engine_revoke_membership", { p_installation_id: A, p_membership_id: id.regional });
    await matrix({ regional: [] });
    assert.equal(await grant("manager", "regional", "regional-vendor", ["odisha", "khordha"]), id.regional, "same membership reactivated");
    await matrix({ regional: [] });
    const trail = (await db.admin.query("SELECT action, count(*)::int n FROM engine.audit_event WHERE action LIKE 'portal.%' GROUP BY 1 ORDER BY 1")).rows;
    assert.deepEqual(trail, [{ action: "portal.access_confirmed", n: 4 }, { action: "portal.access_withdrawn", n: 1 }, { action: "portal.confirmations_ended", n: 1 }]);
    const detail = await one("SELECT detail x FROM engine.audit_event WHERE action = 'portal.access_confirmed' AND subject = $1", [id.regional]);
    assert.deepEqual([detail.portal, detail.role, detail.scope, detail.version, detail.reason], ["seller", "regional-vendor", ["odisha", "khordha"], 1, "Checked with the business owner"]);
  } finally { await db.stop(); }
});

// ---------------------------------------------------------------- ENG-IR-013

test("ENG-IR-013: publishing A, B and A again through the command layer reuses the original immutable release", { skip: nativeSkip, timeout: 150000 }, async () => {
  const w = await world(ENGINE_FORWARD_MIGRATIONS.filter((m) => m < FINAL), ["outsider"]);
  const { db, as, one } = w;
  try {
    const A = dna({ title: "A", extra: ["identity@1.0.0"] }), B = dna({ title: "B" });
    const a = await w.publish(A);
    const id = (await w.provision("owner")).installationId;
    const b = await w.publish(B);
    assert.deepEqual([a.version, b.version], [1, 2]);
    assert.equal((await w.activate(id, 2, 1, "publish B")).breaking, true, "B removes a capability");
    const releases = () => one("SELECT jsonb_agg(to_jsonb(v) ORDER BY v.version) x FROM engine.application_version v");
    const before = await releases();

    const third = await w.save(A);
    await assert.rejects(w.command("owner", "publish_version", third), fails(409, "version_already_published"), "defect reproduced on the reviewed migrations");
    await db.admin.query(db.migration(FINAL));

    // Every check still comes first.
    await assert.rejects(w.command("outsider", "publish_version", third), (e) => [403, 404].includes(toEngineError(e).status));
    await assert.rejects(w.command("owner", "publish_version", { ...third, expectedDraftRevision: 1 }), fails(409, "draft_revision_conflict"));
    await assert.rejects(w.command("owner", "publish_version", { ...third, previewSha256: "0".repeat(64) }), fails(409, "preview_hash_mismatch"));
    const again = await w.command("owner", "publish_version", { ...third, approval: { note: "again" } });
    assert.deepEqual([again.version, again.sha256, again.reused], [1, a.sha256, true]);
    assert.deepEqual(await releases(), before, "no duplicate release; content and original approval unchanged");
    // Concurrent publication of one new configuration: one release, the other caller gets the same one.
    const next = await w.save(dna({ title: "C" }));
    const svc2 = rpcVia(await db.as("service_role"));
    const both = await Promise.all([w.command("owner", "publish_version", next),
      dispatchCommand({ actor: w.people.owner.id, serviceRpc: svc2, userRpc: rpcVia(await db.as("authenticated", w.people.owner.id)) }, { action: "publish_version", input: next })]);
    assert.deepEqual(both.map((r) => r.version), [3, 3]);
    assert.equal(both.filter((r) => r.reused).length, 1);

    // Activation of the reused release on the same installation, with the history kept.
    assert.equal((await w.activate(id, 1, 2, "publish A again")).changed, true);
    const detail = await as.owner("voiceup_engine_installation", { p_installation_id: id });
    assert.equal(detail.activeVersion, 1);
    assert.deepEqual(detail.deployments.map((e) => [e.fromVersion, e.toVersion, e.reason]), [[2, 1, "publish A again"], [1, 2, "publish B"], [null, 1, "provisioned"]]);
    assert.equal(await one("SELECT count(*)::int x FROM engine.installation"), 1);
    const audit = (await db.admin.query("SELECT action, subject, actor FROM engine.audit_event WHERE action LIKE 'application.version_%' ORDER BY event_id")).rows;
    assert.deepEqual(audit.map((e) => `${e.action} ${e.subject}`), ["application.version_published 1", "application.version_published 2", "application.version_reused 1", "application.version_published 3", "application.version_reused 3"]);
    assert.ok(audit.every((e) => e.actor === w.people.owner.id));
    // Moving to a release that removes a capability still needs the acknowledgement after a reuse.
    assert.equal((await w.activate(id, 2, 1, "B again")).breaking, true);
  } finally { await db.stop(); }
});

// ---------------------------------------------------------------- effective functions

test("after all migrations, no later function replacement has dropped an earlier correction", { skip: nativeSkip, timeout: 90000 }, async () => {
  const db = await startEngineDb({ applyForward: true });
  try {
    const def = async (signature) => (await db.admin.query("SELECT pg_get_functiondef($1::regprocedure) d", [signature])).rows[0].d;
    const required = {
      "public.voiceup_engine_save_owner_draft(text,bigint,jsonb)": [/for update/, /owner_draft_revision_floor/], // 001
      "public.voiceup_engine_delete_owner_draft(text,bigint)": [/for update/, /owner_draft_revision_floor/],
      "engine.application_version_approval()": [/approvedBy/, /approvedAt/], // 002
      "public.voiceup_engine_set_active_version(uuid,integer,integer,text)": [/engine\.set_active_version/], // 005
      "public.voiceup_engine_set_active_version(uuid,integer,integer,text,text)": [/engine\.set_active_version/],
      "engine.set_active_version(uuid,integer,integer,text,text)": [/acknowledgement/],
      "public.voiceup_engine_certify_release(uuid,text,text)": [/automated_reviewer/, /self_certification/, /evidence_stale/, /acceptance_not_passed/, /dependencies_not_certified/], // 007
      "public.voiceup_engine_provision_installation(text,integer,text,text,text,text)": [/pg_advisory_xact_lock/, /provisioning_request/, /idempotency_version_unknown/], // 008, 011
      "engine.portal_access(uuid,uuid,text)": [/portal_action/, /portal_confirmation/], // 009, 012
      "public.voiceup_engine_runtime(text,text)": [/capabilityConfiguration/, /public_contract/, /ETag/, /private, no-cache/, /W\//, /marketplace_live/], // AR-03, AR-04, 010, 20261224090000
      "public.voiceup_engine_portal(uuid,text)": [/portal_access/, /portal_not_offered/, /marketplace_live/], // 009, 20261224090000
      "engine.marketplace_usage(uuid)": [/portal_holders/, /engine\.listing/], // 20261224090000, 20261224093000
      "public.voiceup_engine_market_browse(text,jsonb)": [/marketplace_live/, /invalid_filter/, /installation_unavailable/, /marketplace_not_found/, /limit 24/], // 20261224093000, replaced by 20261224151000
      "public.voiceup_engine_market_place_order(uuid,integer,bigint,jsonb,timestamptz,text)": [/for update/, /price_changed/, /insufficient_stock/, /own_listing/, /not_delivered_here/, /idempotency_key_reused/], // 20261224093000, replaced by 20261224150000
      "engine.export_sections(text)": [/'workflows', 'tasks', 'forms', 'listingAnswers'/, /'schedules', 'listingAnswers', 'quotationHistory', 'agreements', 'warehouses'/, /'saved', 'requestAnswers', 'teams'/, /'rentals', 'memberships', 'repeatOrders', 'records', 'parcels', 'addresses', 'helpRequests'/, /'pageImages', 'parcels', 'policies'/], // 20261224161000, replaced by 20261224164000 and 20261224165000
      "engine.export_extra(text,text)": [/purchaseOrders/, /quotationHistory/, /stockLedger/, /digitalKeys/, /collectionItem|collection_item/, /parcel_event/, /policy_version/, /help_request/, /m\.role = ''admin''/], // the same
      "engine.price_cart(uuid,uuid,text[],text,jsonb)": [/engine\.live_price/, /engine\.weight_fee/, /rental_terms/, /insufficient_stock/, /no_delivery/, /coupon_used_up/, /The discount is shared over the eligible lines/], // 20261224150000, replaced last by 20261224177000
      "engine.live_price(uuid,uuid,integer,text[],uuid)": [/engine\.member_price/, /engine\.unit_price/], // 20261224176000: one price for every way of buying
      "engine.repeat_once(engine.repeat_order)": [/for update/, /out_of_stock/, /dearer/, /require_policies/, /engine\.weight_fee/], // 20261224169000, replaced by 20261224171000
      "engine.export_allowed(text,uuid,uuid)": [/is_installation_admin_any_state/, /saas_can/, /participant_profile/, /buying_member/], // 20261224161000, replaced by 20261224164000
      "public.voiceup_engine_publish_version(uuid,text,bigint,text,jsonb,jsonb)": [/engine\.portal\.seller\.access/, /roles_do_not_match_dna/, /for update/, /version_reused/] // 009, 013
    };
    for (const [signature, patterns] of Object.entries(required)) {
      const body = await def(signature);
      for (const pattern of patterns) assert.match(body, pattern, `${signature} keeps ${pattern}`);
    }
    const access = await def("engine.portal_access(uuid,uuid,text)");
    assert.doesNotMatch(access, /role_key = p_portal/, "no portal is inferred from a role name");
    assert.doesNotMatch(await def("public.voiceup_engine_provision_installation(text,integer,text,text,text,text)"), /req\.legacy and/);
    // Every function that a later migration replaces is covered above.
    const definitions = new Map();
    for (const m of ["20261219010000_engine_platform_foundation", ...ENGINE_FORWARD_MIGRATIONS]) {
      for (const [, name] of db.migration(m).matchAll(/create (?:or replace )?function ((?:public|engine)\.[a-z_]+)\(/g)) {
        definitions.set(name, new Set([...(definitions.get(name) ?? []), m]));
      }
    }
    const covered = new Set(Object.keys(required).map((s) => s.slice(0, s.indexOf("("))));
    // From 20261224175000 on, the check is made by machine: every refusal, lock and permission check that an earlier version of a function had
    // must still be in the version that runs, unless it is written down here why not.
    // 20261224176000 lets a helper with that duty, inside the own area, do what only the owner did: the check became one of the duty checks.
    const duty = /engine\.(may|has_duty|require_duty|require_whole_duty)\(/, byDuty = new Set(["engine.my_goods", "engine.my_help", "engine.order_side", ...["help", "help_messages", "help_step", "media_waiting", "moderate_review", "review_listing", "reviews"].map((x) => `public.voiceup_engine_market_${x}`)]);
    const guards = (body) => new Set([...body.matchAll(/engine\.fail\('\d{3}', '([a-z_]+)'/g)].map((x) => x[1]).concat([...body.matchAll(/engine\.(require_[a-z_]+|is_operator|owns_membership|can|eligible_supplier|my_[a-z_]+)\(/g)].map((x) => `engine.${x[1]}(`), body.includes("for update") ? ["for update"] : [], body.includes("pg_advisory_xact_lock") ? ["pg_advisory_xact_lock"] : []));
    let checked = 0; const lost = new Set();
    for (const [name, in_] of definitions) if (in_.size > 1 && [...in_].some((m) => m >= "20261224175000")) {
      const running = (await db.admin.query("SELECT string_agg(pg_get_functiondef(p.oid), ' ') d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname || '.' || p.proname = $1", [name])).rows[0].d;
      for (const m of in_) { const sql = db.migration(m); for (const x of sql.matchAll(new RegExp(`create (?:or replace )?function ${name.replaceAll(".", "\\.")}\\(`, "g"))) { const tag = /\bas\s+(\$\w*\$)/.exec(sql.slice(x.index))[1], from = sql.indexOf(tag, x.index) + tag.length; for (const g of guards(sql.slice(from, sql.indexOf(tag, from)))) { checked += 1; if (!running.includes(g) && !(name === "engine.pays_for" && g === "engine.owns_membership(" && running.includes("engine.member_account(s.membership_id) = engine.actor_account(auth.uid())")) /* 20261224184000: a helper acts for the shop, but only the owner of the membership pays */ && !(byDuty.has(name) && /^engine\.(can|is_operator|require_operator)\($/.test(g) && duty.test(running))) lost.add(`${name}: ${g}`); } } }
      covered.add(name);
    }
    assert.deepEqual([...lost], [], "an earlier guard is gone"); assert.ok(checked > 150, `${checked} guards compared`);
    assert.deepEqual([...definitions].filter(([name, in_]) => in_.size > 1 && !covered.has(name)).map(([name]) => name), []);
    assert.equal((await db.admin.query("SELECT count(*)::int n FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D' AND tgname IN ('application_version_approval', 'application_version_immutable', 'certification_evidence_append_only', 'provisioning_request_append_only', 'membership_end_portal_confirmations')")).rows[0].n, 5);
  } finally { await db.stop(); }
});
