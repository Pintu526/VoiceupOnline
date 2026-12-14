import assert from "node:assert/strict";
import test from "node:test";
import {
  projectWorkspaceStateForAssignedCampaigns as project,
  reconstructFullWorkspaceStateFromScopedProjection as reconstruct
} from "../supabase/functions/_shared/workspaceOwnership.ts";
import { evaluateGovernanceSecurityPolicy as evaluate } from "../supabase/functions/_shared/securityGovernancePolicy.ts";

const organization = {
  id: "org", name: "Example", plan: "Trial", ownerEmail: "private-owner", billingEmail: "private-billing",
  signatureWalletBalanceInr: 4728, signaturePriceInr: 52, lastSignaturePin: "private-pin",
  signaturePinPrefix: "private-prefix", entitlementAuditLog: [{ operator: "private-actor" }],
  subscriptionId: "private-subscription", paymentReference: "private-reference",
  addedLater: "private-future-field", locationGovernance: { state: "Odisha", lockLevel: "state" }
};
const authoritativeState = { organization, campaigns: [{ id: "a" }, { id: "b" }] };

test("R01 scoped organization withholds wallet and PIN fields from assigned and unassigned readers", () => {
  for (const ids of [[], ["a"]]) {
    const scoped = project(authoritativeState, new Set(ids));
    assert.equal(scoped.organization.id, "org");
    assert.equal(scoped.organization.name, "Example");
    assert.deepEqual(scoped.organization.locationGovernance, organization.locationGovernance);
    assert.deepEqual(scoped.campaigns.map(({ id }) => id), ids);
    assert.doesNotMatch(JSON.stringify(scoped), /private-/);
    for (const name of ["signatureWalletBalanceInr", "signaturePriceInr", "lastSignaturePin", "signaturePinPrefix"]) {
      assert.equal(Object.hasOwn(scoped.organization, name), false);
    }
  }
});

test("R01 legitimate edits retain server-only fields and reject a reintroduced wallet", () => {
  const assignedCampaignIds = new Set(["a"]);
  const scopedRequestedState = structuredClone(project(authoritativeState, assignedCampaignIds));
  scopedRequestedState.campaigns[0].title = "updated";
  const save = () => reconstruct({ authoritativeState, scopedRequestedState, assignedCampaignIds });
  const result = save();
  assert.deepEqual(result.organization, organization);
  assert.deepEqual(result.campaigns.find(c => c.id === "b"), { id: "b" });
  assert.equal(result.campaigns.find(c => c.id === "a").title, "updated");
  scopedRequestedState.organization.signatureWalletBalanceInr = 0;
  assert.throws(save, /campaign_admin_scope_forbidden/);
});

const nowMs = 1_800_000_000_000;
function policy(settings, options = {}) {
  return evaluate({ effectiveSettings: settings, jwtClaims: {}, nowMs, ...options });
}
test("R04 customer sessions cannot borrow unrelated bearer assurance or issuance time", () => {
  const input = { hasCustomerSession: true, jwtClaims: { aal: "aal2", iat: nowMs / 1000 } };
  assert.equal(policy({ "security.mfa_required": true }, input).allowed, false);
  assert.equal(policy({ "security.session_timeout_minutes": 5 }, input).allowed, false);
  assert.equal(policy({ "security.mfa_required": false, "security.session_timeout_minutes": 5 },
    { ...input, customerSessionCreatedAt: new Date(nowMs - 3000).toISOString() }).allowed, true);
});
test("R04 missing, invalid, future and expired issuance time cannot satisfy a timeout", () => {
  for (const iat of [undefined, NaN, (nowMs + 1000) / 1000, (nowMs - 301000) / 1000]) {
    assert.equal(policy({ "security.session_timeout_minutes": 5 }, { jwtClaims: { iat } }).allowed, false);
  }
  assert.equal(policy({ "security.mfa_required": true, "security.session_timeout_minutes": 5 },
    { jwtClaims: { aal: "aal2", iat: nowMs / 1000 } }).allowed, true);
});
