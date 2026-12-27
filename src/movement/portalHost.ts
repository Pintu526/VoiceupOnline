import { portalDomain } from "./customerAddress.ts";
import { PRODUCTION_PUBLIC_ORIGIN } from "../utils/links.ts";
import { campaignSlugInPath } from "../utils/routing.ts";
import { GAUMATA_PUBLIC_HOSTNAMES, GOUDHAN_CAMPAIGN_SLUG } from "../config/goudhanProduction.ts";

/** VoiceUp's own list, at /campaignOS/campaigns on every VoiceUp address: the server knows it under VoiceUp's own web address. */
export const PLATFORM = new URL(PRODUCTION_PUBLIC_ORIGIN).hostname;
/** The one campaign known for an address: customers' addresses that opened it directly before there was a homepage (links with a
 *  personal code still do), and on VoiceUp the one that the CampaignOS homepage shows. It is what a visitor sees as long as the list
 *  cannot be read. Nothing else depends on this table. */
const openedDirectly: Record<string, string> = { [GAUMATA_PUBLIC_HOSTNAMES[0]]: GOUDHAN_CAMPAIGN_SLUG, [PLATFORM]: GOUDHAN_CAMPAIGN_SLUG };
export const formerCampaign = (domain: string): string => openedDirectly[domain] ?? "";

export type PortalPlace = "home" | "campaigns" | "campaign";
export function portalPlace(location: { hostname: string; pathname: string; search?: string }): { domain: string; place: PortalPlace } | null {
  const domain = portalDomain(location.hostname);
  const path = location.pathname.replace(/\/+$/, "") || "/";
  if (/^\/campaignos\/campaigns$/i.test(path)) return { domain: domain || PLATFORM, place: "campaigns" };
  if (!domain) return null;
  if (path === "/campaigns") return { domain, place: "campaigns" };
  if (campaignSlugInPath(path)) return { domain, place: "campaign" };
  // A printed code or a friend's link to the bare address was made for the one campaign that opened there.
  if (path === "/" && !(formerCampaign(domain) && new URLSearchParams(location.search ?? "").has("ref"))) return { domain, place: "home" };
  return null;
}
export { portalDomain };
