import { portalDomain } from "../movement/customerAddress.ts";
import { isReservedCampaignAddress } from "./links.ts";
import {
  GOUDHAN_CAMPAIGN_SLUG,
  isGaumataPublicHostname
} from "../config/goudhanProduction.ts";

const GAUMATA_ROOT_CAMPAIGN_SLUG = GOUDHAN_CAMPAIGN_SLUG;

export interface FieldCollectionRoute {
  invalid: boolean;
  initialWorkspaceId?: string;
  initialCampaignId?: string;
  /** Homepage entry intent; a UI hint only, never an authorization. */
  intent?: "scan" | "upload" | "forms";
  /** Public campaign slug, used only to label/route sign-in context. */
  campaignSlug?: string;
}

// Deep-link values select a requested scope; they never grant authorization.
export function resolveFieldCollectionRoute(pathname: string, search = ""): FieldCollectionRoute | null {
  if (pathname !== "/field-collection" && pathname !== "/field-collection/") return null;
  const params = new URLSearchParams(search);
  const workspaceId = params.get("workspaceId") ?? "";
  const campaignId = params.get("campaignId") ?? "";
  const validId = (id: string) => id.length <= 256 && id === id.trim() && !/[\u0000-\u001f\u007f]/.test(id);
  if (params.getAll("workspaceId").length > 1 || params.getAll("campaignId").length > 1
    || params.has("workspaceId") !== params.has("campaignId")
    || (params.has("workspaceId") && (!workspaceId || !campaignId))
    || Boolean(workspaceId) !== Boolean(campaignId) || !validId(workspaceId) || !validId(campaignId)) {
    return { invalid: true };
  }
  const rawSlug = params.get("campaignSlug") ?? "";
  const slug = /^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/.test(rawSlug) ? rawSlug : undefined;
  const rawIntent = params.get("intent");
  const intent = rawIntent === "scan" || rawIntent === "upload" || rawIntent === "forms" ? rawIntent : undefined;
  return { invalid: false, ...(workspaceId ? { initialWorkspaceId: workspaceId, initialCampaignId: campaignId } : {}), ...(intent ? { intent } : {}), ...(slug ? { campaignSlug: slug } : {}) };
}

/** The public address of a campaign is /campaignOS/{name}. /c/{name} is the earlier form: printed codes, messages and sign-in returns
 *  use it, so it opens the same page for good, without a redirect. /campaignOS/admin is the administration and never a campaign. */
export function campaignSlugInPath(pathname: string): string {
  const earlier = pathname.match(/^\/c\/([^/]+)\/?$/)?.[1];
  if (earlier) return earlier;
  const slug = pathname.match(/^\/campaignos\/([^/]+)\/?$/i)?.[1] ?? "";
  return isReservedCampaignAddress(slug) ? "" : slug;
}

export interface PublicCampaignRouteLocation {
  pathname: string;
  hostname: string;
}

export function resolvePublicCampaignSlug({
  pathname,
  hostname
}: PublicCampaignRouteLocation): string {
  const directCampaignSlug = campaignSlugInPath(pathname);
  if (directCampaignSlug) return directCampaignSlug;
  if ((pathname === "/" || pathname === "") && isGaumataPublicHostname(portalDomain(hostname) || hostname)) {
    return GAUMATA_ROOT_CAMPAIGN_SLUG;
  }
  return "";
}

export function getPublicCampaignSlug(): string {
  if (typeof window === "undefined") return "";
  return resolvePublicCampaignSlug({
    pathname: window.location.pathname,
    hostname: window.location.hostname
  });
}

export function getSupporterPortalCode(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname.match(/^\/r\/([^/]+)\/?$/)?.[1] ?? "";
}

export function getCampaignAdminSlug(): string {
  if (typeof window === "undefined") return "";
  const slug = window.location.pathname.match(/^\/admin\/([^/]+)\/?$/)?.[1] ?? "";
  return slug === "reset-password" ? "" : slug;
}

export function getIsSaasAdminRoute(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.pathname === "/admin"
    || window.location.pathname === "/admin/"
    || getIsCampaignOsAdminRoute();
}

export function getIsSaasAdminPasswordResetRoute(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.location.pathname === "/admin/reset-password"
    || window.location.pathname === "/admin/reset-password/"
  );
}

export function getIsAppRoute(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.pathname === "/app" || window.location.pathname.startsWith("/app/");
}

export function getIsVoiceupLoginRoute(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.pathname === "/login" || window.location.pathname === "/login/";
}

export function getSupporterAccountDashboardId(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname.match(
    /^\/account\/supporter\/([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/?$/i
  )?.[1] ?? "";
}

export function getIsVoiceupAccountRoute(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.pathname === "/account"
    || window.location.pathname === "/account/"
    || Boolean(getSupporterAccountDashboardId());
}

export interface CertificateVerificationRoute {
  certificateId: string;
  verificationReference: string;
}

export function getCertificateVerificationRoute(): CertificateVerificationRoute | null {
  if (typeof window === "undefined") return null;
  const certificateId = window.location.pathname.match(/^\/certificates\/verify\/([A-Za-z0-9_-]{3,120})\/?$/)?.[1] ?? "";
  const verificationReference = new URLSearchParams(window.location.search).get("ref")?.trim() ?? "";
  return certificateId ? { certificateId, verificationReference } : null;
}

export function getLegalPage(): "privacy" | "terms" | "refund" | "data-deletion" | null {
  if (typeof window === "undefined") return null;
  const path = window.location.pathname.replace(/^\//, "");
  if (
    path === "privacy" ||
    path === "terms" ||
    path === "refund" ||
    path === "data-deletion"
  ) {
    return path as "privacy" | "terms" | "refund" | "data-deletion";
  }
  return null;
}

export function getIsLandingPageRoute(): boolean {
  if (typeof window === "undefined") return false;
  const pathname = window.location.pathname;
  return pathname === "/" || pathname === "";
}

export function getIsCampaignOsRoute(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.pathname.replace(/\/$/, "").toLowerCase() === "/campaignos";
}

/** A new campaign starts at /campaignOS/create. /start is the earlier address and opens the same page. */
export const isCreateCampaignPath = (pathname: string): boolean => /^\/start\/?$/.test(pathname) || /^\/campaignos\/create\/?$/i.test(pathname);
export function getIsStartRoute(): boolean {
  if (typeof window === "undefined") return false;
  return isCreateCampaignPath(window.location.pathname);
}

export function getIsCampaignOsAdminRoute(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.pathname.replace(/\/$/, "").toLowerCase() === "/campaignos/admin";
}
