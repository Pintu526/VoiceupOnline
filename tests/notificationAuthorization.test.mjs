import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

const source = fs.readFileSync(
  new URL("../supabase/functions/_shared/notificationAuthorization.ts", import.meta.url),
  "utf8"
);

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022
  },
  reportDiagnostics: true
});

assert.equal(
  compiled.diagnostics.filter(
    d => d.category === ts.DiagnosticCategory.Error
  ).length,
  0
);

function setup(options = {}) {
  const config = {
    user: { id: "user-1" },
    platform: false,
    role: "campaign_admin",
    ownership: true,
    assignment: true,
    ...options
  };

  const calls = [];
  const filters = {};

  const helpers = {
    getUser: async () => config.user,
    isPlatformAdmin: async () => config.platform,
    getWorkspaceRole: async () => config.role,
    jsonResponse: (body, status) =>
      new Response(JSON.stringify(body), { status })
  };

  const exports = {};

  new Function("require", "exports", compiled.outputText)(
    name => {
      assert.equal(name, "./voiceup.ts");
      return helpers;
    },
    exports
  );

  const admin = {
    from(table) {
      calls.push(table);
      filters[table] = {};

      const query = {
        select() { return query; },
        eq(key, value) {
          filters[table][key] = value;
          return query;
        },
        async maybeSingle() {
          if (table === "voiceup_campaign_identity_registry") {
            return {
              data: config.ownership ? { campaign_id: "campaign-1" } : null,
              error: config.ownershipError || null
            };
          }

          if (table === "workspace_resource_members") {
            return {
              data: config.assignment ? { id: "assignment-1" } : null,
              error: config.assignmentError || null
            };
          }

          throw new Error("Unexpected table");
        }
      };

      return query;
    }
  };

  return {
    calls,
    filters,
    run: (workspace = "workspace-1", campaign = "campaign-1") =>
      exports.requireCampaignNotificationAccess(
        new Request("https://example.invalid"),
        admin,
        workspace,
        campaign
      )
  };
}

const denied = status => error =>
  error instanceof Response && error.status === status;

test("anonymous user denied", async () => {
  await assert.rejects(setup({ user: null }).run(), denied(401));
});

test("platform owner authorized", async () => {
  const s = setup({ platform: true });
  assert.equal((await s.run()).role, "platform_owner");
  assert.equal(s.calls.includes("workspace_resource_members"), false);
});

test("workspace administrator authorized", async () => {
  assert.equal(
    (await setup({ role: "workspace_admin" }).run()).role,
    "workspace_admin"
  );
});

test("assigned campaign administrator authorized", async () => {
  const s = setup();
  assert.equal((await s.run()).role, "campaign_admin");

  assert.deepEqual(s.filters.workspace_resource_members, {
    workspace_id: "workspace-1",
    user_id: "user-1",
    application_key: "voiceup",
    role: "campaign_admin",
    resource_type: "campaign",
    resource_id: "campaign-1",
    active: true
  });

  assert.deepEqual(s.filters.voiceup_campaign_identity_registry, {
    workspace_id: "workspace-1",
    campaign_id: "campaign-1"
  });
});

test("unassigned campaign administrator denied", async () => {
  await assert.rejects(setup({ assignment: false }).run(), denied(403));
});

test("supporter denied", async () => {
  await assert.rejects(setup({ role: "supporter" }).run(), denied(403));
});

test("missing membership denied", async () => {
  await assert.rejects(setup({ role: "" }).run(), denied(403));
});

test("unverified platform role denied", async () => {
  await assert.rejects(
    setup({ role: "platform_owner" }).run(),
    denied(403)
  );
});

test("foreign campaign ownership denied", async () => {
  await assert.rejects(setup({ ownership: false }).run(), denied(403));
});

test("platform owner cannot bypass campaign ownership", async () => {
  await assert.rejects(
    setup({ platform: true, ownership: false }).run(),
    denied(403)
  );
});

test("ownership lookup error fails closed", async () => {
  await assert.rejects(
    setup({ ownershipError: true }).run(),
    /notification_ownership_lookup_failed/
  );
});

test("ambiguous assignment fails closed", async () => {
  await assert.rejects(
    setup({ assignmentError: { code: "PGRST116" } }).run(),
    /notification_assignment_lookup_failed/
  );
});

test("blank workspace denied", async () => {
  await assert.rejects(setup().run("", "campaign-1"), denied(400));
});

test("blank campaign denied", async () => {
  await assert.rejects(setup().run("workspace-1", ""), denied(400));
});

test("noncanonical scope denied", async () => {
  await assert.rejects(
    setup().run("workspace-1 ", "campaign-1"),
    denied(400)
  );
});