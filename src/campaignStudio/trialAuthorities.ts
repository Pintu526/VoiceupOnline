import { authorityDirectory, getAuthorityRecommendations } from "../authorityDirectory.ts";
import type { AuthoritySelection } from "../authority/selection.ts";
import { withParts } from "../authority/selection.ts";
import { findParliamentarySeat, parliamentaryRule } from "../businessOs/electoral/odishaParliament.ts";
import { isInstitutionLevel, routingLevelOf, type InstitutionLevel } from "../authority/levels.ts";
import { findOffice, officesOfState, officeToAuthority, withdrawOfficeContacts } from "../businessOs/officialOffices/officialOffices.ts";
import { constituencyToAuthorityRule, findVerifiedOdishaConstituencyByAuthorityId } from "../businessOs/electoral/electoralAuthorityResolver.ts";
import type { AuthorityRule, AuthorityTargetLevel } from "../contracts/authority.ts";

// These are office profiles, never verified people or dispatch destinations.
export function trialOffices(country: string, state: string, template = "") {
  if (!["India","IN"].includes(country)) return [];
  const level = state ? "State" : "National";
  const hints = new Set(getAuthorityRecommendations(template, "").map(entry => entry.id));
  return authorityDirectory.filter(entry => entry.kind === "Government" && entry.status === "Active" &&
    entry.country === "India" && entry.level === level && !entry.state && !entry.district)
    .map(entry => ({ ...entry, suggested: hints.has(entry.id) }))
    .sort((a,b) => Number(b.suggested) - Number(a.suggested));
}

export function trialOfficeRule(country: string, state: string, officeId: string): AuthorityRule | undefined {
  const office = trialOffices(country, state).find(entry => entry.id === officeId);
  if (!office) return undefined;
  return {
    id: office.id, name: [office.designation, state || "India"].join(", "),
    department: office.department, position: office.designation, state, district: "",
    level: state ? "state" : "country", category: "Any", locationKeyword: "", postalPrefix: "",
    phone: "", email: "", address: "", submissionMethod: "Physical office", confidence: 0
  };
}

// The choice of a trial. A browser sends ids, and names of offices that the organiser typed. Everything else (officeholder, contacts,
// sources, jurisdiction) is read here, on the server as well, so that no browser can put a contact or a "verified" into a campaign.
export interface TrialCustomOffice { id: string; name: string; department: string; position: string; kind: InstitutionLevel }
/** `later` and `parts` came with the ordered selection. A choice without them is an earlier one and stays valid. */
export interface TrialAuthorityChoice extends Pick<AuthoritySelection, "main" | "also" | "cc">, Partial<Pick<AuthoritySelection, "later" | "parts">> { custom: TrialCustomOffice[] }
export const emptyTrialChoice: TrialAuthorityChoice = { main: "", also: [], cc: [], custom: [] };
export const trialChoiceLimit = 20, trialCustomLimit = 5;

export const trialDistricts = (state: string) => officesOfState(state).flatMap(office => office.district ?? []).sort((a, b) => a.localeCompare(b));
export const validTrialDistrict = (state: string, district: unknown) => district === undefined || district === "" || (typeof district === "string" && trialDistricts(state).includes(district));

/** An address or a number belongs to the checked contact fields, not into a name that the public page shows. */
const hasContact = (text: string) => /@|https?:|www\.|(?:\d[\s().-]?){6}/i.test(text);
export function readCustomOffice(value: unknown): TrialCustomOffice | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { id, name, department = "", position = "", kind } = value as Record<string, unknown>;
  if (typeof id !== "string" || !/^custom-[a-z0-9-]{4,60}$/.test(id) || !isInstitutionLevel(kind)) return undefined;
  const texts = [name, department, position];
  if (!texts.every((text): text is string => typeof text === "string" && text.length <= 200 && !hasContact(text))) return undefined;
  const [named, dept, post] = texts.map(text => text.replace(/\s+/g, " ").trim());
  return named && named !== "New Authority" ? { id, name: named, department: dept, position: post, kind } : undefined;
}
export function customOfficeRule(office: TrialCustomOffice, state: string, district: string): AuthorityRule {
  return {
    id: office.id, name: office.name, department: office.department, position: office.position, institutionLevel: office.kind,
    level: routingLevelOf(office.kind, { state, district }), state, district, category: "Any", locationKeyword: district || state, postalPrefix: "",
    phone: "", email: "", address: "", submissionMethod: "Physical office", confidence: 0
  };
}

