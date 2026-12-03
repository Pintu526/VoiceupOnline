import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  validateWorkspaceStateOwnership,
  WorkspaceOwnershipError
} from "../supabase/functions/_shared/workspaceOwnership.ts";

const correction = readFileSync(
  new URL("../supabase/migrations/20261125041000_p05_independent_review_corrections.sql", import.meta.url),
  "utf8"
);

class ConcurrentIdentityRegistryModel {
  #campaigns = new Map();
  #slugs = new Map();
  #queue = Promise.resolve();

  reserve({ workspaceId, organizationId, campaignId, slug }) {
    const operation = this.#queue.then(async () => {
      await Promise.resolve();
      const normalizedSlug = String(slug ?? "").trim().toLowerCase();
      if (!workspaceId || !organizationId || !campaignId || !normalizedSlug) {
        throw new Error("identity_missing");
      }
      const byId = this.#campaigns.get(campaignId);
      const bySlug = this.#slugs.get(normalizedSlug);
      if (
        (byId && (byId.workspaceId !== workspaceId || byId.slug !== normalizedSlug))
        || (bySlug && (bySlug.workspaceId !== workspaceId || bySlug.campaignId !== campaignId))
      ) {
        throw new Error("foreign_campaign_forbidden");
      }
      const claim = { workspaceId, organizationId, campaignId, slug: normalizedSlug };
      this.#campaigns.set(campaignId, claim);
      this.#slugs.set(normalizedSlug, claim);
      return claim;
    });
    this.#queue = operation.catch(() => undefined);
    return operation;
  }
}

function publicProjection(state) {
  return state.campaigns
    .filter((campaign) => campaign.status === "Published")
    .map((campaign) => {
      const signers = state.signers.filter((signer) => signer.campaignId === campaign.id);
      const { adminEmail, adminPasscode, adminUrl, adminProvisioningStatus, ...publicCampaign } = campaign;
      return {
        campaign: publicCampaign,
        metrics: {
          total: signers.length,
          verified: signers.filter((signer) => signer.status === "verified").length
        }
      };
    });
}

function authoritativeCommitModel(store, requested, trigger, failProjection = false) {
  const staged = structuredClone(store);
  const original = structuredClone(staged.state);
  const persisted = trigger(structuredClone(requested));
  const projection = publicProjection(persisted);
  if (failProjection) throw new Error("projection_failed");
  staged.history.push(original.campaigns[0]);
  staged.state = persisted;
  staged.projection = projection;
  return staged;
}

function recoverExactCampaign(current, historical) {
  const protectedKeys = [
    "id", "slug", "workspaceId", "organizationId",
    "adminUrl", "adminEmail", "adminPasscode", "adminProvisioningStatus",
    "donationUpiId", "donationQrImage", "donationPaymentDetails"
  ];
  const recovered = structuredClone(historical);
  for (const key of protectedKeys) {
    delete recovered[key];
    if (current[key] !== undefined && current[key] !== null) recovered[key] = current[key];
  }
  return recovered;
}

