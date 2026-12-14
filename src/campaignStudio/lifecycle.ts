import type { Campaign, Organization } from "../types.ts";
export type CampaignAvailability = "draft" | "scheduled" | "active" | "paused" | "expired" | "suspended" | "completed";
const validDateKey = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + "T00:00:00Z")) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
export function campaignAvailability(campaign: Pick<Campaign, "status" | "startDate" | "endDate" | "archivedAt">,
  organization?: Pick<Organization, "subscriptionStatus" | "trialEndsAt">, today = new Date().toISOString().slice(0, 10)): CampaignAvailability {
  if (campaign.archivedAt || campaign.status === "Closed") return "completed";
  if (organization?.subscriptionStatus && !["Active", "Trial"].includes(organization.subscriptionStatus)) return "suspended";
  if (organization?.subscriptionStatus === "Trial" && organization.trialEndsAt &&
    (!validDateKey(organization.trialEndsAt.slice(0, 10)) || !Number.isFinite(Date.parse(organization.trialEndsAt)) ||
      organization.trialEndsAt.slice(0, 10) < today)) return "suspended";
  if (campaign.status === "Draft") return "draft";
  if (campaign.endDate && (!validDateKey(campaign.endDate) || campaign.endDate < today)) return "expired";
  if (campaign.status === "Paused") return "paused";
  if (campaign.startDate && (!validDateKey(campaign.startDate) || campaign.startDate > today)) return "scheduled";
  return "active";
}
