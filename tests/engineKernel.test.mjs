import assert from "node:assert/strict";
import test from "node:test";
import { compileBlueprint } from "../src/engine/blueprint.ts";
import { fixtureContracts, goudhanProductFixture, topicwiseServiceFixture } from "../src/engine/fixtures.ts";
import { composeBlueprintPreview } from "../src/engine/preview.ts";
import { createEngineRegistry } from "../src/engine/registry.ts";

const registry = createEngineRegistry(fixtureContracts);
const product = () => structuredClone(goudhanProductFixture);
const service = () => structuredClone(topicwiseServiceFixture);

function rejects(input, code, matcher, selectedRegistry = registry) {
  const result = compileBlueprint(input, selectedRegistry);
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.code === code && matcher.test(issue.path)),
    JSON.stringify(result.issues));
}

test("both reference types compile through one kernel and hybrid accepts both offering modes", () => {
  for (const fixture of [product(), service()]) {
    const built = compileBlueprint(fixture, registry);
    assert.equal(built.ok, true);
    assert.notEqual(built.blueprint, fixture);
    assert.equal(built.readiness[0].key, "catalog.preview@1.0.0");
    assert.equal(built.readiness[0].effective, "READY");
  }
  const hybrid = service();
  hybrid.applicationType = "hybrid";
  hybrid.capabilities.push(product().capabilities[1]);
  hybrid.services.push(product().services[0]);
  assert.equal(compileBlueprint(hybrid, registry).ok, true);
});

test("application types are extensible through registration", () => {
  const directory = product();
  directory.applicationType = "inventory-demo";
  const extra = structuredClone(fixtureContracts);
  extra.applicationTypes.push({ key: "inventory-demo", offerings: ["product"] });
  for (const entry of extra.capabilities.slice(0, 2)) entry.applicationTypes.push("inventory-demo");
  rejects(directory, "unknown", /applicationType/);
  assert.equal(compileBlueprint(directory, createEngineRegistry(extra)).ok, true);
  extra.applicationTypes.at(-1).offerings = [];
  assert.throws(() => createEngineRegistry(extra), /Invalid application type or offering/);
});

test("registry rejects duplicate keys and noncanonical versions", () => {
  assert.throws(() => createEngineRegistry({
    ...fixtureContracts, components: [...fixtureContracts.components, fixtureContracts.components[0]]
  }), /Duplicate/);
  assert.throws(() => createEngineRegistry({
    ...fixtureContracts, services: [{ ...fixtureContracts.services[0], key: "catalog.offer-read@01.0.0" }]
  }), /Invalid/);
});

test("canonical JSON is stable across object field order and preserves component order", () => {
  const input = service();
  const reordered = Object.fromEntries(Object.entries(input).reverse());
  const first = compileBlueprint(input, registry);
  const second = compileBlueprint(reordered, registry);
  assert.equal(first.ok, true);
  assert.equal(second.canonicalJson, first.canonicalJson);
  input.pages[0].components.reverse();
  assert.notEqual(compileBlueprint(input, registry).canonicalJson, first.canonicalJson);
});

test("unknown fields, versions, props and arbitrary action bindings fail closed", () => {
  const future = service();
  future.schemaVersion = "engine.config/v2";
  rejects(future, "invalid", /schemaVersion/);
  rejects({ ...service(), execute: "SELECT *" }, "unknown", /execute/);
  const props = service();
  props.pages[0].components[0].props.html = "<iframe>";
  rejects(props, "unknown", /props\.html/);
  const version = service();
  version.services[0].key = "booking.request@2.0.0";
  rejects(version, "unknown", /services/);
  const injected = service();
  injected.pages[0].components[1].bindings.request = "https://example.invalid/";
  rejects(injected, "dependency", /bindings\.request/);
  const path = product();
  path.pages[0].slug = "../admin";
  rejects(path, "invalid", /slug/);
});

test("rejects non-JSON inputs, accessors, prototype keys, cycles and excessive input size", () => {
  rejects(JSON.parse('{"__proto__":{"admin":true}}'), "invalid", /\$/);
  const getter = product();
  Object.defineProperty(getter, "key", { enumerable: true, get() { throw new Error("executed"); } });
  rejects(getter, "invalid", /key/);
  const circular = product();
  circular.reference = circular;
  rejects(circular, "invalid", /reference/);
  rejects({ ...product(), data: "a".repeat(4097) }, "invalid", /data/);
  const sparse = product();
  sparse.pages = Array(10_000);
  rejects(sparse, "invalid", /pages/);
  rejects({ ...product(), value: Infinity }, "invalid", /value/);
});

