import assert from "node:assert/strict";
import test from "node:test";
import {
  WorkspaceContextSaveQueue,
  WorkspaceEditingContextCoordinator,
  WorkspaceEditingContextError
} from "../src/workspaceEditingContext.ts";
import {
  createBrowserPersistenceScope,
  scopedBrowserPersistenceKey
} from "../src/browserPersistenceScope.ts";

function identity(overrides = {}) {
  return {
    workspaceId: "workspace-a",
    selectedWorkspaceId: "workspace-a",
    principalId: "user-a",
    customerSessionToken: "",
    ...overrides
  };
}

function expectContextError(callback, code) {
  assert.throws(callback, (error) => {
    assert.ok(error instanceof WorkspaceEditingContextError);
    assert.equal(error.code, code);
    return true;
  });
}

test("P02-C-R: an older overlapping load cannot activate after a newer load starts", () => {
  const coordinator = new WorkspaceEditingContextCoordinator();
  const first = coordinator.beginLoad();
  const second = coordinator.beginLoad();

  expectContextError(() => coordinator.activate(first, identity()), "stale_load");
  const active = coordinator.activate(second, identity());
  assert.equal(coordinator.isCurrent(active), true);
});

test("P02-C-O/P: workspace transition or logout rejects the originating save context", () => {
  const coordinator = new WorkspaceEditingContextCoordinator();
  const context = coordinator.activate(coordinator.beginLoad(), identity());

  coordinator.invalidate("workspace_selection_changed");
  expectContextError(() => coordinator.requireCurrent(context, identity()), "stale_context");

  const next = coordinator.activate(coordinator.beginLoad(), identity());
  coordinator.invalidate("logout");
  expectContextError(() => coordinator.requireCurrent(next, identity()), "stale_context");
});

test("P02-C-Q: a principal change rejects a save even when the workspace is unchanged", () => {
  const coordinator = new WorkspaceEditingContextCoordinator();
  const context = coordinator.activate(coordinator.beginLoad(), identity());
  expectContextError(
    () => coordinator.requireCurrent(context, identity({ principalId: "user-b" })),
    "principal_mismatch"
  );
});

test("P02-C-C: a customer-session change rejects a customer-only workspace save", () => {
  const coordinator = new WorkspaceEditingContextCoordinator();
  const customerIdentity = identity({ principalId: "", customerSessionToken: "session-a" });
  const context = coordinator.activate(coordinator.beginLoad(), customerIdentity);
  assert.equal(context.authenticationKind, "customer_session");
  assert.equal("customerSessionToken" in context, false, "opaque context must not expose the token");
  expectContextError(
    () => coordinator.requireCurrent(
      context,
      identity({ principalId: "", customerSessionToken: "session-b" })
    ),
    "customer_session_mismatch"
  );
});

test("P02-C-T: a stale completion cannot become current after a newer workspace load", () => {
  const coordinator = new WorkspaceEditingContextCoordinator();
  const staleContext = coordinator.activate(coordinator.beginLoad(), identity());
  const nextTicket = coordinator.beginLoad();
  const currentContext = coordinator.activate(nextTicket, identity({
    workspaceId: "workspace-b",
    selectedWorkspaceId: "workspace-b"
  }));

  assert.equal(coordinator.isCurrent(staleContext), false);
  assert.equal(coordinator.isCurrent(currentContext), true);
  expectContextError(() => coordinator.requireCurrent(staleContext, identity()), "stale_context");
});

test("P02-C-S: overlapping saves for one context execute in request order", async () => {
  const coordinator = new WorkspaceEditingContextCoordinator();
  const context = coordinator.activate(coordinator.beginLoad(), identity());
  const queue = new WorkspaceContextSaveQueue();
  const events = [];
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });

  const first = queue.enqueue(context, async () => {
    events.push("first:start");
    await firstGate;
    events.push("first:end");
  });
  const second = queue.enqueue(context, async () => {
    events.push("second:start");
    events.push("second:end");
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["first:start"]);
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(events, ["first:start", "first:end", "second:start", "second:end"]);
});

test("P02-C-X: public, campaign-admin, and workspace browser state use disjoint ownership keys", () => {
  const legacyKey = "voiceup-world-class-campaigns-v4-campaigns";
  const publicScope = createBrowserPersistenceScope({ publicCampaignSlug: "Campaign-A" });
  const adminScope = createBrowserPersistenceScope({ campaignAdminSlug: "Campaign-A" });
  const workspaceA = createBrowserPersistenceScope({ workspaceId: "workspace-a" });
  const workspaceB = createBrowserPersistenceScope({ workspaceId: "workspace-b" });
  const keys = [publicScope, adminScope, workspaceA, workspaceB]
    .map((scope) => scopedBrowserPersistenceKey(legacyKey, scope));

  assert.equal(new Set(keys).size, 4);
  assert.equal(publicScope.storage, "session");
  assert.equal(adminScope.storage, "session");
  assert.equal(workspaceA.storage, "local");
  assert.equal(keys.includes(legacyKey), false, "legacy unscoped state is preserved but never auto-imported");
});
