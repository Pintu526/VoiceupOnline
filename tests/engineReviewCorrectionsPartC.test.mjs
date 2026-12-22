// Independent review corrections, part C (22 Dec 2026): ENG-IR-009 portal permissions, ENG-IR-010 runtime capability
// configuration, and forward/rollback verification of every Engine migration. Native PostgreSQL (NATIVE_PG_DIR).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createEngineRegistry } from "../src/engine/registry.ts";
import { fixtureContracts } from "../src/engine/fixtures.ts";
import { businessContracts } from "../src/engine/businessRegistry.ts";
import { engineCommands, toEngineError } from "../src/engine/platform/commands.ts";
import { composeRuntime, parseRuntimeProjection, registryFor } from "../src/engine/runtime/projection.ts";
import { nativeSkip } from "./support/nativePg.mjs";
import { ENGINE_FORWARD_MIGRATIONS, startEngineDb } from "./support/engineDb.mjs";

const PART_C = "20261222110000_engine_part_c_corrections";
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
const cards = (title) => ({ key: "catalog.cards@1.0.0", labelKey: "catalog.title", props: { columns: 2, sampleTitles: [title] } });
const dna = (key, applicationType, { capabilities = [], services = [], roles, title = "Item" } = {}) => ({
  schemaVersion: "engine.config/v1", key, applicationType, defaultLocale: "en",
  locales: { en: { "catalog.title": "Catalogue", role: "Role" } },
  capabilities: [{ key: "catalog.preview@1.0.0", configuration: {} }, ...capabilities], services,
  pages: [{ slug: "home", titleKey: "catalog.title", components: [cards(title)] }],
  ...(roles ? { access: { roles: Object.entries(roles).map(([k, permissions]) => ({ key: k, labelKey: "role", permissions })) } } : {})
});
async function publish(ctx, key, revision, config) {
  const d = await engineCommands.saveDraft(ctx, { applicationKey: key, expectedRevision: revision, dna: config });
  assert.deepEqual(d.issues, []);
  const v = await engineCommands.publishVersion(ctx, { applicationKey: key, expectedDraftRevision: d.revision, previewSha256: d.sha256 });
  return { revision: d.revision, version: v.version };
}

// ---------------------------------------------------------------- ENG-IR-009

