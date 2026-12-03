export interface PlatformCampaignCatalogEntry {
  workspaceId: string;
  workspaceName: string;
  campaignId: string;
  campaignTitle: string;
  campaignSlug: string;
  campaignStatus: string;
}

export interface PlatformCampaignCatalog {
  schemaVersion: 1;
  campaignCount: number;
  campaigns: PlatformCampaignCatalogEntry[];
}

interface CatalogClient {
  auth: {
    getUser(): PromiseLike<{
      data: { user: { id: string } | null };
      error: unknown;
    }>;
  };
  rpc(name: string): PromiseLike<{
    data: unknown;
    error: unknown;
  }>;
}

export async function loadPlatformCampaignCatalog(
  client: CatalogClient
): Promise<PlatformCampaignCatalog> {
  const initialIdentity = await client.auth.getUser();
  const initialUserId = initialIdentity.error
    ? ""
    : initialIdentity.data.user?.id?.trim() ?? "";
  if (!initialUserId) {
    throw new Error("Platform campaign catalog requires an authenticated identity.");
  }

  const { data, error } = await client.rpc(
    "voiceup_platform_campaign_catalog_v1"
  );

  if (error) {
    throw new Error("Platform campaign catalog access unavailable.");
  }

  const completionIdentity = await client.auth.getUser();
  const completionUserId = completionIdentity.error
    ? ""
    : completionIdentity.data.user?.id?.trim() ?? "";
  if (!completionUserId || completionUserId !== initialUserId) {
    throw new Error("Platform campaign catalog identity changed during loading.");
  }

  if (!data || typeof data !== "object") {
    throw new Error("Invalid platform campaign catalog.");
  }

  const result = data as PlatformCampaignCatalog;

  if (
    result.schemaVersion !== 1 ||
    !Array.isArray(result.campaigns) ||
    result.campaignCount !== result.campaigns.length
  ) {
    throw new Error("Invalid platform campaign catalog.");
  }

  const identities = new Set<string>();

  for (const entry of result.campaigns) {
    if (
      !entry ||
      typeof entry.workspaceId !== "string" ||
      !entry.workspaceId.trim() ||
      typeof entry.campaignId !== "string" ||
      !entry.campaignId.trim() ||
      typeof entry.workspaceName !== "string" ||
      typeof entry.campaignTitle !== "string" ||
      typeof entry.campaignSlug !== "string" ||
      typeof entry.campaignStatus !== "string"
    ) {
      throw new Error("Invalid campaign catalog entry.");
    }

    const identity = JSON.stringify([
      entry.workspaceId,
      entry.campaignId
    ]);

    if (identities.has(identity)) {
      throw new Error("Duplicate campaign catalog identity.");
    }

    identities.add(identity);
  }

  return result;
}
