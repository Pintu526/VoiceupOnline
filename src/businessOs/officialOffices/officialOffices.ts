// Government offices with the page that publishes each detail. The office and the person who holds it are separate, and a saved
// office keeps the earlier officeholder. Adding an office never makes its address usable: somebody compares it with the official
// page first (approveOfficeContacts). Until then letters and messages find no e-mail, telephone or postal address in it.
import type { AuthorityRule, Campaign } from "../../types.ts";
import {
  readAuthorityDetail, updateAuthorityIntelligence, type AuthorityIntelligenceField, type AuthorityPublicDetail
} from "../authorityIntelligence.ts";
import { odishaOffices, ODISHA_OFFICES_RETRIEVED_ON } from "./odishaOffices.ts";

export interface OfficialOffice {
  id: string; department: string; designation: string; district?: string;
  /** The person, as published. Absent when the source names nobody. */
  holder?: string; holderSource?: string;
  email?: string; phone?: string; address?: string; website?: string; facebook?: string; x?: string; youtube?: string;
  source: string;
}
export interface OfficeMatch { office: OfficialOffice; score: number; because: string[] }

const registers = [{ state: "Odisha", retrievedOn: ODISHA_OFFICES_RETRIEVED_ON, offices: odishaOffices }];
const registerOf = (state?: string) => registers.find(item => item.state.toLowerCase() === state?.trim().toLowerCase());
export const officesOfState = (state?: string): readonly OfficialOffice[] => registerOf(state)?.offices ?? [];
export const findOffice = (id: string) => {
  const register = registers.find(item => item.offices.some(office => office.id === id));
  const office = register?.offices.find(item => item.id === id);
  return register && office ? { ...register, office } : undefined;
};

/** What a department decides, in words people use. Only the department's own subject counts, so a match can be explained. */
const subjects: [RegExp, string[]][] = [
  [/fisheries & animal/i, ["cow", "cattle", "gau", "gaumata", "gomata", "livestock", "animal", "veterinary", "dairy", "milk", "fish", "fisheries", "gaushala", "slaughter", "ଗୋମାତା", "ଗାଈ", "गाय", "गौ", "गोमाता", "पशु"]],
  [/^law department/i, ["law", "act", "bill", "legislation", "legislative", "ordinance", "ଆଇନ", "कानून", "विधेयक"]],
  [/parliamentary affairs/i, ["bill", "legislation", "legislative", "assembly", "declare", "declaration", "resolution", "ବିଧେୟକ", "विधेयक"]],
  [/^home department/i, ["police", "crime", "safety", "security", "prison", "slaughter", "ପୋଲିସ", "पुलिस"]],
  [/odia language/i, ["culture", "heritage", "language", "temple", "tradition", "declare", "declaration", "ସଂସ୍କୃତି", "संस्कृति"]],
  [/forest, environment/i, ["forest", "tree", "trees", "environment", "climate", "wildlife", "pollution", "elephant", "lake", "ଜଙ୍ଗଲ", "जंगल", "पर्यावरण"]],
  [/health & family/i, ["health", "hospital", "doctor", "medicine", "ambulance", "phc", "ସ୍ୱାସ୍ଥ୍ୟ", "स्वास्थ्य", "अस्पताल"]],
  [/school and mass/i, ["school", "teacher", "schools", "education", "ସ୍କୁଲ", "ଶିକ୍ଷା", "स्कूल", "शिक्षा"]],
  [/housing & urban/i, ["city", "municipal", "drain", "drainage", "street", "waste", "garbage", "housing", "sewage", "शहर", "ସହର"]],
  [/panchayati raj/i, ["village", "panchayat", "drinking", "water", "sanitation", "ଗାଁ", "ପାଣି", "गाँव", "पानी"]],
  [/water resources/i, ["river", "canal", "dam", "irrigation", "flood", "embankment", "ନଦୀ", "नदी", "बाढ़"]],
  [/commerce & transport/i, ["bus", "transport", "traffic", "port", "railway", "ବସ", "बस", "यातायात"]],
  [/rural development/i, ["road", "bridge", "village", "ରାସ୍ତା", "सड़क"]],
  [/agriculture/i, ["farmer", "farmers", "crop", "agriculture", "paddy", "ଚାଷୀ", "किसान", "खेती"]],
  [/co-operation/i, ["cooperative", "mandi", "paddy", "ମଣ୍ଡି", "मंडी"]],
  [/revenue and disaster/i, ["land", "cyclone", "disaster", "flood", "compensation", "ଜମି", "भूमि", "ज़मीन"]],
  [/women and child/i, ["women", "child", "children", "girl", "anganwadi", "ମହିଳା", "ଶିଶୁ", "महिला", "बच्चे"]],
  [/st & sc/i, ["tribal", "dalit", "scheduled", "minority", "ଆଦିବାସୀ", "आदिवासी"]],
  [/persons with disabilities/i, ["disability", "disabled", "pension", "elderly", "ଭତ୍ତା", "दिव्यांग", "पेंशन"]],
  [/labour/i, ["labour", "worker", "workers", "wages", "ଶ୍ରମିକ", "मज़दूर"]],
  [/energy/i, ["electricity", "power", "solar", "ବିଦ୍ୟୁତ", "बिजली"]],
  [/excise/i, ["liquor", "alcohol", "ମଦ", "शराब"]],
  [/food supplies/i, ["ration", "food", "consumer", "ରାସନ", "राशन"]],
  [/tourism/i, ["tourism", "tourist", "ପର୍ଯ୍ୟଟନ", "पर्यटन"]],
  [/sports/i, ["sports", "stadium", "youth", "କ୍ରୀଡ଼ା", "खेल"]],
  [/steel & mines/i, ["mining", "mine", "mines", "ଖଣି", "खनन"]],
  [/electronics/i, ["internet", "digital", "ଡିଜିଟାଲ", "डिजिटल"]],
  [/skill development/i, ["skill", "college", "iti", "employment", "ଦକ୍ଷତା", "कौशल"]],
  [/industries|micro, small/i, ["industry", "industries", "factory", "business", "ଶିଳ୍ପ", "उद्योग"]],
  [/handlooms/i, ["weaver", "handloom", "textile", "ବୁଣାକାର", "बुनकर"]]
];
const words = (text: string) => new Set(text.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean));
/** Decisions of the whole government: a declaration or a new law goes to its head as well. */
const wholeGovernment = ["declare", "declaration", "legislation", "law", "act", "bill", "statewide", "ଘୋଷଣା", "घोषित", "घोषणा"];

