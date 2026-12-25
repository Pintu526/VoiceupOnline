// Shared fixture for the commercial hierarchy: canonical territories (the real location schema with synthetic nodes),
// a published Home Decor release offered as a blueprint, and helpers that act as real signed-in users.
import { startEngineDb } from "./engineDb.mjs";
import { engineCommands, toEngineError } from "../../src/engine/platform/commands.ts";
import { prepareBlueprint } from "../../src/engine/owner/drafts.ts";
import assert from "node:assert/strict";

export const HOME_DECOR_CATEGORIES = [
  ["furniture", "Furniture"], ["furniture/sofas", "Sofas"], ["furniture/tables", "Tables"], ["lighting", "Lighting"],
  ["furnishings", "Furnishings"], ["handicrafts", "Handicrafts"]
].map(([path, en]) => ({ path: path.split("/"), labels: { en } }));

// As on Development: below the country, only Odisha has a canonical dataset.
const NODES = [["in", null, "country", "India"], ["in-state-odisha", "in", "state", "Odisha"], ["in-state-odisha-district-362", "in-state-odisha", "district", "Khordha"]];

export async function seedTerritories(db) {
  await db.admin.query(db.migration("20260914000000_location_platform_canonical_schema_v1"));
  const { rows: [{ id }] } = await db.admin.query(`INSERT INTO location.datasets (authority, source_dataset, dataset_version, effective_date, checksum, status)
    VALUES ('Synthetic', 'test', '1', '2026-01-01', 'x', 'active') RETURNING id`);
  for (const [node, , level, name] of NODES) await db.admin.query(`INSERT INTO location.nodes (dataset_id, node_id, level, entity_kind, display_name, display_name_normalized)
    VALUES ($1, $2, $3, $3, $4, lower($4))`, [id, node, level, name]);
  const parent = Object.fromEntries(NODES.map(([n, p]) => [n, p]));
  for (const [node] of NODES) for (let up = parent[node], depth = 1; up; up = parent[up], depth += 1) {
    await db.admin.query("INSERT INTO location.lineage (dataset_id, descendant_node_id, ancestor_node_id, depth) VALUES ($1, $2, $3, $4)", [id, node, up, depth]);
  }
  await db.admin.query(`INSERT INTO location.dataset_releases (scope_key, geographic_scope, authority, source_dataset, dataset_id) VALUES ('t', 'India', 'Synthetic', 'test', $1)`, [id]);
}

export async function rejects(promise, status, code) {
  try { await promise; } catch (error) {
    const e = toEngineError(error);
    assert.equal(`${e.status} ${e.code}`, `${status} ${code}`, `${error.code} ${error.message} ${error.detail ?? ""}`);
    return e;
  }
  assert.fail(`expected ${status} ${code}`);
}

export const homeDecorDraft = (offerings = ["Teak sofa", "Brass lamp"]) => ({ id: "11111111-1111-4111-8111-111111111111", idea: "Home decor marketplaces for every region",
  name: "Home Decor", model: "hybrid", catalogue: true, bookings: false, offerings });

export async function startSaas({ applyEngine = true, applyForward = true } = {}) {
  const db = await startEngineDb({ applyEngine, applyForward });
  await seedTerritories(db);
  const service = await db.as("service_role");
  const people = {};
  /** Signs a person up (account and own workspace) and returns `rpc(name, args...)` acting as them. */
  async function person(name, { platformAdmin = false, workspace = false } = {}) {
    const u = await db.user(`${name}@example.test`, { platformAdmin });
    if (workspace) await db.workspace(`ws-${name}`, [u]);
    const client = await db.as("authenticated", u.id);
    const named = async (fn, args = {}) => {
      const keys = Object.keys(args);
      const values = keys.map((k) => args[k] !== null && typeof args[k] === "object" && !(k === "p_scope_path" || k.endsWith("_path") || k.endsWith("_ids") || k === "p_duties" || k === "p_starts") ? JSON.stringify(args[k]) : args[k]);
      return (await client.query(`SELECT public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) AS r`, values)).rows[0].r;
    };
    return (people[name] = { ...u, client, rpc: named });
  }
  const serviceRpc = async (fn, args) => {
    const keys = Object.keys(args);
    const values = keys.map((k) => args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]);
    return (await service.query(`SELECT public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) AS r`, values)).rows[0].r;
  };
  /** Publishes a release exactly as the owner console does: the shared kernel through the Engine commands. */
  async function publish(actor, key, draft, revision, dna = { ...prepareBlueprint(draft, "en"), key }) {
    const ctx = { actor: actor.id, serviceRpc, userRpc: (fn, args) => actor.rpc(fn, args) };
    if (revision === null) await engineCommands.createApplication(ctx, { applicationKey: key, name: draft.name });
    const saved = await engineCommands.saveDraft(ctx, { applicationKey: key, expectedRevision: revision, dna });
    assert.deepEqual(saved.issues, []);
    return engineCommands.publishVersion(ctx, { applicationKey: key, expectedDraftRevision: saved.revision, previewSha256: saved.sha256 });
  }
  return { ...db, person, people, publish };
}