test("ENG-IR-009: each portal has its own permission, enforced by the database; reading an installation opens none", { skip: nativeSkip, timeout: 170000 }, async () => {
  const db = await startEngineDb({ applyForward: ENGINE_FORWARD_MIGRATIONS.filter((m) => m < PART_C) });
  try {
    const KEY = "bazaar";
    const people = {};
    for (const name of ["owner", "customer", "seller", "provider", "multi", "reader", "stranger", "ownerB", "regional"]) people[name] = await db.user(`${name}@ir9.test`);
    await db.workspace("ws-a", [people.owner]);
    await db.workspace("ws-b", [people.ownerB]);
    await db.applicationAdmin(people.owner, KEY);
    await db.applicationAdmin(people.ownerB, KEY);
    const svc = await db.as("service_role");
    const as = {};
    for (const [name, u] of Object.entries(people)) as[name] = rpcVia(await db.as("authenticated", u.id));
    const anonClient = await db.as("anon");
    const ctx = { actor: people.owner.id, serviceRpc: rpcVia(svc), userRpc: as.owner };
    await engineCommands.createApplication(ctx, { applicationKey: KEY, name: "Bazaar" });

    // A release published before the portal contract: every role holds only engine.installation.read.
    const READ = ["engine.installation.read"];
    const legacy = { customer: READ, seller: READ, provider: READ, reader: READ };
    let head = await publish(ctx, KEY, null, dna(KEY, "hybrid", { roles: legacy }));
    const provision = (who, workspace, slug) => as[who]("voiceup_engine_provision_installation", { p_application_key: KEY, p_version: 1,
      p_workspace_id: workspace, p_slug: slug, p_release_class: "preview", p_idempotency_key: `key-${slug}-0001` });
    const A = (await provision("owner", "ws-a", "bazaar-a")).installationId;
    const B = (await provision("ownerB", "ws-b", "bazaar-b")).installationId;
    const grant = (who, role, scope = [], by = "owner", inst = A) => as[by]("voiceup_engine_grant_membership", {
      p_installation_id: inst, p_account_id: people[who].accountId, p_role_key: role, p_scope_path: scope });
    await grant("customer", "customer"); await grant("seller", "seller"); await grant("provider", "provider"); await grant("reader", "reader");
    await grant("multi", "customer"); await grant("multi", "seller");

    // Before the migration the reviewed gate (engine.installation.read) admitted a customer to both operational portals.
    assert.equal(await as.customer("voiceup_engine_can", { p_installation_id: A, p_action: "engine.installation.read" }), true);
    const memberships = async () => (await db.admin.query("SELECT account_id, role_key, scope_path, status FROM engine.membership ORDER BY 1, 2, 3")).rows;
    const membersBefore = await memberships();
    // Publishing portal permissions needs the migration.
    const roles = { customer: ["engine.portal.customer.access"], seller: ["engine.portal.seller.access"], provider: ["engine.portal.provider.access"],
      reader: READ, merchant: ["engine.portal.seller.access", "engine.portal.provider.access"] };
    const saved = await engineCommands.saveDraft(ctx, { applicationKey: KEY, expectedRevision: head.revision, dna: dna(KEY, "hybrid", { roles }) });
    await assert.rejects(engineCommands.publishVersion(ctx, { applicationKey: KEY, expectedDraftRevision: saved.revision, previewSha256: saved.sha256 }),
      (e) => toEngineError(e).status === 422);
    for (const name of ENGINE_FORWARD_MIGRATIONS.filter((m) => m >= PART_C)) await db.admin.query(db.migration(name));
    assert.deepEqual(await memberships(), membersBefore, "the migrations grant nothing");

    const portal = (who, p, inst = A) => as[who]("voiceup_engine_portal", { p_installation_id: inst, p_portal: p });
    const matrix = async (expected, inst = A) => {
      for (const [who, allowed] of Object.entries(expected)) for (const p of ["customer", "seller", "provider", "admin"]) {
        if (allowed.includes(p)) assert.equal((await portal(who, p, inst)).portal, p, `${who} ${p}`);
        else await assert.rejects(portal(who, p, inst), fails(403, "portal_forbidden"), `${who} must not enter ${p}`);
      }
    };
    // Legacy release: no portal is inferred from a role's name; only the administrator enters (ENG-IR-012 adds confirmation).
    await matrix({ customer: [], seller: [], provider: [], multi: [], reader: [], stranger: [],
      ownerB: [], owner: ["customer", "seller", "provider", "admin"] });

    // Release with explicit portal permissions.
    head = await publish(ctx, KEY, saved.revision, dna(KEY, "hybrid", { roles, title: "Second" }));
    const activate = async (version, expected, reason) => {
      const impact = await as.owner("voiceup_engine_upgrade_impact", { p_installation_id: A, p_version: version });
      return as.owner("voiceup_engine_set_active_version", { p_installation_id: A, p_version: version, p_expected_version: expected, p_reason: reason,
        ...(impact.breaking ? { p_acknowledgement: impact.acknowledgement } : {}) });
    };
    await activate(head.version, 1, "upgrade");
    await grant("regional", "merchant", ["odisha", "khordha"]);
    await matrix({ customer: ["customer"], seller: ["seller"], provider: ["provider"], multi: ["customer", "seller"], reader: [], stranger: [],
      regional: ["seller", "provider"], ownerB: [], owner: ["customer", "seller", "provider", "admin"] });
    assert.deepEqual((await portal("regional", "seller")).access, [{ role: "merchant", scope: ["odisha", "khordha"] }], "admitted for their own region only");
    assert.equal(await as.regional("voiceup_engine_can", { p_installation_id: A, p_action: "engine.portal.seller.access" }), false, "no access outside the region");

    // Installation administration keeps its own permission; portal roles never administer.
    assert.equal((await as.owner("voiceup_engine_list_members", { p_installation_id: A })).length > 5, true);
    for (const who of ["customer", "seller", "provider", "multi", "reader"]) {
      await assert.rejects(as[who]("voiceup_engine_list_members", { p_installation_id: A }), (e) => [403, 404].includes(toEngineError(e).status));
      await assert.rejects(grant("stranger", "seller", [], who), (e) => [403, 404].includes(toEngineError(e).status), `${who} cannot grant roles`);
    }

    // A role that is merely named seller gets nothing once the release declares portal permissions.
    const renamed = { ...roles, seller: READ };
    head = await publish(ctx, KEY, head.revision, dna(KEY, "hybrid", { roles: renamed, title: "Third" }));
    await activate(head.version, head.version - 1, "upgrade");
    await matrix({ seller: [], multi: ["customer"] });
    await activate(head.version - 1, head.version, "rollback");
    await matrix({ seller: ["seller"], multi: ["customer", "seller"] });

    // Cross-tenant: a membership in A opens nothing in B, and an unknown installation answers the same.
    await matrix({ owner: [], seller: [], multi: [], customer: [], ownerB: ["customer", "seller", "provider", "admin"] }, B);
    await assert.rejects(portal("owner", "admin", "00000000-0000-4000-8000-ffffffffffff"), fails(403, "portal_forbidden"));

    // Direct calls: anonymous callers cannot execute it, the helpers and tables are unreachable, unknown portals are refused.
    const anon = rpcVia(anonClient);
    await assert.rejects(anon("voiceup_engine_portal", { p_installation_id: A, p_portal: "seller" }), (e) => e.code === "42501");
    const direct = await db.as("authenticated", people.customer.id);
    for (const sql of ["SELECT * FROM engine.portal_access(auth.uid(), $1, 'seller')", "SELECT * FROM engine.membership WHERE installation_id = $1"]) {
      await assert.rejects(direct.query(sql, [A]), (e) => e.code === "42501");
    }
    const nobody = rpcVia(await db.as("authenticated"));
    await assert.rejects(nobody("voiceup_engine_portal", { p_installation_id: A, p_portal: "seller" }), fails(401, "authentication_required"));
    for (const p of ["", "root", "Seller", "engine.installation.manage", null]) await assert.rejects(portal("owner", p), fails(400, "invalid_portal"));
    // Anonymous public browsing is unchanged.
    assert.equal(parseRuntimeProjection(await anon("voiceup_engine_runtime", { p_slug: "bazaar-a" })).slug, "bazaar-a");

    // Revocation and suspension take effect immediately.
    const row = (await as.owner("voiceup_engine_list_members", { p_installation_id: A })).find((m) => m.role === "provider");
    await as.owner("voiceup_engine_revoke_membership", { p_installation_id: A, p_membership_id: row.membershipId });
    await matrix({ provider: [] });
    await as.owner("voiceup_engine_set_installation_status", { p_installation_id: A, p_status: "suspended", p_expected_status: "active", p_reason: "test" });
    await matrix({ seller: [], customer: [] });
  } finally { await db.stop(); }
});