test("pins fail closed on duplicates, missing dependencies and dependency cycles", () => {
  const duplicate = service();
  duplicate.capabilities.push({ key: "catalog.preview@2.0.0", configuration: {} });
  rejects(duplicate, "duplicate", /capabilities/);
  const missing = service();
  missing.capabilities.pop();
  rejects(missing, "dependency", /capabilities/);
  const unbound = service();
  unbound.services.pop();
  rejects(unbound, "dependency", /services/);
  const cyclic = structuredClone(fixtureContracts);
  cyclic.capabilities[2].dependencies.push("booking.requests@1.0.0");
  assert.throws(() => createEngineRegistry(cyclic), /dependency cycle/);
});

test("readiness propagates through services and dependencies without executing anything", () => {
  const contracts = structuredClone(fixtureContracts);
  contracts.capabilities[2].readiness = "READY";
  contracts.capabilities[0].readiness = "SUSPENDED";
  const compiled = compileBlueprint(service(), createEngineRegistry(contracts));
  assert.equal(compiled.ok, true);
  const booking = compiled.readiness.find(({ key }) => key === "booking.requests@1.0.0");
  assert.deepEqual(booking, {
    key: "booking.requests@1.0.0",
    declared: "READY",
    effective: "PARTIAL",
    blockedBy: ["booking.request@1.0.0", "catalog.preview@1.0.0"]
  });
});

test("preview composes localized, labeled cards and leaves every fixture action disabled", () => {
  const view = composeBlueprintPreview(service(), "or", registry);
  assert.equal(view.ok, true);
  assert.equal(view.pages[0].title, "ନମୁନା ଶିକ୍ଷାଦାନ");
  assert.equal(view.pages[0].components[0].landmark, "region");
  assert.equal(view.pages[0].components[1].label, "Request a sample lesson");
  assert.equal(view.pages[0].components[1].ready, false);
  assert.deepEqual(view.pages[0].components[1].events, [{ event: "request", readiness: "DISABLED", enabled: false }]);
  assert.equal(composeBlueprintPreview(service(), "constructor", registry).pages[0].title, "Sample tutoring");
  const unlabeled = service();
  delete unlabeled.pages[0].components[0].labelKey;
  rejects(unlabeled, "invalid", /labelKey/);
});

test("schema validation enforces required properties, value bounds and unique routes", () => {
  const empty = product();
  delete empty.pages[0].components[0].props.columns;
  rejects(empty, "invalid", /props\.columns/);
  const bounds = product();
  bounds.pages[0].components[0].props.columns = 20;
  rejects(bounds, "invalid", /props\.columns/);
  const duplicate = product();
  duplicate.pages.push(duplicate.pages[0]);
  rejects(duplicate, "duplicate", /slug/);
});

test("P11-01 snapshots inputs and blocks mutations through contracts, schemas, iterators and callbacks", () => {
  const definitions = structuredClone(fixtureContracts);
  const view = createEngineRegistry(definitions);
  const key = "catalog.preview@1.0.0";
  definitions.capabilities[0].readiness = "SUSPENDED";
  definitions.components[0].props.fields.columns.schema.max = 1;
  assert.equal(view.capabilities.get(key).readiness, "READY");
  const component = view.components.get("catalog.cards@1.0.0");
  assert.equal(component.props.fields.columns.schema.max, 4);
  assert.throws(() => { view.capabilities.get(key).readiness = "DISABLED"; }, TypeError);
  assert.throws(() => { component.props.fields.columns.schema.max = 1; }, TypeError);
  assert.throws(() => { view.capabilities.get(key).dependencies.push(key); }, TypeError);
  assert.equal(view.capabilities.set, undefined);
  assert.throws(() => Map.prototype.set.call(view.capabilities, key, {}), TypeError);
  assert.throws(() => { view.capabilities = new Map(); }, TypeError);
  view.capabilities.forEach((_value, _key, map) => assert.equal(map, view.capabilities));
  const entry = view.capabilities.entries().next().value;
  entry[1] = {};
  assert.equal(view.capabilities.get(key).readiness, "READY");
});

