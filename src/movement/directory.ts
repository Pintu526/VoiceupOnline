// The campaigns that a customer's address shows. The server decides which campaigns belong there; this file reads its answer
// strictly, keeps anything that is not published off the page, and puts the campaigns in order.
import { indiaDay } from "../utils/indiaDay.ts";

export interface PortalCampaign {
  id: string; slug: string; title: string; description: string; image: string; imagePosition: string; organization: string;
  goal: number; signatures: number; startDate: string; endDate: string; place: string; featured: boolean; order: number;
  words: Partial<Record<"hi" | "or" | "en", { title?: string; description?: string }>>;
}
export interface Portal {
  domain: string; name: string; intro: string; logo: string; words: Partial<Record<"hi" | "or" | "en", { name?: string; intro?: string }>>;
  campaigns: PortalCampaign[];
  /** Signatures in all campaigns together: somebody who signs two campaigns counts twice. */
  participations: number;
  /** Different people. Only the server can count them; without its figure nothing is claimed. */
  supporters: number | null;
  /** false while the list could not be read and only the campaign known for this address is shown. */
  complete: boolean;
}

type Loose = Record<string, unknown>;
const loose = (value: unknown): Loose => value && typeof value === "object" && !Array.isArray(value) ? value as Loose : {};
const text = (value: unknown, most = 4000) => typeof value === "string" ? value.trim().slice(0, most) : "";
const count = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
const picture = (value: unknown) => { const v = typeof value === "string" ? value.trim() : ""; return /^(https:\/\/|\/(?!\/)|data:image\/(png|jpe?g|webp|avif|gif);base64,)/i.test(v) ? v : ""; };
function words(value: unknown, keys: readonly string[]) {
  const all = loose(value), out: Loose = {};
  for (const language of ["hi", "or", "en"]) { const mine = loose(all[language]), kept = Object.fromEntries(keys.map((key) => [key, text(mine[key])]).filter(([, v]) => v)); if (Object.keys(kept).length) out[language] = kept; }
  return out;
}

/** One row of the list, or the campaign as its own page receives it: the list holds chosen fields, the page the whole record. */
export function readPortalCampaign(row: unknown): PortalCampaign | null {
  const r = loose(row), whole = loose(r.campaign), listed = !r.campaign, c = listed ? r : whole, slug = text(c.slug, 150), id = text(listed ? r.campaignId : c.id, 150);
  if (!listed && c.status !== "Published" || !id || !text(c.title) || !/^[\p{L}\p{M}\p{N}-]+$/u.test(slug)) return null;
  const order = Number(c.displayOrder);
  return {
    id, slug, title: text(c.title, 300), description: text(c.description), image: picture(c.heroImage), imagePosition: text(c.heroImagePosition, 40),
    organization: listed ? text(r.organizationName, 200) : text(loose(r.organization).name, 200), goal: count(c.goal), signatures: count(loose(r.metrics).total),
    startDate: text(c.startDate, 40), endDate: text(c.endDate, 40), place: [...new Set([text(c.block, 120), text(c.district, 120), text(c.state, 120)].filter(Boolean))].join(", "),
    featured: c.featured === true, order: c.displayOrder !== undefined && c.displayOrder !== null && Number.isFinite(order) ? order : 100,
    words: words(c.localizedContent, ["title", "description"])
  };
}

export type PortalState = "open" | "later" | "ended";
export const stateOf = (c: Pick<PortalCampaign, "startDate" | "endDate">, day = indiaDay()): PortalState =>
  c.endDate && c.endDate.slice(0, 10) < day ? "ended" : c.startDate && c.startDate.slice(0, 10) > day ? "later" : "open";
const turn: Record<PortalState, number> = { open: 0, later: 1, ended: 2 };

/** Featured campaigns first, then the order the organisers gave, then those that can be signed now, then the newest. The same answer
 *  always gives the same order. */
export const arrange = (list: PortalCampaign[], day = indiaDay()): PortalCampaign[] => [...new Map(list.map((c) => [c.id, c])).values()]
  .sort((a, b) => Number(b.featured) - Number(a.featured) || a.order - b.order || turn[stateOf(a, day)] - turn[stateOf(b, day)] || b.startDate.localeCompare(a.startDate) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));

export function readPortal(domain: string, answer: unknown): Portal | null {
  const a = loose(answer), p = loose(a.portal), host = text(p.hostname).toLowerCase().replace(/^www\./, "");
  if (!Array.isArray(a.campaigns) || host !== domain) return null;
  const campaigns = arrange(a.campaigns.map(readPortalCampaign).filter((c) => c !== null)), totals = loose(a.summary);
  const supporters = Number(totals.uniqueSupporters);
  return { domain, name: text(p.displayName, 200), intro: text(p.intro, 1200), logo: picture(p.logoUrl), words: words(p.localizedContent, ["name", "intro"]), campaigns,
    participations: campaigns.reduce((sum, c) => sum + c.signatures, 0),
    supporters: totals.uniqueSupporters !== undefined && totals.uniqueSupporters !== null && Number.isInteger(supporters) && supporters >= 0 ? supporters : null, complete: true };
}

export interface PortalReader { list(domain: string): Promise<unknown>; one(slug: string): Promise<unknown> }

/** Reads the list. If the server does not know this question yet, or cannot answer, the campaign known for this address stands in. */
export async function loadPortal(domain: string, known: string, read: PortalReader): Promise<Portal | null> {
  const listed = await read.list(domain).then((answer) => readPortal(domain, answer), () => null);
  // An address that people know never turns empty: as long as no campaign has been released for the list, the known one stands there.
  if (listed && (listed.campaigns.length || !known)) return listed;
  if (!known) return null;
  const single = await read.one(known).then(readPortalCampaign, () => null);
  return single && { domain, name: "", intro: "", logo: "", words: {}, campaigns: [single], participations: single.signatures, supporters: null, complete: false, ...(listed ? { name: listed.name } : {}) };
}
