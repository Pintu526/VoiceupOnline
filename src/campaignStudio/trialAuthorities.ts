import { authorityDirectory, getAuthorityRecommendations } from "../authorityDirectory.ts";
import type { AuthorityRule } from "../contracts/authority.ts";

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
