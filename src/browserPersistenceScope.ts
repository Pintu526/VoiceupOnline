export type BrowserPersistenceRoute = "workspace" | "public_campaign" | "campaign_admin" | "anonymous";

export interface BrowserPersistenceScope {
  route: BrowserPersistenceRoute;
  ownerId: string;
  storage: "local" | "session";
}

function safeSegment(value: string): string {
  return encodeURIComponent(value.trim().toLowerCase() || "unassigned");
}

export function createBrowserPersistenceScope(input: {
  publicCampaignSlug?: string;
  campaignAdminSlug?: string;
  workspaceId?: string;
}): BrowserPersistenceScope {
  if (input.publicCampaignSlug) {
    return { route: "public_campaign", ownerId: safeSegment(input.publicCampaignSlug), storage: "session" };
  }
  if (input.campaignAdminSlug) {
    return { route: "campaign_admin", ownerId: safeSegment(input.campaignAdminSlug), storage: "session" };
  }
  if (input.workspaceId) {
    return { route: "workspace", ownerId: safeSegment(input.workspaceId), storage: "local" };
  }
  return { route: "anonymous", ownerId: "local-preview", storage: "local" };
}

export function scopedBrowserPersistenceKey(
  legacyKey: string,
  scope: BrowserPersistenceScope
): string {
  return `${legacyKey}::${scope.route}::${scope.ownerId}`;
}
