import assert from "node:assert/strict";
import test from "node:test";
import {
  collectForeignCampaignOwnership,
  validateCampaignAdminWorkspaceChange,
  validateWorkspaceStateOwnership,
  WorkspaceOwnershipError
} from "../supabase/functions/_shared/workspaceOwnership.ts";

const baseState = {
  organization: { id: "org-a", name: "Organization A" },
  campaigns: [
    { id: "campaign-a", slug: "campaign-a", title: "Campaign A", status: "Published" },
    { id: "campaign-b", slug: "campaign-b", title: "Campaign B", status: "Draft" }
  ],
  signers: [
    { id: "signer-a", campaignId: "campaign-a", name: "A" },
    { id: "signer-b", campaignId: "campaign-b", name: "B" }
  ],
  scanItems: [],
  auditLogs: []
};

function clone(value) {
  return structuredClone(value);
}

function expectOwnershipError(callback, code) {
  assert.throws(callback, (error) => {
    assert.ok(error instanceof WorkspaceOwnershipError);
    assert.equal(error.code, code);
    return true;
  });
}

test("P03-E/F: editing one same-workspace campaign preserves the unrelated campaign", () => {
  const requested = clone(baseState);
  requested.campaigns[1].title = "Campaign B updated";
  assert.doesNotThrow(() => validateWorkspaceStateOwnership({
    workspaceId: "workspace-a",
    authoritativeState: baseState,
    requestedState: requested
  }));
  assert.deepEqual(requested.campaigns[0], baseState.campaigns[0]);
});

test("P03-I: organization identity replacement is rejected", () => {
  const requested = clone(baseState);
  requested.organization.id = "org-foreign";
  expectOwnershipError(() => validateWorkspaceStateOwnership({
    workspaceId: "workspace-a",
    authoritativeState: baseState,
    requestedState: requested
  }), "organization_identity_change_forbidden");
});

test("P03-J: an existing campaign cannot be removed", () => {
  const requested = clone(baseState);
  requested.campaigns = requested.campaigns.slice(1);
  expectOwnershipError(() => validateWorkspaceStateOwnership({
    workspaceId: "workspace-a",
    authoritativeState: baseState,
    requestedState: requested
  }), "campaign_removal_forbidden");
});

test("P03-G/H: a campaign identity owned by another workspace cannot be inserted", () => {
  const foreignOwnership = collectForeignCampaignOwnership([{
    id: "workspace-b",
    data: {
      campaigns: [{ id: "campaign-foreign", slug: "foreign-campaign" }]
    }
  }], "workspace-a");
  const requested = clone(baseState);
  requested.campaigns.push({ id: "campaign-foreign", slug: "local-looking-slug", title: "Foreign" });
  expectOwnershipError(() => validateWorkspaceStateOwnership({
    workspaceId: "workspace-a",
    authoritativeState: baseState,
    requestedState: requested,
    foreignOwnership
  }), "foreign_campaign_forbidden");
});

test("P03-H: ambiguous duplicate campaign ids and slugs are rejected", () => {
  const requested = clone(baseState);
  requested.campaigns.push({ id: "campaign-a", slug: "CAMPAIGN-A", title: "Duplicate" });
  expectOwnershipError(() => validateWorkspaceStateOwnership({
    workspaceId: "workspace-a",
    authoritativeState: baseState,
    requestedState: requested
  }), "duplicate_campaign_identity");
});

test("P03-K: foreign signer association and signer campaign reassignment are rejected", () => {
  const foreignAssociation = clone(baseState);
  foreignAssociation.signers.push({ id: "signer-x", campaignId: "campaign-foreign" });
  expectOwnershipError(() => validateWorkspaceStateOwnership({
    workspaceId: "workspace-a",
    authoritativeState: baseState,
    requestedState: foreignAssociation
  }), "signer_campaign_forbidden");

  const reassignment = clone(baseState);
  reassignment.signers[0].campaignId = "campaign-b";
  expectOwnershipError(() => validateWorkspaceStateOwnership({
    workspaceId: "workspace-a",
    authoritativeState: baseState,
    requestedState: reassignment
  }), "signer_campaign_change_forbidden");
});

test("P03-N: Campaign Admin may change only assigned campaign resources", () => {
  const assignedEdit = clone(baseState);
  assignedEdit.campaigns[1].title = "Assigned edit";
  assignedEdit.signers[1].name = "Assigned supporter edit";
  assert.doesNotThrow(() => validateCampaignAdminWorkspaceChange({
    authoritativeState: baseState,
    requestedState: assignedEdit,
    assignedCampaignIds: new Set(["campaign-b"])
  }));

  const foreignEdit = clone(baseState);
  foreignEdit.campaigns[0].title = "Unauthorized edit";
  expectOwnershipError(() => validateCampaignAdminWorkspaceChange({
    authoritativeState: baseState,
    requestedState: foreignEdit,
    assignedCampaignIds: new Set(["campaign-b"])
  }), "campaign_admin_scope_forbidden");

  const organizationEdit = clone(baseState);
  organizationEdit.organization.name = "Unauthorized workspace edit";
  expectOwnershipError(() => validateCampaignAdminWorkspaceChange({
    authoritativeState: baseState,
    requestedState: organizationEdit,
    assignedCampaignIds: new Set(["campaign-b"])
  }), "campaign_admin_scope_forbidden");
});
