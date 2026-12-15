import test from "node:test";
import assert from "node:assert/strict";
import { inGeographicScope, verifiedGeographicIds } from "../src/businessOs/geography/OrganiseGeographicMetrics.ts";

test("regional aggregation accepts only verified LGD identities and their canonical lineage", () => {
  const reference = { verificationState: "canonical_verified", sourceDataset: "india-lgd", canonicalNodeId: "village-1", lineageSnapshot: [{ canonicalNodeId: "district-1" }, { canonicalNodeId: "state-1" }] };
  const ids = verifiedGeographicIds(reference);
  assert.deepEqual(ids, ["village-1", "district-1", "state-1"]);
  assert.equal(inGeographicScope(ids, "state-1"), true);
  assert.equal(inGeographicScope(ids, "state-2"), false);
  assert.equal(inGeographicScope(ids, "in"), true);
  assert.deepEqual(verifiedGeographicIds({ ...reference, verificationState: "unverified_custom" }), []);
  assert.deepEqual(verifiedGeographicIds({ ...reference, sourceDataset: "other" }), []);
  assert.equal(inGeographicScope([], "in"), false);
});