test("ENG-IR-009: a portal the application does not offer is refused even to its administrator", { skip: nativeSkip, timeout: 120000 }, async () => {
  const db = await startEngineDb({ applyForward: true });
  try {
    const owner = await db.user("owner@ir9b.test");
    await db.workspace("ws-a", [owner]);
    await db.applicationAdmin(owner, "handbook");
    const svc = await db.as("service_role");
    const me = rpcVia(await db.as("authenticated", owner.id));
    const ctx = { actor: owner.id, serviceRpc: rpcVia(svc), userRpc: me };
    await engineCommands.createApplication(ctx, { applicationKey: "handbook", name: "Handbook" });
    await publish(ctx, "handbook", null, dna("handbook", "directory"));
    const { installationId } = await me("voiceup_engine_provision_installation", { p_application_key: "handbook", p_version: 1, p_workspace_id: "ws-a",
      p_slug: "handbook", p_release_class: "preview", p_idempotency_key: "key-handbook-0001" });
    for (const p of ["seller", "provider"]) await assert.rejects(me("voiceup_engine_portal", { p_installation_id: installationId, p_portal: p }), fails(404, "portal_not_offered"));
    assert.equal((await me("voiceup_engine_portal", { p_installation_id: installationId, p_portal: "admin" })).portal, "admin");
  } finally { await db.stop(); }
});

// ---------------------------------------------------------------- ENG-IR-010

