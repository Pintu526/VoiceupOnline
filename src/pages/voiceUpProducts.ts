import type { MarketingApplicationKey } from "./marketingApplications";

export type ProductLanguage = "en" | "hi" | "or";

export interface VoiceUpProduct {
  key: string;
  /** Brand name, shown unchanged in every language. */
  name: string;
  href: (language: ProductLanguage) => string;
  /** In-page homepage section for this product. */
  sectionId: string;
  openLabel: Record<ProductLanguage, string>;
  /** Existing translation key for the one-line homepage summary. */
  summaryKey?: string;
  /** Onboarding that belongs to this product only, never to the whole platform. */
  start?: { href: string; labelKey: string };
  /** Shown in the homepage hero. Every product is always in the Products menu. */
  featured: boolean;
  /** Set when the product also has an entry in the application list. */
  applicationKey?: MarketingApplicationKey;
}

/**
 * Shared product catalogue. The Products menu, homepage hero and product sections
 * all read it, so a new product is one entry here and no header change.
 */
export const voiceUpProducts: readonly VoiceUpProduct[] = [
  {
    key: "campaignos",
    name: "CampaignOS",
    href: () => "/CampaignOS",
    sectionId: "voiceup-campaignos",
    openLabel: { en: "Open CampaignOS", hi: "CampaignOS खोलें", or: "CampaignOS ଖୋଲନ୍ତୁ" },
    summaryKey: "landing.businessOs.hero.lines.organise",
    start: { href: "/campaignOS/create", labelKey: "landing.actions.startOneDay" },
    featured: true,
    applicationKey: "campaign"
  },
  {
    key: "engine",
    name: "VoiceUp Engine",
    href: (language) => `/engine?lang=${language}`,
    sectionId: "voiceup-engine",
    openLabel: { en: "Open Engine", hi: "Engine खोलें", or: "Engine ଖୋଲନ୍ତୁ" },
    featured: true
  }
];
