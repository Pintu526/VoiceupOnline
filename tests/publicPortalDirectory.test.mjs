import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  computePortalParticipationSummary,
  isCampaignEligibleForPortal,
  listEligiblePortalDirectoryItems,
  normalizePortalHostname,
  resolvePortalRootCompatibility
} from "../supabase/functions/_shared/publicPortal.ts";

const portal = {
  id: "portal-gaumata",
  slug: "gaumata",
  hostname: "gaumata.cloud",
  displayName: "Gaumata Movement",
  brandName: "gaumata.cloud",
  defaultLocale: "en",
  fallbackRootCampaignSlug: "gau-samman-ahvaan-abhiyan",
  active: true
};

const gsaaWsAuth = {
  portalId: "portal-gaumata",
  workspaceId: "workspace-dev-gau-samman-1787233579545",
  active: true
};

const odishaWsAuth = {
  portalId: "portal-gaumata",
  workspaceId: "workspace-odisha-approved",
  active: true
};

const gsaaRow = {
  workspace_id: "workspace-dev-gau-samman-1787233579545",
  campaign_id: "cmp-goudhan-gau-samman",
  slug: "gau-samman-ahvaan-abhiyan",
  status: "Published",
  campaign: {
    title: "Gau Samman Ahvaan Abhiyan",
    description: "National campaign",
    category: "Cow Protection",
    publicDirectoryVisible: true,
    featured: true,
    displayOrder: 1,
    goal: 100000,
    heroImage: "https://example.invalid/gsaa.png",
    heroImagePosition: "center top",
    block: ""
  },
  organization: { name: "Goudhan.com" },
  metrics: { total: 18, verified: 18 },
  updated_at: "2026-12-23T02:29:03Z"
};

const odishaRow = {
  workspace_id: "workspace-odisha-approved",
  campaign_id: "cmp-odisha-gau-suraksha",
  slug: "odisha-gau-suraksha",
  status: "Published",
  campaign: {
    title: "Odisha Gau Suraksha",
    description: "State campaign",
    category: "Cow Protection",
    state: "Odisha",
    block: "Bhubaneswar",
    publicDirectoryVisible: true,
    featured: false,
    displayOrder: 5,
    heroImage: "data:image/png;base64,iVBORw0KGgo=",
    goal: 50000
  },
  organization: { name: "Odisha Partner Org" },
  metrics: { total: 10, verified: 10 },
  updated_at: "2026-12-26T10:00:00Z"
};

const newlyPublishedAutoRow = {
  workspace_id: "workspace-odisha-approved",
  campaign_id: "cmp-odisha-new-auto",
  slug: "odisha-fodder-mission",
  status: "Published",
  campaign: {
    title: "Odisha Fodder Mission",
    description: "Auto-listed from authorised workspace",
    category: "Cow Protection",
    state: "Odisha",
    publicDirectoryVisible: true,
    featured: true,
    displayOrder: 2,
    goal: 10000
  },
  organization: { name: "Odisha Partner Org" },
  metrics: { total: 3, verified: 2 },
  updated_at: "2026-12-27T01:00:00Z"
};

const qaRow = {
  workspace_id: "ws-qa-e2e-20261222",
  campaign_id: "cmp-qa-e2e-20261222",
  slug: "qa-e2e-voiceup-20261222",
  status: "Published",
  campaign: {
    title: "QA Synthetic E2E Campaign",
    publicDirectoryVisible: true,
    featured: true,
    displayOrder: 0
  },
  organization: { name: "VoiceUp QA Synthetic Org" },
  metrics: { total: 48, verified: 8 },
  updated_at: "2026-12-25T09:07:23Z"
};

test("normalizePortalHostname strips www., port, case, and trailing dot", () => {
  assert.equal(normalizePortalHostname("  GAUMATA.CLOUD.:443 "), "gaumata.cloud");
  assert.equal(normalizePortalHostname("www.Gaumata.Cloud."), "gaumata.cloud");
  assert.equal(normalizePortalHostname("WWW.GAUMATA.CLOUD:8443"), "gaumata.cloud");
});

test("default visibility is strictly DENIED when missing, null, false, or non-boolean", () => {
  for (const val of [undefined, null, false, "true", 1]) {
    assert.equal(
      isCampaignEligibleForPortal({
        portal,
        workspaceMembership: gsaaWsAuth,
        indexRow: { ...gsaaRow, campaign: { ...gsaaRow.campaign, publicDirectoryVisible: val } }
      }),
      false,
      `campaign.publicDirectoryVisible=${String(val)} must be denied`
    );
  }
});

