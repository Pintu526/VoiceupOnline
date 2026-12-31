import type { CampaignTemplate } from "../campaignTemplates";

export function matchingTemplates(items: CampaignTemplate[], category: string, query: string) {
  const search = query.trim().toLowerCase();
  return items.filter(t => (category === "All" || t.categoryGroup === category) &&
    [t.name, t.categoryGroup, t.campaignTitle, t.summary, ...t.suggestedTags]
      .join(" ").toLowerCase().includes(search));
}

// A template provides copy only. Ownership, geography, authority and quota are separate decisions.
export function templateBrief(template: CampaignTemplate) {
  return { title: template.campaignTitle, description: template.summary, category: template.suggestedCategory };
}
