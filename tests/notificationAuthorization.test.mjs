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
    enforceRuntimeSecurityGovernance: async () => {
      if (config.governanceError) throw config.governanceError;
    },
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
        is(key, value) {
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
            const row =
              config.assignment === true
                ? { id: "assignment-1", revoked_at: null, cp2_expires_at: null, cp2_jurisdiction: null }
                : config.assignment && typeof config.assignment === "object"
                  ? config.assignment
                  : null;
            return {
              data: row,
              error: config.assignmentError || null
            };
          }

          if (table === "voiceup_workspaces") {
            return {
              data: config.workspaceData ?? { data: { campaigns: [{ id: "campaign-1", locationReference: { node: "loc-1" } }] } },
              error: config.workspaceError || null
            };
          }

          throw new Error("Unexpected table");
        }
      };

      return query;
    },
    async rpc(fn, args) {
      if (fn === "voiceup_cp2_jurisdiction_covers") {
        if (config.jurisdictionError) return { data: null, error: config.jurisdictionError };
        return { data: config.jurisdictionCovered ?? true, error: null };
      }
      throw new Error(`Unexpected rpc: ${fn} (${JSON.stringify(args)})`);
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
    active: true,
    revoked_at: null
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

test("R14: revoked or expired campaign_admin assignment denied", async () => {
  await assert.rejects(
    setup({
      assignment: {
        id: "a-revoked",
        revoked_at: "2026-12-10T00:00:00Z",
        cp2_expires_at: null,
        cp2_jurisdiction: null
      }
    }).run(),
    denied(403)
  );
  await assert.rejects(
    setup({
      assignment: {
        id: "a-expired",
        revoked_at: null,
        cp2_expires_at: "2020-01-01T00:00:00Z",
        cp2_jurisdiction: null
      }
    }).run(),
    denied(403)
  );
});

test("R14: campaign_admin outside assigned jurisdiction denied while covered allowed", async () => {
  await assert.rejects(
    setup({
      assignment: {
        id: "a-jur",
        revoked_at: null,
        cp2_expires_at: "2027-01-01T00:00:00Z",
        cp2_jurisdiction: { canonicalNodeId: "dist-1" }
      },
      jurisdictionCovered: false
    }).run(),
    denied(403)
  );
  const ok = await setup({
    assignment: {
      id: "a-jur",
      revoked_at: null,
      cp2_expires_at: "2027-01-01T00:00:00Z",
      cp2_jurisdiction: { canonicalNodeId: "dist-1" }
    },
    jurisdictionCovered: true
  }).run();
  assert.equal(ok.role, "campaign_admin");
});

test("R04: runtime security governance block denies campaign notification access", async () => {
  await assert.rejects(
    setup({ governanceError: new Response(JSON.stringify({ code: "governance_mfa_required" }), { status: 403 }) }).run(),
    denied(403)
  );
});