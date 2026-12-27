import { portalDomain } from "./customerAddress.ts";
import { GAUMATA_PUBLIC_HOSTNAMES, GOUDHAN_CAMPAIGN_SLUG } from "../config/goudhanProduction.ts";

/** Addresses that opened one campaign directly before there was a homepage. Links with a personal code still open that campaign, and
 *  it is what a visitor sees as long as the list of campaigns cannot be read. Nothing else depends on this table. */
const openedDirectly: Record<string, string> = { [GAUMATA_PUBLIC_HOSTNAMES[0]]: GOUDHAN_CAMPAIGN_SLUG };
export const formerCampaign = (domain: string): string => openedDirectly[domain] ?? "";

export type PortalPlace = "home" | "campaigns" | "campaign";
export function portalPlace(location: { hostname: string; pathname: string; search?: string }): { domain: string; place: PortalPlace } | null {
  const domain = portalDomain(location.hostname);
  if (!domain) return null;
  const path = location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/campaigns") return { domain, place: "campaigns" };
  if (/^\/(?:c|campaignos)\/[^/]+$/i.test(path) && !/^\/campaignos\/admin$/i.test(path)) return { domain, place: "campaign" };
  // A printed code or a friend's link to the bare address was made for the one campaign that opened there.
  if (path === "/" && !(formerCampaign(domain) && new URLSearchParams(location.search ?? "").has("ref"))) return { domain, place: "home" };
  return null;
}
export { portalDomain };
