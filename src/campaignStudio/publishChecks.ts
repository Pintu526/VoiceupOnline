// What must be true before a campaign is published, and what only makes it better. The server keeps its own checks; this one tells the
// person early, in plain words, and leads to the step where it is put right.
import type { Campaign } from "../types.ts";
import { indiaDay } from "../utils/indiaDay.ts";

export type StudioStep = "organisation" | "details" | "authorities" | "location" | "supporterForm" | "media";
export interface PublishCheck { id: string; step: StudioStep; label: string; help: string; must: boolean; ready: boolean }
type Checked = Pick<Campaign, "title" | "slug" | "description" | "consentText" | "goal" | "startDate" | "endDate"> & Partial<Pick<Campaign, "appealContent" | "heroImage" | "requiredFields" | "state" | "district" | "block" | "panchayat" | "country" | "signerLocationRestrictionLevel" | "maxSignersAllowed">>;

const filled = (value?: string) => Boolean(value?.trim());
const day = (value?: string) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? "") && Number.isFinite(Date.parse(`${value}T00:00:00Z`));

export function publishChecks(campaign: Checked, more: { authorityChosen: boolean; placeReady: boolean; today?: string }): PublishCheck[] {
  const { today = indiaDay() } = more, limit = campaign.signerLocationRestrictionLevel ?? "none";
  const levels = ["state", "district", "block", "panchayat"] as const, upTo = levels.findIndex((level) => level === limit);
  const datesRight = (!filled(campaign.startDate) || day(campaign.startDate)) && day(campaign.endDate) && (!filled(campaign.startDate) || campaign.startDate <= campaign.endDate) && campaign.endDate >= today;
  return [
    { id: "title", step: "organisation", label: "A title", help: "Give the campaign a name people will recognise.", must: true, ready: filled(campaign.title) },
    { id: "address", step: "organisation", label: "A web address", help: "Use small letters, numbers and hyphens only.", must: true, ready: /^[a-z0-9]+(-[a-z0-9]+)*$/.test(campaign.slug?.trim() ?? "") },
    { id: "summary", step: "organisation", label: "A summary", help: "Say in one or two sentences what you ask for.", must: true, ready: filled(campaign.description) },
    { id: "goal", step: "details", label: "A goal", help: "Set how many signatures you want.", must: true, ready: (campaign.maxSignersAllowed ?? 0) > 0 || campaign.goal > 0 },
    { id: "dates", step: "details", label: "Dates that fit", help: "The last day must not be over, and must come after the first day.", must: true, ready: datesRight },
    { id: "consent", step: "supporterForm", label: "The consent text", help: "People must read what they agree to before they sign.", must: true, ready: filled(campaign.consentText) },
    // Without the place, a page limited to it would turn everybody away.
    ...(upTo >= 0 ? [{ id: "limit", step: "location" as const, label: "The place signing is limited to", help: "You limit signing to one place, but that place is not chosen yet. Nobody could sign.", must: true, ready: levels.slice(0, upTo + 1).every((level) => filled(campaign[level])) }] : []),
    { id: "place", step: "location", label: "Where the campaign belongs", help: "Choose at least the state and the district.", must: false, ready: more.placeReady },
    { id: "authority", step: "authorities", label: "Whom it is addressed to", help: "Choose the office that can decide.", must: false, ready: more.authorityChosen },
    { id: "letter", step: "organisation", label: "The letter", help: "Write what supporters sign: the problem and what you ask for.", must: false, ready: (campaign.appealContent ?? "").trim().length >= 120 },
    { id: "picture", step: "media", label: "A picture", help: "Show the place or the people it is about.", must: false, ready: filled(campaign.heroImage) }
  ];
}
export const publishStops = (checks: readonly PublishCheck[]) => checks.filter((check) => check.must && !check.ready);
/** A page that is already public may keep an old weakness (a finished campaign, say) while its text is corrected; nothing new may break. */
export const newStops = (checks: readonly PublishCheck[], publicNow?: readonly PublishCheck[]) => {
  const known = new Set(publicNow ? publishStops(publicNow).map((check) => check.id) : []);
  return publishStops(checks).filter((check) => !known.has(check.id));
};
