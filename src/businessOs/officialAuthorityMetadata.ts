import type { AuthorityRule } from "../types.ts";
import {
  isPublicAuthoritySourceUrl, updateAuthorityIntelligence,
  type AuthorityIntelligenceField, type AuthorityPublicDetail
} from "./authorityIntelligence.ts";

type Metadata = Record<string, unknown>;
const object = (value: unknown): Metadata | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Metadata : null;
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const label = (value: unknown): string => text(value).normalize("NFKC").replace(/\s+/gu, " ").toLowerCase();

export function readOfficialAuthorityMetadata(
  authority: AuthorityRule, sourceUrl: string, retrievedOn: string, metadata: string, now: Date
): Partial<Record<AuthorityIntelligenceField, AuthorityPublicDetail>> {
  if (!isPublicAuthoritySourceUrl(sourceUrl) || metadata.length > 65536) return {};
  let root: unknown;
  try { root = JSON.parse(metadata); } catch { return {}; }
  const origin = new URL(sourceUrl).origin;
  const rootNodes = Array.isArray(root) ? root : [root];
  const nodes = rootNodes.flatMap(item => {
    const node = object(item);
    return node ? [node, ...(Array.isArray(node["@graph"]) ? node["@graph"] : [])] : [];
  });
  const matches = nodes.map(object).filter(node => {
    if (!node) return false;
    const types = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
    if (!types.some(type => type === "GovernmentOrganization" || type === "https://schema.org/GovernmentOrganization")) return false;
    if (!label(authority.name) || label(node.name) !== label(authority.name)) return false;
    const url = text(node.url);
    if (!isPublicAuthoritySourceUrl(url) || new URL(url).origin !== origin) return false;
    const address = object(node.address);
    if (authority.state && label(address?.addressRegion) !== label(authority.state)) return false;
    if (authority.district && label(address?.addressLocality) !== label(authority.district)) return false;
    const reference = authority.jurisdictionLocationReference;
    if (reference?.verificationState === "canonical_verified") {
      const country = [...reference.lineageSnapshot, reference].find(item => item.level === "country");
      if (country) {
        const addressCountry = label(object(address?.addressCountry)?.name ?? address?.addressCountry);
        if (!addressCountry || ![label(country.labelSnapshot), label(country.officialCode)].includes(addressCountry)) return false;
      }
    }
    // Generic address metadata cannot distinguish two offices below the district.
    return !authority.block && !authority.panchayat;
  });
  if (matches.length !== 1 || !matches[0]) return {};
  const office = matches[0];
  const address = object(office.address);
  const fields: Partial<Record<AuthorityIntelligenceField, string>> = {
    email: text(office.email),
    phone: text(office.telephone),
    website: text(office.url),
    officeAddress: [address?.streetAddress, address?.addressLocality, address?.addressRegion, address?.postalCode,
      object(address?.addressCountry)?.name ?? address?.addressCountry].map(text).filter(Boolean).join(", ")
  };
  const suggestions: Partial<Record<AuthorityIntelligenceField, AuthorityPublicDetail>> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!value) continue;
    const field = key as AuthorityIntelligenceField;
    const detail = { value, evidence: { sourceUrl, retrievedOn } };
    try {
      updateAuthorityIntelligence(authority, { [field]: detail }, now);
      suggestions[field] = detail;
    } catch {
      // An invalid field does not stop other published institutional details.
    }
  }
  return suggestions;
}
