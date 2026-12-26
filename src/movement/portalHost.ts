import { GAUMATA_PUBLIC_HOSTNAMES, GOUDHAN_CAMPAIGN_SLUG } from "../config/goudhanProduction.ts";

/** VoiceUp's own addresses keep the VoiceUp homepage. Every other address belongs to a customer and shows that customer's campaigns. */
const own = /^(?:localhost|127\.0\.0\.1|\[?::1\]?|voiceup\.live|.+\.vercel\.app|.+\.pages\.dev)$/;

/** Addresses that opened one campaign directly before there was a homepage. Links with a personal code still open that campaign, and
 *  it is what a visitor sees as long as the list of campaigns cannot be read. Nothing else depends on this table. */
const openedDirectly: Record<string, string> = { [GAUMATA_PUBLIC_HOSTNAMES[0]]: GOUDHAN_CAMPAIGN_SLUG };
export const formerCampaign = (domain: string): string => openedDirectly[domain] ?? "";

/** The customer's address without "www", or nothing on VoiceUp's own addresses. "example.org.localhost" stands for example.org on this
 *  computer, so a customer's homepage can be looked at before the address is connected. */
export function portalDomain(hostname: string): string {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, ""), local = host.replace(/\.localhost$/, "");
  const domain = local.replace(/^www\./, "");
  return own.test(domain) || !domain.includes(".") || !/^[a-z0-9.-]{4,253}$/.test(domain) ? "" : domain;
}

export type PortalPlace = "home" | "campaigns" | "campaign";
export function portalPlace(location: { hostname: string; pathname: string; search?: string }): { domain: string; place: PortalPlace } | null {
  const domain = portalDomain(location.hostname);
  if (!domain) return null;
  const path = location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/campaigns") return { domain, place: "campaigns" };
  if (/^\/c\/[^/]+$/.test(path)) return { domain, place: "campaign" };
  // A printed code or a friend's link to the bare address was made for the one campaign that opened there.
  if (path === "/" && !(formerCampaign(domain) && new URLSearchParams(location.search ?? "").has("ref"))) return { domain, place: "home" };
  return null;
}
