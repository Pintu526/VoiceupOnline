import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import {
  canPreviewDeferredCampaignOperations,
  isCampaignModuleAvailable
} from "../src/entitlements/campaignModuleReadiness.ts";

test("production hides the deferred workspace surfaces and retains the legacy scan readiness fence", () => {
  assert.equal(canPreviewDeferredCampaignOperations(true), false);
  assert.equal(canPreviewDeferredCampaignOperations(false), true);
  assert.equal(isCampaignModuleAvailable("fieldCollection", true), false);
});

test("the Field Collection endpoint withholds API work until explicitly enabled", async () => {
  const source = readFileSync(new URL("../supabase/functions/voiceup-field-collection/index.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
  let handler;
  let enabled;
  let adminCalls = 0;
  const jsonResponse = (body, status) => Response.json(body, { status });
  vm.runInNewContext(compiled, {
    exports: {}, Request, Response, Error,
    Deno: { serve: (fn) => { handler = fn; }, env: { get: (name) => name === "VOICEUP_FIELD_COLLECTION_ENABLED" ? enabled : undefined } },
    require(name) {
      if (name.endsWith("voiceup.ts")) return {
        corsHeaders: {},
        jsonResponse,
        createAdminClient: () => { adminCalls++; },
        parseJson: (request) => request.json(),
        getUser: async () => null
      };
      return {};
    }
  });
  function request(method, payload) {
    return new Request("http://127.0.0.1/functions/v1/voiceup-field-collection", {
      method, body: payload ? JSON.stringify(payload) : undefined
    });
  }
  assert.equal((await handler(request("OPTIONS"))).status, 200);
  for (const action of ["list_operational_campaigns", "claim_processing_jobs"]) {
    const response = await handler(request("POST", { action }));
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "field_collection_not_available");
  }
  assert.equal(adminCalls, 0);
  enabled = "true";
  assert.equal((await handler(request("POST", { action: "list_operational_campaigns" }))).status, 401);
  assert.equal(adminCalls, 1);
});
