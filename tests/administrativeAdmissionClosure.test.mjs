import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { discoverAdministrativeAdmissionOutcome } from "../src/businessOs/roles/administrativeAdmissionOutcome.ts";
import { resolvePortalAdmission } from "../src/businessOs/roles/administrativeAdmissionResolution.ts";
import { decideAdministrativeLogin } from "../src/businessOs/roles/administrativeLoginSession.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("explicit denial is final while unavailable permits only verified platform-owner fallback", async () => {
  const denied = async () => ({ data: null, error: { context: { status: 403 } } });
  assert.deepEqual(await discoverAdministrativeAdmissionOutcome("campaignos", denied), { outcome: "denied" });
  let ownerChecks = 0;
  const deps = {
    discoverOutcome: async () => ({ outcome: "denied" }),
    getVerifiedAccountId: async () => "u1",
    isPlatformOwner: async () => { ownerChecks += 1; return true; }
  };
  assert.equal(await resolvePortalAdmission("campaignos", "u1", deps), null);
  assert.equal(ownerChecks, 0);

  assert.equal(await resolvePortalAdmission("campaignos", "u1", {
    discoverOutcome: async () => ({ outcome: "unavailable" }),
    getVerifiedAccountId: async () => "u1",
    isPlatformOwner: async () => true
  }), "platform_owner");
  assert.equal(await resolvePortalAdmission("campaignos", "u1", {
    discoverOutcome: async () => ({ outcome: "unavailable" }),
    getVerifiedAccountId: async () => "u1",
    isPlatformOwner: async () => false
  }), null);
});

test("administrative login never replaces an unrelated authenticated session", () => {
  assert.deepEqual(decideAdministrativeLogin(null, "admin@example.test"), { action: "proceed" });
  assert.deepEqual(decideAdministrativeLogin({ id: "u1", is_anonymous: true }, "admin@example.test"), { action: "proceed" });
  assert.deepEqual(decideAdministrativeLogin({ id: "u1", email: "Admin@Example.test" }, " admin@example.test "), { action: "proceed" });
  assert.deepEqual(decideAdministrativeLogin({ id: "u1", email: "customer@example.test" }, "admin@example.test"), {
    action: "blocked",
    reason: "other_account_signed_in"
  });
  assert.deepEqual(decideAdministrativeLogin({ id: "u1" }, "admin@example.test"), {
    action: "blocked",
    reason: "other_account_signed_in"
  });
});

test("ADM03.5 surfaces preserve scoped navigation and do not expose customer data", () => {
  const dashboard = read("src/businessOs/roles/CampaignOsApplicationAdmin.tsx");
  const engine = read("src/engine/owner/EngineAdmin.tsx");
  assert.doesNotMatch(dashboard, /backend|supabase|\.rpc\(|functions\.invoke|localStorage/);
  assert.doesNotMatch(engine, /readDrafts|deleteDraft|localStorage|\.rpc\(|functions\.invoke/);
  assert.match(read("src/engine/owner/routes.ts"), /path === "\/engine\/admin"/);
  assert.match(read("src/engine/owner/OwnerApplication.tsx"), /<EngineAdmin t=\{t\}/);
});

test("localization parity includes the application-admin sign-out contract", () => {
  const load = (code) => JSON.parse(read(`src/i18n/locales/${code}.json`)).campaignOsApplicationAdmin;
  const en = load("en");
  for (const key of ["signOutNote", "signOutConfirm", "signOutCancel", "signOutFailed"]) assert.ok(en[key]);
  for (const code of ["hi", "or"]) {
    assert.deepEqual(Object.keys(load(code)).sort(), Object.keys(en).sort());
  }
});

test("integrated App and backend use the admission guard", () => {
  assert.match(read("src/App.tsx"), /canStartAdministrativeLogin\(/);
  assert.match(read("src/App.tsx"), /logoutApplicationAdmin/);
  assert.match(read("src/backend.ts"), /administrativeAdmissionDependencies/);
});
