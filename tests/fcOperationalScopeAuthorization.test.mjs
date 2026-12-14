import test from "node:test";
import assert from "node:assert/strict";
import { verifyOperationalScopes } from "../supabase/functions/voiceup-field-collection/operationalScopes.ts";
import { getAuthorizedDestinations, getDestinationWorkspaceSelection, loadAccountEntryAccessManifest } from "../src/accountAccess.ts";

test("campaign discovery returns only canonical actor, scope and role verdicts", async () => {
  const make = (campaignId) => ({ workspaceId: "workspace", campaignId });
  const candidates = ["review", "expired", "foreignActor", "foreignWorkspace", "foreignCampaign", "unsupported", "missing"].map(make);
  candidates.push(make("review"));
  const seen = [];
  const result = await verifyOperationalScopes(candidates, "actor", async (scope) => {
    seen.push(scope.campaignId);
    const base = { ...scope, authorized: true, actorUserId: "actor", operationalRole: "reviewer" };
    switch (scope.campaignId) {
      case "expired": return { ...base, authorized: false };
      case "foreignActor": return { ...base, actorUserId: "other" };
      case "foreignWorkspace": return { ...base, workspaceId: "other" };
      case "foreignCampaign": return { ...base, campaignId: "other" };
      case "unsupported": return { ...base, operationalRole: "viewer" };
      case "missing": return null;
      default: return base;
    }
  });
  assert.deepEqual(result, [{ ...make("review"), operationalRole: "reviewer" }]);
  assert.equal(seen.filter((campaignId) => campaignId === "review").length, 1);
});

test("authorization failure rejects discovery and campaign scope discovery bounds parallel reads", async () => {
  const scopes = Array.from({ length: 25 }, (_, i) => ({ workspaceId: "workspace", campaignId: String(i) }));
  let running = 0;
  let maxRunning = 0;
  const authorized = await verifyOperationalScopes(scopes, "actor", async (scope) => {
    maxRunning = Math.max(maxRunning, ++running);
    await new Promise((resolve) => setImmediate(resolve));
    running--;
    return { ...scope, authorized: true, actorUserId: "actor", operationalRole: "collector" };
  });
  assert.equal(authorized.length, scopes.length);
  assert.ok(maxRunning <= 8);
  await assert.rejects(
    verifyOperationalScopes(scopes, "actor", async () => { throw new Error("authorization unavailable"); }),
    /authorization unavailable/
  );
});

test("server-verified reviewer scopes provide a portal launcher without workspace admin selection", async () => {
  const access = { schemaVersion: 1, user: { id: "reviewer", email: "reviewer@example.test" } };
  const client = { rpc: async () => ({ data: access, error: null }) };
  const scope = { workspaceId: "tenant-a", campaignId: "review-this", operationalRole: "reviewer" };
  const result = { actorUserId: "reviewer", verifiedScopeContract: 1, campaigns: [scope, scope] };
  const verified = await loadAccountEntryAccessManifest(client, async () => result);
  const [destination] = getAuthorizedDestinations(verified);
  assert.equal(getAuthorizedDestinations(verified).length, 1);
  assert.equal(verified.hasAuthorizedAccess, true);
  assert.equal(destination.path, "/field-collection?workspaceId=tenant-a&campaignId=review-this");
  assert.equal(getDestinationWorkspaceSelection(destination), undefined);
  for (const response of [{ ...result, actorUserId: "other" }, { ...result, verifiedScopeContract: undefined }]) {
    const manifest = await loadAccountEntryAccessManifest(client, async () => response);
    assert.deepEqual(getAuthorizedDestinations(manifest), []);
  }
  const unavailable = await loadAccountEntryAccessManifest(client, async () => { throw new Error("unavailable"); });
  assert.deepEqual(getAuthorizedDestinations(unavailable), []);
});