test("Contract #2: authorised workspace auto-lists newly published eligible campaigns; campaign row can exclude one", () => {
  const items = listEligiblePortalDirectoryItems({
    portal,
    workspaceMemberships: [gsaaWsAuth, odishaWsAuth],
    memberships: [],
    indexRows: [odishaRow, newlyPublishedAutoRow, qaRow, gsaaRow]
  });
  // Newly published eligible campaign from authorised workspace appears automatically without a per-campaign row!
  assert.deepEqual(
    items.map((i) => i.slug),
    ["gau-samman-ahvaan-abhiyan", "odisha-fodder-mission", "odisha-gau-suraksha"]
  );
  // QA tenant NEVER leaks even with publicDirectoryVisible=true & featured=true
  assert.ok(!items.some((i) => i.slug === qaRow.slug));

  // Explicit excluding campaign row hides ONLY that one campaign even though its workspace is authorised
  const withExclusion = listEligiblePortalDirectoryItems({
    portal,
    workspaceMemberships: [gsaaWsAuth, odishaWsAuth],
    memberships: [
      {
        portalId: "portal-gaumata",
        workspaceId: odishaRow.workspace_id,
        campaignId: odishaRow.campaign_id,
        slug: odishaRow.slug,
        active: false,
        publicDirectoryVisible: false,
        revokedAt: "2026-12-27T02:00:00Z"
      }
    ],
    indexRows: [odishaRow, newlyPublishedAutoRow, gsaaRow]
  });
  assert.deepEqual(
    withExclusion.map((i) => i.slug),
    ["gau-samman-ahvaan-abhiyan", "odisha-fodder-mission"]
  );
});

test("Contract #1: organiser campaign.featured and displayOrder drive ordering, with optional portal override", () => {
  // Without override: organiser settings from idx.campaign apply directly
  const items = listEligiblePortalDirectoryItems({
    portal,
    workspaceMemberships: [odishaWsAuth],
    memberships: [],
    indexRows: [
      { ...odishaRow, campaign: { ...odishaRow.campaign, featured: false, displayOrder: 20 } },
      { ...newlyPublishedAutoRow, campaign: { ...newlyPublishedAutoRow.campaign, featured: true, displayOrder: 50 } }
    ]
  });
  assert.equal(items[0].slug, newlyPublishedAutoRow.slug);
  assert.equal(items[0].featured, true);
  assert.equal(items[0].displayOrder, 50);
  assert.equal(items[1].slug, odishaRow.slug);
  assert.equal(items[1].featured, false);
  assert.equal(items[1].displayOrder, 20);

  // With explicit multi-org portal override: override wins
  const overridden = listEligiblePortalDirectoryItems({
    portal,
    workspaceMemberships: [odishaWsAuth],
    memberships: [
      {
        portalId: "portal-gaumata",
        workspaceId: odishaRow.workspace_id,
        campaignId: odishaRow.campaign_id,
        slug: odishaRow.slug,
        active: true,
        publicDirectoryVisible: true,
        featuredOverride: true,
        displayOrderOverride: 1
      }
    ],
    indexRows: [odishaRow, newlyPublishedAutoRow]
  });
  assert.equal(overridden[0].slug, odishaRow.slug);
  assert.equal(overridden[0].featured, true);
  assert.equal(overridden[0].displayOrder, 1);
});

test("Contract #5: projection includes heroImagePosition & block, strips data: URIs, PII, and intelligence", () => {
  const items = listEligiblePortalDirectoryItems({
    portal,
    workspaceMemberships: [gsaaWsAuth, odishaWsAuth],
    indexRows: [gsaaRow, odishaRow]
  });
  const gsaa = items.find((i) => i.slug === gsaaRow.slug);
  const odisha = items.find((i) => i.slug === odishaRow.slug);
  assert.equal(gsaa?.heroImagePosition, "center top");
  assert.equal(odisha?.block, "Bhubaneswar");
  // Inline base64 heroImage must be stripped from list payload to keep responses lightweight
  assert.equal(odisha?.heroImage, "");
  assert.equal(gsaa?.heroImage, "https://example.invalid/gsaa.png");
  assert.equal("authorities" in gsaa, false);
  assert.equal("intelligence" in gsaa, false);
  assert.equal("signers" in gsaa, false);
});

