import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { loadPlatformCampaignCatalog } from "../src/platformCampaignCatalog.ts";

const appSource = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const backendSource = readFileSync(new URL("../src/backend.ts", import.meta.url), "utf8");
const panelSource = readFileSync(
  new URL("../src/components/PlatformCampaignCatalogPanel.tsx", import.meta.url),
  "utf8"
);
const shellSource = readFileSync(new URL("../src/layouts/AppShell.tsx", import.meta.url), "utf8");
const sharedAuthorizationSource = readFileSync(
  new URL("../supabase/functions/_shared/voiceup.ts", import.meta.url),
  "utf8"
);
const workspaceStateSource = readFileSync(
  new URL("../supabase/functions/voiceup-workspace-state/index.ts", import.meta.url),
  "utf8"
);
const migrationSource = readFileSync(
  new URL("../supabase/migrations/20261128050000_platform_campaign_catalog.sql", import.meta.url),
  "utf8"
);

function catalogClient({ userIds = ["platform-owner", "platform-owner"], data, error = null }) {
  let identityRead = 0;
  const calls = [];
  return {
    calls,
    auth: {
      async getUser() {
        const id = userIds[Math.min(identityRead, userIds.length - 1)] ?? "";
        identityRead += 1;
        return { data: { user: id ? { id } : null }, error: null };
      }
    },
    async rpc(name) {
      calls.push(name);
      return { data, error };
    }
  };
}

const completeCatalog = {
  schemaVersion: 1,
  campaignCount: 2,
  campaigns: [
    {
      workspaceId: "workspace-gsaa",
      workspaceName: "GSAA",
      campaignId: "campaign-gsaa",
      campaignTitle: "Gau Samman",
      campaignSlug: "gau-samman",
      campaignStatus: "Published"
    },
    {
      workspaceId: "workspace-odisha",
      workspaceName: "Odisha",
      campaignId: "campaign-odisha",
      campaignTitle: "Odisha Draft",
      campaignSlug: "odisha-draft",
      campaignStatus: "Draft"
    }
  ]
};

test("verified platform owner receives the complete cross-workspace catalog including unpublished campaigns", async () => {
  const client = catalogClient({ data: completeCatalog });
  const result = await loadPlatformCampaignCatalog(client);
  assert.deepEqual(result, completeCatalog);
  assert.deepEqual(client.calls, ["voiceup_platform_campaign_catalog_v1"]);
  assert.deepEqual(result.campaigns.map((entry) => entry.campaignStatus), ["Published", "Draft"]);
});

test("workspace admin, campaign admin, supporter, inactive owner, and unauthenticated catalog requests fail closed", async (t) => {
  for (const role of [
    "workspace_admin",
    "campaign_admin",
    "supporter",
    "inactive_platform_owner"
  ]) {
    await t.test(role, async () => {
      const client = catalogClient({
        data: null,
        error: { message: "voiceup:platform_owner_required" }
      });
      await assert.rejects(
        loadPlatformCampaignCatalog(client),
        /catalog access unavailable/u
      );
    });
  }

  const unauthenticated = catalogClient({ userIds: [""], data: completeCatalog });
  await assert.rejects(
    loadPlatformCampaignCatalog(unauthenticated),
    /authenticated identity/u
  );
  assert.deepEqual(unauthenticated.calls, []);
});

test("a catalog response completing after an authenticated identity change is rejected", async () => {
  let currentUserId = "platform-owner-a";
  let releaseRpc;
  const rpcGate = new Promise((resolve) => { releaseRpc = resolve; });
  const client = {
    auth: {
      async getUser() {
        return { data: { user: { id: currentUserId } }, error: null };
      }
    },
    async rpc() {
      await rpcGate;
      return { data: completeCatalog, error: null };
    }
  };

  const pending = loadPlatformCampaignCatalog(client);
  await new Promise((resolve) => setImmediate(resolve));
  currentUserId = "platform-owner-b";
  releaseRpc();
  await assert.rejects(pending, /identity changed/u);
});

