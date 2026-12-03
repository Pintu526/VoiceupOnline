import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

function load(path, dependencies = {}, deno = {}) {
  const source = fs.readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022
    },
    reportDiagnostics: true
  });
  assert.equal(compiled.diagnostics.filter(
    d => d.category === ts.DiagnosticCategory.Error
  ).length, 0);

  const exports = {};
  new Function("require", "exports", "Deno", compiled.outputText)(
    name => {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    exports,
    deno
  );
  return exports;
}

const contract = load(
  "../supabase/functions/_shared/notificationPolicyContract.ts"
);

const valid = {
  eventType: "campaign.published",
  channel: "email",
  enabled: true,
  expectedRevision: 0
};

test("delivery disabled", () => {
  assert.equal(contract.notificationDeliveryEnabled, false);
});

for (const eventType of Object.keys(contract.notificationEventRegistry)) {
  test(`valid event: ${eventType}`, () => {
    const result = contract.validateNotificationPolicy({
      ...valid, eventType
    });
    assert.equal(result.eventType, eventType);
    assert.equal(result.templateKey,
      contract.notificationEventRegistry[eventType].templateKey);
  });
}

for (const [name, patch] of [
  ["unknown event", {eventType: "unknown"}],
  ["prototype event", {eventType: "__proto__"}],
  ["SMS blocked", {channel: "sms"}],
  ["WhatsApp blocked", {channel: "whatsapp"}],
  ["invalid enabled", {enabled: "true"}],
  ["negative revision", {expectedRevision: -1}],
  ["fractional revision", {expectedRevision: 1.5}],
  ["unsafe revision", {expectedRevision: Number.MAX_SAFE_INTEGER + 1}],
  ["template injection", {templateKey: "custom"}],
  ["recipient injection", {recipient: "external@example.invalid"}]
]) {
  test(name, () => {
    assert.throws(() =>
      contract.validateNotificationPolicy({...valid, ...patch})
    );
  });
}

function setup(options = {}) {
  let handler;
  const calls = [];
  const filters = {};

  const admin = {
    from(table) {
      assert.equal(table, "voiceup_campaign_notification_policies");
      calls.push("list");
      const q = {
        select() { return q; },
        eq(key, value) { filters[key] = value; return q; },
        then(resolve) {
          return Promise.resolve({
            data: [],
            error: options.listError || null
          }).then(resolve);
        }
      };
      return q;
    },
    async rpc(name, args) {
      calls.push({name, args});
      return {
        data: {revision: 1},
        error: options.rpcError || null
      };
    }
  };

  load("../supabase/functions/voiceup-notification-policies/index.ts", {
    "../_shared/voiceup.ts": {
      corsHeaders: {},
      createAdminClient: () => admin,
      jsonResponse: (body, status = 200) =>
        new Response(JSON.stringify(body), {status})
    },
    "../_shared/notificationAuthorization.ts": {
      requireCampaignNotificationAccess: async () => {
        if (options.denied) throw new Response(null, {status: 403});
        return {
          userId: "verified-user",
          workspaceId: "workspace-1",
          campaignId: "campaign-1"
        };
      }
    },
    "../_shared/notificationPolicyContract.ts": contract
  }, {
    env: {
      get(key) {
        if (key === "VOICEUP_NOTIFICATION_DELIVERY_ENABLED") {
          return options.deliveryFlag;
        }
        if (key === "SUPABASE_URL") {
          return options.projectUrl ?? "https://ravweavcfrpiykfgtmbf.supabase.co";
        }
      }
    },
    serve(fn) { handler = fn; }
  });

  return {
    calls, filters,
    run: (body, method = "POST") => handler(new Request(
      "https://example.invalid",
      {
        method,
        ...(method === "POST" ? {
          body: typeof body === "string" ? body : JSON.stringify(body)
        } : {})
      }
    ))
  };
}

const scope = {
  workspaceId: "workspace-1",
  campaignId: "campaign-1"
};

const save = {...scope, action: "save", policy: valid};

test("API list is campaign scoped", async () => {
  const s = setup();
  const response = await s.run({...scope, action: "list"});
  assert.equal(response.status, 200);
  assert.deepEqual(s.filters, {
    workspace_id: scope.workspaceId,
    campaign_id: scope.campaignId
  });
  assert.equal((await response.json()).deliveryEnabled, false);
});

test("API save uses verified actor and server template", async () => {
  const s = setup();
  const response = await s.run(save);
  assert.equal(response.status, 200);
  assert.equal(s.calls[0].name, "voiceup_save_notification_policy_v1");
  assert.equal(s.calls[0].args.p_actor_user_id, "verified-user");
  assert.equal(s.calls[0].args.p_template_key, "campaign_published_v1");
  assert.equal(s.calls[0].args.p_expected_revision, 0);
  assert.equal((await response.json()).deliveryEnabled, false);
});

test("API denied access performs no database operation", async () => {
  const s = setup({denied: true});
  assert.equal((await s.run(save)).status, 403);
  assert.equal(s.calls.length, 0);
});

for (const [code, status] of [
  ["40001", 409], ["42501", 403], ["22023", 400], ["unknown", 500]
]) {
  test(`RPC error ${code} maps to ${status}`, async () => {
    assert.equal(
      (await setup({rpcError: {code}}).run(save)).status,
      status
    );
  });
}

test("invalid policy never reaches persistence", async () => {
  const s = setup();
  assert.equal((await s.run({
    ...save, policy: {...valid, channel: "sms"}
  })).status, 400);
  assert.equal(s.calls.length, 0);
});

test("malformed JSON rejected", async () => {
  assert.equal((await setup().run("{")).status, 400);
});

test("oversized body rejected", async () => {
  assert.equal((await setup().run("x".repeat(9000))).status, 413);
});

test("unsupported method rejected", async () => {
  assert.equal((await setup().run(null, "GET")).status, 405);
});

test("actor injection rejected", async () => {
  const s = setup();
  assert.equal((await s.run({...save, actorUserId: "forged"})).status, 400);
  assert.equal(s.calls.length, 0);
});

for (const [flag, expected] of [
  ["true", true],
  ["false", false],
  ["TRUE", false],
  [undefined, false]
]) {
  test(`API delivery flag ${flag} is reported correctly`, async () => {
    const s = setup({deliveryFlag: flag});
    for (const body of [{...scope, action: "list"}, save]) {
      const response = await s.run(body);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).deliveryEnabled, expected);
    }
  });
}

test("Non-DEV project cannot report delivery enabled", async () => {
  const s = setup({
    deliveryFlag: "true",
    projectUrl: "https://example.invalid"
  });
  const response = await s.run({...scope, action: "list"});
  assert.equal((await response.json()).deliveryEnabled, false);
});