/** Suggestions with their reason. They are a place to start: the organiser decides, and nothing is chosen here. */
export function suggestOffices(campaign: Pick<Campaign, "title" | "description" | "appealContent" | "state" | "district">): OfficeMatch[] {
  const spoken = words([campaign.title, campaign.description, campaign.appealContent].filter(Boolean).join(" "));
  const hits = (list: string[]) => list.filter(word => spoken.has(word));
  const found: OfficeMatch[] = [];
  for (const office of officesOfState(campaign.state)) {
    if (office.district) {
      if (office.district === campaign.district) found.push({ office, score: 3, because: [office.district] });
      continue;
    }
    const head = office.id === "od-chief-minister" || office.id === "od-chief-secretary";
    const because = head ? hits(wholeGovernment) : [...new Set(subjects.filter(([department]) => department.test(office.department)).flatMap(([, list]) => hits(list)))];
    if (because.length) found.push({ office, because, score: because.length * 2 + (office.id === "od-chief-minister" ? 1 : 0) + (office.id.endsWith("-secretary") ? 0.5 : 0) + (office.email ? 0.25 : 0) });
  }
  return found.sort((a, b) => b.score - a.score || a.office.id.localeCompare(b.office.id)).slice(0, 12);
}

export function searchOffices(state: string | undefined, query: string, district = ""): OfficialOffice[] {
  const terms = [...words(query)];
  return officesOfState(state).filter(office => {
    if (district && office.district && office.district !== district) return false;
    const text = [office.designation, office.department, office.holder, office.district].filter(Boolean).join(" ").toLowerCase();
    return terms.length > 0 && terms.every(term => text.includes(term));
  });
}

