export interface PublicPortalConfig {
  id: string;
  slug: string;
  hostname: string;
  displayName: string;
  brandName: string;
  defaultLocale: "en" | "hi" | "or";
  fallbackRootCampaignSlug?: string | null;
  active: boolean;
}

export interface PublicPortalWorkspaceMembership {
  portalId: string;
  workspaceId: string;
  active: boolean;
  revokedAt?: string | null;
}

export interface PublicPortalCampaignMembership {
  portalId: string;
  workspaceId: string;
  campaignId: string;
  slug: string;
  active: boolean;
  publicDirectoryVisible: boolean;
  featuredOverride?: boolean | null;
  displayOrderOverride?: number | null;
  featured?: boolean;
  displayOrder?: number;
  revokedAt?: string | null;
}

export interface PublicPortalIndexRow {
  workspace_id: string;
  campaign_id: string;
  slug: string;
  status: string;
  campaign?: Record<string, unknown> | null;
  organization?: Record<string, unknown> | null;
  authorities?: unknown[] | null;
  metrics?: Record<string, unknown> | null;
  updated_at?: string | null;
}

export interface PublicPortalDirectoryItem {
  campaignId: string;
  workspaceId: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  state: string;
  district: string;
  block: string;
  heroImage: string;
  heroImagePosition: string;
  goal: number | null;
  startDate: string;
  endDate: string;
  localizedContent?: unknown;
  organizationName: string;
  featured: boolean;
  displayOrder: number;
  metrics: Record<string, unknown>;
  updatedAt: string | null;
}

export interface PublicPortalParticipationSummary {
  portalCampaignCount: number;
  totalParticipations: number;
  uniqueSupporters: number;
}

export function normalizePortalHostname(hostname: unknown): string {
  return String(hostname ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "")
    .replace(/\.$/, "");
}

function normalizeSlug(slug: unknown): string {
  return String(slug ?? "").trim().toLowerCase();
}

function effectiveFeatured(
  membership: PublicPortalCampaignMembership | null | undefined,
  campaign: Record<string, unknown>
): boolean {
  if (typeof membership?.featuredOverride === "boolean") return membership.featuredOverride;
  if (typeof campaign.featured === "boolean") return campaign.featured;
  return membership?.featured === true;
}

function effectiveDisplayOrder(
  membership: PublicPortalCampaignMembership | null | undefined,
  campaign: Record<string, unknown>
): number {
  if (typeof membership?.displayOrderOverride === "number" && Number.isFinite(membership.displayOrderOverride)) {
    return membership.displayOrderOverride;
  }
  if (typeof campaign.displayOrder === "number" && Number.isFinite(campaign.displayOrder)) {
    return campaign.displayOrder;
  }
  return typeof membership?.displayOrder === "number" && Number.isFinite(membership.displayOrder)
    ? membership.displayOrder
    : 100;
}

/**
 * Default-deny eligibility check matching `20261227010000_public_portal_directory.sql` v2:
 *   1. Active portal
 *   2. Published campaign with STRICT boolean `campaign.publicDirectoryVisible === true`
 *   3. Authorised via EITHER:
 *      - explicit active, non-revoked campaign row with `publicDirectoryVisible === true`, OR
 *      - active, non-revoked workspace authorisation with NO excluding campaign override row
 */
export function isCampaignEligibleForPortal(input: {
  portal: PublicPortalConfig | null | undefined;
  workspaceMembership?: PublicPortalWorkspaceMembership | null;
  membership?: PublicPortalCampaignMembership | null;
  indexRow: PublicPortalIndexRow | null | undefined;
}): boolean {
  const { portal, workspaceMembership, membership, indexRow } = input;
  if (!portal || portal.active !== true) return false;
  if (!indexRow || indexRow.status !== "Published") return false;

  const campaign = indexRow.campaign;
  if (!campaign || typeof campaign !== "object" || Array.isArray(campaign)) return false;
  // Strict boolean opt-in: undefined / null / false / "true" / 1 are ALL denied.
  if (campaign.publicDirectoryVisible !== true) return false;

  const hasCampaignRow = Boolean(membership);
  if (hasCampaignRow && membership) {
    if (membership.portalId !== portal.id) return false;
    if (membership.workspaceId !== indexRow.workspace_id) return false;
    if (membership.campaignId !== indexRow.campaign_id) return false;
    if (normalizeSlug(membership.slug) !== normalizeSlug(indexRow.slug)) return false;
    // Explicit campaign row acts as opt-in when active+visible+unrevoked, or as EXCLUSION otherwise.
    return (
      membership.active === true &&
      !membership.revokedAt &&
      membership.publicDirectoryVisible === true
    );
  }

  return Boolean(
    workspaceMembership &&
      workspaceMembership.portalId === portal.id &&
      workspaceMembership.workspaceId === indexRow.workspace_id &&
      workspaceMembership.active === true &&
      !workspaceMembership.revokedAt
  );
}