test("platform catalog uses the centralized campaign selector without dashboard duplication", () => {
  assert.match(
    shellSource,
    /const platformSelectorEnabled = Boolean\(\s*showPlatformCampaignCatalog\s*&&\s*canAccessPlatformAdmin\s*&&\s*platformCatalogClient\s*&&\s*!isCampaignAdminRoute\s*\)/u
  );

  assert.match(
    appSource,
    /showPlatformCampaignCatalog=\{isSaasAdminRoute && canAccessPlatformAdmin\}/u
  );

  assert.match(
    shellSource,
    /platformSelectorEnabled && campaignSelectorOpen && platformCatalogClient/u
  );

  assert.match(shellSource, /loadPlatformCampaignCatalog\(client\)/u);
  assert.match(shellSource, /setPlatformSelectorEntries\(catalog\.campaigns\)/u);

  assert.match(
    shellSource,
    /const visiblePlatformCampaigns = platformSelectorEntries\.filter[\s\S]*?entry\.campaignTitle[\s\S]*?entry\.workspaceName[\s\S]*?entry\.campaignSlug[\s\S]*?entry\.campaignStatus[\s\S]*?includes\(campaignSelectorSearchTerm\)/u
  );

  const selectorStart = shellSource.indexOf('<div className="campaign-switcher-list">');
  const selectorEnd = shellSource.indexOf("</Dialog.Content>", selectorStart);

  assert.ok(selectorStart >= 0 && selectorEnd > selectorStart);

  const selector = shellSource.slice(selectorStart, selectorEnd);

  assert.match(selector, /platformSelectorEnabled \?/u);
  assert.match(selector, /visiblePlatformCampaigns\.map/u);
  assert.match(selector, /requestManagePlatformCampaign\(entry\)/u);
  assert.match(selector, /JSON\.stringify\(\[entry\.workspaceId, entry\.campaignId\]\)/u);
  assert.match(selector, /disabled=\{platformSelectorBusy\}/u);
  assert.match(selector, /platformSelectorLoading/u);
  assert.match(selector, /platformSelectorError/u);
  assert.match(selector, /campaignAdmin\.selector\.noMatch/u);
  assert.match(selector, /renderCampaignSelectorGroup/u);

  assert.doesNotMatch(selector, /<input\b/u);
  assert.doesNotMatch(shellSource, /<PlatformCampaignCatalogPanel\b/u);
  assert.match(shellSource, /<DashboardTab\b/u);

  assert.match(
    appSource,
    /setPlatformCatalogRefreshRevision\(\(current\) => current \+ 1\)/u
  );
});

test("cross-workspace management verifies the exact campaign server-side before persisting selection", () => {
  const selectionStart = backendSource.indexOf("export async function selectAuthorizedPlatformCampaign");
  const selectionEnd = backendSource.indexOf("interface WorkspaceMembershipContext", selectionStart);
  const selection = backendSource.slice(selectionStart, selectionEnd);
  assert.match(selection, /action: "access_campaign", workspaceId, campaignId/u);
  assert.match(selection, /data\.role !== "platform_owner"/u);
  assert.match(selection, /data\.workspaceId !== workspaceId/u);
  assert.match(selection, /data\.campaignId !== campaignId/u);
  assert.ok(selection.indexOf("functions.invoke") < selection.indexOf("selectVerifiedVoiceupWorkspace"));

  const accessCampaign = workspaceStateSource.slice(
    workspaceStateSource.indexOf('if (action === "access_campaign")'),
    workspaceStateSource.indexOf('if (action === "load")')
  );
  assert.match(accessCampaign, /!access\.platformAdmin/u);
  assert.match(accessCampaign, /getCampaigns\(snapshot\.state\)\.find/u);
  assert.match(accessCampaign, /item\?\.id === campaignId/u);
  assert.match(accessCampaign, /platform_campaign_not_found/u);
});

test("active authorization and exact selection replace inactive-owner and unrelated-membership fallback", () => {
  assert.match(
    sharedAuthorizationSource,
    /voiceup_workspace_members[\s\S]*\.eq\("role", "platform_owner"\)[\s\S]*\.eq\("active", true\)/u
  );
  assert.match(sharedAuthorizationSource, /if \(workspaceResult\.error \|\| orgResult\.error\)/u);
  assert.match(
    sharedAuthorizationSource,
    /getWorkspaceRole[\s\S]*\.eq\("active", true\)[\s\S]*workspace_authorization_lookup_failed/u
  );
  assert.match(
    backendSource,
    /exactWorkspaceMembership[\s\S]*!platformAdmin && activeMemberships\.length === 1/u
  );
  assert.doesNotMatch(
    backendSource,
    /activeMemberships\.find\([\s\S]{0,180}\) \?\? \(activeMemberships\.length === 1/u
  );
  assert.match(migrationSource, /role = 'platform_owner'[\s\S]*active IS TRUE/u);
});

test("backend-configured platform access never trusts restored browser state and logout clears catalog immediately", () => {
  assert.doesNotMatch(appSource, /context\.platformAdmin \|\| restored/u);
  assert.match(
    appSource,
    /reason === "authentication_changed" \|\| reason === "logout"[\s\S]*setIsPlatformAdminAuthenticated\(false\)/u
  );
  assert.match(appSource, /if \(!isBackendConfigured\)[\s\S]*hasRestoredPlatformAdminSession\(\)/u);
});

test("cross-workspace switching retains unsaved-change, generation, and exact-context protections", () => {
  assert.match(
    shellSource,
    /requestManagePlatformCampaign[\s\S]*hasUnsavedCampaignChanges[\s\S]*campaignAdmin\.confirm\.switchUnsaved/u
  );
  assert.match(appSource, /pendingPlatformCampaignRef[\s\S]*remoteLoad\.context\.workspaceId/u);
  assert.match(appSource, /remoteCampaigns\.some\(\(campaign\) => campaign\.id === pendingPlatformCampaign\.campaignId\)/u);
  assert.match(backendSource, /workspaceEditingContexts\.beginLoad\(\)/u);
  assert.match(backendSource, /workspaceEditingContexts\.requireCurrent/u);
  assert.match(backendSource, /expectedUpdatedAt/u);
});