const text = { type: "text", maxLength: 200 };
const searchService = {
  key: "catalog.search@1.0.0", description: "Catalogue search", readiness: "READY",
  configuration: { type: "object", fields: { resultLimit: { schema: { type: "integer", min: 1, max: 100 } }, endpointRef: { schema: text } } },
  input: { type: "object", fields: {} }, output: { type: "object", fields: {} },
  requiredActions: [], requiredEntitlements: [], effects: ["read"], dataScope: "installation", publicConfiguration: ["resultLimit"]
};
const showcase = {
  key: "catalog.showcase@1.0.0", description: "Showcase layout", readiness: "READY", applicationTypes: ["directory", "hybrid"],
  dependencies: [], services: ["catalog.search@1.0.0"],
  configuration: { type: "object", fields: {
    layout: { schema: { type: "enum", values: ["grid", "list", "carousel"] } }, pageSize: { schema: { type: "integer", min: 1, max: 100 } },
    supplierMargin: { schema: { type: "integer", min: 0, max: 100 } }, webhookSecret: { schema: text } } },
  publicConfiguration: ["layout", "pageSize"]
};
const configured = (key, title, pub, priv, limit) => dna(key, "directory", { title,
  capabilities: [{ key: showcase.key, configuration: { ...pub, ...priv } }],
  services: [{ key: searchService.key, configuration: { resultLimit: limit, endpointRef: `ref-${priv.webhookSecret}` } }] });

test("ENG-IR-010: public configuration must be declared, closed and free of credential names", () => {
  const build = (capability) => createEngineRegistry({ ...fixtureContracts, services: [...fixtureContracts.services, searchService],
    capabilities: [...fixtureContracts.capabilities, capability] });
  assert.ok(build(showcase).capabilities.has(showcase.key));
  const { publicConfiguration: _omit, ...noList } = showcase;
  assert.ok(build(noList), "the list is optional; without it nothing is public");
  assert.throws(() => build({ ...showcase, publicConfiguration: ["undeclared"] }), /Invalid declaration/);
  assert.throws(() => build({ ...showcase, publicConfiguration: ["layout", "layout"] }), /Duplicate/);
  assert.throws(() => build({ ...showcase, publicConfiguration: ["webhookSecret"] }), /cannot be public/);
  const nested = (schema) => ({ ...showcase, configuration: { type: "object", fields: { display: { schema } } }, publicConfiguration: ["display"] });
  assert.throws(() => build(nested({ type: "object", fields: { apiKey: { schema: text } } })), /Sensitive fields/);
  assert.throws(() => build(nested({ type: "record", maxEntries: 3 })), /Free-form/);
  assert.ok(build(nested({ type: "object", fields: { colour: { schema: text } } })));
  assert.ok(businessContracts.capabilities.every((c) => c.publicConfiguration === undefined), "existing contracts are unchanged");
});

