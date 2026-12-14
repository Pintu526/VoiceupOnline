import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import ts from "typescript";
import * as commands from "../src/growth/commands/commandService.ts";
import * as storage from "../src/growth/commands/storage.ts";

// Exercise the real Edge policy entry point without a remote client or network.
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "https://esm.sh/@supabase/supabase-js@2") {
      return { shortCircuit: true, url: "data:text/javascript,export function createClient(){throw Error('offline test')}" };
    }
    return next(name, context);
  }
});
const { enforceRuntimeSecurityGovernance: enforce } = await import("../supabase/functions/_shared/voiceup.ts");
hooks.deregister();
const req = new Request("https://example.invalid/");
const explicitDefaults = { "security.mfa_required": null, "security.session_timeout_minutes": null };
const mockPolicy = effective => ({ data: { applicationId: "campaignos", effective }, error: null });
const policyRpc = response => ({ rpc: async (name, args) => {
  assert.equal(name, "voiceup_governance_runtime_policy");
  assert.deepEqual(args, { p_application: "campaignos" });
  return response;
} });

test("R04 only a complete, well-formed security policy can authorize access", async () => {
  await enforce(req, policyRpc(mockPolicy(explicitDefaults)));
  for (const invalid of [
    { error: { message: "fixture-internal" } }, null, {}, mockPolicy(null), mockPolicy([]), mockPolicy({}),
    mockPolicy({ "security.mfa_required": false }), mockPolicy({ ...explicitDefaults, "security.mfa_required": "false" }),
    mockPolicy({ ...explicitDefaults, "security.session_timeout_minutes": -1 }),
    { data: { applicationId: "other", effective: explicitDefaults } }
  ]) {
    await assert.rejects(enforce(req, policyRpc(invalid)), error => error instanceof Response && error.status === 503);
  }
  let failure;
  try { await enforce(req, { rpc: async () => { throw Error("fixture-internal"); } }); }
  catch (error) { failure = error; }
  assert.equal(failure?.status, 503);
  assert.doesNotMatch(await failure.text(), /fixture-internal/);
});

test("R04 MFA-required customer access fails even with an accompanying aal2 header", async () => {
  const policy = policyRpc(mockPolicy({ ...explicitDefaults, "security.mfa_required": true }));
  const payload = Buffer.from(JSON.stringify({ aal: "aal2" })).toString("base64url");
  const request = new Request(req, { headers: { Authorization: "Bearer synthetic." + payload + ".fixture" } });
  await assert.rejects(enforce(request, policy, { created_at: new Date().toISOString() }),
    e => e instanceof Response && e.status === 403);
});

function functions(path, names, dependencies = {}) {
  const file = ts.createSourceFile(path, readFileSync(new URL("../src/" + path, import.meta.url), "utf8"),
    ts.ScriptTarget.Latest, true);
  const selected = file.statements.filter(n => ts.isFunctionDeclaration(n) && names.includes(n.name?.text));
  assert.equal(selected.length, names.length);
  const body = selected.map(n => n.getText(file).replace(/^export /, "")).join("\n");
  return new Function(...Object.keys(dependencies), stripTypeScriptTypes(body) + "\nreturn " + names.at(-1))(
    ...Object.values(dependencies));
}
const context = functions("growth/providers/GrowthProvider.tsx", ["getRuntimeContext", "createBaseEventContext"]);
function openStore(principalId, workspaceId, campaignId = "same") {
  const campaign = { id: campaignId, workspaceId: "untrusted" };
  const growthContext = context({
    executionScope: { principalId, workspaceId },
    organization: { id: "shared", ownerEmail: "same-owner@example.invalid" }, activeCampaign: campaign
  });
  let binding, adapters = 0;
  const hook = functions("growth/commands/useGrowthActionCenter.ts", ["useGrowthActionCenter"], {
    ...commands, ...storage, useMemo: f => f(), useCallback: f => f, useEffect: () => {},
    useGrowth: () => ({ growthContext, events: { publishIntent() {} } }),
    normalizeCampaignGrowthConfiguration: () => commands.createCommandEnvironment({}).configuration,
    createSupabaseActCommandPersistence: () => { adapters++; return {}; },
    usePersistentState(key, initial, kind) { binding = { key, kind }; return [initial, () => {}]; }
  });
  const model = commands.createCommandEnvironment({}).model;
  model.scope.campaign = campaign;
  hook({ model, activeCampaignId: campaign.id });
  return { ...binding, adapters, actor: growthContext.actorId };
}
test("R10 verified principals isolate storage and the same identity restores the same binding", () => {
  const a = openStore("account-a", "workspace-1");
  assert.equal(a.kind, "local");
  assert.equal(a.actor, "account-a");
  assert.equal(a.adapters, 1);
  assert.equal(a.key, storage.createExecutionStoreKey("same", "account-a", "workspace-1"));
  assert.deepEqual(a, openStore("account-a", "workspace-1"));
  assert.notEqual(a.key, openStore("account-b", "workspace-1").key);
  assert.notEqual(a.key, openStore("account-a", "workspace-2").key);
  assert.notEqual(a.key, openStore("account-a", "workspace-1", "other").key);
  assert.notEqual(openStore("a:b", "c").key, openStore("b", "c:a").key);
  assert.notEqual(openStore("a/b", "w").key, openStore("a_b", "w").key);
});
test("R10 unbound execution never uses an organization contact, browser storage or persistence adapter", () => {
  for (const binding of [openStore("", "workspace-1"), openStore("account-a", "")]) {
    assert.equal(binding.actor, undefined);
    assert.equal(binding.kind, "memory");
    assert.equal(binding.adapters, 0);
  }
});