test("P11-02 rejects malformed definitions before blueprint validation", () => {
  const cases = [
    [(r) => { r.services[0].readiness = "INVALID"; }, /readiness/],
    [(r) => { r.capabilities[0].readiness = "INVALID"; }, /readiness/],
    [(r) => { r.services[0].dataScope = "public"; }, /dataScope/],
    [(r) => { r.services[0].effects.push("delete"); }, /effects/],
    [(r) => { r.services[0].effects.push("read"); }, /Duplicate declaration/],
    [(r) => { r.services[0].requiredActions.push("../root"); }, /requiredActions/],
    [(r) => { r.services[0].requiredEntitlements.push("engine.*"); }, /requiredEntitlements/],
    [(r) => { r.applicationTypes[0].offerings.push("auction"); }, /offerings/],
    [(r) => { r.capabilities[0].applicationTypes.push("unknown"); }, /Invalid application type/],
    [(r) => { r.capabilities[1].services.push("nonexistent@1.0.0"); }, /Unknown service/],
    [(r) => { r.capabilities[1].dependencies.push("nonexistent@1.0.0"); }, /incompatible dependency/],
    [(r) => { r.components[0].capabilities.push("nonexistent@1.0.0"); }, /Unknown capability/],
    [(r) => { r.components[0].props.fields.columns.schema.min = 8; }, /columns.*max/],
    [(r) => { r.components[0].props.fields.columns.schema.type = "any"; }, /Unknown schema type/],
    [(r) => { r.components[0].props.fields.columns.schema.optional = true; }, /Unknown field/],
    [(r) => { r.components[0].accessibility.labelRequired = "yes"; }, /labelRequired/],
    [(r) => { r.components[1].events.request = "other@1.0.0"; }, /owned by a declared capability/],
    [(r) => { r.services[0].input = { type: "list", maxItems: 1, items: { type: "boolean" } }; }, /Expected an object schema/],
    [(r) => { r.components[0].props.fields.columns.schema = { type: "enum", values: ["a", "a"] }; }, /Duplicate declaration/],
    [(r) => { r.components[0].props.fields.columns.schema = { type: "record", maxEntries: -1 }; }, /integer between/],
    [(r) => { r.components[0].props.fields.columns.schema = { type: "list", maxItems: 10001, items: { type: "boolean" } }; }, /integer between/]
  ];
  for (const [change, message] of cases) {
    const definitions = structuredClone(fixtureContracts);
    change(definitions);
    assert.throws(() => createEngineRegistry(definitions), message);
  }
});

test("P11-02 detects multi-node cycles even for capabilities absent from a blueprint", () => {
  const definitions = structuredClone(fixtureContracts);
  const extra = { ...definitions.capabilities[2], key: "booking.secondary@1.0.0" };
  definitions.capabilities[2].dependencies = [extra.key];
  extra.dependencies = [definitions.capabilities[2].key];
  definitions.capabilities.push(extra);
  assert.throws(() => createEngineRegistry(definitions), /dependency cycle/);
});

test("P11-03 pins cannot bypass the explicit component capability to service ownership edge", () => {
  const definitions = structuredClone(fixtureContracts);
  definitions.components[0].events.open = "booking.request@1.0.0";
  assert.throws(() => createEngineRegistry(definitions), /owned by a declared capability/);
  definitions.components[0].capabilities.push("booking.requests@1.0.0");
  const allowed = createEngineRegistry(definitions);
  const input = service();
  input.pages[0].components[0].bindings = { open: "booking.request@1.0.0" };
  const preview = composeBlueprintPreview(input, "en", allowed);
  assert.equal(preview.ok, true);
  assert.equal(preview.pages[0].components[0].events[0].enabled, false);
});

test("P11-04 enforces an inclusive compact UTF-8 aggregate budget in compilation and preview", () => {
  const input = service();
  input.locales.en["extra.message"] = 'é😀\\\"\n';
  const bytes = Buffer.byteLength(JSON.stringify(input));
  assert.equal(compileBlueprint(input, registry, { maxSerializedBytes: bytes }).ok, true);
  const below = compileBlueprint(input, registry, { maxSerializedBytes: bytes - 1 });
  assert.equal(below.ok, false);
  assert.match(below.issues[0].message, /UTF-8 byte budget/);
  assert.equal(composeBlueprintPreview(input, "en", registry, { maxSerializedBytes: bytes - 1 }).ok, false);
  for (const limit of [0, -1, 1.5, Infinity, 1024 * 1024 + 1]) {
    assert.match(compileBlueprint(input, registry, { maxSerializedBytes: limit }).issues[0].message, /Invalid.*budget/);
  }
  for (let index = 0; index < 300; index += 1) {
    input.locales.en[`extra.key-${index}`] = "अ".repeat(490);
  }
  assert.match(compileBlueprint(input, registry).issues[0].message, /UTF-8 byte budget/);
  assert.equal(compileBlueprint(input, registry, { maxSerializedBytes: 1024 * 1024 }).ok, true);
});