test("ENG-IR-010: two applications on one capability keep their own configuration; private configuration is never served", { skip: nativeSkip, timeout: 170000 }, async () => {
  const db = await startEngineDb({ applyForward: true });
  try {
    const platformAdmin = await db.user("platform@ir10.test", { platformAdmin: true });
    const anonClient = await db.as("anon");
    const anon = rpcVia(anonClient);
    const svc = rpcVia(await db.as("service_role"));
    const adminCtx = { actor: platformAdmin.id, serviceRpc: svc, userRpc: svc };
    await engineCommands.registerRelease(adminCtx, { kind: "service", contract: searchService });
    await engineCommands.registerRelease(adminCtx, { kind: "capability", contract: showcase });

    const apps = {
      alpha: { v: [[{ layout: "grid", pageSize: 12 }, { supplierMargin: 31, webhookSecret: "ALPHA-PRIVATE-1" }, 10], [{ layout: "list", pageSize: 24 }, { supplierMargin: 32, webhookSecret: "ALPHA-PRIVATE-2" }, 20]] },
      beta: { v: [[{ layout: "carousel", pageSize: 6 }, { supplierMargin: 77, webhookSecret: "BETA-PRIVATE-1" }, 5], [{ layout: "carousel", pageSize: 7 }, { supplierMargin: 78, webhookSecret: "BETA-PRIVATE-2" }, 6]] }
    };
    for (const [key, app] of Object.entries(apps)) {
      app.owner = await db.user(`${key}@ir10.test`);
      await db.workspace(`ws-${key}`, [app.owner]);
      await db.applicationAdmin(app.owner, key);
      app.rpc = rpcVia(await db.as("authenticated", app.owner.id));
      app.ctx = { actor: app.owner.id, serviceRpc: svc, userRpc: app.rpc };
      await engineCommands.createApplication(app.ctx, { applicationKey: key, name: key });
      app.head = await publish(app.ctx, key, null, configured(key, key, ...app.v[0]));
      app.id = (await app.rpc("voiceup_engine_provision_installation", { p_application_key: key, p_version: 1, p_workspace_id: `ws-${key}`,
        p_slug: key, p_release_class: "preview", p_idempotency_key: `key-${key}-0001` })).installationId;
    }
    // Configuration is validated against the versioned schema before publication.
    const invalid = await engineCommands.saveDraft(apps.alpha.ctx, { applicationKey: "alpha", expectedRevision: apps.alpha.head.revision,
      dna: configured("alpha", "alpha", { layout: "spiral", pageSize: 12 }, apps.alpha.v[0][1], 10) });
    assert.ok(invalid.issues.length > 0);
    apps.alpha.head.revision = invalid.revision;

    const bundled = createEngineRegistry(businessContracts);
    const PRIVATE = /PRIVATE|supplierMargin|webhookSecret|endpointRef|"(31|32|77|78)"/;
    const load = async (key, headers = {}) => {
      await anonClient.query("BEGIN");
      try {
        await anonClient.query("SELECT set_config('request.headers', $1, true)", [JSON.stringify(headers)]);
        const body = await anon("voiceup_engine_runtime", { p_slug: key });
        const h = (await anonClient.query("SELECT current_setting('response.headers', true) h, current_setting('response.status', true) s")).rows[0];
        return { body, etag: JSON.parse(h.h).find((x) => x.ETag).ETag, status: h.s };
      } finally { await anonClient.query("COMMIT"); }
    };
    const expectRuntime = async (key, index) => {
      const served = await load(key);
      const [pub, , limit] = apps[key].v[index];
      assert.doesNotMatch(JSON.stringify(served.body), PRIVATE, "neither private values nor private field names");
      const projection = parseRuntimeProjection(served.body);
      assert.deepEqual(projection.configuration.capabilityConfiguration, { "catalog.preview@1.0.0": {}, [showcase.key]: pub });
      assert.deepEqual(projection.configuration.serviceConfiguration, { [searchService.key]: { resultLimit: limit } });
      const composed = composeRuntime(projection, "en", registryFor(projection, bundled).registry);
      assert.equal(composed.ok, true, JSON.stringify(composed));
      assert.deepEqual(composed.configuration.capabilities.get(showcase.key), pub);
      assert.deepEqual(composed.configuration.services.get(searchService.key), { resultLimit: limit });
      return served;
    };
    // Publication and reload.
    const a1 = await expectRuntime("alpha", 0);
    const b1 = await expectRuntime("beta", 0);
    assert.equal((await expectRuntime("alpha", 0)).etag, a1.etag, "reload is stable");
    assert.notEqual(a1.etag, b1.etag);
    // Caching: 304 only for the caller's own current representation, never for another tenant's.
    assert.deepEqual([(await load("alpha", { "if-none-match": a1.etag })).body, (await load("alpha", { "if-none-match": a1.etag })).status], [null, "304"]);
    assert.equal((await load("alpha", { "if-none-match": b1.etag })).body.slug, "alpha", "beta's tag never matches alpha");

    // Upgrade.
    const move = (app, version, expected, reason) => app.rpc("voiceup_engine_set_active_version", { p_installation_id: app.id, p_version: version, p_expected_version: expected, p_reason: reason });
    for (const [key, app] of Object.entries(apps)) {
      app.head = await publish(app.ctx, key, app.head.revision, configured(key, key, ...app.v[1]));
      await move(app, 2, 1, "upgrade");
    }
    const a2 = await expectRuntime("alpha", 1);
    await expectRuntime("beta", 1);
    assert.notEqual(a2.etag, a1.etag);
    assert.ok((await load("alpha", { "if-none-match": a1.etag })).body, "a changed configuration is never answered 304");
    // Rollback of one application restores its own first configuration and leaves the other alone.
    await move(apps.alpha, 1, 2, "rollback");
    assert.equal((await expectRuntime("alpha", 0)).etag, a1.etag);
    await expectRuntime("beta", 1);

    // The public digest does not depend on private values, so it cannot be used to test guesses of them.
    const guess = (await db.admin.query("SELECT dna_sha256 s FROM engine.application_version")).rows.map((r) => r.s);
    assert.ok(!guess.some((s) => JSON.stringify(a1.body).includes(s)));

    // Unauthorized callers: the other tenant, a signed-in stranger and anonymous callers cannot read configuration.
    const stranger = rpcVia(await db.as("authenticated", (await db.user("stranger@ir10.test")).id));
    for (const rpc of [apps.beta.rpc, stranger]) {
      await assert.rejects(rpc("voiceup_engine_get_draft", { p_application_key: "alpha" }), (e) => [403, 404].includes(toEngineError(e).status));
      await assert.rejects(rpc("voiceup_engine_installation", { p_installation_id: apps.alpha.id }), fails(404, "installation_not_found"));
    }
    await assert.rejects(anon("voiceup_engine_get_draft", { p_application_key: "alpha" }), (e) => e.code === "42501");
    for (const sql of ["SELECT dna FROM engine.application_version", "SELECT engine.public_configuration('[]')"]) {
      await assert.rejects(anonClient.query(sql), (e) => e.code === "42501");
    }
    // The owner still reads the complete stored configuration.
    assert.match(JSON.stringify(await apps.alpha.rpc("voiceup_engine_get_draft", { p_application_key: "alpha" })), /ALPHA-PRIVATE-2/);
    // Immutable releases still hold the full configuration.
    const stored = (await db.admin.query("SELECT dna::text d FROM engine.application_version v JOIN engine.application a USING (application_id) WHERE application_key = 'alpha' ORDER BY version")).rows;
    assert.deepEqual(stored.map((r) => /ALPHA-PRIVATE-(\d)/.exec(r.d)[1]), ["1", "2"]);

    // Client compatibility: keys-only projections of older servers still parse; tampered values are refused, not guessed.
    const older = structuredClone(b1.body);
    delete older.configuration.capabilityConfiguration; delete older.configuration.serviceConfiguration;
    assert.ok(parseRuntimeProjection(older));
    const tampered = structuredClone(b1.body);
    tampered.configuration.capabilityConfiguration[showcase.key].layout = "spiral";
    assert.equal(composeRuntime(tampered, "en", registryFor(tampered, bundled).registry).ok, false);
    assert.throws(() => parseRuntimeProjection({ ...b1.body, configuration: { ...b1.body.configuration, capabilityConfiguration: [] } }), /capabilityConfiguration/);
  } finally { await db.stop(); }
});

