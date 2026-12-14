import assert from "node:assert/strict";
import test from "node:test";
import {
  finalizeVerifiedWorkspaceLoad,
  resolveWorkspaceSelectionLifecycle
} from "../src/workspaceSelectionLifecycle.ts";
import {
  WorkspaceEditingContextCoordinator,
  WorkspaceEditingContextError
} from "../src/workspaceEditingContext.ts";

const authorizedWorkspace = "workspace-authorized";
const alternateWorkspace = "workspace-alternate";

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

test("verified membership replaces a stale persisted workspace without customer-session contamination", () => {
  const resolution = resolveWorkspaceSelectionLifecycle({
    authorizedWorkspaceId: authorizedWorkspace,
    persistedWorkspaceId: alternateWorkspace,
    principalId: "authenticated-user",
    customerSessionToken: "stale-customer-session",
    customerSessionWorkspaceId: "",
    synchronizeAuthenticatedSelection: true
  });

  assert.deepEqual(resolution, {
    selectedWorkspaceId: authorizedWorkspace,
    customerSessionToken: "",
    workspaceIdToPersist: authorizedWorkspace,
    customerSessionWorkspaceIdToPreserve: alternateWorkspace
  });

  const coordinator = new WorkspaceEditingContextCoordinator();
  const context = coordinator.activate(coordinator.beginLoad(), {
    workspaceId: authorizedWorkspace,
    selectedWorkspaceId: resolution.selectedWorkspaceId,
    principalId: "authenticated-user",
    customerSessionToken: resolution.customerSessionToken
  });
  assert.equal(context.workspaceId, authorizedWorkspace);
  assert.equal(context.authenticationKind, "supabase");
});

test("an explicit authorized workspace switch creates a new exact context and stales the old one", () => {
  const coordinator = new WorkspaceEditingContextCoordinator();
  const first = coordinator.activate(coordinator.beginLoad(), {
    workspaceId: authorizedWorkspace,
    selectedWorkspaceId: authorizedWorkspace,
    principalId: "authenticated-user",
    customerSessionToken: ""
  });
  const switched = resolveWorkspaceSelectionLifecycle({
    authorizedWorkspaceId: alternateWorkspace,
    persistedWorkspaceId: alternateWorkspace,
    principalId: "authenticated-user",
    customerSessionToken: "",
    customerSessionWorkspaceId: "",
    synchronizeAuthenticatedSelection: true
  });

  assert.throws(
    () => coordinator.requireCurrent(first, {
      workspaceId: alternateWorkspace,
      selectedWorkspaceId: switched.selectedWorkspaceId,
      principalId: "authenticated-user",
      customerSessionToken: switched.customerSessionToken
    }),
    (error) => error instanceof WorkspaceEditingContextError && error.code === "workspace_mismatch"
  );

  const second = coordinator.activate(coordinator.beginLoad(), {
    workspaceId: alternateWorkspace,
    selectedWorkspaceId: switched.selectedWorkspaceId,
    principalId: "authenticated-user",
    customerSessionToken: switched.customerSessionToken
  });
  assert.equal(second.workspaceId, alternateWorkspace);
});

test("customer-session-only identity retains its independently bound workspace", () => {
  const resolution = resolveWorkspaceSelectionLifecycle({
    authorizedWorkspaceId: alternateWorkspace,
    persistedWorkspaceId: authorizedWorkspace,
    principalId: "",
    customerSessionToken: "customer-session",
    customerSessionWorkspaceId: alternateWorkspace,
    synchronizeAuthenticatedSelection: true
  });

  assert.equal(resolution.selectedWorkspaceId, alternateWorkspace);
  assert.equal(resolution.customerSessionToken, "customer-session");
  assert.equal(resolution.workspaceIdToPersist, "");
});

test("a superseded asynchronous load cannot persist selection or activate an editing context", async () => {
  const coordinator = new WorkspaceEditingContextCoordinator();
  const olderGate = deferred();
  const currentGate = deferred();
  const selectionWrites = [];

  async function load(workspaceId, gate) {
    const ticket = coordinator.beginLoad();
    const selection = resolveWorkspaceSelectionLifecycle({
      authorizedWorkspaceId: workspaceId,
      persistedWorkspaceId: "workspace-stale",
      principalId: "authenticated-user",
      customerSessionToken: "",
      customerSessionWorkspaceId: "",
      synchronizeAuthenticatedSelection: true
    });
    await gate.promise;
    const identity = {
      workspaceId,
      selectedWorkspaceId: selection.selectedWorkspaceId,
      principalId: "authenticated-user",
      customerSessionToken: selection.customerSessionToken
    };
    return finalizeVerifiedWorkspaceLoad({
      activate: () => coordinator.activate(ticket, identity),
      persistSelection: () => selectionWrites.push(selection.workspaceIdToPersist)
    });
  }

  const supersededLoad = load(authorizedWorkspace, olderGate);
  const currentLoad = load(alternateWorkspace, currentGate);

  currentGate.resolve();
  const currentContext = await currentLoad;
  olderGate.resolve();
  await assert.rejects(
    supersededLoad,
    (error) => error instanceof WorkspaceEditingContextError && error.code === "stale_load"
  );

  assert.deepEqual(selectionWrites, [alternateWorkspace]);
  assert.equal(coordinator.isCurrent(currentContext), true);
  assert.equal(currentContext.workspaceId, alternateWorkspace);
});
