import type { OdishaAuthorityDiscovery } from "../../supabase/functions/_shared/odishaAuthorityDiscovery.ts";
import type { PersistedCanonicalLocationReference } from "./location/persistence/PersistedLocationReference.ts";
import type { AuthorityRule, Campaign } from "../types.ts";
import { updateAuthorityIntelligence } from "./authorityIntelligence.ts";

export const odishaAuthorityId = "discovered-odisha-fard-minister";

export function applyOdishaAuthorityDraft(
  current: AuthorityRule[],
  candidate: OdishaAuthorityDiscovery,
  location: PersistedCanonicalLocationReference,
  category: Campaign["category"],
  now: Date
): AuthorityRule[] {
  if (candidate.institutionKey !== "odisha-fard-minister" || location.verificationState !== "canonical_verified"
    || location.sourceDataset !== "india-lgd" || location.level !== "state" || location.officialCode !== "21") {
    throw new Error("authority_scope_unsupported");
  }
  const { fields } = candidate;
  const normalized = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  const matches = current.filter(row => row.id === odishaAuthorityId || (
    row.level === "state" && row.jurisdictionLocationReference?.verificationState === "canonical_verified"
    && row.jurisdictionLocationReference.canonicalNodeId === location.canonicalNodeId
    && row.jurisdictionLocationReference.sourceDataset === location.sourceDataset
    && normalized(row.department) === normalized(fields.department.value)
    && normalized(row.position) === normalized(fields.designation.value)
  ));
  if (matches.length > 1) throw new Error("authority_office_ambiguous");
  const previous = matches[0];
  const base: AuthorityRule = previous ?? {
    id: odishaAuthorityId, name: fields.department.value, department: "", position: "", level: "state",
    state: location.labelSnapshot, district: "", address: "", phone: "", email: "", category,
    locationKeyword: location.labelSnapshot, postalPrefix: "", submissionMethod: "Physical office", confidence: 0,
    jurisdictionLocationReference: location
  };
  const researched = updateAuthorityIntelligence(base, fields, now);
  const newProfile = candidate.publicProfile;
  if (newProfile && newProfile.name !== fields.officeholder.value) throw new Error("authority_officeholder_mismatch");
  if (newProfile && researched.intelligence) {
    const prior = researched.intelligence.publicProfile;
    const sameIdentity = prior?.name === newProfile.name && prior.constituency === newProfile.constituency;
    researched.intelligence.publicProfile = {
      ...newProfile,
      fields: { ...(sameIdentity ? prior.fields : {}), ...newProfile.fields }
    };
  }
  const confirmed: AuthorityRule = {
    ...researched, position: fields.designation.value, department: fields.department.value,
    email: fields.email?.value ?? base.email, phone: fields.phone?.value ?? base.phone,
    address: fields.officeAddress?.value ?? base.address,
    submissionMethod: fields.email ? "Email" : base.submissionMethod,
    jurisdictionLocationReference: location
  };
  return previous ? current.map(item => item === previous ? confirmed : item) : [...current, confirmed];
}