test("Draft/Paused/Closed campaigns and revoked workspace authorisations are denied", () => {
  for (const status of ["Draft", "Paused", "Closed"]) {
    assert.equal(
      isCampaignEligibleForPortal({
        portal,
        workspaceMembership: gsaaWsAuth,
        indexRow: { ...gsaaRow, status }
      }),
      false
    );
  }
  assert.equal(
    isCampaignEligibleForPortal({
      portal,
      workspaceMembership: { ...gsaaWsAuth, revokedAt: "2026-12-27T00:00:00Z" },
      indexRow: gsaaRow
    }),
    false
  );
  assert.equal(
    isCampaignEligibleForPortal({
      portal: { ...portal, active: false },
      workspaceMembership: gsaaWsAuth,
      indexRow: gsaaRow
    }),
    false
  );
});

test("root URL compatibility preserves GSAA bookmarks, QR links, and ?ref= attribution", () => {
  const eligible = ["gau-samman-ahvaan-abhiyan", "odisha-gau-suraksha"];
  assert.deepEqual(
    resolvePortalRootCompatibility({ portal, pathname: "/", search: "", eligibleSlugs: eligible }),
    { action: "render_homepage" }
  );
  assert.deepEqual(
    resolvePortalRootCompatibility({ portal, pathname: "/", search: "?ref=ABC123&utm_source=qr", eligibleSlugs: eligible }),
    { action: "redirect_legacy_campaign", targetPath: "/c/gau-samman-ahvaan-abhiyan?ref=ABC123&utm_source=qr" }
  );
  assert.deepEqual(
    resolvePortalRootCompatibility({ portal, pathname: "/", search: "?campaign=qa-e2e-voiceup-20261222", eligibleSlugs: eligible }),
    { action: "render_homepage" }
  );
});

test("unique-vs-total summary counts cross-campaign supporter participation without leaking unrelated tenants", () => {
  const signersByWorkspace = new Map([
    [
      gsaaRow.workspace_id,
      [
        { id: "s1", campaignId: gsaaRow.campaign_id, status: "verified", canonicalPhone: "+919876543210" },
        { id: "s2", campaignId: gsaaRow.campaign_id, status: "verified", canonicalPhone: "+919111111111" },
        { id: "s3", campaignId: gsaaRow.campaign_id, status: "rejected", canonicalPhone: "+919222222222" }
      ]
    ],
    [
      odishaRow.workspace_id,
      [
        { id: "o1", campaignId: odishaRow.campaign_id, status: "verified", canonicalPhone: "+919876543210" },
        { id: "o2", campaignId: odishaRow.campaign_id, status: "verified", canonicalPhone: "+919333333333" }
      ]
    ],
    [
      qaRow.workspace_id,
      [{ id: "q1", campaignId: qaRow.campaign_id, status: "verified", canonicalPhone: "+919444444444" }]
    ]
  ]);
  assert.deepEqual(
    computePortalParticipationSummary(
      [
        { workspaceId: gsaaRow.workspace_id, campaignId: gsaaRow.campaign_id },
        { workspaceId: odishaRow.workspace_id, campaignId: odishaRow.campaign_id }
      ],
      signersByWorkspace
    ),
    { portalCampaignCount: 2, totalParticipations: 4, uniqueSupporters: 3 }
  );
});

test("local SQL migration v2 enforces deny-by-default RLS, workspace opt-in, organiser ordering, and service_role RPCs", () => {
  const sql = readFileSync("supabase/migrations/20261227010000_public_portal_directory.sql", "utf8");
  assert.match(sql, /create table if not exists public\.voiceup_public_portal_workspaces/i);
  assert.match(sql, /alter table public\.voiceup_public_portals enable row level security/i);
  assert.match(sql, /alter table public\.voiceup_public_portal_workspaces enable row level security/i);
  assert.match(sql, /alter table public\.voiceup_public_portal_campaigns enable row level security/i);
  assert.match(sql, /jsonb_typeof\(idx\.campaign->'publicDirectoryVisible'\) = 'boolean'/i);
  assert.match(sql, /jsonb_typeof\(idx\.campaign->'featured'\) = 'boolean'/i);
  assert.match(sql, /jsonb_typeof\(idx\.campaign->'displayOrder'\) = 'number'/i);
  assert.match(sql, /like 'data:%' then ''/i);
  assert.match(sql, /'heroImagePosition'/);
  assert.match(sql, /'block'/);
  assert.doesNotMatch(sql, /coalesce\(\s*\(?idx\.campaign->>'publicDirectoryVisible'\)?::boolean\s*,\s*true\s*\)/i);
  assert.match(sql, /grant execute on function public\.voiceup_admin_upsert_public_portal/i);
  assert.match(sql, /grant execute on function public\.voiceup_admin_set_portal_workspace/i);
  assert.match(sql, /grant execute on function public\.voiceup_admin_set_portal_campaign_override/i);
});