function ruleFor(id: string, country: string, state: string, district: string, custom: TrialCustomOffice[], now: Date): AuthorityRule | undefined {
  const own = custom.find(office => office.id === id);
  if (own) return customOfficeRule(own, state, district);
  const official = findOffice(id);
  // Another district's office does not belong to this campaign's own district; a statewide campaign may write to any of them.
  if (official) return official.state === state && (!district || !official.office.district || official.office.district === district) ? officeToAuthority(id, now) : undefined;
  const seat = findVerifiedOdishaConstituencyByAuthorityId(id);
  if (seat) return state === "Odisha" && (!district || seat.lgdDistrictName === district) ? withdrawOfficeContacts(constituencyToAuthorityRule(seat, "Any")) : undefined;
  const parliament = findParliamentarySeat(id);
  if (parliament) return state === "Odisha" ? parliamentaryRule(parliament) : undefined;
  return trialOfficeRule(country, state, id);
}

export interface ResolvedTrialAuthorities { authorities: AuthorityRule[]; main: string; also: string[]; cc: string[]; later: string[]; parts: AuthoritySelection["parts"]; level: AuthorityTargetLevel }
/** Undefined when anything in the choice does not fit. Nothing is dropped or replaced silently. */
export function resolveTrialAuthorities(country: string, state: string, district: string, value: unknown, now: Date): ResolvedTrialAuthorities | undefined {
  const fallback: AuthorityTargetLevel = district ? "district" : state ? "state" : "country";
  if (value === undefined || value === null) return { authorities: [], main: "", also: [], cc: [], later: [], parts: {}, level: fallback };
  if (typeof value !== "object" || !["India", "IN"].includes(country) || !validTrialDistrict(state, district)) return undefined;
  const { main = "", also = [], cc = [], custom = [], later = [], parts = {} } = value as Record<string, unknown>;
  if (typeof main !== "string" || ![also, cc, custom, later].every(Array.isArray) || !parts || typeof parts !== "object" || Array.isArray(parts)) return undefined;
  // A finer part only fits the list its office is in.
  if (!Object.entries(parts).every(([id, part]) => (part === "implementing" && (also as unknown[]).includes(id)) || (part === "information" && (cc as unknown[]).includes(id)))) return undefined;
  const ids = [main, ...also as unknown[], ...cc as unknown[], ...later as unknown[]].filter(id => id !== "");
  if (ids.length > trialChoiceLimit || (custom as unknown[]).length > trialCustomLimit || !ids.every((id): id is string => typeof id === "string") || new Set(ids).size !== ids.length) return undefined;
  const offices = (custom as unknown[]).map(readCustomOffice);
  if (offices.some(office => !office) || new Set(offices.map(office => office!.id)).size !== offices.length) return undefined;
  const rules = ids.map(id => ruleFor(id, country, state, district, offices as TrialCustomOffice[], now));
  if (rules.some(rule => !rule)) return undefined;
  const authorities = rules as AuthorityRule[], first = authorities.find(rule => rule.id === main);
  // A typed office without a part is kept as well: the organiser wrote it down for later.
  for (const office of offices) if (!ids.includes(office!.id)) authorities.push(customOfficeRule(office!, state, district));
  return { authorities, main, also: also as string[], cc: cc as string[], later: later as string[], parts: parts as AuthoritySelection["parts"], level: first && first.level !== "any" ? first.level : fallback };
}
/** The offices of a trial with their parts in the campaign that is made from it. */
export const trialRulesFor = (campaignId: string, chosen: Pick<ResolvedTrialAuthorities, "authorities" | "main" | "also" | "cc" | "later" | "parts">) => withParts(chosen.authorities, campaignId, chosen);