const details = (office: OfficialOffice, retrievedOn: string) => {
  const at = (value: string | undefined, sourceUrl = office.source): AuthorityPublicDetail | undefined =>
    value ? { value, evidence: { sourceUrl, retrievedOn } } : undefined;
  return Object.fromEntries(Object.entries({
    officeholder: at(office.holder, office.holderSource), designation: at(office.designation), department: at(office.department),
    email: at(office.email), phone: at(office.phone), officeAddress: at(office.address), website: at(office.website),
    facebook: at(office.facebook, office.website), x: at(office.x, office.website), youtube: at(office.youtube, office.website)
  }).filter(([, detail]) => detail)) as Partial<Record<AuthorityIntelligenceField, AuthorityPublicDetail>>;
};
const officeName = (office: OfficialOffice) => office.district ? `${office.designation}, ${office.district}` : `${office.designation}, ${office.department}`;

/** An entry for the workspace list. Its contacts stay in the research until they are approved. */
export function officeToAuthority(id: string, now: Date): AuthorityRule | undefined {
  const found = findOffice(id);
  if (!found) return undefined;
  const { office, state, retrievedOn } = found;
  return updateAuthorityIntelligence({
    id: office.id, name: officeName(office), department: office.department, position: office.designation,
    level: office.district ? "district" : "state", state, district: office.district ?? "", address: "", phone: "", email: "",
    category: "Any", locationKeyword: office.district ?? state, postalPrefix: "", submissionMethod: "Physical office", confidence: 0
  }, details(office, retrievedOn), now);
}

/** True when the register now says something else than the saved office does. */
export function officeHasNews(authority: AuthorityRule): boolean {
  const found = findOffice(authority.id);
  if (!found) return false;
  return Object.entries(details(found.office, found.retrievedOn)).some(([field, detail]) => {
    const saved = readAuthorityDetail(authority, field as AuthorityIntelligenceField);
    return saved.value !== detail?.value && (saved.evidence?.retrievedOn ?? "") < found.retrievedOn;
  });
}
/** Takes the newer register entry. A new officeholder moves the old one to the history, and changed contacts need approval again. */
export function takeOfficeNews(authority: AuthorityRule, now: Date): AuthorityRule {
  const found = findOffice(authority.id);
  return found ? updateAuthorityIntelligence(authority, details(found.office, found.retrievedOn), now) : authority;
}

const reviewEvery = 180 * 24 * 60 * 60 * 1000;
/** "inUse" is an older entry whose contacts are used although nobody recorded a comparison. */
export type ContactState = "none" | "toReview" | "inUse" | "approved" | "changed" | "reviewDue";
const contact = (authority: AuthorityRule) => ({
  email: readAuthorityDetail(authority, "email").value, phone: readAuthorityDetail(authority, "phone").value, address: readAuthorityDetail(authority, "officeAddress").value
});
export function contactState(authority: AuthorityRule, now: Date): ContactState {
  const published = contact(authority), review = authority.intelligence?.review;
  if (!published.email && !published.phone && !published.address) return "none";
  if (!review) return authority.email || authority.phone || authority.address ? "inUse" : "toReview";
  if (review.email !== published.email || review.phone !== published.phone || review.address !== published.address
    || authority.email !== review.email || authority.phone !== review.phone || authority.address !== review.address) return "changed";
  return now.getTime() - Date.parse(review.reviewedOn + "T00:00:00Z") > reviewEvery ? "reviewDue" : "approved";
}
/** Somebody compared the contacts with the official page. Only now may letters and messages use them. */
export function approveOfficeContacts(authority: AuthorityRule, now: Date): AuthorityRule {
  const published = contact(authority);
  const unsourced = (["email", "phone", "officeAddress"] as const).some(field => {
    const detail = readAuthorityDetail(authority, field);
    return detail.value && !detail.evidence;
  });
  if (unsourced) throw new Error("authority_contact_without_source");
  return {
    ...authority, ...published, submissionMethod: published.email ? "Email" : "Physical office",
    intelligence: {
      details: {}, officeholderHistory: [], ...authority.intelligence,
      review: { reviewedOn: now.toISOString().slice(0, 10), ...published }
    }
  };
}
/** Takes the approval back. The research stays. */
export function withdrawOfficeContacts(authority: AuthorityRule): AuthorityRule {
  const { review: _review, ...intelligence } = authority.intelligence ?? { details: {}, officeholderHistory: [] };
  const kept = { ...intelligence.details };
  for (const [field, value] of [["email", authority.email], ["phone", authority.phone], ["officeAddress", authority.address]] as const) kept[field] ??= { value };
  return { ...authority, email: "", phone: "", address: "", submissionMethod: "Physical office", intelligence: { ...intelligence, details: kept } };
}
