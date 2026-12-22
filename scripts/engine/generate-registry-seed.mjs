// Generates the Engine registry seed migration from the kernel's own contracts (src/engine/businessRegistry.ts), so the
// database registry and the in-repository registry start identical. Readiness is copied as declared; nothing is certified.
// Run: node --experimental-strip-types scripts/engine/generate-registry-seed.mjs
import { writeFileSync } from "node:fs";
import { businessContracts } from "../../src/engine/businessRegistry.ts";
import { createEngineRegistry } from "../../src/engine/registry.ts";

createEngineRegistry(businessContracts); // refuses to generate from an invalid registry
const q = (value) => `'${String(value).replace(/'/g, "''")}'`;
const arr = (items) => `array[${items.map(q).join(", ")}]::text[]`;
const json = (value) => `${q(JSON.stringify(value))}::jsonb`;

const rows = [];
for (const s of businessContracts.services) rows.push({ kind: "service", c: s, deps: [], services: [], actions: [...s.requiredActions] });
for (const c of businessContracts.capabilities) rows.push({ kind: "capability", c, deps: [...c.dependencies], services: [...c.services], actions: [] });
for (const c of businessContracts.components) rows.push({ kind: "component", c, deps: [...c.capabilities], services: [...new Set(Object.values(c.events))], actions: [] });

// Dependency order: a release is inserted only after everything it references.
const placed = new Set(); const ordered = [];
while (ordered.length < rows.length) {
  const before = ordered.length;
  for (const r of rows) if (!placed.has(r.c.key) && [...r.deps, ...r.services].every((d) => placed.has(d))) { ordered.push(r); placed.add(r.c.key); }
  if (ordered.length === before) throw new Error("Unresolvable registry dependencies.");
}

const lines = [
  "-- GENERATED FILE — DO NOT EDIT MANUALLY.",
  "-- Source: src/engine/businessRegistry.ts (businessContracts). Regenerate: node --experimental-strip-types scripts/engine/generate-registry-seed.mjs",
  "-- Seeds the Engine registry with the kernel's declared contracts and readiness. Nothing is certified by this seed.",
  "begin;",
  ...businessContracts.applicationTypes.map((t) =>
    `insert into engine.application_type (type_key, offerings) values (${q(t.key)}, ${arr(t.offerings)}) on conflict (type_key) do nothing;`),
  ...ordered.map(({ kind, c, deps, services, actions }) =>
    `insert into engine.capability_release (contract_key, kind, contract, declared_readiness, dependencies, services, actions) values (${q(c.key)}, ${q(kind)}, ${json(c)}, ${q(c.readiness ?? "READY")}, ${arr(deps)}, ${arr(services)}, ${arr(actions)}) on conflict (contract_key) do nothing;`),
  "commit;", ""
];
writeFileSync(new URL("../../supabase/migrations/20261219010100_engine_registry_seed.sql", import.meta.url), lines.join("\n"));
console.log(`Seeded ${businessContracts.applicationTypes.length} application types and ${ordered.length} releases.`);
