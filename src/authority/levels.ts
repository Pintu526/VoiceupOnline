// What kind of office an authority is. This is separate from AuthorityRule.level, which only decides how a signature is routed
// (district, state or country) and keeps its meaning. An older entry without a kind gets one from what it already says.
import type { AuthorityRule, AuthorityTargetLevel } from "../contracts/authority.ts";

export const institutionLevels = [
  "international", "national", "state", "district", "parliamentary", "assembly", "municipal", "block", "panchayat", "ward", "village",
  "department", "statutory", "institution", "other"
] as const;
export type InstitutionLevel = typeof institutionLevels[number];

const words: Record<InstitutionLevel, readonly [en: string, hi: string, or: string]> = {
  international: ["International body", "अंतरराष्ट्रीय संस्था", "ଆନ୍ତର୍ଜାତୀୟ ସଂସ୍ଥା"],
  national: ["National", "राष्ट्रीय", "ଜାତୀୟ"],
  state: ["State", "राज्य", "ରାଜ୍ୟ"],
  district: ["District", "ज़िला", "ଜିଲ୍ଲା"],
  parliamentary: ["Parliamentary constituency", "लोकसभा क्षेत्र", "ଲୋକସଭା ନିର୍ବାଚନ ମଣ୍ଡଳୀ"],
  assembly: ["Assembly constituency", "विधानसभा क्षेत्र", "ବିଧାନସଭା ନିର୍ବାଚନ ମଣ୍ଡଳୀ"],
  municipal: ["Municipality or Municipal Corporation", "नगरपालिका या नगर निगम", "ପୌରପାଳିକା କିମ୍ବା ମହାନଗର ନିଗମ"],
  block: ["Block", "ब्लॉक", "ବ୍ଲକ"],
  panchayat: ["Gram Panchayat", "ग्राम पंचायत", "ଗ୍ରାମ ପଞ୍ଚାୟତ"],
  ward: ["Ward", "वार्ड", "ୱାର୍ଡ"],
  village: ["Village", "गाँव", "ଗାଁ"],
  department: ["Government department", "सरकारी विभाग", "ସରକାରୀ ବିଭାଗ"],
  statutory: ["Statutory authority", "वैधानिक प्राधिकरण", "ବୈଧାନିକ ପ୍ରାଧିକରଣ"],
  institution: ["Public institution", "सार्वजनिक संस्थान", "ସାର୍ବଜନୀନ ଅନୁଷ୍ଠାନ"],
  other: ["Other institution", "अन्य संस्था", "ଅନ୍ୟ ସଂସ୍ଥା"]
};
export const institutionLevelName = (level: InstitutionLevel, language: string) => words[level][language === "hi" ? 1 : language === "or" ? 2 : 0];
export const isInstitutionLevel = (value: unknown): value is InstitutionLevel => institutionLevels.some(level => level === value);

/** Where a signature can be routed for this kind of office. Anything below a district is routed by its district. */
export function routingLevelOf(level: InstitutionLevel, place: { state?: string; district?: string }): AuthorityTargetLevel {
  if (level === "international" || level === "national") return "country";
  if (level === "state") return "state";
  if (["department", "statutory", "institution", "other"].includes(level)) return place.district ? "district" : place.state ? "state" : "country";
  return "district";
}

export function institutionLevelOf(rule: AuthorityRule): InstitutionLevel {
  if (isInstitutionLevel(rule.institutionLevel)) return rule.institutionLevel;
  if (rule.constituencyCode) return "assembly";
  if (rule.panchayat) return "panchayat";
  if (rule.block) return "block";
  if (rule.district || rule.level === "district") return "district";
  if (rule.level === "country") return "national";
  if (rule.level === "state") return /department/i.test(rule.department) && !/^(?:governor|chief minister|chief secretary)$/i.test(rule.position) ? "department" : "state";
  return "other";
}
