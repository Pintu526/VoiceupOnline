import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const panel = readFileSync(new URL("../src/engine/owner/lifecycle/OwnerLifecyclePanel.tsx", import.meta.url), "utf8");
const copy = readFileSync(new URL("../src/engine/owner/lifecycle/lifecycleCopy.ts", import.meta.url), "utf8");
const contracts = readFileSync(new URL("../src/engine/owner/lifecycle/lifecycleContracts.ts", import.meta.url), "utf8");
const admin = readFileSync(new URL("../src/engine/owner/EngineAdmin.tsx", import.meta.url), "utf8");
const client = readFileSync(new URL("../src/engine/platform/client.ts", import.meta.url), "utf8");

test("owner lifecycle UI reuses existing platform RPC and command contracts", () => {
  assert.match(panel, /voiceup_engine_saas_platform_overview/);
  assert.match(panel, /voiceup_engine_saas_set_business_status/);
  assert.match(client, /voiceup_engine_set_installation_status/);
  assert.match(panel, /voiceup_engine_register_domain/);
  assert.match(panel, /register_release/);
  assert.match(panel, /submit_certification_evidence/);
  assert.match(panel, /certify_release/);
  assert.match(client, /voiceup_engine_installation/);
});

test("missing server status/history contracts fail closed", () => {
  assert.match(panel, /statusHistoryUnavailable/);
  assert.match(panel, /domainHistoryUnavailable/);
  assert.match(copy, /does not fabricate/);
  assert.match(copy, /no browser-readable domain list contract exists/);
});

test("production promotion remains disabled", () => {
  assert.match(panel, /productionDisabled/);
  assert.ok(panel.includes('disabled>{say("productionDisabled")}</button>'));
});

test("translations have English Hindi and Odia entries", () => {
  assert.match(copy, /title: \["Platform owner lifecycle", "प्लेटफ़ॉर्म स्वामी जीवनचक्र", "ପ୍ଲାଟଫର୍ମ ମାଲିକ ଜୀବନଚକ୍ର"\]/);
  assert.match(copy, /readiness: \["Production promotion readiness", "उत्पादन प्रचार तत्परता", "ପ୍ରଡକସନ୍ ପ୍ରମୋସନ୍ ପ୍ରସ୍ତୁତି"\]/);
  assert.match(copy, /checksHi:/);
  assert.match(copy, /checksOr:/);
});

test("contracts validate JSON objects, SHA-256 and contract key", () => {
  assert.match(contracts, /parseJsonObject/);
  assert.match(contracts, /validSha256/);
  assert.match(contracts, /validContractKey/);
});

test("minimal owner navigation wires lifecycle section only for platform owner", () => {
  assert.match(admin, /admission\.admission === "platform_owner" && <li><a href="#lifecycle"/);
  assert.match(admin, /admission\.admission === "platform_owner" && <div className="ea-section" id="lifecycle"/);
});
