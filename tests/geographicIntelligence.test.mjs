import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGeographicIntelligenceModel,
  defaultGeographicSelection,
  geographicMetricValue,
  isAppointedCoordinator
} from "../src/businessOs/geography/GeographicIntelligenceModel.ts";

function canonicalReference({ stateId, stateLabel, districtId, districtLabel }) {
  return {
    schemaVersion: "voiceup.location-reference/v1",
    verificationState: "canonical_verified",
    canonicalNodeId: districtId,
    officialCode: districtId,
    labelSnapshot: districtLabel,
    level: "district",
    entityKind: "district",
    authority: "synthetic-authority",
    sourceDataset: "synthetic-fixture",
    datasetVersion: "1",
    parents: [],
    lineageSnapshot: [
      { canonicalNodeId: stateId, officialCode: stateId, labelSnapshot: stateLabel, level: "state", entityKind: "state" }
    ],
    validation: { validatedAt: "2026-01-01T00:00:00.000Z", validatorVersion: "test" }
  };
}

function signer(id, locationReference, overrides = {}) {
  return {
    id,
    campaignId: "campaign-a",
    name: id,
    email: "",
    phone: "",
    whatsappNumber: "",
    telegramHandle: "",
    otpVerified: false,
    selectedAuthorityId: "",
    selectedAuthorityName: "",
    state: "",
    district: "",
    block: "",
    panchayat: "",
    address: "",
    postalCode: "",
    locationReference,
    comment: "",
    source: "online",
    status: "pending",
    signedAt: "2026-01-01T00:00:00.000Z",
    ...overrides
  };
}

test("canonical aggregation uses identifiers, deduplicates supporters, and keeps unresolved records separate", () => {
  const first = signer("supporter-1", canonicalReference({ stateId: "state-1", stateLabel: "Same label", districtId: "district-1", districtLabel: "North" }), { otpVerified: true });
  const second = signer("supporter-2", canonicalReference({ stateId: "state-2", stateLabel: "Same label", districtId: "district-2", districtLabel: "South" }), { source: "field" });
  const unresolved = signer("supporter-3", { schemaVersion: "voiceup.location-reference/v1", verificationState: "legacy_unresolved", canonicalNodeId: null, officialCode: null, labelSnapshot: "Same label" });

  const model = buildGeographicIntelligenceModel([first, first, second, unresolved], "state");

  assert.equal(model.totalSupporters, 3);
  assert.equal(model.unresolvedSupporters, 1);
  assert.equal(model.rows.length, 2);
  assert.notEqual(model.rows[0].key, model.rows[1].key);
  assert.equal(model.rows.reduce((sum, row) => sum + row.supporters, 0), 2);
  assert.equal(model.rows.reduce((sum, row) => sum + geographicMetricValue(row, "verified"), 0), 1);
  assert.equal(model.rows.reduce((sum, row) => sum + geographicMetricValue(row, "fieldCollection"), 0), 1);
});

test("drill-down selection filters by canonical ancestor identity", () => {
  const stateOne = canonicalReference({ stateId: "state-1", stateLabel: "State A", districtId: "district-1", districtLabel: "District A" });
  const stateTwo = canonicalReference({ stateId: "state-2", stateLabel: "State B", districtId: "district-2", districtLabel: "District B" });
  const model = buildGeographicIntelligenceModel(
    [signer("one", stateOne), signer("two", stateTwo)],
    "district",
    [{ level: "state", canonicalNodeId: "state-1", label: "State A" }]
  );

  assert.deepEqual(model.rows.map((row) => row.canonicalNodeId), ["district-1"]);
  assert.equal(model.totalSupporters, 1);
});

test("only approved records with an authoritative coordinator id count as appointed", () => {
  const approved = signer("approved", null, {
    coordinatorApplication: { status: "Approved", authoritativeCoordinatorId: "coordinator-1" }
  });
  const approvalWithoutIdentity = signer("missing-id", null, {
    coordinatorApplication: { status: "Approved" }
  });
  const pending = signer("pending", null, {
    coordinatorApplication: { status: "Pending Approval", authoritativeCoordinatorId: "coordinator-2" }
  });

  assert.equal(isAppointedCoordinator(approved), true);
  assert.equal(isAppointedCoordinator(approvalWithoutIdentity), false);
  assert.equal(isAppointedCoordinator(pending), false);
});

test("state-scoped campaigns default to their canonical state while national campaigns remain at India", () => {
  const locationReference = canonicalReference({ stateId: "state-1", stateLabel: "State A", districtId: "district-1", districtLabel: "District A" });
  assert.deepEqual(defaultGeographicSelection({ campaignScope: "state_province", locationReference }), [
    { level: "state", canonicalNodeId: "state-1", label: "State A" }
  ]);
  assert.deepEqual(defaultGeographicSelection({ campaignScope: "national", locationReference }), []);
});
