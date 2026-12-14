import assert from "node:assert/strict";
import test from "node:test";
import {
  ROLE_PERSISTENCE_DESIGN,
  getRoleManagementCopy,
  validateRoleAtomicMutation
} from "../src/businessOs/roles/index.ts";

const scope = {
  tenantId: "tenant-1",
  workspaceId: "workspace-1",
  campaignId: "campaign-1",
  jurisdictionId: "district-khordha",
  jurisdictionPath: ["india", "state-odisha", "district-khordha"]
};

test("atomic persistence contract requires authoritative scope, optimistic versions, and audit evidence", () => {
  const valid = {
    operationId: "decision-1",
    scope,
    expectedVersions: [{ entity: "application", id: "application-1", version: 1 }],
    nextState: {
      invitations: [],
      applications: [],
      assignments: [],
      reportingRelationships: [],
      audit: [{
        id: "decision-1:audit",
        action: "role.application.approved",
        actorAccountId: "admin-1",
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        campaignId: scope.campaignId,
        occurredAt: "2026-12-10T10:00:00.000Z",
        metadata: {}
      }],
      notifications: []
    }
  };
  assert.deepEqual(validateRoleAtomicMutation(valid), []);
  assert.ok(validateRoleAtomicMutation({ ...valid, operationId: "", expectedVersions: [] }).includes("operation_id_required"));
  assert.ok(validateRoleAtomicMutation({ ...valid, nextState: { ...valid.nextState, audit: [] } }).includes("atomic_audit_event_required"));
});

test("persistence design declares RLS, uniqueness, and decision-assignment atomicity", () => {
  assert.ok(ROLE_PERSISTENCE_DESIGN.rowLevelSecurity.some((rule) => rule.includes("tenant_id")));
  assert.ok(ROLE_PERSISTENCE_DESIGN.uniqueConstraints.some((rule) => rule.includes("active assignment")));
  assert.ok(ROLE_PERSISTENCE_DESIGN.atomicBoundary.includes("decision and assignment"));
  assert.ok(ROLE_PERSISTENCE_DESIGN.atomicBoundary.includes("domain audit and notification outbox"));
});

test("applicant and reviewer copy is complete in English, Hindi, and Odia", () => {
  for (const locale of ["en", "hi", "or"]) {
    const copy = getRoleManagementCopy(locale);
    for (const key of [
      "applicationStatus",
      "submitted",
      "under_review",
      "more_information_required",
      "approved",
      "rejected",
      "withdraw",
      "reviewerDecision",
      "reason",
      "approve",
      "reject",
      "requestInformation"
    ]) assert.ok(copy[key].trim(), `${locale}:${key}`);
  }
});
