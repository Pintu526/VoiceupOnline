import assert from "node:assert/strict";
import test from "node:test";

import {
  administrativePortalForPath,
  admitsPortal,
  createAdmissionController,
  administrativePortalPaths
} from "../src/businessOs/roles/administrativeAdmissionController.ts";

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("portal selection is exact and never treats campaign administration as a portal", () => {
  assert.equal(administrativePortalForPath("/admin"), "platform");
  assert.equal(administrativePortalForPath("/campaignOS/admin"), "campaignos");
  assert.equal(administrativePortalForPath("/engine/admin"), "engine");
  for (const path of ["/admin/gau-samman", "/admin/reset-password", "/engine", "/engine/admin/x", "/campaignos"]) {
    assert.equal(administrativePortalForPath(path), null);
  }
  assert.deepEqual({ ...administrativePortalPaths }, {
    platform: "/admin",
    campaignos: "/campaignOS/admin",
    engine: "/engine/admin"
  });
});

test("application administrators cannot enter platform administration", () => {
  assert.equal(admitsPortal("platform", "application_admin"), false);
  assert.equal(admitsPortal("campaignos", "application_admin"), true);
  assert.equal(admitsPortal("engine", "application_admin"), true);
  assert.equal(admitsPortal("platform", "platform_owner"), true);
});

test("grant is account-bound and stale responses cannot grant access", async () => {
  let account = "u1";
  const late = deferred();
  const controller = createAdmissionController("campaignos", {
    getAccountId: async () => account,
    discover: () => late.promise
  });
  const pending = controller.refresh();
  account = "u2";
  late.resolve("application_admin");
  await pending;
  assert.deepEqual(controller.getState(), { status: "denied" });
});

test("logout invalidation discards an in-flight grant", async () => {
  const late = deferred();
  const controller = createAdmissionController("campaignos", {
    getAccountId: async () => "u1",
    discover: () => late.promise
  });
  const pending = controller.refresh();
  controller.deny();
  late.resolve("application_admin");
  await pending;
  assert.deepEqual(controller.getState(), { status: "denied" });
});
