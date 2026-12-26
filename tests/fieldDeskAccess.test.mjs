import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { deskAccess, inMyArea } from "../src/fieldCollection/deskAccess.ts";
import { evaluateSecureFieldUploadAccess } from "../src/secureFieldUploadAuth.ts";

const member = (role, more = {}) => evaluateSecureFieldUploadAccess({ supabaseConfigured: true, storageProvider: "Supabase Storage", userId: "u1", currentWorkspaceId: "w1", membership: { workspaceId: "w1", userId: "u1", role, active: true, ...more } });
const at = (access, more = {}) => deskAccess({ connected: true, available: access.available, reason: access.reason, ...more });

test("the desk is open to exactly the people whom the server lets approve", () => {
  for (const role of ["platform_owner", "workspace_admin", "campaign_admin", "field_officer"]) assert.equal(at(member(role)).mayWork, true, role);
  assert.deepEqual(at(member("viewer")), { mayWork: false, reason: "no_task", areaOnly: false });
  assert.equal(at(member("field_officer", { active: false })).reason, "ended");
  assert.equal(at(member("field_officer", { workspaceId: "w2" })).mayWork, false);
});
test("coordinators, volunteers and collectors look at their area and never get the approving buttons", () => {
  for (const role of ["coordinator", "volunteer", "collector"]) assert.deepEqual(deskAccess({ connected: true, available: false, reason: "membership_missing", role, areaOnly: true }), { mayWork: false, reason: "area_only", areaOnly: true });
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.deepEqual(inMyArea(items, { areaOnly: true, ids: ["b"] }), [{ id: "b" }]);
  assert.equal(inMyArea(items, { areaOnly: true, ids: [] }).length, 0, "an empty answer shows nothing, not everything");
  assert.equal(inMyArea(items, { areaOnly: false, ids: ["b"] }).length, 3);
});
test("each reason leads to its own explanation", () => {
  assert.equal(deskAccess({ connected: false, available: true, reason: "available" }).reason, "offline_copy");
  assert.equal(deskAccess({ connected: true, available: false, reason: "available" }).reason, "no_storage");
  assert.equal(deskAccess({ connected: true, available: false, reason: "unauthenticated" }).reason, "sign_in");
  assert.equal(deskAccess({ connected: true, available: false, reason: "secure_upload_missing" }).reason, "plan");
});
test("camera, upload, checking and approval in the page hang on the same answer", () => {
  const page = fs.readFileSync("src/pages/app/ScansTab.tsx", "utf8");
  assert.match(page, /documentCameraOpen && access\.mayWork/);
  assert.match(page, /<fieldset className="field-collection-wizard fd-lock" disabled=\{!access\.mayWork\}/);
  assert.match(page, /<fieldset className="page-stack fd-lock" disabled=\{!access\.mayWork\}/);
  assert.match(page, /if \(!access\.mayWork \|\| captureUploadInFlight\.current\) return false/);
  assert.doesNotMatch(page, /Read-only \/ restricted|Upload ready/);
});