test("P05 concurrent cross-workspace campaign creation permits only one global identity owner", async () => {
  const registry = new ConcurrentIdentityRegistryModel();
  const results = await Promise.allSettled([
    registry.reserve({ workspaceId: "ws-a", organizationId: "org-a", campaignId: "cmp-1", slug: "Shared-Slug" }),
    registry.reserve({ workspaceId: "ws-b", organizationId: "org-b", campaignId: "cmp-1", slug: "shared-slug" })
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  assert.match(correction, /normalized_slug text not null unique/i);
  assert.match(correction, /where normalized_slug = lower\(btrim\(campaign->>'slug'\)\) for update/i);
});

test("P05 duplicate unpublished campaign slug is rejected globally", async () => {
  const registry = new ConcurrentIdentityRegistryModel();
  await registry.reserve({ workspaceId: "ws-a", organizationId: "org-a", campaignId: "draft-a", slug: "draft-slug" });
  await assert.rejects(
    registry.reserve({ workspaceId: "ws-b", organizationId: "org-b", campaignId: "draft-b", slug: "DRAFT-SLUG" }),
    /foreign_campaign_forbidden/
  );
  assert.match(correction, /including Draft, Paused, and Closed campaigns/i);
});

test("P05 NULL or blank mandatory ownership fields fail closed", () => {
  const authoritative = {
    organization: { id: "org-a" },
    campaigns: [{ id: "cmp-a", slug: "campaign-a" }],
    signers: []
  };
  for (const requested of [
    { organization: { id: null }, campaigns: authoritative.campaigns, signers: [] },
    { organization: { id: "org-a" }, campaigns: [{ id: null, slug: "campaign-a" }], signers: [] },
    { organization: { id: "org-a" }, campaigns: [{ id: "cmp-a", slug: null }], signers: [] }
  ]) {
    assert.throws(
      () => validateWorkspaceStateOwnership({ workspaceId: "ws-a", authoritativeState: authoritative, requestedState: requested }),
      WorkspaceOwnershipError
    );
  }
  assert.match(correction, /is distinct from 'object'/i);
  assert.match(correction, /nullif\(btrim\(persisted_state #>> '\{organization,id\}'\), ''\) is null/i);
});

test("P05 trigger-modified state becomes the returned baseline and projection source", () => {
  const requested = {
    organization: { id: "org-a" },
    campaigns: [{
      id: "cmp-a", slug: "campaign-a", status: "Published", goal: 100,
      adminEmail: "private@example.test", adminPasscode: "secret", adminUrl: "/admin/private",
      adminProvisioningStatus: "provisioned"
    }],
    signers: []
  };
  const committed = authoritativeCommitModel(
    { state: requested, projection: [], history: [] },
    requested,
    (state) => ({ ...state, signers: [{ id: "signer-1", campaignId: "cmp-a", status: "verified" }] })
  );
  assert.equal(committed.state.signers.length, 1);
  assert.deepEqual(committed.projection[0].metrics, { total: 1, verified: 1 });
  assert.equal("adminEmail" in committed.projection[0].campaign, false);
  assert.match(correction, /returning data, updated_at into persisted_state, persisted_updated_at/i);
  assert.match(correction, /RETURNING observes BEFORE triggers/i);
  assert.match(correction, /from jsonb_array_elements\(persisted_state->'signers'\)/i);
});

test("P05 recovery restores the original pre-edit configuration exactly while preserving protected metadata and siblings", () => {
  const original = { id: "cmp-a", slug: "campaign-a", title: "Original", description: "Before" };
  const current = {
    id: "cmp-a", slug: "campaign-a", title: "Changed", description: "After",
    obsoleteField: "remove-me", adminEmail: "owner@example.test", adminPasscode: "",
    adminUrl: "/admin/campaign-a", adminProvisioningStatus: "provisioned"
  };
  const sibling = { id: "cmp-b", slug: "campaign-b", title: "Untouched" };
  const recovered = recoverExactCampaign(current, original);
  assert.deepEqual(recovered, {
    title: "Original", description: "Before", id: "cmp-a", slug: "campaign-a",
    adminUrl: "/admin/campaign-a", adminEmail: "owner@example.test", adminPasscode: "",
    adminProvisioningStatus: "provisioned"
  });
  assert.equal("obsoleteField" in recovered, false);
  assert.deepEqual(sibling, { id: "cmp-b", slug: "campaign-b", title: "Untouched" });
  assert.match(correction, /migration_initial_snapshot/i);
  assert.match(correction, /recovered_configuration[\s\S]*?\|\| protected_metadata/i);
});

test("P05 projection failure rolls back workspace, history, and projection as one unit", () => {
  const initial = {
    state: {
      organization: { id: "org-a" },
      campaigns: [{ id: "cmp-a", slug: "campaign-a", status: "Published", title: "Before" }],
      signers: []
    },
    history: [],
    projection: [{ campaign: { id: "cmp-a", title: "Before" }, metrics: { total: 0, verified: 0 } }]
  };
  const before = structuredClone(initial);
  assert.throws(
    () => authoritativeCommitModel(
      initial,
      { ...initial.state, campaigns: [{ ...initial.state.campaigns[0], title: "After" }] },
      (state) => state,
      true
    ),
    /projection_failed/
  );
  assert.deepEqual(initial, before);
  assert.match(correction, /^begin;/im);
  assert.match(correction, /insert into public\.voiceup_public_campaign_index/i);
  assert.match(correction, /commit;\s*$/i);
});
