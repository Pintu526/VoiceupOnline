export interface CampaignAuthContext {
  campaignId: string;
  campaignSlug: string;
  confirmToken?: string;
}

const campaignIdPattern = /^[A-Za-z0-9._:-]{1,160}$/;
const campaignSlugPattern = /^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/;
const paperConfirmTokenPattern = /^vupac_[0-9a-f]{64}$/;

function normalizeCampaignSlug(value: string): string {
  return value.trim().toLowerCase();
}

export function readPaperActivationTokenFromSearch(rawSearch: string): string {
  const value = new URLSearchParams(rawSearch.replace(/^\?/, "")).get("confirm")?.trim() ?? "";
  return paperConfirmTokenPattern.test(value) ? value : "";
}

export function isCampaignAuthContext(value: unknown): value is CampaignAuthContext {
  if (!value || typeof value !== "object") return false;
  const context = value as Partial<CampaignAuthContext>;
  const confirmOk =
    context.confirmToken === undefined
    || context.confirmToken === ""
    || paperConfirmTokenPattern.test(context.confirmToken);
  return typeof context.campaignId === "string"
    && campaignIdPattern.test(context.campaignId)
    && typeof context.campaignSlug === "string"
    && campaignSlugPattern.test(normalizeCampaignSlug(context.campaignSlug))
    && confirmOk;
}

export function readCampaignAuthContext(rawSearch: string): CampaignAuthContext | null {
  const search = new URLSearchParams(rawSearch.replace(/^\?/, ""));
  const campaignIds = search.getAll("campaignId");
  const campaignSlugs = search.getAll("campaign");
  if (campaignIds.length !== 1 || campaignSlugs.length !== 1) return null;
  const confirmToken = readPaperActivationTokenFromSearch(rawSearch);
  const context: CampaignAuthContext = {
    campaignId: campaignIds[0].trim(),
    campaignSlug: normalizeCampaignSlug(campaignSlugs[0]),
    ...(confirmToken ? { confirmToken } : {})
  };
  return isCampaignAuthContext(context) ? context : null;
}

export function getCampaignLoginPath(context: CampaignAuthContext): string {
  if (!isCampaignAuthContext(context)) return "/login";
  const search = new URLSearchParams({
    campaign: normalizeCampaignSlug(context.campaignSlug),
    campaignId: context.campaignId
  });
  if (context.confirmToken && paperConfirmTokenPattern.test(context.confirmToken)) {
    search.set("confirm", context.confirmToken);
  }
  return `/login?${search.toString()}`;
}

export function getCampaignPublicPath(context: CampaignAuthContext): string {
  if (!isCampaignAuthContext(context)) return "/";
  const base = `/c/${encodeURIComponent(normalizeCampaignSlug(context.campaignSlug))}`;
  if (context.confirmToken && paperConfirmTokenPattern.test(context.confirmToken)) {
    return `${base}?confirm=${encodeURIComponent(context.confirmToken)}`;
  }
  return base;
}

export function getCampaignWorkspacePath(context: CampaignAuthContext): string {
  if (!isCampaignAuthContext(context)) return "/app";
  const search = new URLSearchParams({
    campaign: normalizeCampaignSlug(context.campaignSlug),
    campaignId: context.campaignId
  });
  return `/app?${search.toString()}`;
}

export function sanitizeVoiceupLoginReturnPath(value: string | null | undefined): string {
  if (!value || value.length > 512 || !value.startsWith("/login") || value.startsWith("//")) {
    return "/login";
  }
  try {
    const parsed = new URL(value, "https://voiceup.invalid");
    if (parsed.origin !== "https://voiceup.invalid" || parsed.pathname !== "/login") return "/login";
    const allowedKeys = new Set(["campaign", "campaignId", "confirm"]);
    if ([...parsed.searchParams.keys()].some((key) => !allowedKeys.has(key))) return "/login";
    const rawConfirm = parsed.searchParams.get("confirm");
    if (rawConfirm !== null && !paperConfirmTokenPattern.test(rawConfirm)) return "/login";
    const context = readCampaignAuthContext(parsed.search);
    return context ? getCampaignLoginPath(context) : "/login";
  } catch {
    return "/login";
  }
}

/** Return to the same public campaign after OAuth, retaining only a valid referral. */
export function getCampaignOAuthReturnPath(context: CampaignAuthContext, rawSearch: string): string {
  if (!isCampaignAuthContext(context)) return "/";
  const path = `/c/${encodeURIComponent(normalizeCampaignSlug(context.campaignSlug))}`;
  const values = new URLSearchParams(rawSearch).getAll("ref");
  if (values.length !== 1) return path;
  const referral = values[0].trim().replace(/\s+/g, "").toUpperCase();
  return /^VU-[A-Z0-9]{6,64}$/.test(referral) ? `${path}?ref=${encodeURIComponent(referral)}` : path;
}