// ---------------------------------------------------------------- forward and rollback

test("every Engine forward migration rolls back to exactly the previous schema and applies again", { skip: nativeSkip, timeout: 170000 }, async () => {
  const db = await startEngineDb({ applyForward: false });
  try {
    const snapshot = async () => {
      const q = async (sql) => (await db.admin.query(sql)).rows.map((r) => r.x);
      return {
        functions: await q(`SELECT p.oid::regprocedure || E'\\n' || pg_get_functiondef(p.oid) || coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a), '') x
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'engine' OR p.proname LIKE 'voiceup_engine_%' ORDER BY 1`),
        columns: await q(`SELECT table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') x
          FROM information_schema.columns WHERE table_schema = 'engine' ORDER BY 1`),
        constraints: await q(`SELECT conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) x FROM pg_constraint WHERE connamespace = 'engine'::regnamespace ORDER BY 1`),
        triggers: await q(`SELECT pg_get_triggerdef(t.oid) x FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = 'engine'::regnamespace AND NOT t.tgisinternal ORDER BY 1`)
      };
    };
    const states = [await snapshot()];
    for (const name of ENGINE_FORWARD_MIGRATIONS) { await db.admin.query(db.migration(name)); states.push(await snapshot()); }
    for (let i = ENGINE_FORWARD_MIGRATIONS.length - 1; i >= 0; i -= 1) {
      const name = ENGINE_FORWARD_MIGRATIONS[i];
      await db.admin.query(readFileSync(new URL(`../supabase/rollbacks/${name}.rollback.sql`, import.meta.url), "utf8"));
      assert.deepEqual(await snapshot(), states[i], `rollback of ${name}`);
    }
    for (const name of ENGINE_FORWARD_MIGRATIONS) await db.admin.query(db.migration(name));
    assert.deepEqual(await snapshot(), states.at(-1), "applying again gives the same schema");
  } finally { await db.stop(); }
});