/** Projects only safe public fields (strips data: URIs, PII, intelligence, and secrets). */
export function projectPublicPortalDirectoryItem(
  membership: PublicPortalCampaignMembership | null | undefined,
  indexRow: PublicPortalIndexRow
): PublicPortalDirectoryItem {
  const campaign = (indexRow.campaign ?? {}) as Record<string, unknown>;
  const organization = (indexRow.organization ?? {}) as Record<string, unknown>;
  const rawGoal = campaign.goal;
  const rawHero = String(campaign.heroImage ?? "");
  return {
    campaignId: indexRow.campaign_id,
    workspaceId: indexRow.workspace_id,
    slug: indexRow.slug,
    title: String(campaign.title ?? ""),
    description: String(campaign.description ?? ""),
    category: String(campaign.category ?? ""),
    state: String(campaign.state ?? ""),
    district: String(campaign.district ?? ""),
    block: String(campaign.block ?? ""),
    heroImage: rawHero.startsWith("data:") ? "" : rawHero,
    heroImagePosition: String(campaign.heroImagePosition ?? "center center"),
    goal: typeof rawGoal === "number" && Number.isFinite(rawGoal) ? rawGoal : null,
    startDate: String(campaign.startDate ?? ""),
    endDate: String(campaign.endDate ?? ""),
    ...(campaign.localizedContent !== undefined ? { localizedContent: campaign.localizedContent } : {}),
    organizationName: String(organization.name ?? ""),
    featured: effectiveFeatured(membership, campaign),
    displayOrder: effectiveDisplayOrder(membership, campaign),
    metrics: indexRow.metrics && typeof indexRow.metrics === "object" ? indexRow.metrics : {},
    updatedAt: indexRow.updated_at ?? null
  };
}

export function listEligiblePortalDirectoryItems(input: {
  portal: PublicPortalConfig | null | undefined;
  workspaceMemberships?: readonly PublicPortalWorkspaceMembership[];
  memberships?: readonly PublicPortalCampaignMembership[];
  indexRows: readonly PublicPortalIndexRow[];
}): PublicPortalDirectoryItem[] {
  const { portal, workspaceMemberships = [], memberships = [], indexRows } = input;
  if (!portal || portal.active !== true) return [];
  const wsMap = new Map<string, PublicPortalWorkspaceMembership>();
  for (const ws of workspaceMemberships) {
    if (ws.portalId === portal.id) wsMap.set(ws.workspaceId, ws);
  }
  const campaignMap = new Map<string, PublicPortalCampaignMembership>();
  for (const m of memberships) {
    if (m.portalId === portal.id) campaignMap.set(`${m.workspaceId}::${m.campaignId}`, m);
  }

  const items: PublicPortalDirectoryItem[] = [];
  for (const indexRow of indexRows) {
    const workspaceMembership = wsMap.get(indexRow.workspace_id) ?? null;
    const membership = campaignMap.get(`${indexRow.workspace_id}::${indexRow.campaign_id}`) ?? null;
    if (!isCampaignEligibleForPortal({ portal, workspaceMembership, membership, indexRow })) continue;
    items.push(projectPublicPortalDirectoryItem(membership, indexRow));
  }
  return items.sort((a, b) => {
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    if (a.displayOrder !== b.displayOrder) return a.displayOrder - b.displayOrder;
    const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
    const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
    if (ta !== tb) return tb - ta;
    return a.slug.localeCompare(b.slug);
  });
}

export function resolvePortalRootCompatibility(input: {
  portal: Pick<PublicPortalConfig, "fallbackRootCampaignSlug"> | null | undefined;
  pathname: string;
  search: string;
  eligibleSlugs: readonly string[];
}): { action: "render_homepage" } | { action: "redirect_legacy_campaign"; targetPath: string } {
  const path = input.pathname || "/";
  if (path !== "/" && path !== "") return { action: "render_homepage" };
  const params = new URLSearchParams(input.search || "");
  const fallbackSlug = normalizeSlug(input.portal?.fallbackRootCampaignSlug);
  const eligible = new Set(input.eligibleSlugs.map(normalizeSlug));
  const hasRef = Boolean(params.get("ref")?.trim());
  const requestedCampaign = normalizeSlug(params.get("campaign"));
  if (requestedCampaign && eligible.has(requestedCampaign)) {
    params.delete("campaign");
    const qs = params.toString();
    return {
      action: "redirect_legacy_campaign",
      targetPath: `/c/${encodeURIComponent(requestedCampaign)}${qs ? `?${qs}` : ""}`
    };
  }
  if (hasRef && fallbackSlug && eligible.has(fallbackSlug)) {
    const qs = params.toString();
    return {
      action: "redirect_legacy_campaign",
      targetPath: `/c/${encodeURIComponent(fallbackSlug)}${qs ? `?${qs}` : ""}`
    };
  }
  return { action: "render_homepage" };
}

export function computePortalParticipationSummary(
  eligibleCampaigns: ReadonlyArray<{ workspaceId: string; campaignId: string }>,
  signersByWorkspace: ReadonlyMap<
    string,
    ReadonlyArray<{ id?: string; campaignId?: string; status?: string; canonicalPhone?: string; phone?: string; email?: string }>
  >
): PublicPortalParticipationSummary {
  const eligibleSet = new Set(eligibleCampaigns.map((c) => `${c.workspaceId}::${c.campaignId}`));
  const uniqueKeys = new Set<string>();
  let totalParticipations = 0;
  for (const [workspaceId, signers] of signersByWorkspace.entries()) {
    for (const s of signers) {
      if (!s.campaignId || !eligibleSet.has(`${workspaceId}::${s.campaignId}`)) continue;
      if (s.status === "rejected") continue;
      totalParticipations += 1;
      const canonicalPhone = String(s.canonicalPhone ?? "").trim();
      const phoneDigits = String(s.phone ?? "").replace(/\D/g, "");
      const email = String(s.email ?? "").trim().toLowerCase();
      const identityKey =
        canonicalPhone || phoneDigits || email || `${workspaceId}:${s.id ?? ""}`;
      uniqueKeys.add(identityKey);
    }
  }
  return {
    portalCampaignCount: eligibleCampaigns.length,
    totalParticipations,
    uniqueSupporters: uniqueKeys.size
  };
}
