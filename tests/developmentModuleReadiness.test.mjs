import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(
  new URL("../src/entitlements/campaignModuleReadiness.ts", import.meta.url),
  "utf8"
);

async function load(production, enabled) {
  const input = source.replaceAll(
    "import.meta.env",
    JSON.stringify({
      PROD: production,
      VITE_VOICEUP_DEVELOPMENT_OPERATIONS: enabled
    })
  );
  const output = ts.transpileModule(input, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext
    }
  }).outputText;
  return import("data:text/javascript;base64," +
    Buffer.from(output).toString("base64"));
}

for (const enabled of [undefined, "false", "true"]) {
  test(`Hosted build readiness: ${enabled}`, async () => {
    const policy = await load(true, enabled);
    const expected = enabled === "true";

    assert.equal(
      policy.canPreviewDeferredCampaignOperations(),
      expected
    );

    for (const module of ["growth", "fieldCollection", "aiCopilot"]) {
      assert.equal(
        policy.isCampaignModuleAvailable(module, true),
        expected
      );
      assert.equal(
        policy.isCampaignModuleAvailable(module, false),
        false
      );
    }
  });
}

test("Local Act preview remains available", async () => {
  const policy = await load(false, undefined);
  assert.equal(policy.canPreviewDeferredCampaignOperations(), true);
});
