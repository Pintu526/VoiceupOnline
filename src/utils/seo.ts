import { getPublicCampaignUrl } from "./links";
import type { Campaign } from "../types";
import type { getLegalPage } from "./routing";

export function updateSeoMetadata(
  campaign: Campaign | undefined,
  legalPage: ReturnType<typeof getLegalPage>,
  isPublicCampaignRoute: boolean
): void {
  if (typeof document === "undefined") return;

  const title =
    isPublicCampaignRoute && campaign
      ? `${campaign.title} | Voiceup Global`
      : "VoiceUp Business OS";

  const description =
    isPublicCampaignRoute && campaign
      ? campaign.description || campaign.appealContent
      : legalPage
        ? `${legalPage} | Voiceup Global`
        : "VoiceUp is a technology platform for organizations. Run campaigns with CampaignOS and build business applications with VoiceUp Engine.";

  document.title = title;
  setMetaTag("description", description ?? "");
  setMetaProperty("og:title", title);
  setMetaProperty("og:description", description ?? "");
  setMetaProperty("og:type", isPublicCampaignRoute ? "article" : "website");
  if (isPublicCampaignRoute && campaign) setAddressAndPicture(getPublicCampaignUrl(campaign.slug), campaign.heroImage);
}

/** The title, summary, picture and address that a page gives when it is shared. */
export function setPageMetadata(page: { title: string; description: string; url: string; image?: string }): void {
  document.title = page.title;
  setMetaTag("description", page.description);
  setMetaProperty("og:title", page.title);
  setMetaProperty("og:description", page.description);
  setMetaProperty("og:type", "website");
  setAddressAndPicture(page.url, page.image);
}

function setAddressAndPicture(url: string, image: string | undefined): void {
  setMetaProperty("og:url", url);
  let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) { canonical = document.createElement("link"); canonical.rel = "canonical"; document.head.appendChild(canonical); }
  canonical.href = url;
  // Other services can only fetch a picture that has an address of its own.
  const picture = image && !image.startsWith("data:") ? new URL(image, window.location.origin).href : "";
  if (picture) setMetaProperty("og:image", picture); else document.querySelector('meta[property="og:image"]')?.remove();
  setMetaTag("twitter:card", picture ? "summary_large_image" : "summary");
}

function setMetaTag(name: string, content: string): void {
  let element = document.querySelector(`meta[name="${name}"]`);
  if (!element) {
    element = document.createElement("meta");
    element.setAttribute("name", name);
    document.head.appendChild(element);
  }
  element.setAttribute("content", content);
}

function setMetaProperty(property: string, content: string): void {
  let element = document.querySelector(`meta[property="${property}"]`);
  if (!element) {
    element = document.createElement("meta");
    element.setAttribute("property", property);
    document.head.appendChild(element);
  }
  element.setAttribute("content", content);
}
