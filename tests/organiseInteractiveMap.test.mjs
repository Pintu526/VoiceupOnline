import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { activeVolunteerAssignments, countVolunteers } from "../src/businessOs/geography/OrganiseGeographicMetrics.ts";
import { LocationBrowserCatalogClient } from "../src/businessOs/location/browser/LocationBrowserCatalogClient.ts";
import { RepositoryLocationApiV1 } from "../src/businessOs/geography/RepositoryLocationApiV1.ts";

const identity = { authority: "LGD", sourceDataset: "india-lgd", datasetVersion: "published" };
const metadata = { ...identity, apiVersion: "v1", readOnly: true, dataset: identity, data: { namespace: "/v1", readOnly: true } };
const asNode = (i) => ({
  ...identity, nodeId: "locality-" + i, level: "district", entityKind: "district",
  officialCode: String(i), label: "Locality " + i, parents: [], lineage: []
});
function clientWith(children) {
  return new LocationBrowserCatalogClient({
    access: { type: "workspace", workspaceId: "workspace" },
    transport: async ({ query }) => query.operation === "metadata"
      ? metadata : { ...metadata, ...children(query) }
  });
}

test("catalog reads 234 siblings in three bounded pages", async () => {
  const offsets = [];
  const items = Array.from({ length: 234 }, (_, i) => asNode(i + 1));
  const client = clientWith(query => {
    offsets.push(query.offset);
    assert.equal(query.resultLimit, 100);
    return { data: { parentNodeId: query.parentNodeId, offset: query.offset,
      nodes: items.slice(query.offset, query.offset + query.resultLimit) } };
  });
  assert.deepEqual(await client.allChildren("parent"), items);
  assert.deepEqual(offsets, [0, 100, 200]);
});

test("catalog refuses truncated legacy responses, duplicate pages and dataset changes", async () => {
  const nodes = Array.from({ length: 100 }, (_, i) => asNode(i + 1));
  for (const flaw of ["legacy", "duplicate", "dataset"]) {
    const client = clientWith(query => ({
      dataset: flaw === "dataset" && query.offset ? { ...identity, datasetVersion: "next" } : identity,
      data: { parentNodeId: query.parentNodeId, offset: flaw === "legacy" ? undefined : query.offset, nodes }
    }));
    await assert.rejects(client.allChildren("parent"));
  }
});

test("catalog stops running pages after the view is cancelled", async () => {
  const controller = new AbortController();
  let calls = 0;
  const client = clientWith(query => {
    calls++;
    controller.abort();
    return { data: { parentNodeId: query.parentNodeId, offset: 0,
      nodes: Array.from({ length: 100 }, (_, i) => asNode(i + 1)) } };
  });
  await assert.rejects(client.allChildren("parent", controller.signal), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("read-only location API forwards bounded offset and rejects invalid values", async () => {
  const calls = [];
  const api = new RepositoryLocationApiV1({
    metadata: async () => ({ datasetVersion: "published" }),
    getNode: async () => ({ nodeId: "parent" }),
    getChildren: async (...args) => { calls.push(args); return [asNode(101)]; }
  });
  const page = await api.handle({ operation: "children", nodeId: "parent", offset: 100, limit: 50 });
  assert.equal(page.httpStatus, 200);
  assert.equal(page.body.data.offset, 100);
  assert.deepEqual(calls, [["parent", 50, 100]]);
  const invalid = await api.handle({ operation: "children", nodeId: "parent", offset: -1, limit: 50 });
  assert.equal(invalid.httpStatus, 400);
  assert.equal(calls.length, 1);
});

test("volunteer metrics deduplicate verified accounts and exclude unrelated and inactive assignments", () => {
  const assignment = { tenant_id: "w", workspace_id: "w", campaign_id: "c",
    role_id: "volunteer", status: "active", account_id: "account", jurisdiction_id: "district" };
  const accepted = activeVolunteerAssignments([assignment, assignment,
    { ...assignment, tenant_id: "another" }, { ...assignment, campaign_id: "other" },
    { ...assignment, status: "suspended" }, { ...assignment, role_id: "coordinator" },
    { ...assignment, revoked_at: "recorded" }, { ...assignment, expires_at: "2025-01-01" },
    { ...assignment, account_id: "unmatched", jurisdiction_id: "unverified" }
  ], "w", "c", Date.parse("2026-12-15"));
  assert.equal(accepted.length, 3);
  const mapped = accepted.map(a => ({ ...a, ids: a.jurisdictionId === "district" ? ["in", "state", "district"] : [] }));
  assert.equal(countVolunteers(mapped, "in"), 1);
  assert.equal(countVolunteers(mapped, "state", "district"), 1);
  assert.equal(countVolunteers(mapped, "state", "unverified"), 0);
});

test("verified map files cover 36 LGD state codes and provide an Odisha district drill-down", () => {
  const load = file => JSON.parse(readFileSync(new URL("../public/geography/india-soi-2023/" + file, import.meta.url)));
  const india = load("india.json");
  const states = india.features.filter(f => /^\d+$/.test(f.code));
  assert.equal(new Set(states.map(f => f.code)).size, 36);
  for (const state of states) {
    assert.match(state.path, /^M[0-9.,LZM-]+Z$/);
    assert.ok(load("state-" + state.code + ".json").features.length);
  }
  assert.ok(load("state-21.json").features.some(f => f.code === "362"));
});
