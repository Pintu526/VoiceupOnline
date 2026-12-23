import type { BusinessOsApplicationStatus } from "../components/ApplicationStatusCard";

export type MarketingApplicationKey =
  | "voiceup"
  | "campaign"
  | "topicwise"
  | "goudhan"
  | "panditOnline"
  | "teachToday"
  | "homeNurseHub"
  | "cateringHub";

export interface MarketingApplicationDefinition {
  key: MarketingApplicationKey;
  status: BusinessOsApplicationStatus;
  enabled: boolean;
  /** False when the application has no public page yet; it is listed with its status only. */
  hasDetailPage?: false;
  /** For an entry without its own landing.saas.apps translations. */
  directoryCopy?: { name: string; descriptionKey: string };
}

export const marketingApplicationDefinitions: MarketingApplicationDefinition[] = [
  {
    key: "voiceup",
    status: "IN PROGRESS",
    enabled: false
  },
  {
    key: "campaign",
    status: "LIVE",
    enabled: true
  },
  {
    key: "topicwise",
    status: "COMING SOON",
    enabled: false,
    hasDetailPage: false,
    directoryCopy: { name: "TopicWiseOS", descriptionKey: "landing.businessOs.directory.topicWiseDescription" }
  },
  {
    key: "goudhan",
    status: "IN PROGRESS",
    enabled: false
  },
  {
    key: "panditOnline",
    status: "IN PROGRESS",
    enabled: false
  },
  {
    key: "teachToday",
    status: "IN PROGRESS",
    enabled: false
  },
  {
    key: "homeNurseHub",
    status: "COMING SOON",
    enabled: false
  },
  {
    key: "cateringHub",
    status: "COMING SOON",
    enabled: false
  }
];

export function findMarketingApplication(applicationKey: string | undefined) {
  if (!applicationKey) return undefined;
  return marketingApplicationDefinitions.find((application) => application.key === applicationKey);
}

export function resolveMarketingApplicationPath(pathname: string) {
  const match = pathname.match(/^\/applications\/([^/]+)(?:\/(act|team))?\/?$/);
  if (!match) return { kind: "other" as const };
  const application = findMarketingApplication(match[1]);
  if (!application) return { kind: "not-found" as const };
  if (application.hasDetailPage === false) return { kind: "unavailable" as const, application };
  return { kind: "available" as const, application };
}
